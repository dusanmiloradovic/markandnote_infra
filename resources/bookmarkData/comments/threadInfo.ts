import {
    DeleteCommand,
    DeleteCommandInput,
    GetCommand,
    GetCommandInput,
    GetCommandOutput,
    PutCommand,
    QueryCommand, QueryCommandInput,
    QueryCommandOutput,
    UpdateCommand,
    UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {ddbDocClient} from "../utils/dynamodb";
import {hash} from "../utils/strings";
import {getDisplayNameFromUserId} from "../userDetails";
import {
    SendMessageCommand,
    SendMessageCommandInput,
    SQSClient,
} from "@aws-sdk/client-sqs";
import {getUserDbData} from "../../userCheck";
import md5 = require("md5");
import {remove as removeAccents} from "remove-accents";

const thumbnailQueue = process.env.THUMBNAIL_QUEUE;
const pageArchivalQueue = process.env.PAGE_ARCHIVAL_QUEUE;
const threadTable = process.env.THREAD_TABLE;

const PAGE_SIZE = 20;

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
    threadId: string,
    user: string,
    threadInfo: ThreadInfo
) {

    await ddbDocClient.send(
        new PutCommand({
            TableName: threadTable,
            Item: {
                pk: `T_${threadId}`,
                sk: `T_${threadId}`,
                ...threadInfo,
            },
            ConditionExpression: "attribute_not_exists(pk)"
        })
    );

    await addUserToAThread(user, threadId, threadInfo);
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
    tags?: string[];
}

// we will store this data in thread access table
// so we can get in one query all the display data
export interface ThreadInfoDisplay {
    threadName: string;
    pageTitle: string; // compressed
    actionDate: number; // depending on the context, the date when the user accepted, we don't care when the thread was created
    threadId: string;
    thumbnailKey?: string;
    isOwner: boolean;
    tags?: string[];
}

type ThreadInfoDisplayWithSearch = ThreadInfoDisplay & {
    search: string;
}

export type ThreadInfoDisplayWithAccept = ThreadInfoDisplay & {
    invitedUser?: string;
    invitedUserDisplayName?: string;
    inviter?: string;
    inviterDisplayName?: string;
    accepted?: boolean;
    declined?: boolean;
};

export interface Contact {
    user: string;
    displayName: string;
    connectedOn: ISODateTime;
}

