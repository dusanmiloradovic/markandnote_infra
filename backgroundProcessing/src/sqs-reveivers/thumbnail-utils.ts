import imageThumbnail from "image-thumbnail";
import {IFileResult} from "fast-mhtml";

export async function extractImageThumbnail(url:string):Promise<IFileResult>{
  const buffer:Buffer= await imageThumbnail(url);
  const ret:IFileResult={
    content:buffer,
    type:"img/jpeg",
    filename:url,
  };
  return ret;
  // TODO this gets the thumbnail of the page. Maybe the better idea is to have what Pocket has: find the first img link on the site and use that
}
