import * as dotenv from "dotenv";

dotenv.config();
import express from "express";
import {
  receiveAndProcessArchivePageMessage,
  receiveAndProcessThumbnailBrowserMessage,
} from "./sqs-reveivers";

const app = express();
const port = 3000;

app.get("/", (req, res) => {
  const { url } = req.query;
  if (!url || typeof url !== "string") {
    res.send("Query param 'url' has to be of type string");
    return;
  }
  // puppeteer not ready this will be used for health checks
  // saveHtmlPage(url)
  //   .then((folderPath) => {
  //     console.log("got the puppet");
  //     res.send(folderPath);
  //   })
  //   .catch((error) => {
  //     console.log(error);
  //     res.send("Nay");
  //   });
  res.send("OK");
});

app.listen(port, () => {
  return console.log(`express is listening at http://localhost:${port}`);
});

setInterval(() => {
  receiveAndProcessThumbnailBrowserMessage()
    .then(() => {})
    .catch((err) => {
      console.log("Error while receiving the thumbnail message from the queue");
      console.log(err);
    });
  receiveAndProcessArchivePageMessage()
    .then(() => {})
    .catch((err) => {
      console.log(
        "Error while receiving the archive page message from the queue",
      );
      console.log(err);
    });
}, 1000);
