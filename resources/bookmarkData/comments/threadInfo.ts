import {
    DeleteCommand,
    DeleteCommandInput,
    GetCommand,
    GetCommandInput,
    GetCommandOutput,
    PutCommand,
    PutCommandInput,
    QueryCommand,
    QueryCommandOutput,
    UpdateCommand,
    UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {ddbDocClient} from "../utils/dynamodb";
import {hash} from "../utils/strings";
import {getUserDetailsFromUserId} from "../userDetails";
import {
    SendMessageCommand,
    SendMessageCommandInput,
    SQSClient,
} from "@aws-sdk/client-sqs";
import {UpdateItemInput} from "@aws-sdk/client-dynamodb";
import {getUserTier} from "../../apigw";
import {getTier} from "../userCheck";

const md5 = require("md5");

const tagThreadTable = process.env.TAG_THREAD_TABLE;
const threadAccessTable = process.env.THREAD_ACCESS_TABLE;
const thumbnailQueue = process.env.THUMBNAIL_QUEUE;
const pageArchivalQueue = process.env.PAGE_ARCHIVAL_QUEUE;

const SQS = new SQSClient({region: "us-east-1"});

async function postUrlToThumbnailQueue(url: string) {
    const sendMessageCommandInput: SendMessageCommandInput = {
        QueueUrl: thumbnailQueue,
        MessageBody: url,
    };
    await SQS.send(new SendMessageCommand(sendMessageCommandInput));
}

async function postUrlToPageArchivalQueue(url: string) {
    const sendMessageCommandInput: SendMessageCommandInput = {
        QueueUrl: pageArchivalQueue,
        MessageBody: url,
    };
    await SQS.send(new SendMessageCommand(sendMessageCommandInput));
}

async function putThreadInfo(
    url: string,
    threadId: string,
    user: string,
    threadInfo: ThreadInfo
) {
    await ddbDocClient.send(
        new PutCommand({
            TableName: tagThreadTable,
            Item: {
                siteurl: url,
                threadId,
                created: user,
                threadInfo,
            },
        })
    );

    let pci: PutCommandInput = {
        TableName: threadAccessTable,
        Item: {
            user,
            threadId,
            siteurl: url,
            createdOn: new Date().getTime(),
        },
    };

    await ddbDocClient.send(new PutCommand(pci));
}

type ISODateTime = string;

export interface ThreadInfo {
    siteurl: string;
    threadName: string;
    description?: string;
    started: ISODateTime;
    owner: string;
    ownerName: string;
    threadId: string;
    pageTitle: string;
    thumbnailKey?: string;
}

async function getUserNameFromUserId(user: string) {
    console.log(`Getting the user display names for ${user}`);
    const userDetails = await getUserDetailsFromUserId(user);
    console.log(userDetails);
    const ownerName = userDetails?.filter((ud) => {
        return ud.Name === "name";
    })[0].Value;
    console.log(`Got the ownerName ${ownerName}`);
    return ownerName;
}

export async function startPublicThread(
    user: string,
    siteurl: string,
    pageTitle: string
): Promise<ThreadInfo> {
    try {
        let threadId = +hash(siteurl) + "_public";
        const queryCommand: QueryCommand = new QueryCommand({
            TableName: tagThreadTable,
            KeyConditionExpression: "siteurl = :siteurl",
            FilterExpression: "threadInfo.threadName = :threadName",
            ExpressionAttributeValues: {
                ":siteurl": siteurl,
                ":threadName": "public",
            },
        });
        let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
        if (output.Items && output.Items.length !== 0) {
            //if no output, can create the public
            // in the future think about the scenario of creating two public threads
            console.log("The items that already exist for this url");
            for (const i of output.Items) {
                console.log(i);
            }
            throw Error(`Public thread already exists for this web page`);
        }
        const ownerName = await getUserNameFromUserId(user);
        const threadInfo: ThreadInfo = {
            owner: user,
            siteurl,
            started: new Date().toISOString(),
            threadName: "public",
            threadId,
            ownerName: ownerName ?? user,
            pageTitle,
        };

        await putThreadInfo(siteurl, threadId, user, threadInfo);
        // await postUrlToThumbnailQueue(siteurl);
        // Instead, we use the direct upload form the browser. Keep it commented just in case

        return threadInfo;
    } catch (e) {
        console.log("got the exception while starting the public thread  ");
        console.log(e);
        throw e;
    }
}

export async function startPrivateThread(
    user: string,
    email:string, //user email, so I can get his tier from the table
    siteurl: string,
    pageTitle: string,
    threadName: string,
    threadDescription?: string
): Promise<ThreadInfo> {
    const tier = await getTier(user,email);
    if (!tier || tier === "freeTier"){
        throw new Error("Free tier user can't start the private thread");
        //All the other tiers have the access to this
    }

    const threadId = hash(siteurl) + "_" + threadName; //thread names unique for url, not globally
    const queryCommand: QueryCommand = new QueryCommand({
        TableName: tagThreadTable,
        KeyConditionExpression: "siteurl = :siteurl and threadId=:threadId",
        ExpressionAttributeValues: {":siteurl": siteurl, ":threadId": threadId},
    });
    let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
    if (output.Items?.length !== 0) {
        //if no output, can create the public
        // in the future think about the scenario of creating two public threads
        throw Error(`Thread with the same name already exists for this url`);
    }
    const threadInfo: ThreadInfo = {
        owner: user,
        siteurl,
        started: new Date().toISOString(),
        threadName: threadName,
        description: threadDescription,
        ownerName: (await getUserNameFromUserId(user)) ?? user,
        threadId,
        pageTitle,
    };
    await putThreadInfo(siteurl, threadId, user, threadInfo);
    // await postUrlToThumbnailQueue(siteurl);
    // Instead, we use the direct upload form the browser. Keep it commented just in case
    await postUrlToPageArchivalQueue(siteurl);
    // TODO check does user has permissions to archive page and access archived pages
    return threadInfo;
}

export async function addUserToAThread(
    user: string,
    siteurl: string,
    threadId: string
) {
    // When the user opens a plugin for a certain page (for example, he highlights something on the page, or highlights and click comment)
    // first the existing thread ids are pulled for the plugin, and then , for public thread we just add the user for the existing thread
    //for the private thread, there must be an invite for the user, so when he opens a page, we should give some notifications or just displayed the
    //page with comments normally, and let the user switch between the threads

    // THIS is effectively an user invite without the email, when he goes to page, he will see the list of thread he can join

    let pci: PutCommandInput = {
        TableName: threadAccessTable,
        Item: {
            user,
            threadId,
            siteurl,
            lastVisit: new Date().getTime(),
            createdOn:  new Date().getTime(),
        },
    };

    await ddbDocClient.send(new PutCommand(pci));
}

export async function addTemporaryUserToAThread(
    userEmail: string,
    siteurl: string,
    threadId: string
) {
    console.log(
        `Trying to add the temporary user ${userEmail} for site ${siteurl} to a thread ${threadId}`
    );
    // if the user is not yet registered, we will insert his email instead until he registers, than that will be updated to his userid
    let pci: PutCommandInput = {
        TableName: threadAccessTable,
        Item: {
            user: userEmail,
            threadId,
            siteurl,
            temporary: true,
            addedTemporaryOn: new Date().getTime()
        },
    };

    await ddbDocClient.send(new PutCommand(pci));
}

async function extractThreadInfo(
    output: QueryCommandOutput
): Promise<ThreadInfo[]> {
    const rez = await Promise.all(
        output.Items!.map(async (item) => {
            console.log(item);
            const threadId: string = item.threadId;
            const siteurl: string = item.siteurl;
            const paused: boolean = item.paused;
            if (!siteurl || !threadId || paused) {
                return null;
            }
            console.log(`Extracting the ThreadInfo for ${threadId} and ${siteurl}`);
            const getCommandInput: GetCommandInput = {
                Key: {siteurl, threadId},
                TableName: tagThreadTable,
            };
            const getCommand = new GetCommand(getCommandInput);
            let _threadInfo: GetCommandOutput = await ddbDocClient.send(getCommand);
            console.log("Got the threadInfo ok");
            const threadInfo: ThreadInfo = _threadInfo.Item?.threadInfo;
            if (!threadInfo) {
                return null;
            }
            threadInfo.ownerName =
                (await getUserNameFromUserId(threadInfo.owner)) ?? "";
            threadInfo.thumbnailKey = "thumbnails/" + md5(siteurl) + ".jpg";
            return threadInfo;
        })
    );
    return rez.filter((x) => x !== null) as ThreadInfo[];
}

export async function hasAccessToThread(
    user: string,
    threadId: string
): Promise<boolean> {
    const getCommandInput: GetCommandInput = {
        TableName: threadAccessTable,
        Key: {
            user,
            threadId,
        },
    };

    const getCommand: GetCommand = new GetCommand(getCommandInput);
    const output = await ddbDocClient.send(getCommand);
    if (output && output.Item) {
        return true;
    }
    console.log(`User ${user} doesn't have access to thread ${threadId}`);
    return false;
}

export async function getListOfThreads(
    user: string,
    siteurl: string,
    includeForgotten?: boolean
): Promise<ThreadInfo[]> {
    const queryCommand: QueryCommand = new QueryCommand({
        TableName: tagThreadTable,
        KeyConditionExpression: "siteurl = :siteurl",
        ExpressionAttributeValues: {
            ":siteurl": siteurl,
        },
    });
    let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);

    if (!output.Items || output.Items.length === 0) {
        return [];
    }
    console.log(`Returning the list of threads for ${user} and ${siteurl}`);
    let ret: ThreadInfo[] = [];

    for (const item of output.Items) {
        const threadId: string = item.threadId;
        const paused: boolean = !includeForgotten && item.paused;
        let access = !paused && (await hasAccessToThread(user, threadId));
        if (!paused && threadId.endsWith("_public")) {
            console.log("Granting the access to the public thread to the user");
            if (!access) {
                await addUserToAThread(user, siteurl, threadId);
            }
            access = true;
        }
        if (!access) {
            continue;
        }
        const threadInfo = item.threadInfo as ThreadInfo;
        threadInfo.ownerName =
            (await getUserNameFromUserId(threadInfo.owner)) ?? "";
        ret = [...ret, threadInfo];
    }
    return ret;
}

