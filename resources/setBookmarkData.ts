import { S3Client } from "@aws-sdk/client-s3";
import { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { Comment } from "doc-bookmarks-plugin/types/apicall/apidef";
export async function main(
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> {
  console.log("event", event);
  const body = event.body;
  const comment: Comment[] = JSON.parse(body!);
  const s3 = new S3Client({ region: "us-east-1" });

  for (let c of comment) {
    let key =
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
      //pending to be posted
    }
  }
  const bucketName: string = process.env.BUCKET!;
  if (comment.length == 0) {
    return {
      body: JSON.stringify({ message: "Empty input" }),
      statusCode: 500,
    };
  }

  return {
    body: JSON.stringify({ message: "Successful lambda invocation" }),
    statusCode: 200,
  };
}
