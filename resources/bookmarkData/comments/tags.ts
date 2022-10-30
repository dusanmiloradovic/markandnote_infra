import {QueryCommand, GetCommand, GetCommandOutput, PutCommand, QueryCommandOutput,} from "@aws-sdk/lib-dynamodb";
import {ddbDocClient} from "../utils/dynamodb";
import {hash} from "../utils/strings";

const tagThreadTable = process.env.TAG_THREAD_TABLE;
const threadAccessTable = process.env.THREAD_ACCESS_TABLE;

export async function startPublicThread(user: string, url: string) {
  const queryCommand: QueryCommand = new QueryCommand({
    TableName: tagThreadTable,
    KeyConditionExpression: "url = :url",
    ExpressionAttributeValues: {":url": url},
    ExpressionAttributeNames:{"#threadId":"threadId"},
    FilterExpression:`begins_with (#threadId,"public")`
  });
  let output:QueryCommandOutput = await ddbDocClient.send(queryCommand);
  if (output.Items?.length!==0){
    //if no output, can create the public
    // in the future think about the scenario of creating two public threads
    throw Error(`Public thread already exists for thiis url`);
  }
  await ddbDocClient.send(
    new PutCommand({
      TableName: tagThreadTable,
      Item:{
        url,
        threadId:"public"+hash(url),
        started: new Date().toISOString(),
        owner:user
      }
    })
  )
}

