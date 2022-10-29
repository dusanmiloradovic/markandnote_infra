import {DynamoDBClient} from "@aws-sdk/client-dynamodb";
import {DynamoDBDocumentClient, GetCommand, GetCommandOutput, PutCommand,} from "@aws-sdk/lib-dynamodb";
import {
  APIGatewayProxyEventQueryStringParameters,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyResultV2
} from "aws-lambda";
import {getUserFromApiEvent} from "./userDetails";

const ignoreUsersTable = process.env.IGNORE_USERS_TABLE;
const ignoreCommentsTable = process.env.IGNORE_COMMENTS_TABLE;
const ignoredWebsites = process.env.IGNORED_WEBSITES;

const marshallOptions = {
  // Whether to automatically convert empty strings, blobs, and sets to `null`.
  convertEmptyValues: false, // false, by default.
  // Whether to remove undefined values while marshalling.
  removeUndefinedValues: false, // false, by default.
  // Whether to convert typeof object to map attribute.
  convertClassInstanceToMap: false, // false, by default.
};

const unmarshallOptions = {
  // Whether to return numbers as a string instead of converting them to native JavaScript numbers.
  wrapNumbers: false, // false, by default.
};

const translateConfig = { marshallOptions, unmarshallOptions };
const ddbClient = new DynamoDBClient({ region: "us-east-1" }); //
// Create the DynamoDB document client.
const ddbDocClient = DynamoDBDocumentClient.from(ddbClient, translateConfig);

export const ignoreUser = async (
  user: string,
  ignoredUser: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreUsersTable,
      Key: {
        user,
      },
    })
  );
  let ignoredUsers: string[] = [];
  if (!data.Item) {
    ignoredUsers.push(ignoredUser);
  } else {
    ignoredUsers = data.Item.ignoredUsers;
    if (ignoredUsers.indexOf(ignoredUser) == -1) {
      ignoredUsers = [...ignoredUsers, ignoredUser];
    }
  }

  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoreUsersTable,
      Item: {
        user,
        ignoredUsers,
      },
    })
  );
};

export const ignoreWebsite = async (
  user: string,
  website: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoredWebsites,
      Key: {
        user,
      },
    })
  );
  let ignored: string[] = [];
  if (!data.Item) {
    ignored.push(website);
  } else {
    ignored = data.Item.ignored;
    if (ignored.indexOf(website) == -1) {
      ignored = [...ignored, website];
    }
  }

  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoredWebsites,
      Item: {
        user,
        ignored,
      },
    })
  );
};

export const revertIgnoreUser = async (
  user: string,
  ignoredUser: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreUsersTable,
      Key: {
        user,
      },
    })
  );

  if (!data.Item) return;
  let ignoredUsers: string[] = data.Item.ignoredUsers;
  ignoredUsers = ignoredUsers.filter((u) => u != ignoredUser);
  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoreUsersTable,
      Item: {
        user,
        ignoredUsers,
      },
    })
  );
};

//TODO for ignored useres and ignored comments add the timestamp,so the user can sort (or better get the latest changes first)

export const ignoreComment = async (
  user: string,
  url: string,
  commentId: string
): Promise<void> => {
  const data: GetCommandOutput = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreCommentsTable,
      Key: {
        user,
        url,
      },
    })
  );
  let ignoredComments: string[] = data.Item ? data.Item.ignoredComments : [];
  if (ignoredComments.indexOf(commentId) != -1) {
    return;
  }
  ignoredComments = [...ignoredComments, commentId];
  await ddbDocClient.send(
    new PutCommand({
      TableName: ignoreCommentsTable,
      Item: {
        user,
        url,
        ignoredComments,
      },
    })
  );
};

export const getIgnoredComments = async (
  user: string,
  url: string
): Promise<string[]> => {
  const data = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreCommentsTable,
      Key: { user, url },
    })
  );
  if (!data.Item) {
    return [];
  }
  return data.Item.ignoredComments;
};

export const getIgnoredUsers = async (user: string): Promise<string[]> => {
  const data = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoreUsersTable,
      Key: { user },
    })
  );
  if (!data.Item) {
    return [];
  }
  return data.Item.ignoredUsers;
};

export const isWebsiteIgnored = async (
  user: string,
  website: string
): Promise<boolean> => {
  const data = await ddbDocClient.send(
    new GetCommand({
      TableName: ignoredWebsites,
      Key: { user },
    })
  );
  if (!data.Item) {
    return false;
  }
  const ignored: string[] = data.Item.ignored;
  return ignored.indexOf(website) != -1;
};
export const isWebSiteIgnoredHandler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
  const user = getUserFromApiEvent(event);
  const qryParams: APIGatewayProxyEventQueryStringParameters =
    event.queryStringParameters!;
  const url = qryParams["url"];
  if (!url) {
    return {
      body: JSON.stringify({message: "Empty input"}),
      statusCode: 500,
    };
  }
  const res = await isWebsiteIgnored(user, url);
  return {body: JSON.stringify(res), statusCode: 200};
};
export const ignoreWebSiteHandler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
  const user = getUserFromApiEvent(event);
  const qryParams: APIGatewayProxyEventQueryStringParameters =
    event.queryStringParameters!;
  const url = qryParams["url"];
  if (!url) {
    return {
      body: JSON.stringify({message: "Empty input"}),
      statusCode: 500,
    };
  }
  await ignoreWebsite(user, url);
  return {body: JSON.stringify("ok"), statusCode: 200};
};
