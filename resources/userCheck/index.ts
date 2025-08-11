import {
  GetCommand,
  GetCommandInput,
  PutCommand,
  PutCommandInput,
  QueryCommand,
  QueryCommandInput,
  UpdateCommand,
  UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { getUserDetailsFromApiEvent } from "../bookmarkData/userDetails";
import { ddbDocClient } from "../bookmarkData/utils/dynamodb";
import { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { DbUser } from "./types";
import { sendWelcomeEmail } from "../bookmarkData/utils/ses";

const TableName = process.env.USER_DATA_TABLE;

function getPromotion(user: DbUser): DbUser {
  // every newly created user will get 30 days of the tier2 trial
  // this will go to the separate service later, this is the simplest version
  let d = new Date();
  const promotionEndDateStr = process.env.PROMOTION_FINISHES_ON;
  let promotionDays = 30;
  if (promotionEndDateStr){
    const promotionEndDate = new Date(promotionEndDateStr);
    if (promotionEndDate > d){
      promotionDays = 7000; //forever licenses
    }
  }
  d.setDate(d.getDate() + promotionDays);
  return {
    ...user,
    usertype: "tier2",
    tierExpiresOn: d.getTime(),
  };
}

export async function checkIfUserInDb(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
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
      `Adding the user ${userDetails.displayname} with ${userDetails.email} to the user table`,
    );
    let Item: DbUser = {
      user: userDetails.userid,
      email: userDetails.email,
      phone: userDetails.phonenumber,
      displayName: userDetails.displayname,
      createdOn: new Date().getTime(),
      lastLoginOn: new Date().getTime(),
      usertype: "freeTier",
    };
    Item = getPromotion(Item);
    const putItemCommand: PutCommandInput = {
      TableName,
      Item,
    };
    await ddbDocClient.send(new PutCommand(putItemCommand));
    //TODO here check if the user with the same email was invited, and update the thread access tables
    const emailAddress =
      process.env.IS_DEV! === "true"
        ? process.env.TEST_EMAIL
        : userDetails.email;
    const name = userDetails.displayname;
    await sendWelcomeEmail(emailAddress!,name);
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
  attributeName: string,
) {
  const res = await ddbDocClient.send(
    new QueryCommand({
      TableName,
      KeyConditionExpression: "#user=:user",
      ExpressionAttributeNames: { "#user": "user" },
      ExpressionAttributeValues: { ":user": userId },
    }),
  );
  if (!res?.Items || res.Items!.length === 0) {
    return undefined;
  }
  return res.Items[0][attributeName];
}

export async function getEmailFromUserDataTable(userId: string) {
  return getAttributeFromUserDataTable(userId, "email");
}

export interface AssignTierEvent {
  userId: string;
  email: string;
  tier: string;
  validUntil: number | null; // epoch. as per dynamodb-lib the null should be used instead of undefined
}

export async function assignTier({
  userId,
  email,
  tier,
  validUntil,
}: AssignTierEvent) {
  const updateItemCommand: UpdateCommandInput = {
    TableName,
    Key: {
      user: userId,
      email,
    },
    UpdateExpression:
      "SET tier=:tier, tierExpiresOn = :tierExpiresOn, lastPayedUserStatus = :lastPayedUserStatus, nextPayDate = :nextPayDate, lastPayDate = :lastPayDate, usertype=:tier",
    ExpressionAttributeValues: {
      ":tierExpiresOn": validUntil,
      ":tier": tier,
      ":lastPayedUserStatus": validUntil ? tier : null,
      ":lastPayDate": validUntil ? new Date().getTime() : null,
      ":nextPayDate": validUntil,
    },
  };
  await ddbDocClient.send(new UpdateCommand(updateItemCommand));
}

async function getDbUser(
  userId: string,
  email: string,
): Promise<DbUser | undefined> {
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

export async function getDbUserFromEmail(
  email: string,
): Promise<DbUser | undefined> {
  const queryCommandInput: QueryCommandInput = {
    TableName,
    IndexName: "UserEmail",
    KeyConditionExpression: "#email = :email",
    ExpressionAttributeValues: {
      ":email": email,
    },
    ExpressionAttributeNames: { "#email": "email" },
  };
  const queryCommand = new QueryCommand(queryCommandInput);
  const queryRez = await ddbDocClient.send(queryCommand);
  if (!queryRez?.Items?.length || queryRez.Items.length === 0) {
    return undefined;
  }
  return queryRez.Items[0] as DbUser;
}

export async function getUserDbData(userId: string, email: string) {
  const dbUser = await getDbUser(userId, email);
  if (!dbUser) {
    return undefined;
  }
  const tier: string = dbUser.usertype;
  if (tier === "freeTier") {
    return dbUser;
  }
  if (!dbUser.tierExpiresOn) {
    return dbUser; // this is special case, user granted the access without payment(friends and family)
  }
  const tierExpiresOn = new Date(dbUser.tierExpiresOn);
  if (tierExpiresOn < new Date()) {
    await assignTier({
      userId,
      email,
      tier: "freeTier",
      validUntil: null,
    });
    dbUser.usertype = "freeTier";
    return dbUser;
  }
  return dbUser;
}

export async function assignStripeId(
  userId: string,
  email: string,
  stripeId: string,
) {
  const updateCommand = new UpdateCommand({
    TableName,
    Key: {
      user: userId,
      email,
    },
    UpdateExpression: "SET #stripeId = :stripeId",
    ExpressionAttributeValues: { ":stripeId": stripeId },
    ExpressionAttributeNames: {
      "#stripeId": "stripeId",
    },
  });
  await ddbDocClient.send(updateCommand);
}

export async function getStripeId(userId: string, email: string) {
  const dbUser = await getDbUser(userId, email);
  return dbUser?.stripeId;
}

export async function addTagsToUser(userId: string, email: string, tags: string[]){
  // we need to add tags to the user as well as to threads
  // so it will be searchable
  // const dbUser = await getDbUser(userId, email);
  // const existingTags = dbUser?.userDetails?.tags ?? []
  // const newTags = tags.filter((tag) => !existingTags.includes(tag));
  // const _tags = [...existingTags, ...newTags];
  const updateCommand = new UpdateCommand({
    TableName,
    Key: {
      user: userId,
      email,
    },
    UpdateExpression: "SET #tags = list_append(if_not_exists(#tags, :emptyList), :tags)",
    ExpressionAttributeValues: { 
      ":tags": tags,
      ":emptyList": []
    },
    ExpressionAttributeNames: {
      "#tags": "tags",
    },
  });
  await ddbDocClient.send(updateCommand);
}