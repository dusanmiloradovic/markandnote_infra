import {
  GetCommand,
  GetCommandInput,
  GetCommandOutput,
  UpdateCommand,
  PutCommandInput,
  PutCommand,
  UpdateCommandInput,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  getUserDetailsFromApiEvent,
  getUserDetailsFromCognito,
} from "../userDetails";
import { ddbDocClient } from "../utils/dynamodb";
import { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

const USER_POOL_ID = process.env.USER_POOL_ID;
const USER_POOL_NAME = process.env.USER_POOL_NAME;

const TableName = process.env.USER_DATA_TABLE;

// TODO remove this when the lambda is finished, this is a reeminder
export async function checkIfUserInDb(
  event: APIGatewayProxyEventV2WithJWTAuthorizer
) {
  console.log(event);
  const userDetails = await getUserDetailsFromApiEvent(event);
  if (!userDetails) {
    throw new Error("Not a valid user");
  }
  console.log(userDetails);
  const getCommandInput: GetCommandInput = {
    TableName,
    Key: {
      user: userDetails.userid,
      email: userDetails.email,
    },
  };
  const getRez = await ddbDocClient.send(new GetCommand(getCommandInput));
  if (!getRez.Item) {
    console.log(
      `Adding the user ${userDetails.displayname} with ${userDetails.email} to the user table`
    );
    const putItemCommand: PutCommandInput = {
      TableName,
      Item: {
        user: userDetails.userid,
        email: userDetails.email,
        phone: userDetails.phonenumber,
        displayName: userDetails.displayname,
        createdOn: new Date().getTime(),
        lastLoginOn: new Date().getTime(),
        usertype: "freeTier",
        lastPayDate: null,
        nextPayDate: null,
        payedUserStatusExpiredOn: null,
        lastPayedUserStatus: "freeTier",
      },
    };
    await ddbDocClient.send(new PutCommand(putItemCommand));
    //TODO here check if the user with the same email was invited, and update the thread access tables
  } else {
    const updateItemCommand: UpdateCommandInput = {
      TableName,
      Key: {
        user: userDetails.userid,
        email: userDetails.email,
      },
      UpdateExpression: "SET lastLoginOn = :lastLoginOn",
      ExpressionAttributeValues: { ":lastLoginOn": new Date().getTime() },
    };
    await ddbDocClient.send(new UpdateCommand(updateItemCommand));
  }
}

export async function getAttributeFromUserDataTable(userId:string, attributeName:string){
  const res = await ddbDocClient.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: "#user=:user",
        ExpressionAttributeNames: { "#user": "user" },
        ExpressionAttributeValues: { ":user": userId },
      })
  );
  if (!res?.Items || res.Items!.length === 0) {
    return undefined;
  }
  return res.Items[0][attributeName];
}

export async function getEmailFromUserDataTable(userId: string) {
  return getAttributeFromUserDataTable(userId,"email");
}
