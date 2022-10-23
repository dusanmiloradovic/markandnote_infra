import express from "express";
import { Parser, Converter } from "fast-mhtml";
import puppeteer from "puppeteer-extra";


const StealthPlugin = require("puppeteer-extra-plugin-stealth");
puppeteer.use(StealthPlugin());

const app = express();
const port = 3000;
import * as fs from "node:fs/promises";

import os from "os";
import { Browser } from "puppeteer";
import * as path from "path";
import { uploadDirectory, uploadOneFile } from "./s3-utils";

const parser = new Parser({});

const _browser: Promise<Browser> = puppeteer.launch();

async function convertMhtmlToHtml(encUrl: string, fileName: string):Promise<string> {
  const pathToFile = `./out/${encUrl}`;
  const content = await fs.readFile(pathToFile + "/" + fileName);
  const splitFiles = parser.parse(content).rewrite().spit();
  let index: number = 0;
  let outFileName="";
  const waitAll = Promise.all<void>(
    splitFiles.map((f, index) => {
      const _f =
        index === 0 && path.extname(f.filename) !== ".html"
          ? { ...f, filename: f.filename + ".html" }
          : f;
      if (index===0){
        outFileName=`${encUrl}/${_f.filename};`
        console.log("OUT");
        console.log(outFileName)
      }
      return uploadOneFile(encUrl, _f);
    })
  );
  // for (let spitFile of splitFiles) {
  //   const fileName =
  //     path.extname(spitFile.filename) !== ".html" && index++ === 0
  //       ? spitFile.filename + ".html"
  //       : spitFile.filename;
  //   //   await fs.writeFile(pathToFile+"/"+fileName,spitFile.content);
  //   await uploadOneFile(encUrl, spitFile);
  // }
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
  const ret=await convertMhtmlToHtml(encUrl, "page.mhtml");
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
