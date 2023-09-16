import { ddbDocClient } from "../resources/bookmarkData/utils/dynamodb";
// @ts-ignore
import lzwcompress from "lzwcompress";
import {
  PutCommand,
  PutCommandInput,
  ScanCommand,
  ScanCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {
  ThreadInfo,
  ThreadInfoDisplay,
} from "../resources/bookmarkData/comments/threadInfo";
import md5 = require("md5");

const tagThreadTable = process.env.TAG_THREAD_TABLE;
const threadAccessTable = process.env.THREAD_ACCESS_TABLE;
const threadTable = process.env.THREAD_TABLE;

async function processThreadInfo(threadInfo: ThreadInfo) {
  const pk = `T_${threadInfo.threadId}`;
  const sk = `T_${threadInfo.threadId}`;
  // thread details will be inserted by the pk only, sk is here to
  // be compatible with the other access patterns
  const putCommandInput: PutCommandInput = {
    Item: { pk, sk, threadInfo },
    TableName: threadTable,
  };
  const putCommand = new PutCommand(putCommandInput);
  await ddbDocClient.send(putCommand);
  console.log(`Inserted ${pk}..${sk}`);
  const scanCommandInput: ScanCommandInput = {
    TableName: threadAccessTable,
    FilterExpression: "threadId = :threadId",
    ExpressionAttributeValues: { ":threadId": threadInfo.threadId },
  };
  const scanCommand = new ScanCommand(scanCommandInput);
  const result = await ddbDocClient.send(scanCommand);
  if (!result?.Items) {
    console.log(`No thread access data for thread ${threadInfo.threadId}`);
    return;
  }
  for (const item of result.Items) {
    const user = item.user;
    const pageTitle= lzwcompress.pack(threadInfo.pageTitle);
    const isOwner = user === threadInfo.owner;
    const threadDisplayData: ThreadInfoDisplay = {
      actionDate: threadInfo.started, // originaly no info when it was added
      isOwner,
      pageTitle,
      threadName: threadInfo.threadName,
      thumbnailKey: md5(threadInfo.siteurl),
      threadId: threadInfo.threadId,
    };
    const pk =`U_${user}`;
    const sk =`T_${threadInfo.threadId}`;
    const putCommandInput:PutCommandInput = {
      TableName: threadTable,
      Item:{pk,sk,...threadDisplayData}
    };
    const putCommand = new PutCommand(putCommandInput);
    await ddbDocClient.send(putCommand);
    console.log(`Inserted ${pk}..${sk}`);
  }
}

async function topLevelScan(ExclusiveStartKey?: Record<string, any>) {
  const scanCommandInput: ScanCommandInput = {
    TableName: tagThreadTable,
    ExclusiveStartKey,
  };

  const scanCommand = new ScanCommand(scanCommandInput);

  const result = await ddbDocClient.send(scanCommand);
  if (!result.Items) {
    console.log("Nothing to process, existing");
    return;
  }
  for (const item of result.Items) {
    const threadInfo: ThreadInfo = item.threadInfo;
    await processThreadInfo(threadInfo);
  }
  if (result.LastEvaluatedKey) {
    await topLevelScan(result.LastEvaluatedKey);
  }
}
