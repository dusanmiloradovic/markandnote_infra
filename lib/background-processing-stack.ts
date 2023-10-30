import {
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_ec2 as ec2,
  aws_iam as iam,
  aws_logs as logs,
  aws_s3 as s3,
  aws_s3_deployment as s3Deploy,
  aws_sqs as sqs,
  aws_route53 as route53,
  aws_certificatemanager as acm,
  Duration,
  Fn,
  RemovalPolicy,
  Stack,
  StackProps,
} from "aws-cdk-lib";
import { Construct } from "constructs";

import {
  AllowedMethods,
  CachedMethods,
  OriginRequestPolicy,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { readFileSync } from "fs";
import { Effect, PolicyDocument, PolicyStatement } from "aws-cdk-lib/aws-iam";
import { HttpMethods } from "aws-cdk-lib/aws-s3";
import { CloudFrontTarget } from "aws-cdk-lib/aws-route53-targets";

export class BackgroundProcessingStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const bucket = new s3.Bucket(this, "PrivateSavedPages", {
      cors: [
        {
          allowedMethods: [HttpMethods.GET],
          allowedOrigins: ["*"],
          allowedHeaders: ["*"],
        },
      ],
      publicReadAccess: false,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.RETAIN,
      accessControl: s3.BucketAccessControl.PRIVATE,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
    });

    const thumbnailQueueArn = Fn.importValue("thumbnailQueueArn");
    const pageArchivalQueueArn = Fn.importValue("pageArchivalQueueArn");
    const httpApiId = Fn.importValue("httpApiId");
    const thumbnailQueue = sqs.Queue.fromQueueArn(
      this,
      "ThumbnailQueue",
      thumbnailQueueArn
    );
    const thumbnailQueueUrl = thumbnailQueue.queueUrl;
    const pageArchivalQueue = sqs.Queue.fromQueueArn(
      this,
      "PageArchivalQueue",
      pageArchivalQueueArn
    );
    const pageArchivalQueueUrl = pageArchivalQueue.queueUrl;
    const cloudfrontOAI = new cloudfront.OriginAccessIdentity(
      this,
      "CloudFrontOriginAccessIdentity"
    );
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ["s3:GetObject"],
        resources: [bucket.arnForObjects("*")],
        principals: [
          new iam.CanonicalUserPrincipal(
            cloudfrontOAI.cloudFrontOriginAccessIdentityS3CanonicalUserId
          ),
        ],
      })
    );

    // const responseHeaderPolicyOld = new cloudfront.ResponseHeadersPolicy(
    //     this,
    //     "SecurityHeadersResponseHeaderPolicy",
    //     {
    //         comment: "Security headers response header policy",
    //         securityHeadersBehavior: {
    //             contentSecurityPolicy: {
    //                 override: true,
    //                 contentSecurityPolicy: "default-src 'self'",
    //             },
    //             strictTransportSecurity: {
    //                 override: true,
    //                 accessControlMaxAge: Duration.days(2 * 365),
    //                 includeSubdomains: true,
    //                 preload: true,
    //             },
    //             contentTypeOptions: {
    //                 override: true,
    //             },
    //             referrerPolicy: {
    //                 override: true,
    //                 referrerPolicy:
    //                 cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
    //             },
    //             xssProtection: {
    //                 override: true,
    //                 protection: true,
    //                 modeBlock: true,
    //             },
    //             // frameOptions: {
    //             //   override: true,
    //             //   frameOption: cloudfront.HeadersFrameOption.DENY
    //             // } // think more, maybe frame from the site itself
    //         },
    //     }
    // );

    const cloudfrontDistribution = new cloudfront.Distribution(
      this,
      "CloudFrontDistribution",
      {
        defaultRootObject: "index.html",
        defaultBehavior: {
          origin: new origins.S3Origin(bucket, {
            originAccessIdentity: cloudfrontOAI,
          }),
          originRequestPolicy: OriginRequestPolicy.CORS_S3_ORIGIN,
          responseHeadersPolicy: ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS,
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: AllowedMethods.ALLOW_GET_HEAD_OPTIONS, // needed for cors
          cachedMethods: CachedMethods.CACHE_GET_HEAD_OPTIONS, // needed for cors
        },
      }
    );

    const vpc = new ec2.Vpc(this, "pages-processing-vpc", {
      ipAddresses: ec2.IpAddresses.cidr("10.0.0.0/16"),
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", cidrMask: 24, subnetType: ec2.SubnetType.PUBLIC },
      ],
    });

    const backgroundProcessSG = new ec2.SecurityGroup(
      this,
      "pages-processing-sg",
      {
        vpc,
        allowAllOutbound: true,
      }
    );

    backgroundProcessSG.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(3000),
      "Allow test express server"
    );
    backgroundProcessSG.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(22),
      "Allow SSH"
    );

    const ec2PolicyDocument = new PolicyDocument({
      statements: [
        new PolicyStatement({
          resources: [`${bucket.bucketArn}/*`],
          actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
          effect: Effect.ALLOW,
        }),
        new PolicyStatement({
          resources: [thumbnailQueueArn, pageArchivalQueueArn],
          actions: ["sqs:receiveMessage", "sqs:deleteMessage"],
          effect: Effect.ALLOW,
        }),
      ],
    });

    const backgroundProcessRole = new iam.Role(
      this,
      "background-process-role",
      {
        assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
        inlinePolicies: { s3Policy: ec2PolicyDocument },
      }
    );

    const backgroundProcessingEc2Instance = new ec2.Instance(
      this,
      "background-processing-ec2-instance",
      {
        instanceName: `new-instance-${new Date().getMilliseconds()}`,
        vpc,
        securityGroup: backgroundProcessSG,
        instanceType: ec2.InstanceType.of(
          ec2.InstanceClass.T2,
          ec2.InstanceSize.MICRO
        ), //TODO change this in settings
        role: backgroundProcessRole,
        machineImage: ec2.MachineImage.latestAmazonLinux2(),
        keyName: "background-processing",
        userDataCausesReplacement: true,
      }
    );

    const logGroup = new logs.LogGroup(this, "BackgroundProcessing", {
      logGroupName: "BackgroundProcessing",
    });
    logGroup.grantWrite(new iam.ServicePrincipal("ec2.amazonaws.com"));
    logGroup.grantWrite(backgroundProcessRole);

    let userDataScript = readFileSync("./lib/user-data.sh", "utf8");
    userDataScript = userDataScript.replace("${s3Bucket}", bucket.bucketName);
    userDataScript = userDataScript.replace(
      "${thumbnailQueueUrl}",
      thumbnailQueueUrl
    );
    userDataScript = userDataScript.replace(
      "${pageArchivalQueueUrl}",
      pageArchivalQueueUrl
    );
    // console.log(userDataScript);
    backgroundProcessingEc2Instance.addUserData(userDataScript);

    const webSiteBucket = new s3.Bucket(this, "Website", {
      publicReadAccess: false,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.RETAIN,
      accessControl: s3.BucketAccessControl.PRIVATE,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
    });

    new s3Deploy.BucketDeployment(this, "DeployWebsite", {
      sources: [s3Deploy.Source.asset(process.env.WEBSITE_LOCAL_FILES!)],
      destinationBucket: webSiteBucket,
    });

    const apiCachePolicy = new cloudfront.CachePolicy(this, "ApiCachePolicy", {
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList("Authorization"),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.all(),
      enableAcceptEncodingBrotli: true,
      enableAcceptEncodingGzip: true,
      minTtl: Duration.seconds(0),
      maxTtl: Duration.seconds(1),
      defaultTtl: Duration.seconds(0),
    });

    const webSiteCertificate = acm.Certificate.fromCertificateArn(this,"Certificate",process.env.CERTIFICATE_ARN!);

    const fullCloudFrontDistribution = new cloudfront.Distribution(
      this,
      "MarkAndNoteDistribution",
      {
        defaultRootObject: "index.html",
        domainNames: [process.env.DOMAIN_NAME!],
        certificate: webSiteCertificate,
        defaultBehavior: {
          origin: new origins.S3Origin(webSiteBucket),
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        additionalBehaviors: {
          "*.html": {
            origin: new origins.S3Origin(webSiteBucket),
            viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          },
          "thumbnails/*": {
            origin: new origins.S3Origin(bucket, {
              originAccessIdentity: cloudfrontOAI,
            }),
            cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
            originRequestPolicy: OriginRequestPolicy.CORS_S3_ORIGIN,
            responseHeadersPolicy: ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS,
            viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            allowedMethods: AllowedMethods.ALLOW_GET_HEAD_OPTIONS, // needed for cors
            cachedMethods: CachedMethods.CACHE_GET_HEAD_OPTIONS, // needed for cors
          },
          "api/*": {
            origin: new origins.HttpOrigin(
              `${httpApiId}.execute-api.${Stack.of(this).region}.amazonaws.com`
            ),
            allowedMethods: AllowedMethods.ALLOW_ALL,
            cachePolicy: apiCachePolicy,
          },
        },
      }
    );

    const hostedZone = route53.HostedZone.fromHostedZoneAttributes(
      this,
      "existingHostedZone",
      {
        hostedZoneId: process.env.HOSTED_ZONE_ID!,
        zoneName: process.env.DOMAIN_NAME!,
      }
    );

    const aliasRecord = new route53.ARecord(this, "CFAliasRecord", {
      target: route53.RecordTarget.fromAlias(
        new CloudFrontTarget(fullCloudFrontDistribution)
      ),
      zone: hostedZone
    });
    // const myHostedZone = new route53.HostedZone(this, "HostedZone", {
    //   zoneName: process.env.DOMAIN_NAME!,
    // });
    // new acm.Certificate(this, "Certificate", {
    //   domainName: process.env.DOMAIN_NAME!,
    //   certificateName: "Hello World Service", // Optionally provide an certificate name
    //   validation: acm.CertificateValidation.fromDns(myHostedZone),
    // });
  }
}
