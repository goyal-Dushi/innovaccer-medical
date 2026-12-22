ALTER TABLE members
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

UPDATE members
SET version = 1
WHERE version IS NULL OR version < 1;

ALTER TABLE members DROP CONSTRAINT IF EXISTS members_pkey;
ALTER TABLE members ADD PRIMARY KEY (tenant_id, member_key, version);

ALTER TABLE member_gap_evidence
  ADD COLUMN IF NOT EXISTS status TEXT;

INSERT INTO member_gap_evidence (
  tenant_id,
  member_key,
  gap_code,
  evidence_date,
  evidence_source,
  evidence_received_date,
  claim_id,
  status
)
SELECT
  m.tenant_id,
  m.member_key,
  kv.key,
  COALESCE(m.snapshot_date, CURRENT_DATE),
  'snapshot',
  NULL,
  NULL,
  CASE
    WHEN kv.value = 'null'::jsonb THEN NULL
    ELSE kv.value #>> '{}'
  END
FROM members m
CROSS JOIN LATERAL jsonb_each(COALESCE(m.gaps, '{}'::jsonb)) kv
ON CONFLICT (tenant_id, member_key, gap_code) DO NOTHING;

UPDATE member_gap_evidence e
SET status = CASE
  WHEN m.gaps -> e.gap_code = 'null'::jsonb THEN NULL
  ELSE m.gaps ->> e.gap_code
END
FROM members m
WHERE e.tenant_id = m.tenant_id
  AND e.member_key = m.member_key
  AND m.gaps ? e.gap_code;

ALTER TABLE member_gap_evidence
  DROP CONSTRAINT IF EXISTS member_gap_evidence_status_check;

ALTER TABLE member_gap_evidence
  ADD CONSTRAINT member_gap_evidence_status_check
  CHECK (status IS NULL OR status IN ('open', 'closed'));

UPDATE tenant_config
SET config = config
  || jsonb_build_object(
    'total_members',
    (SELECT COUNT(DISTINCT member_key)::int FROM members WHERE tenant_id = tenant_config.tenant_id),
    'draft_claims',
    (SELECT COUNT(*)::int FROM claims WHERE tenant_id = tenant_config.tenant_id AND status = 'draft')
  ),
  updated_at = now();

DROP INDEX IF EXISTS idx_members_gaps_gin;
ALTER TABLE members DROP COLUMN IF EXISTS gaps;

DROP TABLE IF EXISTS claim_history;

CREATE INDEX IF NOT EXISTS idx_member_gap_evidence_member_status
  ON member_gap_evidence (tenant_id, member_key, status);

CREATE INDEX IF NOT EXISTS idx_member_gap_evidence_gap_status
  ON member_gap_evidence (tenant_id, gap_code, status);

CREATE INDEX IF NOT EXISTS idx_members_tenant_version_status
  ON members (tenant_id, version, status, member_key);
