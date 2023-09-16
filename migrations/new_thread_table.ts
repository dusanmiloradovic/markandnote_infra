import { ddbDocClient } from "../resources/bookmarkData/utils/dynamodb";
import {compress} from "lz-string";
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
  let pk = `T_${threadInfo.threadId}`;
  let sk = `T_${threadInfo.threadId}`;
  // thread details will be inserted by the pk only, sk is here to
  // be compatible with the other access patterns
  let putCommandInput: PutCommandInput = {
    Item: { pk, sk, threadInfo },
    TableName: threadTable,
  };
  let putCommand = new PutCommand(putCommandInput);
  await ddbDocClient.send(putCommand);
  console.log(`Inserted ${pk}..${sk}`);
  const pageTitle = compress(threadInfo.pageTitle);
  //now put the user info for the owner, most of the time its not there in threadaccess
  const threadDisplayData: ThreadInfoDisplay = {
    actionDate: new Date(threadInfo.started).getTime(), // originaly no info when it was added
    isOwner:true,
    pageTitle,
    threadName: threadInfo.threadName,
    thumbnailKey: md5(threadInfo.siteurl),
    threadId: threadInfo.threadId,
  };
  pk = `U_${threadInfo.owner}`;
  sk = `T_${threadInfo.threadId}`;
  putCommandInput = {
    Item: { pk, sk, threadDisplayData },
    TableName: threadTable,
  };
  putCommand = new PutCommand(putCommandInput);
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
  const threadInfoD = new Date(threadInfo.started).getTime();
  for (const item of result.Items) {
    const user = item.user;
    const actionDate = item.createdOn ?? item.addedTemporary ?? threadInfoD;
    if (!actionDate){
      console.log("No action date, aborting the put");
      continue;
    }

    const isOwner = user === threadInfo.owner;
    const threadDisplayData: ThreadInfoDisplay = {
      actionDate, // originaly no info when it was added
      isOwner,
      pageTitle,
      threadName: threadInfo.threadName,
      thumbnailKey: md5(threadInfo.siteurl),
      threadId: threadInfo.threadId,
    };
    const pk = `U_${user}`;
    const sk = `T_${threadInfo.threadId}`;
    const putCommandInput: PutCommandInput = {
      TableName: threadTable,
      Item: { pk, sk, ...threadDisplayData },
    };
    const putCommand = new PutCommand(putCommandInput);
    try {
      await ddbDocClient.send(putCommand);
      console.log(`Inserted ${pk}..${sk}`);
    }catch(e){
      console.error("failed");
      console.error(e);
      console.error(putCommandInput);
    }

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

topLevelScan()
  .then(() => {
    console.log("Finished top level scan, exiting");
  })
  .catch((err) => console.error(err));
