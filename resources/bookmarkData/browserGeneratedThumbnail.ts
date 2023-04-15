import {SendMessageCommand, SendMessageCommandInput, SQSClient} from "@aws-sdk/client-sqs/dist-types/index";

const SQS = new SQSClient({ region: "us-east-1" });
const thumbnailQueue = process.env.THUMBNAIL_QUEUE;
export async function sendThumbnailDataToProcessing(url:string, imageData:string){
  const sendMessageCommandInput: SendMessageCommandInput = {
    QueueUrl: thumbnailQueue,
    MessageBody: JSON.stringify({url,imageData}),
  };
  await SQS.send(new SendMessageCommand(sendMessageCommandInput));
}