export async function getListOfThreadForUser(
    user: string
): Promise<ThreadInfo[]> {
    // the difference from the previous function is that this one may be called infrequently and cached in the browser
    // when the user navigates any site it will check the local cache, and if there is access to the site,
    // the content will be loaded (comments and highlights)

    console.log(`Getting the list of allowed threads for the user ${user}`);
    const queryCommand: QueryCommand = new QueryCommand({
        TableName: threadAccessTable,
        IndexName: "ThreadAccessSorted",
        KeyConditionExpression: "#user = :user",
        ExpressionAttributeValues: {":user": user},
        ExpressionAttributeNames: {"#user": "user"},
        ScanIndexForward: false, //the newest itmes come first
    });
    let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
    if (!output.Items || output.Items.length === 0) {
        return [];
    }
    console.log(`Got the list of allowed threads ${output.Items.length}`);
    return await extractThreadInfo(output);
}

export async function getPublicThreadAndStartIfNotExists(
    user: string,
    siteurl: string,
    pageTitle: string
): Promise<ThreadInfo> {
    // for public threads there is no need to allow the user to access, anyone can access and comment
    // we have upon first call to this function to insert an item into table ThreadAccess
    // so next time it will come, and it will come with get list of threads lambda
    // For the public thread the key is always hash(url)+"_public"\
    const data: GetCommandOutput = await ddbDocClient.send(
        new GetCommand({
            TableName: tagThreadTable,
            Key: {threadId: hash(siteurl) + "_public", siteurl},
        })
    );
    if (data.Item) {
        await addUserToAThread(user, siteurl, hash(siteurl) + "_public");
        return data.Item.threadId;
    }
    return await startPublicThread(user, pageTitle, siteurl);
}

