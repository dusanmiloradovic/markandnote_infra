import {
  DeleteMessageCommand,
  DeleteMessageCommandInput,
  ReceiveMessageCommand,
  ReceiveMessageCommandInput,
  SQSClient,
} from "@aws-sdk/client-sqs";
import { uploadOneThumbnail } from "../s3-utils/index";
import { createThumbnail, createThumbnailFromImage } from "../puppeteer-utils";

const THUMBNAIL_QUEUE_URL = process.env.THUMBNAIL_QUEUE_URL;
const PAGE_ARCHIVAL_QUEUE_URL = process.env.PAGE_ARCHIVAL_QUEUE_URL;

const SQS = new SQSClient({
  region: "us-east-1",
  retryMode: "standard",
  maxAttempts: 3,
});

async function receiveAndProcessStringMessage(
  queueUrl: string,
  handler: (message: string) => Promise<void>
) {
  const receiveCommandInput: ReceiveMessageCommandInput = {
    QueueUrl: queueUrl,
  };
  const receiveMessageCommandOutput = await SQS.send(
    new ReceiveMessageCommand(receiveCommandInput)
  );
  if (!receiveMessageCommandOutput.Messages) {
    return;
  }
  for (const m of receiveMessageCommandOutput.Messages) {
    const messageHandle = m.ReceiptHandle;
    const pageUrl = m.Body;
    try {
      await handler(pageUrl);
    } catch (e) {
      //this is just for development purposes, we need to have the proper dlq here
      console.log(`SQS handler failure`);
      console.error(e);
    }
    const deleteMessageCommandInput: DeleteMessageCommandInput = {
      QueueUrl: queueUrl,
      ReceiptHandle: messageHandle,
    };
    await SQS.send(new DeleteMessageCommand(deleteMessageCommandInput));
    console.log(`Message with the ${pageUrl} deleted`);
  }
}

export async function receiveAndProcessThumbnailMessage() {
  const handler = async (message: string) => {
    console.log(`Received the thumbnail message ${message}`);
    let thumbnail = await createThumbnailFromImage(message);
    if (!thumbnail) {
      console.log(
        "Didn't get the image from the webpage, trying to create the thumbnail"
      );
      thumbnail = await createThumbnail(message);
    }
    await uploadOneThumbnail(message, thumbnail);
  };

  return await receiveAndProcessStringMessage(THUMBNAIL_QUEUE_URL, handler);
}

export async function receiveAndProcessArchivePageMessage() {
  const handler = async (message: string) => {
    console.log(`Received the archive page message ${message}`);
  };
  return await receiveAndProcessStringMessage(PAGE_ARCHIVAL_QUEUE_URL, handler);
}
