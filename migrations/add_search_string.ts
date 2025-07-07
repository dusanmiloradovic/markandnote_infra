import {
    ScanCommand,
    ScanCommandInput,
    UpdateCommand,
    UpdateCommandInput,
    UpdateCommandOutput
} from "@aws-sdk/lib-dynamodb";
import {ddbDocClient} from "../resources/bookmarkData/utils/dynamodb";
import {ThreadInfo} from "../resources/bookmarkData/comments/threadInfo";
import {remove as removeAccents} from "remove-accents";

const threadTable = process.env.THREAD_TABLE;

async function addSearchString(threadInfo: ThreadInfoWithKeys) {
    console.log(threadInfo);
    const searchString = removeAccents(threadInfo.threadName?.toLowerCase()  + " " + threadInfo.pageTitle?.toLowerCase());
    console.log(searchString);
    const updateInput: UpdateCommandInput = {
        TableName: threadTable,
        Key: {"pk": threadInfo.pk, "sk": threadInfo.sk},
        UpdateExpression: "set #search = :searchString",
        ExpressionAttributeNames: {"#search": "search"},
        ExpressionAttributeValues: {
            ":searchString": searchString
        }
    }
    await ddbDocClient.send(new UpdateCommand(updateInput));
}

type ThreadInfoWithKeys = ThreadInfo & {
    pk: string,
    sk: string
}

async function topLevelScan(ExclusiveStartKey?: Record<string, any>) {
    const scanCommandInput: ScanCommandInput = {
        TableName: threadTable,
        FilterExpression: "begins_with(#pk, :pk)",
        ExpressionAttributeNames: {"#pk": "pk"},
        ExpressionAttributeValues: {":pk": "U_"},
        ExclusiveStartKey,
    };

    const scanCommand = new ScanCommand(scanCommandInput);

    const result = await ddbDocClient.send(scanCommand);
    if (!result.Items) {
        console.log("Nothing to process, existing");
        return;
    }
    for (const item of result.Items) {
        const threadInfo: ThreadInfoWithKeys = item as ThreadInfoWithKeys;
        await addSearchString(threadInfo);
    }
    if (result.LastEvaluatedKey) {
        await topLevelScan(result.LastEvaluatedKey);
    }
}

topLevelScan()
    .then(() => {
        console.log("Finished top level scan, exiting");
    })
    .catch((err) => console.error(err));