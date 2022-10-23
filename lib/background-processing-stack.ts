import {Stack, StackProps, Duration, aws_s3 as s3} from "aws-cdk-lib";
import {Construct} from "constructs";
import {IBucket} from "aws-cdk-lib/aws-s3/lib/bucket";

export class BackgroundProcessingStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);
    const bucket: IBucket = new s3.Bucket(this, "PrivateSavedPages", {
      enforceSSL: true,
    });
  }
}
