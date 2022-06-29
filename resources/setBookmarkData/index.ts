import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import {
  APIGatewayProxyEventQueryStringParameters,
  APIGatewayProxyResultV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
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
import {
  CognitoIdentityProvider,
  CognitoIdentityProviderClient,
  GetUserCommand,
  GetUserCommandOutput,
  AttributeType,
} from "@aws-sdk/client-cognito-identity-provider";

const s3 = new S3Client({ region: "us-east-1" });

type UserDetails = {
  userid: string;
  email: string;
  displayname: string;
  phonenumber: string;
};

async function getUserDetails(accessToken: string): Promise<UserDetails> {
  const cognito = new CognitoIdentityProviderClient({ region: "us-east-1" });
  const getUserCommand = new GetUserCommand({ AccessToken: accessToken });
  const userOutput = await cognito.send(getUserCommand);
  const userAttributes: AttributeType[] = userOutput.UserAttributes!;
  let userid = userOutput.Username ?? "",
    email = "",
    displayname = "",
    phonenumber = "";
  console.log(`Cognito username=${userid}`);
  for (let ua of userAttributes) {
    console.log(`UA: ${ua.Name} = ${ua.Value}`);
    if (ua.Name == "username") {
      userid = ua.Value ?? "";
    }
    if (ua.Name == "email") {
      userid = ua.Value ?? "";
    }
    if ((ua.Name = "name")) {
      displayname = ua.Value ?? "";
    }
    if (ua.Name == "phone_number") {
      phonenumber = ua.Value ?? "";
    }
    if (!displayname) {
      displayname = email;
    }
  }
  return { userid, email, displayname, phonenumber };
}

async function ignoreCommentUser(user: string, c: Comment) {
  //user is temporary here, until I figure out how to do it from cognito
  await ignoreUser(user, c.user);
}

async function ignoreCommentForUser(user: string, c: Comment) {
  await ignoreComment(user, c.url, c.uid);
}

async function setPendingComment(
  user: string,
  c: Comment,
  Bucket: string,
  Key: string
): Promise<AWSJsonResponse> {
  c.status = "posted";
  return await updateComment(user, c, Bucket, Key);
}

async function updateComment(
  user: string,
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
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
  console.log("event", event);
  const Bucket: string = process.env.BUCKET!;
  const body = event.body;
  const comment: Comment[] = JSON.parse(body!);
  const user = getUserFromApiEvent(event);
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
      rez = await setPendingComment(user, c, Bucket, Key);
    }
    if (c.status == "pendingUpdate") {
      c.status = "posted";
      rez = await updateComment(user, c, Bucket, Key);
    }
    if (c.status == "pendingDeletion") {
      c.status = "deleted";
      rez = await updateComment(user, c, Bucket, Key);
    }
    if (c.status == "pendingIgnore") {
      c.status = "posted"; //may be visible for others
      await ignoreCommentForUser(user, c);
      rez = await updateComment(user, c, Bucket, Key);
    }

    if (c.status == "pendingFlagUser") {
      c.status = "posted";
      await ignoreCommentUser(user, c);
      rez = await updateComment(user, c, Bucket, Key);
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
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context
): Promise<APIGatewayProxyResultV2> => {
  const user = getUserFromApiEvent(event);
  let token: string = event.headers.authorization!;
  if (!token) {
    return {
      body: JSON.stringify({ message: "missingToken", statusCode: 401 }),
    };
  }
  token = token.replace("Bearer ", "");
  const userDetails = await getUserDetails(token);
  if (context.identity) {
    console.log(
      `Got the cognito identity id ${context.identity!.cognitoIdentityId}`
    );
  } else {
    console.log("No context identity");
    console.log("Username:");
    console.log(user);
    //console.log(`Event: ${JSON.stringify(event, null, 2)}`);
    //    console.log(`Context: ${JSON.stringify(context, null, 2)}`);
  }
  const Bucket: string = process.env.BUCKET!;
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
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
  const user = getUserFromApiEvent(event);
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
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
  const user = getUserFromApiEvent(event);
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

function getUserFromApiEvent(
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): string {
  return event.requestContext.authorizer.jwt.claims.username as string;
}