export async function startPublicThread(
    user: string,
    siteurl: string,
    pageTitle: string,
    tags?: string[]
): Promise<ThreadInfo> {
    try {
        let threadId = +hash(siteurl) + "_public";
        const ownerName = await getDisplayNameFromUserId(user);
        const threadInfo: ThreadInfo = {
            owner: user,
            siteurl,
            started: new Date().toISOString(),
            threadName: "public",
            threadId,
            ownerName: ownerName ?? user,
            pageTitle,
            tags,
        };
        await putThreadInfo(threadId, user, threadInfo);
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
    email: string, //user email, so I can get his tier from the table
    siteurl: string,
    pageTitle: string,
    threadName: string,
    threadDescription?: string,
    tags?: string[],
): Promise<ThreadInfo> {
    const dbUser = await getUserDbData(user, email);
    const tier = dbUser?.usertype;
    if (!tier || tier === "freeTier") {
        throw new Error("Free tier user can't start the private thread");
        //All the other tiers have the access to this
    }

    const threadId = hash(siteurl) + "_" + threadName; //thread names unique for url, not globally
    const threadInfo: ThreadInfo = {
        owner: user,
        siteurl,
        started: new Date().toISOString(),
        threadName: threadName,
        description: threadDescription,
        ownerName: (await getDisplayNameFromUserId(user)) ?? user,
        threadId,
        pageTitle,
        tags,
    };
    await putThreadInfo(threadId, user, threadInfo);
    // await postUrlToThumbnailQueue(siteurl);
    // Instead, we use the direct upload form the browser. Keep it commented just in case
    await postUrlToPageArchivalQueue(siteurl);
    // TODO check does user has permissions to archive page and access archived pages
    return threadInfo;
}

export async function addUserToAThread(
    user: string,
    threadId: string,
    _threadInfo?: ThreadInfo
) {
    // When the user opens a plugin for a certain page (for example, he highlights something on the page, or highlights and click comment)
    // first the existing thread ids are pulled for the plugin, and then , for public thread we just add the user for the existing thread
    //for the private thread, there must be an invite for the user, so when he opens a page, we should give some notifications or just displayed the
    //page with comments normally, and let the user switch between the threads

    // THIS is effectively an user invite without the email, when he goes to page, he will see the list of thread he can join

    const threadInfo = _threadInfo ?? (await getThreadInfoRecord(threadId));
    if (!threadInfo) {
        return;
    }

    const threadDisplayData: ThreadInfoDisplayWithSearch = {
        actionDate: new Date().getTime(),
        isOwner: threadInfo.owner === user,
        pageTitle: threadInfo.pageTitle,
        threadName: threadInfo.threadName,
        thumbnailKey: md5(threadInfo.siteurl),
        threadId,
        search: removeAccents(threadInfo.threadName.toLowerCase() + " " + threadInfo.pageTitle.toLowerCase()),
    };
    const pk = `U_${user}`;
    const sk = `T_${threadId}`;
    const putCommandInput = {
        Item: {pk, sk, ...threadDisplayData},
        TableName: threadTable,
        ConditionExpression: "attribute_not_exists(pk)"
    };
    const putCommand = new PutCommand(putCommandInput);
    await ddbDocClient.send(putCommand);
}


export async function hasAccessToThread(
    user: string,
    threadId: string
): Promise<boolean> {
    console.log(`Checking on ${threadTable} does "${user}" has access to thread "${threadId}"`);
    const getCommandInput: GetCommandInput = {
        TableName: threadTable,
        Key: {
            pk: `U_${user}`,
            sk: `T_${threadId}`,
        },
    };

    const getCommand: GetCommand = new GetCommand(getCommandInput);
    const output = await ddbDocClient.send(getCommand);
    if (output && output.Item) {
        return true;
    }
    console.log(output);
    console.log(`User ${user} doesn't have access to thread ${threadId}`);
    return false;
}

export async function getListOfThreads(
    user: string,
    siteurl: string,
    _next?: Record<string, any>,
): Promise<ListOfThreadsResponse> {
    // This is called from extension, just in case we have the cursor here, most probably we should limit the number of threads for one site
    console.log(
        `Getting the list of allowed threads for the user ${user} and ${siteurl}`
    );
    const threadNameStart = `T_${hash(siteurl)}_`;
    const queryCommand: QueryCommand = new QueryCommand({
        TableName: threadTable,
        IndexName: "ThreadSorted",
        KeyConditionExpression: "#pk = :pk",
        FilterExpression: "begins_with(#sk,:threadNameStart)",
        ExpressionAttributeValues: {
            ":pk": `U_${user}`,
            ":threadNameStart": threadNameStart,
        },
        ExpressionAttributeNames: {"#pk": "pk", "#sk": "sk"},
        ScanIndexForward: false, //the newest items come first
        ExclusiveStartKey: _next,
    });

    let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);

    if (!output.Items || output.Items.length === 0) {
        return {threads: [], next: undefined};
    }
    console.log(`Returning the list of threads for ${user} and ${siteurl}`);
    const next = output.LastEvaluatedKey;
    const threads = output.Items.map((item) => {
        return {
            threadId: item.threadId,
            isOwner: item.isOwner,
            threadName: item.threadName,
            actionDate: item.actionDate,
            thumbnailKey: `thumbnails/${item.thumbnailKey}.jpg`,
            pageTitle: item.pageTitle,
        };
    });
    return {next, threads};
}

interface ListOfThreadsResponse {
    threads: ThreadInfoDisplay[];
    next?: Record<string, any>;
}

export interface ListOfThreadsParams {
    user: string;
    query?: string;
    tags?: string[];
    next?: Record<string, any>;
}


