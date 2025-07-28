import {
    APIGatewayEvent,
    APIGatewayProxyEventQueryStringParameters,
    APIGatewayProxyEventV2WithJWTAuthorizer,
    APIGatewayProxyResultV2,
} from "aws-lambda";
import {Comment} from "./bookmarkData/external-types";
import {
    changeExistingUserPassword,
    getUserDetailsFromApiEvent,
    getUserFromApiEvent,
    WRONG_USER_RESPONSE,
} from "./bookmarkData/userDetails";
import {AWSJsonResponse} from "./bookmarkData/types";
import {
    getComments,
    ignoreCommentForUser,
    ignoreCommentUser,
    setPendingComment,
    updateComment,
} from "./bookmarkData/comments";
import {ignoreWebsite, isWebsiteIgnored} from "./bookmarkData/ignore";
import {
    addTagstoThreadInfo,
    deleteThread,
    forgetSite,
    getListOfThreads,
    getListOfThreadsForUser,
    getOneThreadInfo,
    getPublicThreadAndStartIfNotExists, getThreadsByTags,
    hasAccessToThread, removeTagsfromThreadInfo,
    startPrivateThread,
    startPublicThread,
    ThreadInfo,
    visitThread,
} from "./bookmarkData/comments/threadInfo";
import {
    acceptOrRejectInvite,
    getAllInvites,
    getInvitedUsers, getUserContacts,
    inviteToAThread,
} from "./bookmarkData/invite";
import {addTagsToUser, checkIfUserInDb, getUserDbData} from "./userCheck";
import {sendThumbnailDataToProcessing} from "./bookmarkData/browserGeneratedThumbnail";
import {startSubscription} from "./stripe/createSession";
import {processWebhookEvent} from "./stripe/webhook";
import {changeSubscription} from "./stripe/changeSubscription";
import {upgradeStripeSubscription} from "./stripe/upgradeSubscription";

const invalidUserResponse = {
    body: JSON.stringify({
        message: "Invalid user",
    }),
    statusCode: 500,
};

export const setCommentsHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    try {
        console.log("event", event);
        const Bucket: string = process.env.BUCKET!;
        const body = event.body;
        const comment: Comment[] = JSON.parse(body!);
        const user = getUserFromApiEvent(event);
        const userDetails = await getUserDetailsFromApiEvent(event);
        if (comment.length == 0 || !userDetails) {
            return {
                body: JSON.stringify({message: "Empty input"}),
                statusCode: 500,
            };
        }
        for (let c of comment) {
            if (!(await hasAccessToThread(user, c.threadId))) {
                return {
                    body: JSON.stringify({message: "Access denied"}),
                    statusCode: 403,
                };
            }
            const Key = c.threadId + "/" + c.uid;

            let rez: AWSJsonResponse | null = null;
            if (c.status == "pendingPost") {
                //for new post we have to get the info from the current user
                c.user = user;
                c.displayname = userDetails!.displayname;
                rez = await setPendingComment(c, Bucket, Key);
            }
            if (c.status == "pendingUpdate") {
                c.status = "posted";
                if (user != c.user) {
                    return WRONG_USER_RESPONSE;
                }
                rez = await updateComment(c, Bucket, Key);
            }
            if (c.status == "pendingDeletion") {
                if (user != c.user) {
                    return WRONG_USER_RESPONSE;
                }
                c.status = "deleted";
                rez = await updateComment(c, Bucket, Key);
            }
            if (c.status == "pendingIgnore") {
                c.status = "posted"; //may be visible for others
                await ignoreCommentForUser(user, c);
                rez = await updateComment(c, Bucket, Key);
            }

            if (c.status == "pendingFlagUser") {
                c.status = "posted";
                await ignoreCommentUser(user, c);
                rez = await updateComment(c, Bucket, Key);
            }
            if (rez && rez!.statusCode == 500) {
                console.log(`Error when invoking for ${c.uid},${rez.body}`);
                return rez;
            }
        }

        return {
            body: JSON.stringify({message: "Successful lambda invocation"}),
            statusCode: 200,
        };
    } catch (e: any) {
        return {
            body: e.message,
            statusCode: 500,
        };
    }
};

export const getCommentsHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    try {
        const user = getUserFromApiEvent(event);
        const Bucket: string = process.env.BUCKET!;
        const qryParams: APIGatewayProxyEventQueryStringParameters =
            event.queryStringParameters!;
        const threadId = qryParams["threadId"];
        if (!threadId) {
            return {
                body: JSON.stringify({message: "No threadId"}),
                statusCode: 500,
            };
        }
        const comments = await getComments(Bucket, threadId, user);
        return {body: JSON.stringify(comments), statusCode: 200};
    } catch (e: any) {
        return {body: e.message ?? e, statusCode: 500};
    }
};

export const isWebSiteIgnoredHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const url = qryParams["url"];
    if (!url) {
        return {
            body: JSON.stringify({message: "Empty input"}),
            statusCode: 500,
        };
    }
    const res = await isWebsiteIgnored(user, url);
    return {body: JSON.stringify(res), statusCode: 200};
};

