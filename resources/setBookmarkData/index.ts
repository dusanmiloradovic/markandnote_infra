import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import {
  APIGatewayProxyEventQueryStringParameters,
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
  Context,
} from "aws-lambda";
import { Comment } from "./external-types";
import {
  ignoreComment,
  ignoreUser,
  isWebsiteIgnored,
  ignoreWebsite,
} from "./ignore";
import { AWSJsonResponse } from "./types";
import { getComments } from "./comments";

const s3 = new S3Client({ region: "us-east-1" });

async function ignoreCommentUser(c: Comment) {
  //user is temporary here, until I figure out how to do it from cognito
  const user = "dummy@dummy.net";
  await ignoreUser(user, c.user);
}

async function ignoreCommentForUser(c: Comment) {
  const user = "dummy@dummy.net";
  await ignoreComment(user, c.url, c.uid);
}

async function setPendingComment(
  c: Comment,
  Bucket: string,
  Key: string
): Promise<AWSJsonResponse> {
  c.status = "posted";
  return await updateComment(c, Bucket, Key);
}

async function updateComment(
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

export const setHandler = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> => {
  console.log("event", event);
  const Bucket: string = process.env.BUCKET!;
  const body = event.body;
  const comment: Comment[] = JSON.parse(body!);

  if (comment.length == 0) {
    return {
      body: JSON.stringify({ message: "Empty input" }),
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
      rez = await setPendingComment(c, Bucket, Key);
    }
    if (c.status == "pendingUpdate") {
      c.status = "posted";
      rez = await updateComment(c, Bucket, Key);
    }
    if (c.status == "pendingDeletion") {
      c.status = "deleted";
      rez = await updateComment(c, Bucket, Key);
    }
    if (c.status == "pendingIgnore") {
      c.status = "posted"; //may be visible for others
      await ignoreCommentForUser(c);
      rez = await updateComment(c, Bucket, Key);
    }

    if (c.status == "pendingFlagUser") {
      c.status = "posted";
      await ignoreCommentUser(c);
      rez = await updateComment(c, Bucket, Key);
    }
    if (rez && rez!.statusCode == 500) {
      console.log(`Error when invocating for ${c.uid},${rez.body}`);
      return rez;
    }
  }

  return {
    body: JSON.stringify({ message: "Successful lambda invocation" }),
    statusCode: 200,
  };
};

export const getHandler = async (
  event: APIGatewayProxyEventV2,
  context: Context
): Promise<APIGatewayProxyResultV2> => {
  if (context.identity) {
    console.log(
      `Got the cognito identity id ${context.identity!.cognitoIdentityId}`
    );
  } else {
    console.log("No context identity");
    console.log(`Event: ${JSON.stringify(event, null, 2)}`);
    console.log(`Context: ${JSON.stringify(context, null, 2)}`);
  }
  const Bucket: string = process.env.BUCKET!;
  const user = "dummy@dummy.net";
  const qryParams: APIGatewayProxyEventQueryStringParameters =
    event.queryStringParameters!;
  const url = qryParams["url"];
  if (!url) {
    return {
      body: JSON.stringify({ message: "Empty input" }),
      statusCode: 500,
    };
  }
  const comments = await getComments(Bucket, url, user);
  return { body: JSON.stringify(comments), statusCode: 200 };
};

export const handleIsWebsiteIgnored = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> => {
  const user = "dummy@dummy.net";
  const qryParams: APIGatewayProxyEventQueryStringParameters =
    event.queryStringParameters!;
  const url = qryParams["url"];
  if (!url) {
    return {
      body: JSON.stringify({ message: "Empty input" }),
      statusCode: 500,
    };
  }
  const res = await isWebsiteIgnored(user, url);
  return { body: JSON.stringify(res), statusCode: 200 };
};

export const handleIgnoreWebsite = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> => {
  const user = "dummy@dummy.net";
  const qryParams: APIGatewayProxyEventQueryStringParameters =
    event.queryStringParameters!;
  const url = qryParams["url"];
  if (!url) {
    return {
      body: JSON.stringify({ message: "Empty input" }),
      statusCode: 500,
    };
  }
  await ignoreWebsite(user, url);
  return { body: JSON.stringify("ok"), statusCode: 200 };
};
