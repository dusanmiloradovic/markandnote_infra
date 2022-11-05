import {
  QueryCommand,
  GetCommand,
  GetCommandOutput,
  PutCommand,
  QueryCommandOutput,
  PutCommandInput,
  GetCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { ddbDocClient } from "../utils/dynamodb";
import { hash } from "../utils/strings";
import { PutItemCommandOutput } from "@aws-sdk/client-dynamodb";

const tagThreadTable = process.env.TAG_THREAD_TABLE;
const threadAccessTable = process.env.THREAD_ACCESS_TABLE;

async function putThreadInfo(
  url: string,
  threadId: string,
  user: string,
  threadInfo: ThreadInfo
) {
  await ddbDocClient.send(
    new PutCommand({
      TableName: tagThreadTable,
      Item: {
        url,
        threadId,
        created: user,
        threadInfo,
      },
    })
  );

  let pci: PutCommandInput = {
    TableName: threadAccessTable,
    Item: {
      user,
      threadId,
    },
  };

  await ddbDocClient.send(new PutCommand(pci));
}

type ISODateTime = string;

export interface ThreadInfo {
  description: string;
  started: ISODateTime;
  owner: string;
}

export async function startPublicThread(
  user: string,
  url: string,
  threadInfo: ThreadInfo
): Promise<string> {
  let threadId = +hash(url) + "_public";
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: tagThreadTable,
    KeyConditionExpression: "url = :url",
    ExpressionAttributeValues: { ":url": url, ":threadId": threadId },
  });
  let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
  if (output.Items?.length !== 0) {
    //if no output, can create the public
    // in the future think about the scenario of creating two public threads
    throw Error(`Public thread already exists for this url`);
  }

  await putThreadInfo(url, threadId, user, threadInfo);

  return threadId;
}

export async function startPrivateThread(
  user: string,
  url: string,
  threadName: string,
  threadInfo: ThreadInfo
): Promise<string> {
  // TODO see if the user has privileges to start the private thread
  const threadId = hash(url) + "_" + threadName; //thread names unique for url, not globally
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: tagThreadTable,
    KeyConditionExpression: "url = :url and threadId=:threadId",
    ExpressionAttributeValues: { ":url": url, ":threadId": threadId },
  });
  let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
  if (output.Items?.length !== 0) {
    //if no output, can create the public
    // in the future think about the scenario of creating two public threads
    throw Error(`Thread with the same name already exists for this url`);
  }
  await putThreadInfo(url, threadId, user, threadInfo);
  return threadId;
}

export async function addUserToAThread(
  user: string,
  url: string,
  threadId: string
) {
  // When the user opens a plugin for a certain page (for example, he highlights something on the page, or highlights and click comment)
  // first the existing thread ids are pulled for the plugin, and then , for public thread we just add the user for the existing thread
  //for the private thread, there must be an invite for the user, so when he opens a page, we should give some notifications or just displayed the
  //page with comments normally, and let the user switch between the threads

  // THIS is effectively an user invite without the email, when he goes to page, he will see the list of thread he can join

  let pci: PutCommandInput = {
    TableName: threadAccessTable,
    Item: {
      user,
      threadId,
      url,
    },
  };

  await ddbDocClient.send(new PutCommand(pci));
}

export async function getListOfThreads(
  user: string,
  url: string
): Promise<ThreadInfo[]> {
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: threadAccessTable,
    KeyConditionExpression: "user = :user",
    ExpressionAttributeValues: { ":user": user },
    ExpressionAttributeNames: { "#threadId": "threadId" },
    FilterExpression: `begins_with (#threadId,${hash(url)})`,
  });
  let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
  if (!output.Items || output.Items.length === 0) {
    return [];
  }
  return await Promise.all(
    output.Items.map(async (item) => {
      const threadId: string = item.threadId;
      GetCommand;
      const getCommandInput: GetCommandInput = {
        Key: { url, threadId },
        TableName: tagThreadTable,
      };
      const getCommand = new GetCommand(getCommandInput);
      let _threadInfo: GetCommandOutput = await ddbDocClient.send(getCommand);
      const threadInfo: ThreadInfo = _threadInfo.Item?.threadInfo;
      return threadInfo;
    })
  );
}

