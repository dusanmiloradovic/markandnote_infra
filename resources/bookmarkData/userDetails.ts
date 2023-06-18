import {
  AttributeType,
  CognitoIdentityProviderClient,
  GetUserCommand,
  ListUsersCommand,
  ListUsersRequest,
} from "@aws-sdk/client-cognito-identity-provider";
import { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

const USER_POOL_ID = process.env.USER_POOL_ID;
const USER_POOL_NAME = process.env.USER_POOL_NAME;
const cognito = new CognitoIdentityProviderClient({ region: "us-east-1" });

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
  const userOutput = await cognito.send(getUserCommand);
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
  const listUsersParams: ListUsersRequest = {
    UserPoolId: USER_POOL_ID,
    Filter: `email = "${email}"`,
  };
  const listUsers = await cognito.send(new ListUsersCommand(listUsersParams));
  if (!listUsers || !listUsers.Users || listUsers.Users.length === 0) {
    return undefined;
  }
  return listUsers.Users[0].Username ?? undefined;
}

export const WRONG_USER_RESPONSE = {
  body: JSON.stringify({
    message: "You can't update or delete the messages of other users",
  }),
  statusCode: 500,
};

export async function getUserDetailsFromApiEvent(
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<UserDetails | null> {
  const user = getUserFromApiEvent(event);
  let token: string = event.headers.authorization!;
  if (!token) {
    return null;
  }
  token=token.replace("Bearer ","");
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

export async function getDisplayNameFromUserId(userId: string){
  const attributes = await getUserDetailsFromUserId(userId);
  if (!attributes){
    return undefined;
  }
  let displayName=undefined;
  for  (const attribute of attributes){
    if (attribute.Name === "name" ){
      if (attribute.Value){
        return attribute.Value;
      }
    }
    if (attribute.Name === "email"){
      displayName=attribute.Value;
    }
  }
  return displayName;
}

export async function getEmailFromUserId(userId:string){
  const attributes = await getUserDetailsFromUserId(userId);
  if (!attributes){
    return undefined;
  }
  for  (const attribute of attributes){
    if (attribute.Name === "email"){
      return attribute.Value;
    }
  }
  return undefined;
}

