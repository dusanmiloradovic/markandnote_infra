export interface DbUser {
  user: string;
  email: string;
  phone: string;
  displayName: string;
  createdOn: number;
  lastLoginOn: number;
  usertype: "freeTier" | "tier1" | "tier2" | "tier3";
  tierExpiresOn?: number;
  stripeId?: string;
  lastPayedUserStatus?: string;
  payedUserStatusExpiredOn?: number;
  lastPayedDate?: number;
  nextPayedDate?: number;
}
