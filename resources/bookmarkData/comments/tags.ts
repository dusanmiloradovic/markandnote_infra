import {
  QueryCommand,
  GetCommand,
  GetCommandOutput,
  PutCommand,
  QueryCommandOutput,
  PutCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {ddbDocClient} from "../utils/dynamodb";
import {hash} from "../utils/strings";
import {PutItemCommandOutput} from "@aws-sdk/client-dynamodb";

const tagThreadTable = process.env.TAG_THREAD_TABLE;
const threadAccessTable = process.env.THREAD_ACCESS_TABLE;

export async function startPublicThread(user: string, url: string): Promise<string> {
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: tagThreadTable,
    KeyConditionExpression: "url = :url",
    ExpressionAttributeValues: {":url": url},
    ExpressionAttributeNames: {"#threadId": "threadId"},
    FilterExpression: `begins_with (#threadId,"public")`
  });
  let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
  if (output.Items?.length !== 0) {
    //if no output, can create the public
    // in the future think about the scenario of creating two public threads
    throw Error(`Public thread already exists for thiis url`);
  }
  let threadId = "public" + hash(url);
  await ddbDocClient.send(
    new PutCommand({
      TableName: tagThreadTable,
      Item: {
        url,
        threadId,
        started: new Date().toISOString(),
        owner: user
      }
    })
  );

  let pci: PutCommandInput = {
    TableName: threadAccessTable,
    Item: {
      user,
      threadId
    }
  };

  await ddbDocClient.send(
    new PutCommand(pci));

  return threadId;
}

export async function startPrivateThread(user:string,url:string):Promise<void>{
  // TODO see if the user has privileges to start the private thread
}

