import * as dotenv from "dotenv";

dotenv.config();
import express from "express";
import { Parser } from "fast-mhtml";
import puppeteer from "puppeteer-extra";

const StealthPlugin = require("puppeteer-extra-plugin-stealth");
puppeteer.use(StealthPlugin());
import * as fs from "node:fs/promises";
import { Browser } from "puppeteer";
import { uploadOneFile } from "./s3-utils";
import {receiveAndProcessArchivePageMessage, receiveAndProcessThumbnailMessage} from "./sqs-reveivers";

const app = express();
const port = 3000;

const _browser: Promise<Browser> = puppeteer.launch();

const cyrb53 = (str, seed = 0) => {
  let h1 = 0xdeadbeef ^ seed,
    h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) {
    ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }

  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};

const urlRewriter = (url: string): string => {
  const removedQry = url.split("?")[0].split("#")[0];
  const lI = removedQry.lastIndexOf("/");
  const firstPart = removedQry.substring(0, lI);
  const lastPart = removedQry.substring(lI + 1);
  return cyrb53(firstPart) + lastPart;
};

const parser = new Parser({ rewriteFn: urlRewriter });

async function convertMhtmlToHtml(
  encUrl: string,
  fileName: string
): Promise<string> {
  const pathToFile = `./out/${encUrl}`;
  const content = await fs.readFile(pathToFile + "/" + fileName);
  const splitFiles = parser.parse(content).rewrite().spit();
  let outFileName = "";
  const waitAll = Promise.all<void>(
    splitFiles.map((f, index) => {
      const _f = index === 0 ? { ...f, filename: "index.html" } : f;
      if (index === 0) {
        outFileName = `${encUrl}/${_f.filename};`;
      }
      return uploadOneFile(encUrl, _f);
    })
  );

  await waitAll;
  await fs.rm(pathToFile + "/" + fileName);
  return outFileName;
}

async function saveHtmlPage(url: string): Promise<string> {
  const browser = await _browser;
  const page = await browser.newPage();
  const encUrl = encodeURIComponent(url);
  await page.goto(url, { waitUntil: "networkidle0" });
  const cdp = await page.target().createCDPSession();
  const { data } = await cdp.send("Page.captureSnapshot", { format: "mhtml" });
  await fs.mkdir("./out/" + encUrl, { recursive: true });
  await fs.writeFile(`./out/${encUrl}/page.mhtml`, data);
  const ret = await convertMhtmlToHtml(encUrl, "page.mhtml");
  await page.close();
  console.log(ret);
  return ret;
}

app.get("/", (req, res) => {
  const { url } = req.query;
  if (!url || typeof url !== "string") {
    res.send("Query param 'url' has to be of type string");
    return;
  }
  saveHtmlPage(url)
    .then((folderPath) => {
      console.log("got the puppet");
      res.send(folderPath);
    })
    .catch((error) => {
      console.log(error);
      res.send("Nay");
    });
});

app.listen(port, () => {
  return console.log(`express is listening at http://localhost:${port}`);
});

setInterval(() => {
  receiveAndProcessThumbnailMessage()
    .then(() => {})
    .catch((err) => {
      console.log("Error while receiving the thumbnail message from the queue");
      console.log(err);
    });
  receiveAndProcessArchivePageMessage()
    .then(() => {})
    .catch((err) => {
      console.log("Error while receiving the archive page message from the queue");
      console.log(err);
    });
},30000);
