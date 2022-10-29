import {GetObjectCommand, GetObjectCommandOutput, ListObjectsV2Command, S3Client,} from "@aws-sdk/client-s3";
import {Comment} from "./external-types";
import {getIgnoredComments, getIgnoredUsers, ignoreComment, ignoreUser} from "./ignore";
import {AWSJsonResponse} from "./types";
import {PutObjectCommand} from "@aws-sdk/client-s3/dist-types/index";
import {
  APIGatewayProxyEventQueryStringParameters,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyResultV2
} from "aws-lambda";
import {getUserDetailsFromApiEvent, getUserFromApiEvent, WRONG_USER_RESPONSE} from "./userDetails";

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
    return {body: JSON.stringify({message: "ok"}), statusCode: 200};
  } catch (e) {
    return {body: JSON.stringify({error: e}), statusCode: 500};
  }
}

export async function ignoreCommentUser(user: string, c: Comment) {
  //user is temporary here, until I figure out how to do it from cognito
  await ignoreUser(user, c.user);
}

export async function ignoreCommentForUser(user: string, c: Comment) {
  await ignoreComment(user, c.url, c.uid);
}

export async function setPendingComment(
  c: Comment,
  Bucket: string,
  Key: string
): Promise<AWSJsonResponse> {
  c.status = "posted";
  return await updateComment(c, Bucket, Key);
}

export const getCommentsHandler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
  const user = getUserFromApiEvent(event);
  const Bucket: string = process.env.BUCKET!;
  const qryParams: APIGatewayProxyEventQueryStringParameters =
    event.queryStringParameters!;
  const url = qryParams["url"];
  if (!url) {
    return {
      body: JSON.stringify({message: "Empty input"}),
      statusCode: 500,
    };
  }
  const comments = await getComments(Bucket, url, user);
  return {body: JSON.stringify(comments), statusCode: 200};
};
export const setCommentsHandler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
  console.log("event", event);
  const Bucket: string = process.env.BUCKET!;
  const body = event.body;
  const comment: Comment[] = JSON.parse(body!);
  const user = getUserFromApiEvent(event);
  const userDetails = await getUserDetailsFromApiEvent(event);
  if (comment.length == 0 || !userDetails) {
    return {
      body: JSON.stringify({message: "Empty input"}),
      statusCode: 500,
    };
  }
  for (let c of comment) {
    let Key =
      encodeURIComponent(c.url) +
      "/" +
      c.highligthedRange.start +
      "_" +
      c.highligthedRange.end +
      "/" +
      c.user +
      "/" +
      c.uid;

    let rez: AWSJsonResponse | null = null;
    if (c.status == "pendingPost") {
      //for new post we have to get the info from the current user
      c.user = user;
      c.displayname = userDetails!.displayname;
      Key =
        encodeURIComponent(c.url) +
        "/" +
        c.highligthedRange.start +
        "_" +
        c.highligthedRange.end +
        "/" +
        c.user +
        "/" +
        c.uid;
      rez = await setPendingComment(c, Bucket, Key);
    }
    if (c.status == "pendingUpdate") {
      c.status = "posted";
      if (user != c.user) {
        return WRONG_USER_RESPONSE;
      }
      rez = await updateComment(c, Bucket, Key);
    }
    if (c.status == "pendingDeletion") {
      if (user != c.user) {
        return WRONG_USER_RESPONSE;
      }
      c.status = "deleted";
      rez = await updateComment(c, Bucket, Key);
    }
    if (c.status == "pendingIgnore") {
      c.status = "posted"; //may be visible for others
      await ignoreCommentForUser(user, c);
      rez = await updateComment(c, Bucket, Key);
    }

    if (c.status == "pendingFlagUser") {
      c.status = "posted";
      await ignoreCommentUser(user, c);
      rez = await updateComment(c, Bucket, Key);
    }
    if (rez && rez!.statusCode == 500) {
      console.log(`Error when invocating for ${c.uid},${rez.body}`);
      return rez;
    }
  }

  return {
    body: JSON.stringify({message: "Successful lambda invocation"}),
    statusCode: 200,
  };
};
