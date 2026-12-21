CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenant_config (
  tenant_id TEXT PRIMARY KEY,
  config JSONB NOT NULL DEFAULT '{"gaps":[],"sources":{}}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS members (
  tenant_id TEXT NOT NULL,
  member_key TEXT NOT NULL,
  name TEXT,
  first_name TEXT,
  last_name TEXT,
  gender TEXT,
  birth_year INTEGER,
  preferred_language TEXT,
  contact_info JSONB,
  last_contact_outcome TEXT,
  enrollment_status TEXT,
  outreach_opt_out BOOLEAN,
  last_contact_at TIMESTAMPTZ,
  snapshot_date DATE,
  gaps JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'complete',
  care_manager TEXT,
  risk_level TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, member_key)
);

CREATE TABLE IF NOT EXISTS claims (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  member_key TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT 'anonymous',
  code TEXT NOT NULL,
  service_date DATE NOT NULL,
  received_date DATE NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  processing_status TEXT NOT NULL DEFAULT 'unprocessed',
  golden_member_id TEXT,
  linked_at TIMESTAMPTZ,
  linked_by TEXT,
  link_verified BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, member_key, source_id, code, service_date, received_date)
);

CREATE TABLE IF NOT EXISTS member_gap_evidence (
  tenant_id TEXT NOT NULL,
  member_key TEXT NOT NULL,
  gap_code TEXT NOT NULL,
  evidence_date DATE NOT NULL,
  evidence_source TEXT NOT NULL,
  evidence_received_date DATE,
  claim_id UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, member_key, gap_code)
);

CREATE TABLE IF NOT EXISTS claim_history (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  member_key TEXT NOT NULL,
  source_id TEXT NOT NULL,
  code TEXT NOT NULL,
  service_date DATE NOT NULL,
  received_date DATE NOT NULL,
  note TEXT,
  status TEXT,
  processing_status TEXT,
  golden_member_id TEXT,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS claim_audit_events (
  id UUID PRIMARY KEY,
  claim_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  member_key TEXT,
  gap_code TEXT,
  evidence_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (claim_id, event_type)
);

CREATE TABLE IF NOT EXISTS claim_jobs (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  status TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_claims_tenant_status ON claims (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_claims_tenant_member_source ON claims (tenant_id, member_key, source_id);
CREATE INDEX IF NOT EXISTS idx_claim_history_tenant_member_source ON claim_history (tenant_id, member_key, source_id);
CREATE INDEX IF NOT EXISTS idx_members_outreach ON members (tenant_id, enrollment_status, outreach_opt_out, risk_level, member_key);
CREATE INDEX IF NOT EXISTS idx_members_gaps_gin ON members USING GIN (gaps);

INSERT INTO tenant_config (tenant_id, config)
VALUES (
  'HOSPITAL_A',
  '{"gaps":["CBP","COL-E"],"sources":{"HOSPITAL_A":{"shared_member_namespace":true}}}'::jsonb
)
ON CONFLICT (tenant_id) DO NOTHING;