export async function visitThread(user: string, threadId: string) {
    // updates the time of the access to a thread, user will see the list of his most recent
    // visited discussions on the website
    const updateItemInput: UpdateCommandInput = {
        TableName: threadAccessTable,
        Key: {
            user,
            threadId,
        },
        UpdateExpression: "SET lastVisit=:lastVisit",
        ExpressionAttributeValues: {":lastVisit": new Date().getTime()},
    };
    await ddbDocClient.send(new UpdateCommand(updateItemInput));
}

export async function deleteThread(user: string, threadId: string){
    const deleteItemInput: DeleteCommandInput ={
        TableName: threadAccessTable,
        Key: {
            user,
            threadId,
        },
    }
    await ddbDocClient.send(new DeleteCommand(deleteItemInput));
    return true;
}

export async function forgetSite(user: string, url: string){
    const threads = await getListOfThreads(user, url, true);
    await Promise.all(threads.map(async (t)=>{
        return deleteThread(user, t.threadId);
    }));
}


export async function toggleForgetAllDiscussionsForSite(
    user: string,
    url: string,
    forget: boolean
) {
    const threads = await getListOfThreads(user, url, true);
    await Promise.all(
        threads.map(async (t) => {
            const updateCommand: UpdateCommandInput = {
                TableName: threadAccessTable,
                Key: {user, threadId: t.threadId},
                UpdateExpression: "SET paused=:paused",
                ExpressionAttributeValues: {":paused": forget},
            };
            return await ddbDocClient.send(new UpdateCommand(updateCommand));
        })
    );
}

export async function isOwner(user: string, url: string, threadId: string) {
    const getCommandInput: GetCommandInput = {
        TableName: tagThreadTable,
        Key: {siteurl: url, threadId},
    };
    const result = await ddbDocClient.send(new GetCommand(getCommandInput));
    if (!result?.Item?.threadInfo?.owner) {
        return false;
    }
    return result.Item.threadInfo.owner === user;
}

export async function getThreadInfo(
    user: string,
    threadId: string
): Promise<ThreadInfo | undefined> {
    const rez = await ddbDocClient.send(
        new GetCommand({
            TableName: threadAccessTable,
            Key: {
                user,
                threadId,
            },
        })
    );
    if (!rez.Item) {
        return undefined;
    }
    const siteurl = rez.Item.siteurl;
    const threadAccessOutput = await ddbDocClient.send(
        new GetCommand({
            TableName: tagThreadTable,
            Key: {siteurl, threadId},
        })
    );
    const threadInfo = threadAccessOutput?.Item?.threadInfo;
    if (threadInfo){
        threadInfo.thumbnailKey =  "thumbnails/" + md5(siteurl) + ".jpg";
    }
    return threadInfo;
}
