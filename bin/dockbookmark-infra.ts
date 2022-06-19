#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { DockbookmarkInfraStack } from '../lib/dockbookmark-infra-stack';

const app = new cdk.App();
new DockbookmarkInfraStack(app, 'DockbookmarkInfraStack');
