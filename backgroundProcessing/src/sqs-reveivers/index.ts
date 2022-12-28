import {
  DeleteMessageCommand,
  DeleteMessageCommandInput,
  ReceiveMessageCommand,
  ReceiveMessageCommandInput,
  SendMessageCommand,
  SendMessageCommandInput,
  SQSClient,
} from "@aws-sdk/client-sqs";
import {uploadOneThumbnail} from "../s3-utils/index";
import {extractImageThumbnail} from "./thumbnail-utils";

const THUMBNAIL_QUEUE_URL=process.env.THUMBNAIL_QUEUE_URL;
const PAGE_ARCHIVAL_QUEUE_URL=process.env.PAGE_ARCHIVAL_QUEUE_URL;

const SQS = new SQSClient({region:"us-east-1"});

async function receiveAndProcessStringMessage(queueUrl:string,handler:(message:string)=>Promise<void>){
  const receiveCommandInput:ReceiveMessageCommandInput={
    QueueUrl:queueUrl
  }
  const receiveMessageCommandOutput= await SQS.send(new ReceiveMessageCommand(receiveCommandInput));
  if (!receiveMessageCommandOutput.Messages){
    return;
  }
  for (const m of receiveMessageCommandOutput.Messages){
    const messageHandle=m.ReceiptHandle;
    const pageUrl = m.Body;
    await handler(pageUrl);
    const deleteMessageCommandInput:DeleteMessageCommandInput ={
      QueueUrl:queueUrl,
      ReceiptHandle:messageHandle,
    };
    await SQS.send(new DeleteMessageCommand(deleteMessageCommandInput));
    console.log(`Message with the ${pageUrl} deleted`);
  }
}

export async function receiveAndProcessThumbnailMessage(){
  const handler = async (message:string)=>{
    console.log(`Received the thumbnail message ${message}`);
    await uploadOneThumbnail(message, await extractImageThumbnail(message));
  }
  return await receiveAndProcessStringMessage(THUMBNAIL_QUEUE_URL,handler);
}

export async function receiveAndProcessArchivePageMessage(){
  const handler = async (message:string)=>{
    console.log(`Received the archive page message ${message}`);
  }
  return await receiveAndProcessStringMessage(PAGE_ARCHIVAL_QUEUE_URL,handler);
}
