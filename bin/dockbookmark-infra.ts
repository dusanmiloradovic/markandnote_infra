#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import {AppStack} from '../lib/app-stack';
import {BackgroundProcessingStack} from "../lib/background-processing-stack";

require("dotenv").config();

const app = new cdk.App();
new AppStack(app, 'DockbookmarkInfraStack');
new BackgroundProcessingStack(app, "BackgroundProcessingStack");
