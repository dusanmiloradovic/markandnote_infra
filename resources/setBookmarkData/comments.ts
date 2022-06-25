import {
  S3Client,
  GetObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { Comment } from "./external-types";
import { getIgnoredUsers, getIgnoredComments } from "./ignore";

const s3 = new S3Client({ region: "us-east-1" });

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
  console.log(`get-comments with url=${url}, Bucket=${Bucket}`);
  let listCommand = new ListObjectsV2Command({
    Bucket,
    Prefix: url, //it has to be already urlencoded in the call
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
    const s3Object = await s3.send(getObjectCommand);
    let comment: Comment = JSON.parse(s3Object.Body);
    ret = [...ret, comment];
  }
  console.log("got the ids");
  console.log(ret);
  return getRelevantCommments(user, url, ret);
};
