import {
  GetCommand,
  GetCommandInput,
  PutCommand,
  PutCommandInput,
  QueryCommand,
  UpdateCommand,
  UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {getEmailFromUserId, getUserDetailsFromApiEvent} from "../userDetails";
import {ddbDocClient} from "../utils/dynamodb";
import {APIGatewayProxyEventV2WithJWTAuthorizer} from "aws-lambda";
import {DbUser} from "./types";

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
    const Item: DbUser = {
      user: userDetails.userid,
      email: userDetails.email,
      phone: userDetails.phonenumber,
      displayName: userDetails.displayname,
      createdOn: new Date().getTime(),
      lastLoginOn: new Date().getTime(),
      usertype: "freeTier",
    }
    const putItemCommand: PutCommandInput = {
      TableName,
      Item,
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

export async function getAttributeFromUserDataTable(
  userId: string,
  attributeName: string
) {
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
  return getAttributeFromUserDataTable(userId, "email");
}

// This function should not be in the API gateway, it should be only  accessible by admins and by the integration with the payment processor

export interface AssignTierEvent {
  userId: string;
  tier: string;
  validUntil: string;
}

//This is the temporary event for the testing. Most probably, this will be driven by EventBridge, make sure the event is compatible with the event bridge event
export async function assignTier({
  userId,
  tier,
  validUntil,
}: AssignTierEvent) {
  const email = await getEmailFromUserId(userId);
  const _validUntil = new Date(validUntil);
  if (!email) {
    console.error(`For the user ${userId} there was no email in Cognito`);
    return;
  }
  const updateItemCommand: UpdateCommandInput = {
    TableName,
    Key: {
      user: userId,
      email,
    },
    UpdateExpression: "SET tier=:tier, tierExpiresOn = :tierExpiresOn",
    ExpressionAttributeValues: {
      ":tierExpiresOn": _validUntil.getTime(),
      ":tier": tier,
    },
  };
  await ddbDocClient.send(new UpdateCommand(updateItemCommand));
}

async function getDbUser(userId: string, email:string) : Promise<DbUser|undefined>{
  const getCommandInput: GetCommandInput = {
    TableName,
    Key: {
      user: userId,
      email,
    },
  };
  const getRez = await ddbDocClient.send(new GetCommand(getCommandInput));
  if (!getRez.Item) {
    return undefined;
  }
  return getRez.Item as DbUser;
}

export async function getTier(userId: string, email: string) {

  const dbUser = await getDbUser(userId, email);
  if (!dbUser){
    return undefined;
  }
  const tier: string = dbUser.usertype;
  if (tier === "freeTier") {
    return tier;
  }
  if (!dbUser.tierExpiresOn){
    return tier; // this is special case, user granted the access without payment
  }
  const tierExpiresOn = new Date(dbUser.tierExpiresOn);
  if (tierExpiresOn < new Date()) {
    await assignTier({ userId, tier: "freeTier", validUntil: "2100-01-01" });
    return "freeTier";
  }
  return tier;
}

export async function assignStripeId(
  userId: string,
  email: string,
  stripeId: string
) {
  const updateCommand = new UpdateCommand({
    TableName,
    Key: {
      user: userId,
      email,
    },
    UpdateExpression: "SET #subscriptionInfo.#stripeId = :stripeId",
    ExpressionAttributeValues: { ":stripeId": stripeId },
    ExpressionAttributeNames: {
      "#subscriptionInfo": "subscriptionInfo",
      "#stripeId": "stripeId",
    },
  });
  await ddbDocClient.send(updateCommand);
}

export async function getStripeId(userId:string, email:string){
  const dbUser = await getDbUser(userId, email);
 return dbUser?.subscriptionInfo?.stripeId;
}
