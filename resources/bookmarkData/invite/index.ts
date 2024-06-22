import {
  getCognitoUserNameFromEmail,
  getDisplayNameFromUserId,
} from "../userDetails";
import {
  addUserToAThread,
  Contact,
  getThreadInfoRecord,
  hasAccessToThread,
  isOwner,
  ThreadInfoDisplayWithAccept,
} from "../comments/threadInfo";
import { sendInviteToThread } from "../utils/ses";
import {
  PutCommand,
  PutCommandInput,
  QueryCommand,
  UpdateCommand,
  UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { ddbDocClient } from "../utils/dynamodb";
// @ts-ignore
import { randomUUID } from "crypto";
import { getEmailFromUserDataTable, getUserDbData } from "../../userCheck";
import md5 = require("md5");

const threadTable = process.env.THREAD_TABLE;

export async function inviteToAThread(
  user: string,
  userEmail: string,
  url: string,
  threadId: string,
  messageFromInviter?: string,
  email?: string,
  invitedUser?: string, //It neither email nor invitedUser is sent we don't send the email, just create the link
) {
  if (!threadId.endsWith("_public")) {
    const dbUser = await getUserDbData(user, userEmail);
    const tier = dbUser?.usertype;
    if (tier === "freeTier" || tier === "tier1") {
      //Tier1 - has the private threads only for himself
      throw new Error("You don't have permissions to share private threads",{
        cause: { code: "NO_PRIVATE_SHARE", message: "You don't have permissions to share private threads" },
      });
    }
  }
  let _email: string | undefined;
  let _invitedUser: string | undefined;
  if (invitedUser) {
    console.log("Trying to get the email of the invitedUser");
    //we know the user id (got it from the lookup) of the user we already sent the link to
    _email = await getEmailFromUserDataTable(invitedUser);
    _invitedUser = invitedUser;
  } else if (email) {
    _invitedUser = await getCognitoUserNameFromEmail(email);
    _email = email;
  }
  const displayName = (await getDisplayNameFromUserId(user)) ?? user;
  console.log(`Display name of the sender ${displayName}`);
  const retUserId = await insertInvite(user, url, threadId, _invitedUser);
  if (_email) {
    try {
      await sendInviteToThread(
        _email,
        url,
        messageFromInviter ?? "",
        displayName,
      );
    } catch (err: any) {
      throw new Error(err.message, {
        cause: { code: "EMAIL", message: "Couldn't send email" },
      });
    }
  }
  return retUserId;
}

export async function insertInvite(
  user: string,
  url: string,
  threadId: string,
  _invitedUser?: string, // in case this is empty we need a temporary user id
): Promise<string> {
  // This function is not sending the email
  // It is not creating the link either.
  // From the application user can choose that either:
  // 1. Send the invite to a user already invited before (that accepted the invitation) - the invitation will go over email
  // 2. Send the invite to a user via email
  // 3. Copy the invitation link, and use some other form of communication to send the link. In this case nothing will be don
  // on the server side, user will copy the link from the extension or the website
  // for example https://tagthissite.com/invite/${threadId}/${tempuserid} (the last part is thread id)
  // once the user clicks on the link, the website will ask him to login or register, and then the
  // invite will be inserted in the database
  // in case 3 we will create the temporary user id and insert to thread access table
  console.log(
    `Inserting invite for user=${user}, invitedUser=${_invitedUser}, threadId=${threadId}`,
  );
  const hasAccessToAThread = await hasAccessToThread(user, threadId);
  if (!hasAccessToAThread) {
    throw Error("You don't have access to this conversation",{
      cause: { code: "NO_ACCESS", message: "You don't have access to this conversation" },
    });
  }
  const owner = await isOwner(user, threadId);
  if (!threadId.endsWith("_public") && !owner) {
    //TODO maybe permit inviting?
    throw Error("You are not the owner of the thread",{
      cause: { code: "NO_OWNER", message: "Only owner can share private conversation" },
    });
  }
  const threadInfo = await getThreadInfoRecord(threadId);
  if (!threadInfo) {
    throw new Error(`No thread with id ${threadId}`);
  }
  const invitedUser = _invitedUser ?? `temp_${randomUUID()}`;
  console.log(`Insert invite for the invited user ${invitedUser}`);
  const threadDisplayDataWithAccept: ThreadInfoDisplayWithAccept = {
    actionDate: new Date().getTime(),
    isOwner: owner,
    pageTitle: threadInfo.pageTitle,
    threadName: threadInfo.threadName,
    thumbnailKey: md5(threadInfo.siteurl),
    threadId: threadInfo.threadId,
    inviter: user, //currently no info who is the inviter
    invitedUser, //we don't need to store both, once it is used we don't need the record
    accepted: false,
    declined: false,
  };
  const pk = `I_${invitedUser}`;
  const sk = `T_${threadId}`;
  const putCommandInput: PutCommandInput = {
    TableName: threadTable,
    Item: { pk, sk, ...threadDisplayDataWithAccept },
  };

  await ddbDocClient.send(new PutCommand(putCommandInput));
  console.log("Put command invite user finished");
  // For private threads we don't want anyone that doesn't have access look at the date
  // Therefore, when we invite someone WITHOUT the real user id
  // we will create the temporary user id, and that temporary user id will be a part of the link
  // after some time the temporary user id will expire, and will be removed from the thread access table
  //await addUserToAThread(invitedUser, threadId);
  return invitedUser;
}

export async function acceptOrRejectInvite(
  user: string,
  invitedUser: string, //if we didn't know the user id (or it didn't exist at the time of the sending), this will be a temporary user id
  threadId: string,
  accept: boolean,
) {
  const pk = invitedUser ? `I_${invitedUser}` : `I_${user}`;
  const sk = `T_${threadId}`;
  const updateCommandInput: UpdateCommandInput = {
    Key: { pk, sk },
    TableName: threadTable,
    UpdateExpression:
      "SET accepted=:accept, declined=:declined, acceptUser=:acceptUser",
    ExpressionAttributeValues: {
      ":accept": accept,
      ":acceptUser": user,
      ":declined": !accept,
      ":pk": pk,
      ":sk": sk,
    },
    ReturnValues: "ALL_NEW",
    ConditionExpression: "pk=:pk and sk=:sk", //so if the user wasn't invited this will fail
  };
  const rez = await ddbDocClient.send(new UpdateCommand(updateCommandInput));
  const inviter = rez.Attributes?.inviter as string;

  if (accept) {
    console.log(`Accepted, inviter=${inviter}, user=${user}`);
    await addUserToAThread(user, threadId);
    if (inviter) {
      const displayName = await getDisplayNameFromUserId(user);
      const pk = `C_${inviter}`;
      const sk = user;
      const record: Record<string, any> = {
        displayName,
        actionDate: new Date().getTime(),
      };
      const putCommandInput: PutCommandInput = {
        TableName: threadTable,
        Item: { pk, sk, ...record },
        ConditionExpression: "attribute_not_exists(pk)",
      };
      try {
        await ddbDocClient.send(new PutCommand(putCommandInput));
      } catch (error: any) {
        if (error.name === "ConditionalCheckFailedException") {
          console.log("Condition check failed: contact already exists.");
        } else {
          throw error;
        }
      }
    }
  }
}

export async function getAllInvites(
  user: string,
): Promise<ThreadInfoDisplayWithAccept[]> {
  //find all the threads user has been invited to
  //The temporary user can also be passed (in case we send the invite link manually)
  const result = await ddbDocClient.send(
    new QueryCommand({
      TableName: threadTable,
      IndexName: "ThreadSorted",
      KeyConditionExpression: "#pk = :pk",
      FilterExpression: "#accepted=:accepted and #declined=:declined",
      ExpressionAttributeValues: {
        ":pk": `I_${user}`,
        ":accepted": false,
        ":declined": false,
      },
      ExpressionAttributeNames: {
        "#pk": "pk",
        "#accepted": "accepted",
        "#declined": "declined",
      },
      ScanIndexForward: false,
    }),
  );
  if (!result?.Items || result.Items?.length === 0) {
    return [];
  }
  return await Promise.all(
    result.Items.map(async (r) => {
      const invitedUserDisplayName = await getDisplayNameFromUserId(
        r.invitedUser,
      );
      const inviterDisplayName = await getDisplayNameFromUserId(r.inviter);
      return {
        ...(r as ThreadInfoDisplayWithAccept),
        invitedUserDisplayName,
        inviterDisplayName,
        thumbnailKey: `thumbnails/${r.thumbnailKey}.jpg`,
      };
    }),
  );
}

export async function getInvitedUsers(
  user: string,
): Promise<ThreadInfoDisplayWithAccept[]> {
  //this is for the inviter to see the status of his invites
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: threadTable,
    IndexName: "Inviters",
    KeyConditionExpression: "#inviter = :inviter",
    ExpressionAttributeValues: { ":inviter": user },
    ExpressionAttributeNames: { "#inviter": "inviter" },
    ScanIndexForward: false, //the newest itmes come first
  });
  const result = await ddbDocClient.send(queryCommand);
  if (!result?.Items) {
    return [];
  }
  return await Promise.all(
    result.Items.map(async (r) => {
      const invitedUserDisplayName = await getDisplayNameFromUserId(
        r.invitedUser,
      );
      const inviterDisplayName = await getDisplayNameFromUserId(r.inviter);
      return {
        ...(r as ThreadInfoDisplayWithAccept),
        invitedUserDisplayName,
        inviterDisplayName,
        thumbnailKey: `thumbnails/${r.thumbnailKey}.jpg`,
      };
    }),
  );
}

export async function getUserContacts(user: string): Promise<Contact[]> {
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: threadTable,
    KeyConditionExpression: "pk = :pk",
    ExpressionAttributeValues: { ":pk": `C_${user}` },
  });
  const result = await ddbDocClient.send(queryCommand);
  if (!result?.Items) {
    return [];
  }
  return await Promise.all(
    result.Items.map(async (r) => {
      return {
        user: r.sk,
        displayName: r.displayName,
        connectedOn: r.actionDate,
      };
    }),
  );
}
