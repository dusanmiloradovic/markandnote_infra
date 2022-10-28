import {PutObjectCommand, PutObjectCommandInput, S3Client} from "@aws-sdk/client-s3";
import * as fs from 'node:fs/promises';
import {IFileResult} from "fast-mhtml";

const client = new S3Client({ region: "us-east-1" });

const bucketName:string = process.env.S3_BUCKET;
console.log(`Using s3 bucket ${bucketName}`);

export async function uploadDirectory(directoryName:string){
  // all the temporary directories will be on the same level
  const rd=await fs.readdir(`./out/${directoryName}`);
  for (let r of rd){
    const Body=await fs.readFile(`./out/${directoryName}/${r}`);
    const commandInput:PutObjectCommandInput={
      Bucket:bucketName,
      Key:`${directoryName}/${r}`,
      Body
    }
    const command=new PutObjectCommand(commandInput);
    await client.send(command);
  }
}

export async function uploadOneFile(directoryName:string,file:IFileResult):Promise<void>{
  const commandInput:PutObjectCommandInput={
    Body:file.content,
    Key:`${directoryName}/${file.filename}`,
    Bucket:bucketName,
    ContentType:file.type
  }
  const command=new PutObjectCommand(commandInput);
  await client.send(command);
}
