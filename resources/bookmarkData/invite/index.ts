import {
  getCognitoUserNameFromEmail,
  getDisplayNameFromUserId,
} from "../userDetails";
import {
  addTemporaryUserToAThread,
  addUserToAThread,
  getThreadInfo,
  hasAccessToThread,
  isOwner,
} from "../comments/threadInfo";
import { sendInviteToThread } from "../utils/ses";
import {
  PutCommand,
  PutCommandInput,
  UpdateCommand,
  UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { ddbDocClient } from "../utils/dynamodb";
// @ts-ignore
import { randomUUID } from "crypto";
import {getEmailFromUserDataTable} from "../userCheck";

const threadShareTable = process.env.THREAD_SHARE_TABLE;

export async function inviteToAThread(
  user: string,
  url: string,
  threadId: string,
  messageFromInviter?: string,
  email?:string,
  invitedUser?:string,//It neither email nor invitedUser is sent we don't send the email, just create the link
) {
  // TODO this has to check the existence of the users in cognito. If the user exists, it should just
  // call addUserToAThread function, and send an email to the user
  // if not, it should create pre-signed url or something like that to onboard the user and guide him to create an account
  //once he creates an account, it shows him the invite page in the web application, and when he clicks on it, it actually goes there
  // there should be a list of contacts for every user, which will be presented on the front end as a choice for a user

  let _email:string|undefined;
  let _invitedUser:string|undefined;
  if (invitedUser){
    //we know the user id (got it from the lookup) of the user we already sent the link to
    _email=await getEmailFromUserDataTable(invitedUser);
  }else if (email){
    _invitedUser = await getCognitoUserNameFromEmail(email);
    _email=email;
  }
  const displayName = (await getDisplayNameFromUserId(user)) ?? user;
  const retUserId=await insertInvite(user,url,threadId,_invitedUser);
  if (_email) {
    await sendInviteToThread(_email, url, messageFromInviter??"", displayName);
  }
  return retUserId;
}

export async function insertInvite(
  user: string,
  url: string,
  threadId: string,
  _invitedUser?: string // in case this is empty we need a temporary user id
): Promise<string> {
  // This function is not sending the email
  // It is not creating the link either. User can send maximum 5 invites for a private thread
  // and unlimited number for a public
  // From the application user can choose that either:
  // 1. Send the invite to a user already invited before (that accepted the invitation) - the invitation will go over email
  // 2. Send the invite to a user via email
  // 3. Copy the invitation link, and use some other form of communication to send the link. In this case nothing will be don
  // on the server side, user will copy the link from the extension or the website
  // for example https://tagthissite.com/invite/${threadId}/${tempuserid} (the last part is thread id)
  // once the user clicks on the link, the website will ask him to login or register, and then the
  // invite will be inserted in the database
  // in case 3 we will create the temporary user id and insert to thread access table
  const temporary = !_invitedUser;
  const hasAccessToAThread = await hasAccessToThread(user, threadId);
  if (!hasAccessToAThread) {
    throw Error("You don't have access to this conversation");
  }
  const owner = isOwner(user, url, threadId);
  if (!owner) {
    throw Error("You are not the owner of the thread");
  }

  const invitedUser = _invitedUser ?? `temp_${randomUUID()}`;
  const putCommandInput: PutCommandInput = {
    TableName: threadShareTable,
    Item: {
      owner: user,
      threadId,
      invitedUser,
      sentDate: new Date().getTime(),
      accepted: false,
    },
  };

  await ddbDocClient.send(new PutCommand(putCommandInput));
  // For private threads we don't want anyone that doesn't have access look at the date
  // Therefore, when we invite someone WITHOUT the real user id
  // we will create the temporary user id, and that temporary user id will be a part of the link
  // after some time the temporary user id will expire, and will be removed from the thread access table
  if (temporary) {
    await addTemporaryUserToAThread(invitedUser, url, threadId);
  } else {
    await addUserToAThread(invitedUser, url, threadId);
  }
  return invitedUser;
}

export async function acceptOrRejectInvite(
  user: string,
  invitedUser: string, //if we didn't know the user id (or it didn't exist at the time of the sent), this will be a temporary user id
  threadId: string,
  accept: boolean
) {
  const updateCommandInput: UpdateCommandInput = {
    Key: { invitedUser: user, threadId },
    TableName: threadShareTable,
    UpdateExpression: "SET accepted=:accept",
    ExpressionAttributeValues: { ":accept": accept },
  };
  await ddbDocClient.send(new UpdateCommand(updateCommandInput));

  if (accept && user !== invitedUser) {
    const threadInfo = await getThreadInfo(invitedUser, threadId);
    const siteurl = threadInfo?.siteurl;
    if (!siteurl) {
      console.log(`No siteurl for ${invitedUser} and ${threadId}`);
      return;
    }
    await addUserToAThread(user, siteurl, threadId);
  }
}
