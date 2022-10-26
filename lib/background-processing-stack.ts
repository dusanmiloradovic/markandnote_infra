import {Stack, StackProps, Duration, aws_s3 as s3, RemovalPolicy} from "aws-cdk-lib";
import {Construct} from "constructs";
import {IBucket} from "aws-cdk-lib/aws-s3/lib/bucket";
import {aws_cloudfront as cloudfront} from "aws-cdk-lib";
import {aws_cloudfront_origins as origins} from "aws-cdk-lib";
import {aws_iam as iam} from "aws-cdk-lib";
import {ViewerProtocolPolicy} from "aws-cdk-lib/aws-cloudfront";
import {aws_ec2 as ec2} from "aws-cdk-lib";
import {readFileSync} from "fs";

export class BackgroundProcessingStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);
    const bucket: IBucket = new s3.Bucket(this, "PrivateSavedPages", {
      publicReadAccess: false,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.RETAIN,
      accessControl: s3.BucketAccessControl.PRIVATE,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
    });

    const cloudfrontOAI = new cloudfront.OriginAccessIdentity(
      this, 'CloudFrontOriginAccessIdentity');
    bucket.addToResourcePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [bucket.arnForObjects('*')],
      principals: [new iam.CanonicalUserPrincipal(cloudfrontOAI.cloudFrontOriginAccessIdentityS3CanonicalUserId)],
    }));

    const responseHeaderPolicy = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeadersResponseHeaderPolicy', {
      comment: 'Security headers response header policy',
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          override: true,
          contentSecurityPolicy: "default-src 'self'"
        },
        strictTransportSecurity: {
          override: true,
          accessControlMaxAge: Duration.days(2 * 365),
          includeSubdomains: true,
          preload: true
        },
        contentTypeOptions: {
          override: true
        },
        referrerPolicy: {
          override: true,
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN
        },
        xssProtection: {
          override: true,
          protection: true,
          modeBlock: true
        },
        // frameOptions: {
        //   override: true,
        //   frameOption: cloudfront.HeadersFrameOption.DENY
        // } // think more, maybe frame from the site itself
      }
    });

    const cloudfrontDistribution = new cloudfront.Distribution(this, 'CloudFrontDistribution', {
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: new origins.S3Origin(bucket, {
          originAccessIdentity: cloudfrontOAI
        }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: responseHeaderPolicy
      },
    });

    const vpc = new ec2.Vpc(this, "pages-processing-vpc", {
      cidr: "10.0.0.0/16",
      natGateways: 0,
      subnetConfiguration: [
        {name: "public", cidrMask: 24, subnetType: ec2.SubnetType.PUBLIC}
      ]
    });

    const backgroundProcessSG = new ec2.SecurityGroup(this, "pages-processing-sg", {
      vpc,
      allowAllOutbound: true
    });

    backgroundProcessSG.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(3000), "Allow test express server");
    backgroundProcessSG.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(22), "Allow SSH");

    const backgroundProcessRole=new iam.Role(this,"background-process-role",{
      assumedBy:new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies:[
        iam.ManagedPolicy.fromAwsManagedPolicyName("AmazonS3FullAccess")
      ]
    });


    const backgroudProcessingEc2Instance=new ec2.Instance(this,"background-processing-ec2-instance",{
      vpc,
      securityGroup:backgroundProcessSG,
      instanceName:"background-processing-instance",
      instanceType:ec2.InstanceType.of(ec2.InstanceClass.T2,ec2.InstanceSize.MICRO), //TODO change this in settings
      machineImage:ec2.MachineImage.latestAmazonLinux({
        generation: ec2.AmazonLinuxGeneration.AMAZON_LINUX_2,
      }),
      keyName:"background-processing"
    });

    const userDataScript = readFileSync('./lib/user-data.sh', 'utf8');
    // 👇 add the User Data script to the Instance
    backgroudProcessingEc2Instance.addUserData(userDataScript);

  }


}
