// This keeps the data that the users sets
// every attribute will be a feature in the app
// some of this features may be only accessed with higher tiers
// right now, enable everytihng
export interface UserDetails{
  tags?: string[];
  blockedUsers?: string[];
  ignoredSites?: string[]; // right now this happens only on extension level
}

export type Usertype = "freeTier" | "tier1" | "tier2" | "tier3";

export interface DbUser {
  user: string;
  email: string;
  phone: string;
  displayName: string;
  createdOn: number;
  lastLoginOn: number;
  usertype: Usertype;
  tierExpiresOn?: number;
  stripeId?: string;
  lastPayedUserStatus?: string;
  payedUserStatusExpiredOn?: number;
  lastPayedDate?: number;
  nextPayedDate?: number;
  userDetails?: UserDetails;
}
