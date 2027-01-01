export type GapStatus = 'open' | 'closed' | null;

export type MemberGaps = Record<string, GapStatus>;

export type MemberStatus = 'pending' | 'complete';

export type ClaimStatus = 'draft' | 'linked';

export type ClaimProcessingStatus =
  | 'unprocessed'
  | 'applied'
  | 'informational'
  | 'retained_history';

export interface RowError {
  index: number;
  member_key?: string;
  claim_id?: string;
  error: string;
}

export interface NormalizedMember {
  member_key: string;
  first_name: string | null;
  last_name: string | null;
  name: string | null;
  gender: string | null;
  birth_year: number | null;
  preferred_language: string | null;
  phone: string | null;
  care_manager: string | null;
  risk_level: string | null;
  open_gaps: string[];
  last_contact_at: string | null;
  last_contact_outcome: string | null;
  outreach_opt_out: boolean | null;
  enrollment_status: string | null;
  record_updated_at?: string | null;
}

export interface NormalizedClaim {
  member_key: string;
  source_id: string;
  code: string;
  service_date: string;
  received_date: string;
  note: string | null;
}

export interface MemberRecord {
  tenant_id: string;
  member_key: string;
  version: number;
  name: string | null;
  first_name: string | null;
  last_name: string | null;
  gender: string | null;
  birth_year: number | null;
  preferred_language: string | null;
  contact_info: { phone?: string } | null;
  last_contact_outcome: string | null;
  enrollment_status: string | null;
  outreach_opt_out: boolean | null;
  last_contact_at: string | null;
  snapshot_date: string | null;
  gaps: MemberGaps;
  status: MemberStatus;
  care_manager: string | null;
  risk_level: string | null;
}

export interface ClaimRecord {
  id: string;
  tenant_id: string;
  member_key: string;
  source_id: string;
  code: string;
  service_date: string;
  received_date: string;
  note: string | null;
  status: ClaimStatus;
  processing_status: ClaimProcessingStatus;
  golden_member_id: string | null;
  linked_at: string | null;
  linked_by: string | null;
  link_verified: boolean;
}

export interface TenantConfig {
  gaps: string[];
  sources: Record<string, { shared_member_namespace?: boolean }>;
  total_members: number;
  draft_claims: number;
}

export interface MemberVersionResult {
  member_key: string;
  version: number;
  mismatched_keys: string[];
}
