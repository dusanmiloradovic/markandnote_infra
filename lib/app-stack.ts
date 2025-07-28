import {
  aws_cognito as cognito,
  aws_dynamodb as dynamodb,
  aws_lambda as lambda,
  aws_s3 as s3,
  aws_secretsmanager as secretsmanager,
  aws_sqs as sqs,
  CfnOutput,
  Duration,
  SecretValue,
  Stack,
  StackProps,
} from "aws-cdk-lib";
import { Construct } from "constructs";
import { IBucket } from "aws-cdk-lib/aws-s3/lib/bucket";
import { HttpApi, HttpMethod} from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { HttpUserPoolAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";

import * as path from "path";
import { Effect, Policy, PolicyStatement } from "aws-cdk-lib/aws-iam";
import { BillingMode } from "aws-cdk-lib/aws-dynamodb";

export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const userPool = cognito.UserPool.fromUserPoolId(
      this,
      process.env.USER_POOL_NAME!,
      process.env.USER_POOL_ID!,
    );

    const userPoolClient = cognito.UserPoolClient.fromUserPoolClientId(
      this,
      process.env.USER_POOL_CLIENT_NAME!,
      process.env.USER_POOL_CLIENT_ID!,
    );

    const authorizer = new HttpUserPoolAuthorizer(
      "user-pool-authorizer",
      userPool,
      {
        userPoolClients: [userPoolClient],

        identitySource: ["$request.header.Authorization"],
      },
    );

    const cognitoListUsersPolicyStatement = new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ["cognito-idp:ListUsers"],
      resources: [userPool.userPoolArn],
    });

    const cognitoListUsersPolicy = new Policy(
      this,
      "congito-list-users-policy",
      { statements: [cognitoListUsersPolicyStatement] },
    );

    const bucket: IBucket = new s3.Bucket(this, "DocBookmark", {
      enforceSSL: true,
    });

    const ignoreUsersTable = new dynamodb.Table(this, "IgnoreUsers", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
    });

    const ignoreCommentsTable = new dynamodb.Table(this, "IgnoreComments", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "threadId", type: dynamodb.AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
    });

    const ignoredWebsites = new dynamodb.Table(this, "IgnoredWebsites", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
    });

    const userDataTable = new dynamodb.Table(this, "UserDataTable", {
      partitionKey: { name: "user", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "email", type: dynamodb.AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
    });

    userDataTable.addGlobalSecondaryIndex({
      indexName: "UserEmail",
      partitionKey: {
        name: "email",
        type: dynamodb.AttributeType.STRING,
      },
      projectionType: dynamodb.ProjectionType.ALL,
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
    const threadTable = new dynamodb.Table(this, "ThreadTable", {
      partitionKey: {
        name: "pk",
        type: dynamodb.AttributeType.STRING,
      },
      sortKey: {
        name: "sk",
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: BillingMode.PAY_PER_REQUEST,
    });
    threadTable.addLocalSecondaryIndex({
      indexName: "ThreadSorted",
      projectionType: dynamodb.ProjectionType.ALL,
      sortKey: { name: "actionDate", type: dynamodb.AttributeType.NUMBER },
    });
    threadTable.addGlobalSecondaryIndex({
      indexName: "Inviters",
      partitionKey: {
        name: "inviter",
        type: dynamodb.AttributeType.STRING,
      },
      sortKey: { name: "actionDate", type: dynamodb.AttributeType.NUMBER },
      projectionType: dynamodb.ProjectionType.ALL,
    });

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
      runtime: lambda.Runtime.NODEJS_22_X,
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
        THREAD_TABLE: threadTable.tableName,
      },
    });

    bucket.grantReadWrite(setBookmarkDataF);
    ignoreCommentsTable.grantReadWriteData(setBookmarkDataF);
    ignoreUsersTable.grantReadWriteData(setBookmarkDataF);
    threadTable.grantReadWriteData(setBookmarkDataF);

    const getBookmarkDataF = new NodejsFunction(this, "GetBookmarkData", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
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
        THREAD_TABLE: threadTable.tableName,
      },
    });

    bucket.grantRead(getBookmarkDataF);
    ignoreCommentsTable.grantReadData(getBookmarkDataF);
    ignoreUsersTable.grantReadData(getBookmarkDataF);
    threadTable.grantReadData(getBookmarkDataF);

    const ignoreWebsiteF = new NodejsFunction(this, "IgnoreWebsite", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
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
      runtime: lambda.Runtime.NODEJS_22_X,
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
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "startThreadHandler",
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
        PAGE_ARCHIVAL_QUEUE: pageArchivalQueue.queueUrl,
        THREAD_TABLE: threadTable.tableName,
      },
    });
    userDataTable.grantReadWriteData(startThreadF);
    startThreadF.role?.attachInlinePolicy(cognitoListUsersPolicy);
    threadTable.grantReadWriteData(startThreadF);

    const getThreadsF = new NodejsFunction(this, "GetThreads", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "getThreadsHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
        USER_DATA_TABLE: userDataTable.tableName,
        THREAD_TABLE: threadTable.tableName,
      },
    });
    userDataTable.grantReadData(getThreadsF);
    threadTable.grantReadData(getThreadsF);
    getThreadsF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const getPublicThreadAndStartIfNotExistsF = new NodejsFunction(
      this,
      "getPublicThreadAndStartIfNotExists",
      {
        memorySize: 1024,
        timeout: Duration.seconds(5),
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: "getPublicThreadAndStartIfNotExistsHandler",
        entry: path.join(__dirname, `/../resources/apigw.ts`),
        bundling: {
          minify: true,
          externalModules: ["aws-sdk"],
        },
        environment: {
          THREAD_TABLE: threadTable.tableName,
          USER_POOL_ID: process.env.USER_POOL_ID!,
          USER_POOL_NAME: process.env.USER_POOL_NAME!,
          USER_DATA_TABLE: userDataTable.tableName,
        },
      },
    );
    userDataTable.grantReadWriteData(getPublicThreadAndStartIfNotExistsF);
    threadTable.grantReadWriteData(getPublicThreadAndStartIfNotExistsF);
    getPublicThreadAndStartIfNotExistsF.role?.attachInlinePolicy(
      cognitoListUsersPolicy,
    );

    const inviteUserF = new NodejsFunction(this, "inviteUserToAThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "inviteUserToAThread",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_TABLE: threadTable.tableName,
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
        EMAIL_FROM: process.env.EMAIL_FROM!,
      },
    });
    threadTable.grantReadWriteData(inviteUserF);
    userDataTable.grantReadData(inviteUserF);
    inviteUserF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const acceptOrRejectThreadInvitationF = new NodejsFunction(
      this,
      "acceptOrRejectThreadInvitation",
      {
        memorySize: 1024,
        timeout: Duration.seconds(5),
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: "acceptOrRejectThreadInvitation",
        entry: path.join(__dirname, `/../resources/apigw.ts`),
        bundling: {
          minify: true,
          externalModules: ["aws-sdk"],
        },
        environment: {
          THREAD_TABLE: threadTable.tableName,
          USER_DATA_TABLE: userDataTable.tableName,
        },
      },
    );
    threadTable.grantReadWriteData(acceptOrRejectThreadInvitationF);
    userDataTable.grantReadData(acceptOrRejectThreadInvitationF);

    const getThreadInvitesF = new NodejsFunction(this, "getThreadInvites", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "getThreadInvites",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_TABLE: threadTable.tableName,
        USER_DATA_TABLE: userDataTable.tableName,
      },
    });

    userDataTable.grantReadData(getThreadInvitesF);
    threadTable.grantReadData(getThreadInvitesF);

    const getInvitedF = new NodejsFunction(this, "getInvited", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "getInvited",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_TABLE: threadTable.tableName,
        USER_DATA_TABLE: userDataTable.tableName,
      },
    });

    userDataTable.grantReadData(getInvitedF);
    threadTable.grantReadData(getInvitedF);

    const getContactsF = new NodejsFunction(this, "getContacts", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "getContacts",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        THREAD_TABLE: threadTable.tableName,
        USER_DATA_TABLE: userDataTable.tableName,
      },
    });

    userDataTable.grantReadData(getContactsF);
    threadTable.grantReadData(getContactsF);

    const visitThreadF = new NodejsFunction(this, "visitThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "visitThreadHandler",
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
    visitThreadF.role?.attachInlinePolicy(cognitoListUsersPolicy);
    threadTable.grantReadWriteData(visitThreadF);

    const getOneThreadF = new NodejsFunction(this, "getOneThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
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
      runtime: lambda.Runtime.NODEJS_22_X,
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
        EMAIL_FROM: process.env.EMAIL_FROM!,
        WELCOME_TEMPLATE: process.env.WELCOME_TEMPLATE!,
        IS_DEV: process.env.IS_DEV!,
        TEST_EMAIL: process.env.TEST_EMAIL!,
        PROMOTION_FINISHES_ON: process.env.PROMOTION_FINISHES_ON!,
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
        runtime: lambda.Runtime.NODEJS_22_X,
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
      },
    );

    //This lambda function should not be used in API gateway - only for integration with Payment processor and admin use
    const assignTierFunctionF = new NodejsFunction(this, "assignTier", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "assignTier",
      entry: path.join(__dirname, `/../resources/userCheck/index.ts`),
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

    const getUserDataF = new NodejsFunction(this, "getUserTier", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "getUserData",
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
    userDataTable.grantReadWriteData(getUserDataF);
    getUserDataF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const secret = new secretsmanager.Secret(this, "StripeKeys", {
      secretStringValue: new SecretValue(
        // The actual values entered from the console
        JSON.stringify({
          Publishable: "placeholder",
          Secret: "placeholder",
          WebHookSignature: "placeholder",
        }),
      ),
    });

    const deleteUserThreadF = new NodejsFunction(this, "DeleteThread", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "deleteUserThreadHandler",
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
    deleteUserThreadF.role?.attachInlinePolicy(cognitoListUsersPolicy);
    threadTable.grantReadWriteData(deleteUserThreadF);

    const forgetUserSiteF = new NodejsFunction(this, "ForgetSite", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "forgetUserSiteHandler",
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
    threadTable.grantReadWriteData(forgetUserSiteF);
    forgetUserSiteF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const startSubscriptionF = new NodejsFunction(this, "StartSubscription", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "startStripeSubscriptionSession",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
        STRIPE_SUCCESS_URL: process.env.STRIPE_SUCCESS_URL!,
        STRIPE_CANCEL_URL: process.env.STRIPE_CANCEL_URL!,
        SECRET_NAME: secret.secretName,
      },
    });

    secret.grantRead(startSubscriptionF);
    userDataTable.grantReadWriteData(startSubscriptionF);
    startSubscriptionF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const stripeWebhookF = new NodejsFunction(this, "StripeWebhook", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "stripeWebHookHandler",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        SECRET_NAME: secret.secretName,
        STRIPE_PRODUCT_ID_TIER1: process.env.STRIPE_PRODUCT_ID_TIER1!,
        STRIPE_PRODUCT_ID_TIER2: process.env.STRIPE_PRODUCT_ID_TIER2!,
        STRIPE_PRODUCT_ID_TIER3: process.env.STRIPE_PRODUCT_ID_TIER3!,
      },
    });

    secret.grantRead(stripeWebhookF);
    userDataTable.grantReadWriteData(stripeWebhookF);

    const updateSubscriptionF = new NodejsFunction(this, "UpdateSubscription", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "updateStripeSubscription",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
        STRIPE_RETURN_URL: process.env.STRIPE_RETURN_URL!,
        SECRET_NAME: secret.secretName,
      },
    });

    secret.grantRead(updateSubscriptionF);
    userDataTable.grantReadWriteData(updateSubscriptionF);
    updateSubscriptionF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const upgradeSubscriptionF = new NodejsFunction(
      this,
      "UpgradeSubscription",
      {
        memorySize: 1024,
        timeout: Duration.seconds(5),
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: "upgradeSubscription",
        entry: path.join(__dirname, `/../resources/apigw.ts`),
        bundling: {
          minify: true,
          externalModules: ["aws-sdk"],
        },
        environment: {
          USER_DATA_TABLE: userDataTable.tableName,
          USER_POOL_ID: process.env.USER_POOL_ID!,
          USER_POOL_NAME: process.env.USER_POOL_NAME!,
          STRIPE_RETURN_URL: process.env.STRIPE_RETURN_URL!,
          SECRET_NAME: secret.secretName,
        },
      },
    );

    secret.grantRead(upgradeSubscriptionF);
    userDataTable.grantReadWriteData(upgradeSubscriptionF);
    upgradeSubscriptionF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const changePasswordF = new NodejsFunction(this, "changePassword", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "changePassword",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    changePasswordF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const addTagsF = new NodejsFunction(this, "AddTags", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "addTags",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    userDataTable.grantReadWriteData(addTagsF);
    threadTable.grantReadWriteData(addTagsF);
    addTagsF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const removeTagsF = new NodejsFunction(this, "RemoveTags", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "removeTags",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    userDataTable.grantReadWriteData(removeTagsF);
    threadTable.grantReadWriteData(removeTagsF);
    removeTagsF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    const getFilteredThreadsByTagsF = new NodejsFunction(this, "GetFilteredThreadsByTags", {
      memorySize: 1024,
      timeout: Duration.seconds(5),
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "getFilteredThreadsByTags",
      entry: path.join(__dirname, `/../resources/apigw.ts`),
      bundling: {
        minify: true,
        externalModules: ["aws-sdk"],
      },
      environment: {
        USER_DATA_TABLE: userDataTable.tableName,
        THREAD_TABLE: threadTable.tableName,
        USER_POOL_ID: process.env.USER_POOL_ID!,
        USER_POOL_NAME: process.env.USER_POOL_NAME!,
      },
    });
    userDataTable.grantReadData(getFilteredThreadsByTagsF);
    threadTable.grantReadData(getFilteredThreadsByTagsF);
    getFilteredThreadsByTagsF.role?.attachInlinePolicy(cognitoListUsersPolicy);

    // TODO stripe lambda f grant read

    const startThreadIntegration = new HttpLambdaIntegration(
      "startThreadF",
      startThreadF,
    );

    const getThreadsIntegration = new HttpLambdaIntegration(
      "getThreadsF",
      getThreadsF,
    );

    const setBookmarkDataIntegration = new HttpLambdaIntegration(
      "setBookmarkDataF",
      setBookmarkDataF,
    );

    const getBookmarkDataIntegration = new HttpLambdaIntegration(
      "getBookmarkDataF",
      getBookmarkDataF,
    );

    const ignoreWebsiteIntegration = new HttpLambdaIntegration(
      "ignoreWebsiteF",
      ignoreWebsiteF,
    );
    const isWebsiteIgnoredIntegration = new HttpLambdaIntegration(
      "isWebsiteIgnoredF",
      isWebsiteIgnoredF,
    );

    const inviteUserIntegration = new HttpLambdaIntegration(
      "inviteUserF",
      inviteUserF,
    );

    const acceptOrRejectThreadInvitationIntegration = new HttpLambdaIntegration(
      "acceptOrRejectThreadInvitationF",
      acceptOrRejectThreadInvitationF,
    );

    const getThreadInvitesIntegration = new HttpLambdaIntegration(
      "getThreadInvites",
      getThreadInvitesF,
    );

    const getInvitedIntegration = new HttpLambdaIntegration(
      "getInvited",
      getInvitedF,
    );

    const getContactsIntegration = new HttpLambdaIntegration(
      "getContacts",
      getContactsF,
    );

    const visitThreadIntegration = new HttpLambdaIntegration(
      "visitThreadF",
      visitThreadF,
    );

    const getPublicThreadAndStartIfNotExistsIntegration =
      new HttpLambdaIntegration(
        "getPublicThreadAndStartIfNotExistsF",
        getPublicThreadAndStartIfNotExistsF,
      );

    const verifyUserIntegration = new HttpLambdaIntegration(
      "verifyUserF",
      verifyUserF,
    );

    const uploadBrowserThumbnailIntegration = new HttpLambdaIntegration(
      "uploadBrowserThumbnailF",
      uploadBrowserThumbnailF,
    );

    const getUserDataIntegration = new HttpLambdaIntegration(
      "getUserDataF",
      getUserDataF,
    );

    const forgetSiteIntegration = new HttpLambdaIntegration(
      "forgetUserSiteF",
      forgetUserSiteF,
    );

    const deleteThreadIntegration = new HttpLambdaIntegration(
      "deleteUserThreadF",
      deleteUserThreadF,
    );

    const getOneThreadIntegration = new HttpLambdaIntegration(
      "getOneThreadF",
      getOneThreadF,
    );

    const startSubscriptionIntegration = new HttpLambdaIntegration(
      "startSubscription",
      startSubscriptionF,
    );

    const stripeWebhookIntegration = new HttpLambdaIntegration(
      "stripeWebhook",
      stripeWebhookF,
    );

    const updateSubscriptionIntegration = new HttpLambdaIntegration(
      "updateSubscription",
      updateSubscriptionF,
    );

    const upgradeSubscriptionIntegration = new HttpLambdaIntegration(
      "upgradeSubscription",
      upgradeSubscriptionF,
    );

    const changePasswordIntegration = new HttpLambdaIntegration(
      "changePassword",
      changePasswordF,
    );

    const addTagsIntegration = new HttpLambdaIntegration(
      "addTags",
      addTagsF,
    );

    const removeTagsIntegration = new HttpLambdaIntegration(
      "removeTags",
      removeTagsF,
    );

    const getFilteredThreadsByTagsIntegration = new HttpLambdaIntegration(
      "getFilteredThreadsByTags",
      getFilteredThreadsByTagsF,
    );
    
    const httpApi = new HttpApi(this, "HttpApi");

    httpApi.addRoutes({
      path: "/api/set-bookmark-data",
      methods: [HttpMethod.POST],
      integration: setBookmarkDataIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-bookmark-data",
      methods: [HttpMethod.GET],
      integration: getBookmarkDataIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/is-website-ignored",
      methods: [HttpMethod.GET],
      integration: isWebsiteIgnoredIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/ignore-website",
      methods: [HttpMethod.POST],
      integration: ignoreWebsiteIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/start-thread",
      methods: [HttpMethod.POST],
      integration: startThreadIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-threads",
      methods: [HttpMethod.GET],
      integration: getThreadsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-public-thread-and-start-if-not-exists",
      methods: [HttpMethod.GET],
      integration: getPublicThreadAndStartIfNotExistsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/invite-user",
      methods: [HttpMethod.POST],
      integration: inviteUserIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/accept-or-reject-thread-invitation",
      methods: [HttpMethod.POST],
      integration: acceptOrRejectThreadInvitationIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-invites",
      methods: [HttpMethod.GET],
      integration: getThreadInvitesIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-invited",
      methods: [HttpMethod.GET],
      integration: getInvitedIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-contacts",
      methods: [HttpMethod.GET],
      integration: getContactsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/visit-thread",
      methods: [HttpMethod.POST],
      integration: visitThreadIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/verify-user",
      methods: [HttpMethod.POST],
      integration: verifyUserIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/upload-browser-thumbnail",
      methods: [HttpMethod.POST],
      integration: uploadBrowserThumbnailIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-user-data",
      methods: [HttpMethod.GET],
      integration: getUserDataIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/forget-site",
      methods: [HttpMethod.POST],
      integration: forgetSiteIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/delete-thread",
      methods: [HttpMethod.POST],
      integration: deleteThreadIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-one-thread",
      methods: [HttpMethod.GET],
      integration: getOneThreadIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/start-subscription",
      methods: [HttpMethod.POST],
      integration: startSubscriptionIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/stripe-webhook",
      integration: stripeWebhookIntegration,
    });

    httpApi.addRoutes({
      path: "/api/update-subscription",
      methods: [HttpMethod.POST],
      integration: updateSubscriptionIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/upgrade-subscription",
      methods: [HttpMethod.POST],
      integration: upgradeSubscriptionIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/change-password",
      methods: [HttpMethod.POST],
      integration: changePasswordIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/add-tags",
      methods: [HttpMethod.POST],
      integration: addTagsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/remove-tags",
      methods: [HttpMethod.POST],
      integration: removeTagsIntegration,
      authorizer,
    });

    httpApi.addRoutes({
      path: "/api/get-filtered-threads-by-tags",
      methods: [HttpMethod.GET],
      integration: getFilteredThreadsByTagsIntegration,
      authorizer,
    });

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

    const sendMailPolicy = new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ["ses:SendEmail", "ses:SendRawEmail", "ses:SendTemplatedEmail"],
      resources: [`*`],
    });

    inviteUserF.addToRolePolicy(sendMailPolicy);
    verifyUserF.addToRolePolicy(sendMailPolicy);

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

    new CfnOutput(this, "httpApiId", {
      value: httpApi.apiId,
      description: "HTTPApi apiId",
      exportName: "httpApiId",
    });
  }
}
