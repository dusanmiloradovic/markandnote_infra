export interface SRange {
  start: number;
  end: number;
}

export interface SerializedTextFragment {
  selectedText: string; // in case there is no match we need to construct the selection by searching for the text
  startOffset?: number; // start offset of a text fragment
  endOffset?: number; // end offset of a text fragment
  nodePath?: number[]; // the path to the document fragment from the root of dom node
  fullNode: boolean; // if it is fullNode, disregard the start and end offset, serialize and deserialize full text node
  startNode: boolean;
  endNode: boolean;
  distanceFromStartNode?: number;
  distanceFromEndNode?: number;
  distanceFromStartNodeParent?: number; // if more than 2 paragraphs are selected, everything in middle needs to be fully selected
}

export type SelectedRange = SRange | SerializedTextFragment[][];

declare type CommentStatus =
  | "posted"
  | "pendingPost"
  | "deleted"
  | "pendingDeletion"
  | "pendingUpdate"
  | "ignored"
  | "pendingIgnore"
  | "userFlagged"
  | "pendingFlagUser"
  | null;

export interface Comment {
  uid: string;
  threadId: string;
  user: string;
  displayname: string;
  comment: string;
  commentDate: Date;
  flagged: boolean;
  highlighted: string;
  highligthedRange: SelectedRange;
  status: CommentStatus;
}



//seems like the linking is not working with aws,resort to copy/paste