export const ignoreWebSiteHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const url = qryParams["url"];
    if (!url) {
        return {
            body: JSON.stringify({message: "Empty input"}),
            statusCode: 500,
        };
    }
    await ignoreWebsite(user, url);
    return {body: JSON.stringify("ok"), statusCode: 200};
};

export const startThreadHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const user = userDetails.userid;
    const email = userDetails.email;

    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const url = qryParams["url"];

    if (!url || url === "undefined") {
        return {
            body: JSON.stringify({message: "Missing url"}),
            statusCode: 500,
        };
    }
    const pageTitle = qryParams["pageTitle"] ?? url;
    console.log("The query params for startThreadHandler");
    console.log(qryParams);
    const privateThread = qryParams["private"];
    let threadName = qryParams["threadName"];
    let threadDescription = qryParams["threadDescription"];
    let _tags = qryParams["tags"];
    let tags: string[] | undefined;
    if (_tags) {
        tags = JSON.parse(_tags);
    }

    threadName = threadName?.trim(); // looks like cloudfront might pass some extra space here
    threadDescription = threadDescription?.trim();
    if (!privateThread || privateThread === "false") {
        console.log(
            `Starting the public thread with the user ${user} and url ${url}`,
        );
        try {
            const threadId = await startPublicThread(user, url, pageTitle, tags);
            return {body: JSON.stringify(threadId), statusCode: 200};
        } catch (e: any) {
            return {body: JSON.stringify({message: e.message}), statusCode: 500};
        }
    }
    if (!threadName) {
        return {
            body: JSON.stringify({
                message: "Missing Thread name for private thread",
            }),
            statusCode: 500,
        };
    }

    let threadInfo: ThreadInfo;
    try {
        threadInfo = await startPrivateThread(
            user,
            email,
            url,
            pageTitle,
            threadName,
            threadDescription,
            tags,
        );
    } catch (e: any) {
        return {body: JSON.stringify({message: e.message}), statusCode: 500};
    }
    return {body: JSON.stringify(threadInfo), statusCode: 200};
};

export const getThreadsHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters | undefined =
        event.queryStringParameters;
    const url = qryParams && qryParams["url"];

    // Extract pagination parameters
    const _nextToken = qryParams && qryParams["nextToken"];
    const nextToken = _nextToken ? JSON.parse(_nextToken) : undefined;
    const searchString = qryParams && qryParams["search"];

    const result = url
        ? await getListOfThreads(user, url)
        : await getListOfThreadsForUser({user, next: nextToken, query: searchString});

    return {
        body: JSON.stringify(result),
        headers: {
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Allow-Origin": "http://localhost:3000",
            "Access-Control-Allow-Methods": "OPTIONS,POST,GET",
        },
        statusCode: 200,
    };
};

export const visitThreadHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters | undefined =
        event.queryStringParameters;
    const threadId = qryParams && qryParams["threadId"];
    if (!threadId) {
        return {
            body: JSON.stringify({message: "Missing threadId"}),
            statusCode: 500,
        };
    }
    await visitThread(user, threadId);
    return {body: JSON.stringify("OK"), statusCode: 200};
};

export const getPublicThreadAndStartIfNotExistsHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const url = qryParams["url"];

    if (!url) {
        return {
            body: JSON.stringify({message: "Missing url"}),
            statusCode: 500,
        };
    }

    const pageTitle = qryParams["pageTitle"] ?? url;
    let _tags = qryParams["tags"];
    let tags: string[] | undefined;
    if (_tags) {
        tags = JSON.parse(_tags);
    }
    const threadInfo = await getPublicThreadAndStartIfNotExists(
        user,
        url,
        pageTitle,
        tags,
    );
    return {
        statusCode: 200,
        body: JSON.stringify(threadInfo),
    };
};

export const inviteUserToAThread = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const user = userDetails.userid;
    const userEmail = userDetails.email; //need this to verify the tier information in the database
    const body = event.body;
    const {email, threadId, url, message, invitedUser} = JSON.parse(body!!);
    try {
        const userId = await inviteToAThread(
            user,
            userEmail,
            url,
            threadId,
            message,
            email,
            invitedUser,
        );
        return {
            statusCode: 200,
            body: JSON.stringify(userId),
        };
    } catch (e: any) {
        console.error(e);
        return {body: JSON.stringify({message: e.message, cause: e.cause}), statusCode: 500};
    }
};

export const acceptOrRejectThreadInvitation = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const body = event.body;
    const {invitedUser, threadId, accept} = JSON.parse(body!!);
    await acceptOrRejectInvite(user, invitedUser, threadId, accept);
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
};

export const getThreadInvites = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const invitedUser = qryParams && qryParams["user"];
    //we can list the invites for the temporary user as well.
    // TODO change the function to check if the user is temporary or not
    const _user = invitedUser ?? user;
    const invites = await getAllInvites(_user);
    return {
        statusCode: 200,
        body: JSON.stringify(invites),
    };
};

