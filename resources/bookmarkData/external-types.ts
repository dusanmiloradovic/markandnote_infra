export interface SRange {
  start: number;
  end: number;
}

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
  highligthedRange: SRange;
  status: CommentStatus;
}



//seems like the linking is not working with aws,resort to copy/paste
