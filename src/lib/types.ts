export type AppRole = "parent" | "admin";

export type AppUser = {
  id: string;
  auth_user_id: string;
  org_id: string;
  full_name: string | null;
  email: string;
  phone: string | null;
  role: AppRole;
  registration_complete: boolean;
  created_at: string;
  updated_at: string;
};

export type Organization = {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  hour_target: number | null;
  billing_status: string;
  school_year?: string | null;
  missing_hours_mode?: "carryover" | "billing" | null;
  billing_rate?: number | string | null;
};

export type Membership = { org_id: string; name: string; role: AppRole; current: boolean };

export type MembershipContext = {
  user: AppUser;
  org: Organization | null;
};

export type FamilyMember = { id: string; full_name: string | null; email: string };
export type MyFamily = {
  id: string;
  name: string;
  carryover_hours: number;
  carryover_note: string | null;
  invite_code: string;
  members: FamilyMember[];
};
