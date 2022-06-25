import {
  S3Client,
  GetObjectCommand,
  ListObjectsV2Command,
  GetObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { Comment } from "./external-types";
import { getIgnoredUsers, getIgnoredComments } from "./ignore";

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
  url: string,
  comments: Comment[]
): Promise<Comment[]> {
  let ret: Comment[] = [];

  const ignoredUsers = await getIgnoredUsers(user);
  const ignoredComments = await getIgnoredComments(user, url);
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
  url: string,
  user: string
): Promise<Comment[]> => {
  let ret: Comment[] = [];
  let listCommand = new ListObjectsV2Command({
    Bucket,
    Prefix: encodeURIComponent(url),
  });
  const s3Objects = await s3.send(listCommand);
  if (!s3Objects.Contents) {
    console.error(`No objects returned for prefix ${url}`);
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

  return getRelevantCommments(user, url, ret);
};