export async function getListOfThreadsForUser(
    {
        user,
        query,
        next
    }: ListOfThreadsParams
): Promise<ListOfThreadsResponse> {
    // the difference from the previous function is that this one may be called infrequently and cached in the browser
    // when the user navigates any site it will check the local cache, and if there is access to the site,
    // the content will be loaded (comments and highlights)

    console.log(`Getting the list of allowed threads for the user ${user}`);
    let queryCommandInput: QueryCommandInput = {
        TableName: threadTable,
        IndexName: "ThreadSorted",
        KeyConditionExpression: "#pk = :pk",
        ExpressionAttributeValues: {":pk": `U_${user}`},
        ExpressionAttributeNames: {"#pk": "pk"},
        ScanIndexForward: false, //the newest items come first
        Limit: PAGE_SIZE,
        ExclusiveStartKey: next,
    };
    if (query) {
        // I have to store the search field separately, because no-one is going to case case-sensitive search
        queryCommandInput = {
            ...queryCommandInput,
            FilterExpression: "contains(#querycol,:query)",
            ExpressionAttributeValues: {
                ...queryCommandInput.ExpressionAttributeValues,
                ":query": removeAccents(query.toLowerCase()),
            },
            ExpressionAttributeNames: {...queryCommandInput.ExpressionAttributeNames, "#querycol": "search"}
        }
    }
    const queryCommand: QueryCommand = new QueryCommand(queryCommandInput);
    let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
    if (!output.Items || output.Items.length === 0) {
        return {threads: [], next: undefined};
    }
    console.log(`Got the list of allowed threads ${output.Items.length}`);
    const _next = output.LastEvaluatedKey;
    const threads = output.Items.map((item) => {
        return {
            threadId: item.threadId,
            isOwner: item.isOwner,
            threadName: item.threadName,
            actionDate: item.actionDate,
            thumbnailKey: `thumbnails/${item.thumbnailKey}.jpg`,
            pageTitle: item.pageTitle,
        };
    });
    return {next: _next, threads};
}

export async function getPublicThreadAndStartIfNotExists(
    user: string,
    siteurl: string,
    pageTitle: string,
    tags?: string[],
): Promise<ThreadInfo> {
    // for public threads there is no need to allow the user to access, anyone can access and comment
    // we have upon first call to this function to insert an item into table ThreadAccess
    // so next time it will come, and it will come with get list of threads lambda
    // For the public thread the key is always hash(url)+"_public"\
    console.log(`Starting public thread for user ${user} and ${siteurl}`);
    const threadId = hash(siteurl) + "_public";
    console.log(`threadid:${threadId}`);
    const data: GetCommandOutput = await ddbDocClient.send(
        new GetCommand({
            TableName: threadTable,
            Key: {pk: `T_${threadId}`, sk: `T_${threadId}`},
        })
    );
    if (data.Item) {
        console.log(`thread exists, adding a user to a thread ${threadId}`);
        await addUserToAThread(user, threadId);
        return data.Item.threadInfo;
    }
    console.log(`Thread not exists, ${user}.. ${threadId}`);
    return await startPublicThread(user, siteurl, pageTitle, tags);
}

export async function visitThread(user: string, threadId: string) {
    // updates the time of the access to a thread, user will see the list of his most recent
    // visited discussions on the website
    const updateItemInput: UpdateCommandInput = {
        TableName: threadTable,
        Key: {
            pk: `U_${user}`,
            sk: `T_${threadId}`,
        },
        UpdateExpression: "SET actionDate=:lastVisit",
        ExpressionAttributeValues: {":lastVisit": new Date().getTime()},
    };
    await ddbDocClient.send(new UpdateCommand(updateItemInput));
}

export async function deleteThread(user: string, threadId: string) {
    const pk = `U_${user}`;
    const sk = `T_${threadId}`;
    const deleteItemInput: DeleteCommandInput = {
        TableName: threadTable,
        Key: {
            pk,
            sk,
        },
    };
    await ddbDocClient.send(new DeleteCommand(deleteItemInput));
    return true;
}

export async function forgetSite(user: string, url: string) {
    const {threads} = await getListOfThreads(user, url);
    await Promise.all(
        threads.map(async (t) => {
            return deleteThread(user, t.threadId);
        })
    );
}

export async function isOwner(
    user: string,
    threadId: string
): Promise<boolean> {
    const getCommandInput: GetCommandInput = {
        TableName: threadTable,
        Key: {pk: `U_${user}`, sk: `T_${threadId}`},
    };
    const result = await ddbDocClient.send(new GetCommand(getCommandInput));

    if (!result.Item) {
        return false;
    }
    return result.Item.isOwner;
}

