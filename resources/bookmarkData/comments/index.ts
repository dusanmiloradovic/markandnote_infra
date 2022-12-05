import {
  GetObjectCommand,
  GetObjectCommandOutput,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Comment } from "../external-types";
import {
  getIgnoredComments,
  getIgnoredUsers,
  ignoreComment,
  ignoreUser,
} from "../ignore";
import { AWSJsonResponse } from "../types";
import {hasAccessToThread} from "./threadInfo";

const s3 = new S3Client({ region: "us-east-1" });

function getStringFromResponse(
  response: GetObjectCommandOutput
): Promise<string> {
  return new Promise(async (resolve, reject) => {
    try {
      let responseDataChunks: any[] = [];
      response.Body.once("error", (err: any): void => reject(err));
      response.Body.on("data", (chunk: any) => responseDataChunks.push(chunk));
      response.Body.once("end", () => resolve(responseDataChunks.join("")));
    } catch (err) {
      return reject(err);
    }
  });
}

async function getRelevantCommments(
  user: string,
  threadId: string,
  comments: Comment[]
): Promise<Comment[]> {

  let ret: Comment[] = [];

  const ignoredUsers = await getIgnoredUsers(user);
  const ignoredComments = await getIgnoredComments(user, threadId);
  for (let c of comments) {
    if (ignoredUsers.indexOf(c.user) != -1) {
      continue;
    }
    if (ignoredComments.indexOf(c.uid) != -1) {
      continue;
    }
    ret = [...ret, c];
  }
  return ret;
}

export const getComments = async (
  Bucket: string,
  threadId: string,
  user: string
): Promise<Comment[]> => {
  if (! await hasAccessToThread(user,threadId)){
    throw new Error("Access denied");
  }
  let ret: Comment[] = [];
  let listCommand = new ListObjectsV2Command({
    Bucket,
    Prefix: threadId,
  });
  const s3Objects = await s3.send(listCommand);
  if (!s3Objects.Contents) {
    console.error(`No objects returned for prefix ${threadId}`);
    return ret;
  }
  let keys: string[] = [];
  s3Objects.Contents.forEach((c) => {
    if (c.Key) {
      keys = [...keys, c.Key];
    }
  });

  for (let Key of keys) {
    const getObjectCommand = new GetObjectCommand({
      Key,
      Bucket,
    });
    const s3Object: GetObjectCommandOutput = await s3.send(getObjectCommand);
    let commentString = await getStringFromResponse(s3Object);
    let comment: Comment = JSON.parse(commentString);
    ret = [...ret, comment];
  }

  return getRelevantCommments(user, threadId, ret);
};

export async function updateComment(
  c: Comment,
  Bucket: string,
  Key: string
): Promise<AWSJsonResponse> {
  const uploadParams = {
    Bucket,
    Key,
    Body: JSON.stringify(c),
  };
  let command = new PutObjectCommand(uploadParams);
  try {
    await s3.send(command);
    return { body: JSON.stringify({ message: "ok" }), statusCode: 200 };
  } catch (e) {
    return { body: JSON.stringify({ error: e }), statusCode: 500 };
  }
}

export async function ignoreCommentUser(user: string, c: Comment) {
  //user is temporary here, until I figure out how to do it from cognito
  await ignoreUser(user, c.user);
}

export async function ignoreCommentForUser(user: string, c: Comment) {
  await ignoreComment(user, c.threadId, c.uid);
}

export async function setPendingComment(
  c: Comment,
  Bucket: string,
  Key: string
): Promise<AWSJsonResponse> {
  c.status = "posted";
  return await updateComment(c, Bucket, Key);
}

