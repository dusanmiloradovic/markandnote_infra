import {getCognitoUserNameFromEmail, getDisplayNameFromUserId} from "../userDetails";
import {
  addTemporaryUserToAThread,
  addUserToAThread,
} from "../comments/threadInfo";
import {sendInviteToThread} from "../utils/ses";

export async function inviteToAThread(
  user: string,
  email: string,
  url: string,
  threadId: string,
  messageFromInviter:string,
) {
  // TODO this has to check the existence of the users in cognito. If the user exists, it should just
  // call addUserToAThread function, and send an email to the user
  // if not, it should create pre-signed url or something like that to onboard the user and guide him to create an account
  //once he creates an account, it shows him the invite page in the web application, and when he clicks on it, it actually goes there
  // there should be a list of contacts for every user, which will be presented on the front end as a choice for a user

  const displayName=await getDisplayNameFromUserId(user) ?? user;
  const existingUserName = await getCognitoUserNameFromEmail(email);
  if (!existingUserName) {
    console.log(`No existing users for the email address ${email}`);
    await addTemporaryUserToAThread(email, url, threadId);
  } else {
    console.log(`User ${existingUserName} exists for the email ${email}`);
    await addUserToAThread(existingUserName, url, threadId);
  }
  await sendInviteToThread(email,url,messageFromInviter,displayName);
  return existingUserName ?? "usernotfound";
}
