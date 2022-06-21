import { Stack, StackProps, Duration } from "aws-cdk-lib";

import { Construct } from "constructs";
import { aws_s3 as s3 } from "aws-cdk-lib";
import { aws_lambda as lambda } from "aws-cdk-lib";
import { IBucket } from "aws-cdk-lib/aws-s3/lib/bucket";
import { HttpApi, HttpMethod } from "@aws-cdk/aws-apigatewayv2-alpha";
import { HttpLambdaIntegration } from "@aws-cdk/aws-apigatewayv2-integrations-alpha";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as path from "path";

export class DockbookmarkInfraStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const bucket: IBucket = new s3.Bucket(this, "DocBookmark", {
      enforceSSL: true,
    });

    const setBookmarkDataF = new NodejsFunction(this, "SetBookmarkData", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_14_X,
      handler: "handler",
      entry: path.join(__dirname, `/../resources/index.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        BUCKET: bucket.bucketName,
      },
    });

    //      const setBookmarkDataF = new lambda.Function(this, "SetBookmarkData", {
    //        runtime: lambda.Runtime.NODEJS_16_X,
    //        code: lambda.Code.fromAsset("resources"),
    //        handler: "handler.handler",
    //        environment: {
    //          BUCKET: bucket.bucketName,
    //        },
    //      });

    bucket.grantReadWrite(setBookmarkDataF);

    const setBookmarkDataIntegration = new HttpLambdaIntegration(
      "setBookmarkDataF",
      setBookmarkDataF
    );

    const httpApi = new HttpApi(this, "HttpApi");

    httpApi.addRoutes({
      path: "/set-bookmark-data",
      methods: [HttpMethod.POST],
      integration: setBookmarkDataIntegration,
    });
  }
}
