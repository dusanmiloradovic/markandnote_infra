import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { Comment } from "doc-bookmarks-plugin/types/apicall/apidef";
export async function main(
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> {
  console.log("event", event);
  const Bucket: string = process.env.BUCKET!;
  const body = event.body;
  const comment: Comment[] = JSON.parse(body!);
  const s3 = new S3Client({ region: "us-east-1" });
  if (comment.length == 0) {
    return {
      body: JSON.stringify({ message: "Empty input" }),
      statusCode: 500,
    };
  }
  for (let c of comment) {
    let Key =
      encodeURIComponent(c.url) +
      "/" +
      c.highligthedRange.start +
      "_" +
      c.highligthedRange.end +
      "/" +
      c.user +
      "/" +
      c.uid;

    if (c.status == "pendingPost") {
      c.status = "posted";
      //pending to be posted
      const uploadParams = {
        Bucket,
        Key,
        Body: JSON.stringify(c),
      };
      let command = new PutObjectCommand(uploadParams);
      try {
        await s3.send(command);
        return { body: JSON.stringify({ message: "ok" }), statusCode: 200 };
      } catch (e) {
        return { body: JSON.stringify({ error: e }), statusCode: 500 };
      }
    }
  }

  return {
    body: JSON.stringify({ message: "Successful lambda invocation" }),
    statusCode: 200,
  };
}
