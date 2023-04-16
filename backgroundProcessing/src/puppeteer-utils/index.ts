import * as fs from "node:fs/promises";
import { Browser } from "puppeteer";
import { uploadOneFile } from "../s3-utils";
import puppeteer from "puppeteer-extra";
import { Parser } from "fast-mhtml";
import imageThumbnail from "image-thumbnail";
import { IFileResult } from "fast-mhtml";
import { resolve } from "node:path";
import axios from "axios";

const StealthPlugin = require("puppeteer-extra-plugin-stealth");
puppeteer.use(StealthPlugin());

const AdblockerPlugin = require("puppeteer-extra-plugin-adblocker");
puppeteer.use(AdblockerPlugin({ blockTrackers: true }));

const minimal_args = [
  "--autoplay-policy=user-gesture-required",
  "--disable-background-networking",
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-breakpad",
  "--disable-client-side-phishing-detection",
  "--disable-component-update",
  "--disable-default-apps",
  "--disable-dev-shm-usage",
  "--disable-domain-reliability",
  "--disable-extensions",
  "--disable-features=AudioServiceOutOfProcess",
  "--disable-hang-monitor",
  "--disable-ipc-flooding-protection",
  "--disable-notifications",
  "--disable-offer-store-unmasked-wallet-cards",
  "--disable-popup-blocking",
  "--disable-print-preview",
  "--disable-prompt-on-repost",
  "--disable-renderer-backgrounding",
  "--disable-setuid-sandbox",
  "--disable-speech-api",
  "--disable-sync",
  "--hide-scrollbars",
  "--ignore-gpu-blacklist",
  "--metrics-recording-only",
  "--mute-audio",
  "--no-default-browser-check",
  "--no-first-run",
  "--no-pings",
  "--password-store=basic",
  "--use-gl=swiftshader",
  "--use-mock-keychain",
];
const _browser: Promise<Browser> = puppeteer.launch({
  headless: true,
  args: minimal_args,
});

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

export async function saveHtmlPage(url: string): Promise<string> {
  const browser = await _browser;
  const page = await browser.newPage();
  await page.setDefaultNavigationTimeout(0);
  const encUrl = encodeURIComponent(url);
  await page.goto(url, { waitUntil: "networkidle2" });
  const cdp = await page.target().createCDPSession();
  const { data } = await cdp.send("Page.captureSnapshot", { format: "mhtml" });
  await fs.mkdir("./out/" + encUrl, { recursive: true });

  await fs.writeFile(`./out/${encUrl}/page.mhtml`, data);
  const ret = await convertMhtmlToHtml(encUrl, "page.mhtml");
  await page.close();
  console.log(ret);
  return ret;
}

async function extractImageThumbnail(path: string): Promise<IFileResult> {
  const buffer: Buffer = await imageThumbnail(path, {
    width: 300,
    height: 225,
    percentage: 40,
  });
  const ret: IFileResult = {
    content: buffer,
    type: "img/jpeg",
    filename: path,
  };
  return ret;
  // TODO this gets the thumbnail of the page. Maybe the better idea is to have what Pocket has: find the first img link on the site and use that
}

async function createTempPageFolder(url: string) {
  const encUrl = encodeURIComponent(url);
  await fs.mkdir("./out/" + encUrl, { recursive: true });
  return resolve("./out/" + encUrl);
}

async function removeTempPageFolder(url: string) {
  const encUrl = encodeURIComponent(url);
  await fs.rm("./out/" + encUrl, { recursive: true });
}

export async function createThumbnail(url: string): Promise<IFileResult> {
  try {
    const browser = await _browser;
    console.log("CREATING THE THUMBNAIL");
    const pathAbs = await createTempPageFolder(url);
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 960 });
    await page.goto(url, { waitUntil: "networkidle2", timeout: 180000 });
    console.log("Created the temp path");
    console.log(pathAbs);
    const path = `${pathAbs}/screenshot.jpg`;
    await page.screenshot({
      path,
    });
    return extractImageThumbnail(path);
  } catch (ex) {
    console.log(`Error when creating the thumbnail ${url}`);
    console.error(ex);
    throw ex; //main function needs to handle the error
  } finally {
    await removeTempPageFolder(url);
  }
}

export async function createThumbnailFromImage(
  url: string
): Promise<IFileResult | null> {
  let ret: IFileResult | null = null;
  try {
    const browser = await _browser;
    console.log("Getting the thumbnail image from page");
    const page = await browser.newPage();

    page.on("response", async (response) => {
      if (response.request().resourceType() === "image" && !ret) {
        const file = await response.buffer();
        if (file.length > 2048) {
          ret = {
            type: "image/jpeg",
            content: file,
            filename: "ignore",
          };
        }
      }
    });
    await page.goto(url, { waitUntil: "networkidle2", timeout: 180000 });
  } catch (e) {
    console.log(
      "Error when getting the image for the thumbnail from the web page"
    );
    console.log(e);
  }
  return ret;
}

export async function createThumbnailFromDataUrl(
  dataUrl: string
): Promise<IFileResult | null> {

  const base64Data = dataUrl.replace(/^data:image\/png;base64,/, "");
  const buffer = Buffer.from(base64Data, "base64");
  return {
    type: "image/jpeg",
    content: buffer,
    filename: "ignore",
  };
}

export async function extractThumbnailDirectlyFromUrl(url: string){
  // lots of issues so far in creating the thumbnail from the page, instead we here will have the thumbnail url sent from the page
  const response = await axios.get(url,{responseType:"arraybuffer"});
  const buffer = Buffer.from( new Uint8Array(response.data) );
  return {
    type: "image/jpeg",
    content: buffer,
    filename: "ignore",
  };
}
