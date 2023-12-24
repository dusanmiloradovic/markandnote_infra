import { IFileResult } from "fast-mhtml";
import axios from "axios";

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

export async function extractThumbnailDirectlyFromUrl(url: string) {
  // lots of issues so far in creating the thumbnail from the page, instead we here will have the thumbnail url sent from the page
  const response = await axios.get(url, { responseType: "arraybuffer" });
  const buffer = Buffer.from(new Uint8Array(response.data));
  return {
    type: "image/jpeg",
    content: buffer,
    filename: "ignore",
  };
}
