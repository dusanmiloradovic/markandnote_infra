import {
  aws_cognito as cognito,
  aws_dynamodb as dynamodb,
  aws_lambda as lambda,
  aws_s3 as s3,
  aws_sqs as sqs,
  aws_secretsmanager as secretsmanager,
  CfnOutput,
  Duration,
  Stack,
  StackProps,
  SecretValue,
} from "aws-cdk-lib";
import { Construct } from "constructs";
import { IBucket } from "aws-cdk-lib/aws-s3/lib/bucket";
import { HttpApi, HttpMethod } from "@aws-cdk/aws-apigatewayv2-alpha";
import { HttpLambdaIntegration } from "@aws-cdk/aws-apigatewayv2-integrations-alpha";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { HttpUserPoolAuthorizer } from "@aws-cdk/aws-apigatewayv2-authorizers-alpha";

import * as path from "path";
import { Effect, Policy, PolicyStatement } from "aws-cdk-lib/aws-iam";
import {
  forgetUserSiteHandler, getThreadInfo,
  uploadBrowserThumbnail,
} from "../resources/apigw";
import { assignTier } from "../resources/bookmarkData/userCheck";

const accountId = process.env.ACCOUNT_ID;
const emailIdentity = process.env.EMAIL_IDENTITY;

export class AppStack extends Stack {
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

