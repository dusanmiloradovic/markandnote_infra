#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import {AppStack} from '../lib/app-stack';
import {BackgroundProcessingStack} from "../lib/background-processing-stack";

require("dotenv").config();

const app = new cdk.App();

const appStack = new AppStack(app, 'DockbookmarkInfraStack');
const backgroundStack  = new BackgroundProcessingStack(app, "BackgroundProcessingStack");
backgroundStack.addDependency(appStack);

