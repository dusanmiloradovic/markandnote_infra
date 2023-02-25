import {
  HeadObjectCommand,
  HeadObjectCommandInput,
  HeadObjectCommandOutput,
  PutObjectCommand,
  PutObjectCommandInput,
  S3Client,
} from "@aws-sdk/client-s3";
import * as fs from "node:fs/promises";
import { IFileResult } from "fast-mhtml";

const client = new S3Client({ region: "us-east-1" });

const bucketName: string = process.env.S3_BUCKET;
console.log(`Using s3 bucket ${bucketName}`);

export async function uploadDirectory(directoryName: string) {
  // all the temporary directories will be on the same level
  const rd = await fs.readdir(`./out/${directoryName}`);
  for (let r of rd) {
    const Body = await fs.readFile(`./out/${directoryName}/${r}`);
    const commandInput: PutObjectCommandInput = {
      Bucket: bucketName,
      Key: `${directoryName}/${r}`,
      Body,
    };
    const command = new PutObjectCommand(commandInput);
    await client.send(command);
  }
}

export async function uploadOneFile(
  directoryName: string,
  file: IFileResult
): Promise<void> {
  const commandInput: PutObjectCommandInput = {
    Body: file.content,
    Key: `${directoryName}/${file.filename}`,
    Bucket: bucketName,
    ContentType: file.type,
  };
  const command = new PutObjectCommand(commandInput);
  await client.send(command);
}

async function getThumbnailFileName(pageUrl: string) {
  const { default: fnv1a } = await import("@sindresorhus/fnv1a");
  return fnv1a(pageUrl, { size: 128 }) + ".jpg"; //the file extension shouldn't matter for the browser, this is for the cloudfront to put the mimetype
}

export async function uploadOneThumbnail(
  pageUrl: string,
  file: IFileResult
): Promise<void> {
  const encUrl =await getThumbnailFileName(pageUrl);
  const Key = `thumbnails/${encUrl}`;
  const getCommandInput: HeadObjectCommandInput = {
    Key,
    Bucket: bucketName,
  };
  try {
    const response: HeadObjectCommandOutput = await client.send(
      new HeadObjectCommand(getCommandInput)
    );
    if (response.$metadata.httpStatusCode === 200) {
      //the object exists don't do the upload
      return;
    }
    console.log(response);
    throw new Error("Error when checking the existence of the object in s3");
  } catch (error) {
    if (
      !(
        error.$metadata?.httpStatusCode === 404 ||
        error.$metadata?.httpStatusCode === 403
      )
    ) {
      // doesn't exist and permission policy includes s3:ListBucket
      console.log(error);
      throw new Error("Error when checking the existence of the object in s3");
    }
    //else just continue, the file is not present (403 or 404 caught)
  }
  const commandInput: PutObjectCommandInput = {
    Body: file.content,
    Key,
    Bucket: bucketName,
    ContentType: file.type,
  };
  const command = new PutObjectCommand(commandInput);
  await client.send(command);
}
