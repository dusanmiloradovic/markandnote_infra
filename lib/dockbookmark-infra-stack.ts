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
import { RemovalPolicy, CfnOutput } from "aws-cdk-lib";
import * as path from "path";
import {
  UserPoolClientIdentityProvider,
  UserPoolIdentityProvider,
} from "aws-cdk-lib/aws-cognito";

const GOOGLE_CLIENT_ID =
  "REMOVED.apps.googleusercontent.com";
const GOOGLE_CLIENT_SECRET = "GOCSPX-***REMOVED***";
//const REDIRECT_URL =
//  "chrome-extension://glnnejaceblefjkiegedcfeikgggjkcl/popup.html";
const REDIRECT_URL = "https://maximoplus.com"; //see what happens

//TODO add to secrets manager

export class DockbookmarkInfraStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    //    const userPoolClient = cognito.UserPoolClient.fromUserPoolClientId(
    //      this,
    //      "my-dockbook-appclient id",
    //      "6du6995d4kbn53gfqq4qfhd9f7"
    //    );

    //    const integratedUserPool = new cognito.UserPool(this, "tagit-userpool", {
    //      selfSignUpEnabled: true,
    //      signInAliases: {
    //        email: true,
    //      },
    //      autoVerify: {
    //        email: true,
    //      },
    //      standardAttributes: {
    //        fullname: {
    //          required: true,
    //          mutable: true,
    //        },
    //      },
    //      passwordPolicy: {
    //        minLength: 6,
    //        requireLowercase: true,
    //        requireDigits: true,
    //        requireUppercase: false,
    //        requireSymbols: false,
    //      },
    //      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
    //      removalPolicy: RemovalPolicy.RETAIN,
    //    });
    //    //TODO check how to configure SES for email sending https://bobbyhadz.com/blog/aws-cdk-cognito-user-pool-example
    //
    //    const googleIdentityProvider = new cognito.UserPoolIdentityProviderGoogle(
    //      this,
    //      "google",
    //      {
    //        userPool: integratedUserPool,
    //        clientSecret: GOOGLE_CLIENT_SECRET,
    //        clientId: GOOGLE_CLIENT_ID,
    //        scopes: ["email", "openid", "phone"],
    //        attributeMapping: {
    //          email: cognito.ProviderAttribute.GOOGLE_EMAIL,
    //          fullname: cognito.ProviderAttribute.GOOGLE_NAME,
    //          phoneNumber: cognito.ProviderAttribute.GOOGLE_PHONE_NUMBERS,
    //        },
    //      }
    //    );
    //    const standardCognitoAttributes = {
    //      givenName: true,
    //      familyName: true,
    //      email: true,
    //      emailVerified: true,
    //      address: true,
    //      birthdate: true,
    //      gender: true,
    //      locale: true,
    //      middleName: true,
    //      fullname: true,
    //      nickname: true,
    //      phoneNumber: true,
    //      phoneNumberVerified: true,
    //      profilePicture: true,
    //      preferredUsername: true,
    //      profilePage: true,
    //      timezone: true,
    //      lastUpdateTime: true,
    //      website: true,
    //    };
    //
    //    const clientReadAttributes = new cognito.ClientAttributes().withStandardAttributes(
    //      standardCognitoAttributes
    //    );
    //    const clientWriteAttributes = new cognito.ClientAttributes().withStandardAttributes(
    //      {
    //        ...standardCognitoAttributes,
    //        emailVerified: false,
    //        phoneNumberVerified: false,
    //      }
    //    );
    //
    //    const userPoolClient = new cognito.UserPoolClient(
    //      this,
    //      "tagit-userpool-client",
    //      {
    //        userPool: integratedUserPool,
    //        authFlows: {
    //          adminUserPassword: true,
    //          custom: true,
    //          userSrp: true,
    //        },
    //        supportedIdentityProviders: [
    //          cognito.UserPoolClientIdentityProvider.COGNITO,
    //          UserPoolClientIdentityProvider.GOOGLE,
    //        ],
    //        oAuth: {
    //          callbackUrls: [REDIRECT_URL],
    //        },
    //        readAttributes: clientReadAttributes,
    //        writeAttributes: clientWriteAttributes,
    //      }
    //    );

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

    //    new CfnOutput(this, "userPoolId", {
    //      value: integratedUserPool.userPoolId,
    //    });
    //    new CfnOutput(this, "userPoolClientId", {
    //      value: userPoolClient.userPoolClientId,
    //    });
  }
}