    const cognitoListUsersPolicyStatement = new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ["cognito-idp:ListUsers"],
      resources: [userPool.userPoolArn],
    });

    const cognitoListUsersPolicy = new Policy(
      this,
      "congito-list-users-policy",
      { statements: [cognitoListUsersPolicyStatement] }
    );

    const bucket: IBucket = new s3.Bucket(this, "DocBookmark", {
      enforceSSL: true,
    });

    const ignoreUsersTable = new dynamodb.Table(this, "IgnoreUsers", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
    });

    const ignoreCommentsTable = new dynamodb.Table(this, "IgnoreComments", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "threadId", type: dynamodb.AttributeType.STRING },
    });

    const ignoredWebsites = new dynamodb.Table(this, "IgnoredWebsites", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
    });

    const userDataTable = new dynamodb.Table(this, "UserDataTable", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "email", type: dynamodb.AttributeType.STRING },
    });

    userDataTable.addGlobalSecondaryIndex({
      indexName: "UserEmail",
      partitionKey:{
        name: "email",
        type: dynamodb.AttributeType.STRING,
      },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    const tagThreadTable = new dynamodb.Table(this, "TagThreadTable", {
      partitionKey: { name: "siteurl", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "threadId", type: dynamodb.AttributeType.STRING },
    });

    const threadAccessTable = new dynamodb.Table(this, "ThreadAccessTable", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "threadId", type: dynamodb.AttributeType.STRING },
    });

    threadAccessTable.addLocalSecondaryIndex({
      indexName: "ThreadAccessSorted",
      projectionType: dynamodb.ProjectionType.ALL,
      sortKey: { name: "createdOn", type: dynamodb.AttributeType.NUMBER },
    });

    const threadShareTable = new dynamodb.Table(this, "ThreadShareTable", {
      partitionKey: {
        name: "invitedUser",
        type: dynamodb.AttributeType.STRING,
      },
      sortKey: { name: "threadId", type: dynamodb.AttributeType.STRING },
    });

    threadShareTable.addGlobalSecondaryIndex({
      indexName: "InvitedUsers",
      partitionKey: {
        name: "owner",
        type: dynamodb.AttributeType.STRING,
      },
      projectionType: dynamodb.ProjectionType.ALL,
      sortKey: { name: "sentDate", type: dynamodb.AttributeType.NUMBER },
    });

    //thread table shall unify the TagThreadTable, ThreadAccessTable and ThreadShareTable in one
    // as explained in AWS documentation for modelling many-to-many relationship
    // Motivation: slowness and cost of the existing functions (each thread has to be queried once from the database for each access)
    // pk will be either u_userid - user granted the access
    //                   t_threadid - thread details
    //                   i_userid - temporary or real user invitations
    // Entries with i_userid and t_threadid will keep the minimum information required to display the info in the webpage or extension, without getting all the details
    // sk will be t_threadid, but for i_user_id it will be t_invited_user_threadid
    // We will have one local secondary index on the date field "actionDate", the value of which will depend on action. For t_threadid pk it will be the date of thread creation, for i_userid that will be the  date of the sent invitation, and for the u_userid
    // the date of getting the shared thread info
    const threadTable = new dynamodb.Table(this,"ThreadTable",{
      partitionKey:{
        name: "pk",
        type: dynamodb.AttributeType.STRING
      },
      sortKey: {
        name:"sk",
        type: dynamodb.AttributeType.STRING
      }
    });
    threadTable.addLocalSecondaryIndex({
      indexName: "ThreadSorted",
      projectionType: dynamodb.ProjectionType.ALL,
      sortKey: { name: "actionDate", type: dynamodb.AttributeType.NUMBER },
    })


    // pk qnd sk represent both Thread-id and user_id

    const thumbnailDLQ = new sqs.Queue(this, "ThumbnailDLQ");
    const pageArchivalDLQ = new sqs.Queue(this, "PageArchivalDLQ");
    const thumbnailQueue = new sqs.Queue(this, "ThumbnailQueue", {
      deadLetterQueue: {
        queue: thumbnailDLQ,
        maxReceiveCount: 5,
      },
    });
    const pageArchivalQueue = new sqs.Queue(this, "PageArchivalQueue", {
      deadLetterQueue: {
        queue: pageArchivalDLQ,
        maxReceiveCount: 5,
      },
    });

    const setBookmarkDataF = new NodejsFunction(this, "SetBookmarkData", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "setCommentsHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        BUCKET: bucket.bucketName,
        IGNORE_COMMENTS_TABLE: ignoreCommentsTable.tableName,
        IGNORE_USERS_TABLE: ignoreUsersTable.tableName,
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_TABLE: threadTable.tableName,
      },
    });

    bucket.grantReadWrite(setBookmarkDataF);
    ignoreCommentsTable.grantReadWriteData(setBookmarkDataF);
    ignoreUsersTable.grantReadWriteData(setBookmarkDataF);
    tagThreadTable.grantReadWriteData(setBookmarkDataF);
    threadAccessTable.grantReadWriteData(setBookmarkDataF);
    threadTable.grantReadWriteData(setBookmarkDataF);

    const getBookmarkDataF = new NodejsFunction(this, "GetBookmarkData", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "getCommentsHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        BUCKET: bucket.bucketName,
        IGNORE_COMMENTS_TABLE: ignoreCommentsTable.tableName,
        IGNORE_USERS_TABLE: ignoreUsersTable.tableName,
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_TABLE: threadTable.tableName,
      },
    });

    bucket.grantRead(getBookmarkDataF);
    ignoreCommentsTable.grantReadData(getBookmarkDataF);
    ignoreUsersTable.grantReadData(getBookmarkDataF);
    tagThreadTable.grantReadData(getBookmarkDataF);
    threadAccessTable.grantReadData(getBookmarkDataF);
    threadTable.grantReadData(getBookmarkDataF);

    const ignoreWebsiteF = new NodejsFunction(this, "IgnoreWebsite", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "ignoreWebSiteHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        IGNORED_WEBSITES: ignoredWebsites.tableName,
      },
    });
    ignoredWebsites.grantReadWriteData(ignoreWebsiteF);

    const isWebsiteIgnoredF = new NodejsFunction(this, "IsWebsiteIgnored", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "isWebSiteIgnoredHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        IGNORED_WEBSITES: ignoredWebsites.tableName,
      },
    });

    ignoredWebsites.grantReadData(isWebsiteIgnoredF);

    const startThreadF = new NodejsFunction(this, "StartThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "startThreadHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
        THUMBNAIL_QUEUE: thumbnailQueue.queueUrl,
        PAGE_ARCHIVAL_QUEUE: pageArchivalQueue.queueUrl,
        THREAD_TABLE: threadTable.tableName,
      },
    });
    tagThreadTable.grantReadWriteData(startThreadF);
    threadAccessTable.grantReadWriteData(startThreadF);
    userDataTable.grantReadWriteData(startThreadF);
    startThreadF.role?.attachInlinePolicy(cognitoListUsersPolicy);
    threadTable.grantReadWriteData(startThreadF);

    const getThreadsF = new NodejsFunction(this, "GetThreads", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "getThreadsHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
        USER_DATA_TABLE: userDataTable.tableName,
        THREAD_TABLE: threadTable.tableName,
      },
    });
    tagThreadTable.grantReadData(getThreadsF);
    threadAccessTable.grantReadData(getThreadsF);
    threadAccessTable.grantWriteData(getThreadsF);
    userDataTable.grantReadData(getThreadsF);
    threadTable.grantReadData(getThreadsF);
    getThreadsF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const getPublicThreadAndStartIfNotExistsF = new NodejsFunction(
      this,
      "getPublicThreadAndStartIfNotExists",
      {
        memorySize: 1024,
        timeout: Duration.seconds(5),
        runtime: lambda.Runtime.NODEJS_16_X,
        handler: "getPublicThreadAndStartIfNotExistsHandler",
        entry: path.join(__dirname, `/../resources/apigw.ts`),
        bundling: {
          minify: true,
          externalModules: ["aws-sdk"],
        },
        environment: {
          TAG_THREAD_TABLE: tagThreadTable.tableName,
          THREAD_ACCESS_TABLE: threadAccessTable.tableName,
          THREAD_TABLE: threadTable.tableName,
          USER_POOL_ID: process.env.USER_POOL_ID!,
          USER_POOL_NAME: process.env.USER_POOL_NAME!,
        },
      }
    );
    tagThreadTable.grantReadWriteData(getPublicThreadAndStartIfNotExistsF);
    threadAccessTable.grantReadWriteData(getPublicThreadAndStartIfNotExistsF);
    threadTable.grantReadWriteData(getPublicThreadAndStartIfNotExistsF);
    getPublicThreadAndStartIfNotExistsF.role?.attachInlinePolicy(
      cognitoListUsersPolicy
    );

    const inviteUserF = new NodejsFunction(this, "inviteUserToAThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "inviteUserToAThread",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_SHARE_TABLE: threadShareTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    tagThreadTable.grantReadData(inviteUserF);
    threadAccessTable.grantReadWriteData(inviteUserF);
    threadShareTable.grantReadWriteData(inviteUserF);
    threadTable.grantReadWriteData(inviteUserF);
    userDataTable.grantReadData(inviteUserF);
    inviteUserF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const acceptOrRejectThreadInvitationF = new NodejsFunction(
      this,
      "acceptOrRejectThreadInvitation",
      {
        memorySize: 1024,
        timeout: Duration.seconds(5),
        runtime: lambda.Runtime.NODEJS_16_X,
        handler: "acceptOrRejectThreadInvitation",
        entry: path.join(__dirname, `/../resources/apigw.ts`),
        bundling: {
          minify: true,
          externalModules: ["aws-sdk"],
        },
        environment: {
          THREAD_ACCESS_TABLE: threadAccessTable.tableName,
          THREAD_SHARE_TABLE: threadShareTable.tableName,
          TAG_THREAD_TABLE: tagThreadTable.tableName,
          THREAD_TABLE: threadTable.tableName,
        },
      }
    );

    threadAccessTable.grantReadWriteData(acceptOrRejectThreadInvitationF);
    threadShareTable.grantReadWriteData(acceptOrRejectThreadInvitationF);
    tagThreadTable.grantReadData(acceptOrRejectThreadInvitationF);
    threadTable.grantReadWriteData(acceptOrRejectThreadInvitationF);

    const getThreadInvitesF = new NodejsFunction(this, "getThreadInvites", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "getThreadInvites",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_SHARE_TABLE: threadShareTable.tableName,
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_TABLE: threadTable.tableName,
      },
    });

    threadAccessTable.grantReadData(getThreadInvitesF);
    threadShareTable.grantReadData(getThreadInvitesF);
    tagThreadTable.grantReadData(getThreadInvitesF);
    threadTable.grantReadData(getThreadInvitesF);

    const getInvitedF = new NodejsFunction(this, "getInvited", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "getInvited",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_SHARE_TABLE: threadShareTable.tableName,
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_DATA_TABLE: userDataTable.tableName,
      },
    });

    threadAccessTable.grantReadData(getInvitedF);
    threadShareTable.grantReadData(getInvitedF);
    tagThreadTable.grantReadData(getInvitedF);
    userDataTable.grantReadData(getInvitedF);
    threadTable.grantReadData(getInvitedF);

    const visitThreadF = new NodejsFunction(this, "visitThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "visitThreadHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    threadAccessTable.grantReadWriteData(visitThreadF);
    visitThreadF.role?.attachInlinePolicy(cognitoListUsersPolicy);
    threadTable.grantReadWriteData(visitThreadF);

    const getOneThreadF = new NodejsFunction(this, "getOneThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "getThreadInfo",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_TABLE: threadTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    threadTable.grantReadData(getOneThreadF);
    getOneThreadF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const verifyUserF = new NodejsFunction(this, "verifyUser", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "verifyUser",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });

    userDataTable.grantReadWriteData(verifyUserF);
    verifyUserF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const uploadBrowserThumbnailF = new NodejsFunction(
      this,
      "uploadBrowserThumbnail",
      {
        memorySize: 1024,
        timeout: Duration.seconds(5),
        runtime: lambda.Runtime.NODEJS_16_X,
        handler: "uploadBrowserThumbnail",
        entry: path.join(__dirname, `/../resources/apigw.ts`),
        bundling: {
          minify: true,
          externalModules: ["aws-sdk"],
        },
        environment: {
          USER_DATA_TABLE: userDataTable.tableName,
          USER_POOL_ID: process.env.USER_POOL_ID!,
          USER_POOL_NAME: process.env.USER_POOL_NAME!,
          THUMBNAIL_QUEUE: thumbnailQueue.queueUrl,
        },
      }
    );

    const toggleForgetSiteDiscussionsF = new NodejsFunction(
      this,
      "toggleForgetSiteDiscussions",
      {
        memorySize: 1024,
        timeout: Duration.seconds(5),
        runtime: lambda.Runtime.NODEJS_16_X,
        handler: "toggleForgetSiteDiscussions",
        entry: path.join(__dirname, `/../resources/apigw.ts`),
        bundling: {
          minify: true,
          externalModules: ["aws-sdk"],
        },
        environment: {
          TAG_THREAD_TABLE: tagThreadTable.tableName,
          THREAD_ACCESS_TABLE: threadAccessTable.tableName,
          THREAD_TABLE: threadTable.tableName,
          USER_POOL_ID: process.env.USER_POOL_ID!,
          USER_POOL_NAME: process.env.USER_POOL_NAME!,
        },
      }
    );
    tagThreadTable.grantReadData(toggleForgetSiteDiscussionsF);
    threadAccessTable.grantReadWriteData(toggleForgetSiteDiscussionsF);
    uploadBrowserThumbnailF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    //This lambda function should not be used in API gateway - only for integration with Payment processor and admin use
    const assignTierFunctionF = new NodejsFunction(this, "assignTier", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "assignTier",
      entry: path.join(
        __dirname,
        `/../resources/bookmarkData/userCheck/index.ts`
      ),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    userDataTable.grantReadWriteData(assignTierFunctionF);
    assignTierFunctionF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const getTierF = new NodejsFunction(this, "getUserTier", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "getUserTier",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    userDataTable.grantReadWriteData(getTierF);
    getTierF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const secret = new secretsmanager.Secret(this, "StripeKeys", {
      secretStringValue: new SecretValue(
        JSON.stringify({
          Publishable: "placeholder",
          Secret: "placeholder",
        })
      ),
    });

    const deleteUserThreadF = new NodejsFunction(this, "DeleteThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "deleteUserThreadHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    tagThreadTable.grantReadData(deleteUserThreadF);
    threadAccessTable.grantReadData(deleteUserThreadF);
    threadAccessTable.grantWriteData(deleteUserThreadF);
    deleteUserThreadF.role?.attachInlinePolicy(cognitoListUsersPolicy);
    threadTable.grantReadWriteData(deleteUserThreadF);

    const forgetUserSiteF = new NodejsFunction(this, "ForgetSite", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_16_X,
      handler: "forgetUserSiteHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        TAG_THREAD_TABLE: tagThreadTable.tableName,
        THREAD_ACCESS_TABLE: threadAccessTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    tagThreadTable.grantReadData(forgetUserSiteF);
    threadAccessTable.grantReadData(forgetUserSiteF);
    threadAccessTable.grantWriteData(forgetUserSiteF);
    threadTable.grantReadWriteData(forgetUserSiteF);
    forgetUserSiteF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    // TODO stripe lambda f grant read

    const startThreadIntegration = new HttpLambdaIntegration(
      "startThreadF",
      startThreadF
    );

    const getThreadsIntegration = new HttpLambdaIntegration(
      "getThreadsF",
      getThreadsF
    );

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

    const inviteUserIntegration = new HttpLambdaIntegration(
      "inviteUserF",
      inviteUserF
    );

    const acceptOrRejectThreadInvitationIntegration = new HttpLambdaIntegration(
      "acceptOrRejectThreadInvitationF",
      acceptOrRejectThreadInvitationF
    );

    const getThreadInvitesIntegration = new HttpLambdaIntegration(
      "getThreadInvites",
      getThreadInvitesF
    );

    const getInvitedIntegration = new HttpLambdaIntegration(
      "getInvited",
      getInvitedF
    );
    const visitThreadIntegration = new HttpLambdaIntegration(
      "visitThreadF",
      visitThreadF
    );

    const getPublicThreadAndStartIfNotExistsIntegration =
      new HttpLambdaIntegration(
        "getPublicThreadAndStartIfNotExistsF",
        getPublicThreadAndStartIfNotExistsF
      );

    const verifyUserIntegration = new HttpLambdaIntegration(
      "verifyUserF",
      verifyUserF
    );

    const uploadBrowserThumbnailIntegration = new HttpLambdaIntegration(
      "uploadBrowserThumbnailF",
      uploadBrowserThumbnailF
    );

    const toggleForgetSiteDiscussionsIntegration = new HttpLambdaIntegration(
      "toggleForgetSiteDiscussions",
      toggleForgetSiteDiscussionsF
    );

    const getTierIntegration = new HttpLambdaIntegration("getTierF", getTierF);

    const forgetSiteIntegration = new HttpLambdaIntegration(
      "forgetUserSiteF",
      forgetUserSiteF
    );

    const deleteThreadIntegration = new HttpLambdaIntegration(
      "deleteUserThreadF",
      deleteUserThreadF
    );

    const getOneThreadIntegration = new  HttpLambdaIntegration("getOneThreadF",getOneThreadF);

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

    httpApi.addRoutes({
      path: "/start-thread",
      methods: [HttpMethod.POST],
      integration: startThreadIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/get-threads",
      methods: [HttpMethod.GET],
      integration: getThreadsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/get-public-thread-and-start-if-not-exists",
      methods: [HttpMethod.GET],
      integration: getPublicThreadAndStartIfNotExistsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/invite-user",
      methods: [HttpMethod.POST],
      integration: inviteUserIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/accept-or-reject-thread-invitation",
      methods: [HttpMethod.POST],
      integration: acceptOrRejectThreadInvitationIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/get-invites",
      methods: [HttpMethod.GET],
      integration: getThreadInvitesIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/get-invited",
      methods: [HttpMethod.GET],
      integration: getInvitedIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/visit-thread",
      methods: [HttpMethod.POST],
      integration: visitThreadIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/verify-user",
      methods: [HttpMethod.POST],
      integration: verifyUserIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/upload-browser-thumbnail",
      methods: [HttpMethod.POST],
      integration: uploadBrowserThumbnailIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/toggle-forget-site-discussions",
      methods: [HttpMethod.POST],
      integration: toggleForgetSiteDiscussionsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/get-tier",
      methods: [HttpMethod.GET],
      integration: getTierIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/forget-site",
      methods: [HttpMethod.POST],
      integration: forgetSiteIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/delete-thread",
      methods: [HttpMethod.POST],
      integration: deleteThreadIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path:"/get-one-thread",
      methods: [HttpMethod.GET],
      integration: getOneThreadIntegration,
      authorizer,
    })
    // inviteUserF.addToRolePolicy(
    //   new PolicyStatement({
    //     effect: Effect.ALLOW,
    //     actions: [
    //       'ses:SendEmail',
    //       'ses:SendRawEmail',
    //       'ses:SendTemplatedEmail',
    //     ],
    //     resources: [
    //       `arn:aws:ses:us-east-1:${
    //         Stack.of(this).account
    //       }:identity/${emailIdentity}`,
    //     ],
    //   }),
    // );

    inviteUserF.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: [
          "ses:SendEmail",
          "ses:SendRawEmail",
          "ses:SendTemplatedEmail",
        ],
        resources: [`*`],
      })
    );
    thumbnailQueue.grantSendMessages(startThreadF);
    thumbnailQueue.grantSendMessages(uploadBrowserThumbnailF);
    pageArchivalQueue.grantSendMessages(startThreadF);

    new CfnOutput(this, "thumbnailQueueArn", {
      value: thumbnailQueue.queueArn,
      description:
        "Arn of the SQS used in the background stack to create thumbnails",
      exportName: "thumbnailQueueArn",
    });

    new CfnOutput(this, "pageArchivalQueueArn", {
      value: pageArchivalQueue.queueArn,
      description: "Arn of the SQS used to archive web pages into S3",
      exportName: "pageArchivalQueueArn",
    });
  }
}