export async function getThreadInfoRecord(
    threadId: string
): Promise<ThreadInfo | undefined> {
    const rez = await ddbDocClient.send(
        new GetCommand({
            TableName: threadTable,
            Key: {pk: `T_${threadId}`, sk: `T_${threadId}`},
        })
    );
    return rez?.Item?.threadInfo;
}

export async function getOneThreadInfo(
    user: string,
    threadId: string
): Promise<ThreadInfo | undefined> {
    let rez = await ddbDocClient.send(
        new GetCommand({
            TableName: threadTable,
            Key: {pk: `U_${user}`, sk: `T_${threadId}`},
        })
    );
    if (!rez.Item) {
        return undefined;
    }
    return getThreadInfoRecord(threadId);
}


export async function manipulateTags(
    user: string,
    threadId: string,
    tags: string[],
    command: "add" | "remove"
) {
    const rez = await ddbDocClient.send(
        new GetCommand({
            TableName: threadTable,
            Key: {pk: `U_${user}`, sk: `T_${threadId}`},
        })
    );
    if (!rez.Item) {
        return false;
    }
    const threadInfo: ThreadInfo = rez.Item.threadInfo;
    if (!threadInfo) {
        return false;
    }
    const existingTags = threadInfo.tags ?? [];
    let _tags: Set<string> = new Set(existingTags);
    for (const t of tags) {
        if (command === "add") {
            _tags.add(t);
        } else if (command === "remove") {
            _tags.delete(t);
        }
    }
    const nt = Array.from(_tags);
    const updateItemInput: UpdateCommandInput = {
        TableName: threadTable,
        Key: {
            pk: `U_${user}`,
            sk: `T_${threadId}`,
        },
        UpdateExpression: "SET tags=:tags",
        ExpressionAttributeValues: {":tags": nt},
    };
    await ddbDocClient.send(new UpdateCommand(updateItemInput));
    return true;
}

export async function addTagstoThreadInfo(
    user: string,
    threadId: string,
    tags: string[],
) {
    return manipulateTags(user, threadId, tags, "add");
}

export async function removeTagsfromThreadInfo(
    user: string,
    threadId: string,
    tags: string[],
) {
    return manipulateTags(user, threadId, tags, "remove");
}

export async function getThreadsByTags(
    {
        user,
        tags,
        next
    }: ListOfThreadsParams
): Promise<ListOfThreadsResponse> {
    // must have at least one tag, it should be checked on the client side
    if (!tags || tags.length === 0) {
        return {threads: [], next: undefined};
    }

    // Build dynamic filter expression for multiple tags
    const filterConditions = tags.map((_, index) => `contains(#tags, :tag${index})`);
    const filterExpression = filterConditions.join(' OR '); // Use OR for any tag match
    
    // Build expression attribute values
    const expressionAttributeValues: Record<string, any> = {":pk": `U_${user}`};
    tags.forEach((tag, index) => {
        expressionAttributeValues[`:tag${index}`] = tag;
    });

    const queryCommandInput: QueryCommandInput = {
        TableName: threadTable,
        IndexName: "ThreadSorted",
        KeyConditionExpression: "#pk = :pk",
        FilterExpression: filterExpression,
        ExpressionAttributeValues: expressionAttributeValues,
        ExpressionAttributeNames: {"#pk": "pk", "#tags": "tags"},
        ScanIndexForward: false,
        Limit: PAGE_SIZE,
        ExclusiveStartKey: next,
    };

    const queryCommand: QueryCommand = new QueryCommand(queryCommandInput);
    let output: QueryCommandOutput = await ddbDocClient.send(queryCommand);
    
    if (!output.Items || output.Items.length === 0) {
        return {threads: [], next: undefined};
    }
    
    const threads = output.Items.map((item) => ({
        threadId: item.threadId,
        isOwner: item.isOwner,
        threadName: item.threadName,
        actionDate: item.actionDate,
        thumbnailKey: `thumbnails/${item.thumbnailKey}.jpg`,
        pageTitle: item.pageTitle,
        tags: item.tags
    }));

    return {next: output.LastEvaluatedKey, threads};
}