export const getInvited = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const invitedUsers = await getInvitedUsers(user);
    return {
        statusCode: 200,
        body: JSON.stringify(invitedUsers),
    };
};

export const getContacts = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const contacts = await getUserContacts(user);
    return {
        statusCode: 200,
        body: JSON.stringify(contacts),
    };
};

export const getThreadInfo = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const threadId = qryParams && qryParams["threadId"];
    if (!threadId) {
        return {
            statusCode: 500,
            body: JSON.stringify({message: "Invalid threadId"}),
        };
    }
    const oneThread = await getOneThreadInfo(user, threadId);
    return {
        statusCode: 200,
        body: JSON.stringify(oneThread),
    };
};

export const verifyUser = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    await checkIfUserInDb(event);
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
};

export const uploadBrowserThumbnail = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const {url, imageData} = JSON.parse(event.body!);
    await sendThumbnailDataToProcessing(url, imageData);
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
};

export const getUserData = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return {
            statusCode: 200,
            body: JSON.stringify(undefined),
        };
    }
    const userId = userDetails.userid;
    const email = userDetails.email;
    const tier = await getUserDbData(userId, email);
    return {
        statusCode: 200,
        body: JSON.stringify(tier),
    };
};

export const deleteUserThreadHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const threadId = qryParams["threadId"];
    if (!threadId) {
        return {
            body: JSON.stringify({
                message: "Invalid thread",
            }),
            statusCode: 500,
        };
    }
    const userId = userDetails.userid;
    await deleteThread(userId, threadId);
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
};

export const forgetUserSiteHandler = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const url = qryParams["url"];
    if (!url) {
        return {
            body: JSON.stringify({
                message: "No site",
            }),
            statusCode: 500,
        };
    }
    const userId = userDetails.userid;
    await forgetSite(userId, url);
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
};

export const startStripeSubscriptionSession = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const productId = qryParams["productid"];
    const rez = await startSubscription(
        userDetails.userid,
        userDetails.email,
        productId!,
    );
    return {
        statusCode: 200,
        body: JSON.stringify({location: rez.url!}),
    };
};

export const stripeWebHookHandler = async (
    event: APIGatewayEvent,
): Promise<APIGatewayProxyResultV2> => {
    const headers = event.headers;
    const body = event.body;
    if (!body) {
        return {
            statusCode: 500,
            body: JSON.stringify("Stripe didn't send body with webhook"),
        };
    }
    await processWebhookEvent(headers, body);
    return {
        statusCode: 200,
    };
};

export const updateStripeSubscription = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const stripeUrl = await changeSubscription(
        userDetails.userid,
        userDetails.email,
    );
    return {
        statusCode: 200,
        body: JSON.stringify({location: stripeUrl}),
    };
};


export const upgradeSubscription = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const priceId = qryParams["priceId"];
    await upgradeStripeSubscription(
        userDetails.userid,
        userDetails.email,
        priceId!,
    );
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
};

export const changePassword = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    try {
        await changeExistingUserPassword(event);
    } catch (e: any) {
        if (!e.message && !e.errorMessage) {
            throw e;
        }
        return {
            body: JSON.stringify({message: e.message || e.errorMessage}),
            statusCode: 500,
        };
    }
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
};

export const addTags = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const _tags = qryParams["tags"];
    const threadId = qryParams["threadId"];
    if (!_tags || !threadId) {
        return {
            body: "Missing tags",
            statusCode: 500,
        }
    }
    const tags: string[] = JSON.parse(_tags);
    await addTagsToUser(userDetails.userid, userDetails.email, tags);
    await addTagstoThreadInfo(userDetails.userid, threadId, tags);
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
}

export const removeTags = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
    const userDetails = await getUserDetailsFromApiEvent(event);
    if (!userDetails) {
        return invalidUserResponse;
    }
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const _tags = qryParams["tags"];
    const threadId = qryParams["threadId"];
    if (!_tags || !threadId) {
        return {
            body: "Missing tags",
            statusCode: 500,
        }
    }
    const tags: string[] = JSON.parse(_tags);
    // keep all the tags in user table even if no threads with the tags are there
    await removeTagsfromThreadInfo(userDetails.userid, threadId, tags);
    return {
        statusCode: 200,
        body: JSON.stringify("OK"),
    };
}

export const getFilteredThreadsByTags = async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
): Promise<APIGatewayProxyResultV2> => {
    const user = getUserFromApiEvent(event);
    const qryParams: APIGatewayProxyEventQueryStringParameters =
        event.queryStringParameters!;
    const _tags = qryParams["tags"];
    const _nextToken = qryParams && qryParams["nextToken"];
    const nextToken = _nextToken ? JSON.parse(_nextToken) : undefined;

    if (!_tags) {
        return {
            body: "Missing tags",
            statusCode: 500,
        }
    }
    const tags = JSON.parse(_tags) as string[];
    const result = await getThreadsByTags({user, tags, next: nextToken});
    return {
        body:JSON.stringify(result),
        statusCode: 200,
    };
}