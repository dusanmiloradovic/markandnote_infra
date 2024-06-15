import {
  GetCommand,
  GetCommandOutput,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import { ddbDocClient } from "./utils/dynamodb";

const ignoreUsersTable = process.env.IGNORE_USERS_TABLE;
const ignoreCommentsTable = process.env.IGNORE_COMMENTS_TABLE;
const ignoredWebsites = process.env.IGNORED_WEBSITES;

export const ignoreUser = async (
  user: string,
  ignoredUser: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreUsersTable,
      Key: {
        user,
      },
    })
  );
  let ignoredUsers: string[] = [];
  if (!data.Item) {
    ignoredUsers.push(ignoredUser);
  } else {
    ignoredUsers = data.Item.ignoredUsers;
    if (ignoredUsers.indexOf(ignoredUser) == -1) {
      ignoredUsers = [...ignoredUsers, ignoredUser];
    }
  }

  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoreUsersTable,
      Item: {
        user,
        ignoredUsers,
      },
    })
  );
};

//Ignore web site is not relevant anymore, its here just in case
export const ignoreWebsite = async (
  user: string,
  website: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoredWebsites,
      Key: {
        user,
      },
    })
  );
  let ignored: string[] = [];
  if (!data.Item) {
    ignored.push(website);
  } else {
    ignored = data.Item.ignored;
    if (ignored.indexOf(website) == -1) {
      ignored = [...ignored, website];
    }
  }

  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoredWebsites,
      Item: {
        user,
        ignored,
      },
    })
  );
};

export const revertIgnoreUser = async (
  user: string,
  ignoredUser: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreUsersTable,
      Key: {
        user,
      },
    })
  );

  if (!data.Item) return;
  let ignoredUsers: string[] = data.Item.ignoredUsers;
  ignoredUsers = ignoredUsers.filter((u) => u != ignoredUser);
  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoreUsersTable,
      Item: {
        user,
        ignoredUsers,
      },
    })
  );
};

//TODO for ignored useres and ignored comments add the timestamp,so the user can sort (or better get the latest changes first)

export const ignoreComment = async (
  user: string,
  threadId: string,
  commentId: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreCommentsTable,
      Key: {
        user,
        threadId,
      },
    })
  );
  let ignoredComments: string[] = data.Item ? data.Item.ignoredComments : [];
  if (ignoredComments.indexOf(commentId) != -1) {
    return;
  }
  ignoredComments = [...ignoredComments, commentId];
  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoreCommentsTable,
      Item: {
        user,
        threadId,
        ignoredComments,
      },
    })
  );
};

export const getIgnoredComments = async (
  user: string,
  threadId: string
): Promise<string[]> => {
  //TODO this is happeining on every comment read, instead we should put additional attribute
  //in the comment itself(ignored), and then if its set we may read  this, or just
  //s3 write is strongly consistent, so we may just write a function that updates one attribute in s3
  // or the update of bucket operation goes to the sqs ordered queue
  const data = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreCommentsTable,
      Key: { user, threadId },
    })
  );
  if (!data.Item) {
    return [];
  }
  return data.Item.ignoredComments;
};

export const getIgnoredUsers = async (user: string): Promise<string[]> => {
  // TODO this is happening on every comment read, better to move this to front
  const data = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreUsersTable,
      Key: { user },
    })
  );
  if (!data.Item) {
    return [];
  }
  return data.Item.ignoredUsers;
};

export const isWebsiteIgnored = async (
  user: string,
  website: string
): Promise<boolean> => {
  const data = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoredWebsites,
      Key: { user },
    })
  );
  if (!data.Item) {
    return false;
  }
  const ignored: string[] = data.Item.ignored;
  return ignored.indexOf(website) != -1;
};
