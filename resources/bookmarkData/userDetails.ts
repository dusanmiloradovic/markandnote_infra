import {
  AttributeType,
  ChangePasswordCommand,
  CognitoIdentityProviderClient,
  GetUserCommand,
  GetUserCommandOutput,
  ListUsersCommand,
  ListUsersRequest,
} from "@aws-sdk/client-cognito-identity-provider";
import { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddbDocClient } from "./utils/dynamodb";
import {getAttributeFromUserDataTable} from "../userCheck";

const USER_POOL_ID = process.env.USER_POOL_ID;
const USER_POOL_NAME = process.env.USER_POOL_NAME;
const cognito = new CognitoIdentityProviderClient({ region: "us-east-1" });

const userDataTable = process.env.USER_DATA_TABLE;

const userByEmailMap: Record<string, string> = {};
const displayNameById: Record<string, string> = {};
const emailByUserId: Record<string, string> = {};

export type UserDetails = {
  userid: string;
  email: string;
  displayname: string;
  phonenumber: string;
  sub: string;
};

export async function getUserDetailsFromCognito(
  accessToken: string
): Promise<UserDetails> {
  const getUserCommand = new GetUserCommand({ AccessToken: accessToken });
  const userOutput: GetUserCommandOutput = await cognito.send(getUserCommand);
  const userAttributes: AttributeType[] = userOutput.UserAttributes!;

  let userid = userOutput.Username ?? "",
    email = "",
    displayname = "",
    phonenumber = "",
    sub = "";

  console.log(`Cognito username=${userid}`);
  for (let ua of userAttributes) {
    console.log(`UA: ${ua.Name} = ${ua.Value}`);
    if (ua.Name === "username" && userid === "") {
      userid = ua.Value ?? "";
    }
    if (ua.Name === "email") {
      email = ua.Value ?? "";
    }
    if (ua.Name === "name") {
      displayname = ua.Value ?? "";
    }
    if (ua.Name === "phone_number") {
      phonenumber = ua.Value ?? "";
    }
    if (ua.Name == "sub") {
      sub = ua.Value ?? "";
    }
    if (!displayname) {
      displayname = email;
    }
  }
  return { userid, email, displayname, phonenumber, sub };
}

export async function getCognitoUserNameFromEmail(
  email: string
): Promise<string | undefined> {
  // Congito API calls are expensive, use DynamoDB and local variables instead whenever possible
  if (userByEmailMap[email]) {
    return userByEmailMap[email];
  }
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: userDataTable,
    IndexName: "UserEmail",
    KeyConditionExpression: "#email = :email",
    ExpressionAttributeNames: { "#email": "email" },
    ExpressionAttributeValues: { ":email": email },
  });
  const result = await ddbDocClient.send(queryCommand);
  if (!result?.Items) {
    return undefined;
  }
  const userId = result.Items[0]["user"];
  userByEmailMap[email] = userId;
  return userId;
}

export const WRONG_USER_RESPONSE = {
  body: JSON.stringify({
    message: "You can't update or delete the messages of other users",
  }),
  statusCode: 500,
};

function getAccessToken(event:APIGatewayProxyEventV2WithJWTAuthorizer){
  let token: string = event.headers.authorization!;
  if (!token) {
    return null;
  }
  token = token.replace("Bearer ", "");
  return token;
}

export async function getUserDetailsFromApiEvent(
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<UserDetails | null> {
  const user = getUserFromApiEvent(event);
  let token = getAccessToken(event);
  if (!token){
    return null;
  }
  let userDetails = await getUserDetailsFromCognito(token);
  userDetails.userid = user;
  return userDetails;
}



export function getUserFromApiEvent(
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): string {
  return event.requestContext.authorizer.jwt.claims.username as string;
}

export async function getUserDetailsFromUserId(userId: string) {
  //this is without the access token
  const findUserByIdRequest: ListUsersRequest = {
    UserPoolId: USER_POOL_ID,
    Filter: `username = "${userId}"`,
  };
  const findByIdCommand = new ListUsersCommand(findUserByIdRequest);

  let listUsersCommandOutput = await cognito.send(findByIdCommand);
  if (!listUsersCommandOutput.Users) {
    return undefined;
  }
  return listUsersCommandOutput.Users[0]?.Attributes;
}

export async function getDisplayNameFromUserId(userId: string) {
  //better use DynamoDb than Cognito
  if (displayNameById[userId]) {
    return displayNameById[userId];
  }
  const displayName =  await getAttributeFromUserDataTable(userId,"displayName");
  displayNameById[userId] = displayName;
  return displayName;
}

export async function getEmailFromUserId(userId: string) {
  if (emailByUserId[userId]) {
    return emailByUserId[userId];
  }
  const email =  await getAttributeFromUserDataTable(userId,"email");
  emailByUserId[userId] = email;
  return email;
}


export async function changeExistingUserPassword(event: APIGatewayProxyEventV2WithJWTAuthorizer){
  const token = getAccessToken(event);
  if (!token){
    throw new Error("Invalid session");
  }
  const body = event.body;
  const {oldPassword, newPassword}: { oldPassword:string, newPassword:string } = JSON.parse(body!);
  const command = new ChangePasswordCommand({
    AccessToken: token,
    PreviousPassword: oldPassword,
    ProposedPassword: newPassword,
  });
    await cognito.send(command);
}
