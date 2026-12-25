---
name: Member v2 normalizer
overview: Keep member normalization in one file. Distinguish v1 vs v2, run the matching method, and return the same NormalizedMember output.
todos:
  - id: detect-and-dispatch
    content: Make normalizeMember distinguish v1 vs v2 and dispatch to the matching method
    status: completed
  - id: v2-mapping
    content: Add a v2 method that maps the new member fields onto the existing NormalizedMember shape
    status: completed
isProject: false
---

# Member v2 normalization

Keep changes in [`src/normalizers/memberNormalizer.ts`](src/normalizers/memberNormalizer.ts). Leave import, merge, tests, and [`data-src/member_v2_format.json`](data-src/member_v2_format.json) as they are.

## Dispatch

`normalizeMember` stays the only public row normalizer. It first decides the version, then calls:

- `normalizeMemberV1`: move the current alias mapping here unchanged
- `normalizeMemberV2`: map the new nested v2 record onto the same `NormalizedMember`

Treat a row as v2 when `schema_version` is `2` / `"2"`, or when it has v2-only structure: nested `last_contact`, `consent`, or `enrollment`, or `risk_tier`. Do not use `member_id` alone, because v1 already accepts it as a `member_key` alias.

## Common output

Both methods return the existing `NormalizedMember` fields.

v2 mapping:

- `member_id` -> `member_key`
- `risk_tier` -> `risk_level`
- `last_contact.timestamp` / `last_contact.outcome` -> `last_contact_at` / `last_contact_outcome`
- `consent.outreach_status` `opted_out` / `active` -> `outreach_opt_out` true / false
- `enrollment.status` -> `enrollment_status`
- shared fields (`phone`, `care_manager`, `open_gaps`, `preferred_language`) copy through
- missing v2 demographics stay `null`

`extractMemberRows` still only needs a small `records` fallback so a v2 wrapper can reach `normalizeMember`. No other import-path changes.
