import { Stack, StackProps, Duration } from "aws-cdk-lib";

import { Construct } from "constructs";
import { aws_s3 as s3 } from "aws-cdk-lib";
import { aws_lambda as lambda } from "aws-cdk-lib";
import { aws_dynamodb as dynamodb } from "aws-cdk-lib";
import { IBucket } from "aws-cdk-lib/aws-s3/lib/bucket";
import { HttpApi, HttpMethod } from "@aws-cdk/aws-apigatewayv2-alpha";
import { HttpLambdaIntegration } from "@aws-cdk/aws-apigatewayv2-integrations-alpha";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { aws_cognito as cognito } from "aws-cdk-lib";
import { HttpUserPoolAuthorizer } from "@aws-cdk/aws-apigatewayv2-authorizers-alpha";

import * as path from "path";

export class DockbookmarkInfraStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const userPool = cognito.UserPool.fromUserPoolId(
      this,
      process.env.USER_POOL_NAME!,
      process.env.USER_POOL_ID!
    );

    const userPoolClient = cognito.UserPoolClient.fromUserPoolClientId(
      this,
      process.env.USER_POOL_CLIENT_NAME!,
      process.env.USER_POOL_CLIENT_ID!
    );

    const authorizer = new HttpUserPoolAuthorizer(
      "user-pool-authorizer",
      userPool,
      {
        userPoolClients: [userPoolClient],

        identitySource: ["$request.header.Authorization"],
      }
    );

    const bucket: IBucket = new s3.Bucket(this, "DocBookmark", {
      enforceSSL: true,
    });

    const ignoreUsersTable = new dynamodb.Table(this, "IgnoreUsers", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
    });

    const ignoreCommentsTable = new dynamodb.Table(this, "IgnoreComments", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "url", type: dynamodb.AttributeType.STRING },
    });

    const ignoredWebsites = new dynamodb.Table(this, "IgnoredWebsites", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
    });

    const userDataTable = new dynamodb.Table(this, "UserDataTable", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      tableName: "UserDataTable",
    });

    const setBookmarkDataF = new NodejsFunction(this, "SetBookmarkData", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_14_X,
      handler: "setHandler",
      entry: path.join(__dirname, `/../resources/setBookmarkData/index.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        BUCKET: bucket.bucketName,
        IGNORE_COMMENTS_TABLE: ignoreCommentsTable.tableName,
        IGNORE_USERS_TABLE: ignoreUsersTable.tableName,
      },
    });

    bucket.grantReadWrite(setBookmarkDataF);
    ignoreCommentsTable.grantReadWriteData(setBookmarkDataF);
    ignoreUsersTable.grantReadWriteData(setBookmarkDataF);

    const getBookmarkDataF = new NodejsFunction(this, "GetBookmarkData", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_14_X,
      handler: "getHandler",
      entry: path.join(__dirname, `/../resources/setBookmarkData/index.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        BUCKET: bucket.bucketName,
        IGNORE_COMMENTS_TABLE: ignoreCommentsTable.tableName,
        IGNORE_USERS_TABLE: ignoreUsersTable.tableName,
      },
    });

    bucket.grantRead(getBookmarkDataF);
    ignoreCommentsTable.grantReadData(getBookmarkDataF);
    ignoreUsersTable.grantReadData(getBookmarkDataF);

    const ignoreWebsiteF = new NodejsFunction(this, "IgnoreWebsite", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_14_X,
      handler: "handleIgnoreWebsite",
      entry: path.join(__dirname, `/../resources/setBookmarkData/index.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        IGNORED_WEBSITES: ignoredWebsites.tableName,
      },
    });
    ignoredWebsites.grantReadWriteData(ignoreWebsiteF);

    const isWebsiteIgnoredF = new NodejsFunction(this, "IsWbsiteIgnored", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_14_X,
      handler: "handleIsWebsiteIgnored",
      entry: path.join(__dirname, `/../resources/setBookmarkData/index.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        IGNORED_WEBSITES: ignoredWebsites.tableName,
      },
    });

    ignoredWebsites.grantReadData(isWebsiteIgnoredF);

    const setBookmarkDataIntegration = new HttpLambdaIntegration(
      "setBookmarkDataF",
      setBookmarkDataF
    );

    const getBookmarkDataIntegration = new HttpLambdaIntegration(
      "getBookmarkDataF",
      getBookmarkDataF
    );

    const ignoreWebsiteIntegration = new HttpLambdaIntegration(
      "ignoreWebsiteF",
      ignoreWebsiteF
    );
    const isWebsiteIgnoredIntegration = new HttpLambdaIntegration(
      "isWebsiteIgnoredF",
      isWebsiteIgnoredF
    );

    const httpApi = new HttpApi(this, "HttpApi");

    httpApi.addRoutes({
      path: "/set-bookmark-data",
      methods: [HttpMethod.POST],
      integration: setBookmarkDataIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/get-bookmark-data",
      methods: [HttpMethod.GET],
      integration: getBookmarkDataIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/is-website-ignored",
      methods: [HttpMethod.GET],
      integration: isWebsiteIgnoredIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/ignore-website",
      methods: [HttpMethod.POST],
      integration: ignoreWebsiteIntegration,
      authorizer,
    });
  }
}
