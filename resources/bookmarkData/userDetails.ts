import {
  AttributeType,
  CognitoIdentityProviderClient,
  GetUserCommand, ListUsersCommand, ListUsersRequest,
} from "@aws-sdk/client-cognito-identity-provider";
import { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

const USER_POOL_ID=process.env.USER_POOL_ID;
const USER_POOL_NAME=process.env.USER_POOL_NAME;
const cognito = new CognitoIdentityProviderClient({ region: "us-east-1" });

export type UserDetails = {
  userid: string;
  email: string;
  displayname: string;
  phonenumber: string;
  sub: string;
};

export async function getUserDetails(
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
    if (ua.Name === "username") {
      userid = ua.Value ?? "";
    }
    if (ua.Name === "email") {
      userid = ua.Value ?? "";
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
  let userDetails = await getUserDetails(token);
  userDetails.userid = user;
  return userDetails;
}

export function getUserFromApiEvent(
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): string {
  return event.requestContext.authorizer.jwt.claims.username as string;
}

export async function getUserDetailsFromUserId(userId:string){
  //this is without the access token
  const    findUserByIdRequest:ListUsersRequest={
    UserPoolId:USER_POOL_ID,
    Filter:`username = "${userId}"`
  }
  const findByIdCommand=new ListUsersCommand(findUserByIdRequest);

  let listUsersCommandOutput = await cognito.send(findByIdCommand);
  if (!listUsersCommandOutput.Users){
    return undefined;
  }
  return listUsersCommandOutput.Users[0]?.Attributes;
}
