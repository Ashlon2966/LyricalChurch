# Batch 4 Instructions — Separate Free Supabase Testing Project Setup

> **Strict Rule:** Never create dummy Superadmins, dummy Admins, or test destructive operations on production (`dbjmfkgacyvcdlotawlu`). Use a separate free Supabase project solely for Batch 4 verification.

---

## Step 1 — Create the Free Testing Project (Owner Action Required)

1. Sign in to [https://supabase.com/dashboard](https://supabase.com/dashboard) with your organization.
2. Click **New project** (free tier allows a second project cleanly if within free org slot limit, or use an extra free personal org).
3. Name it e.g. `LyricalChurch-Testing` (closest region, strong DB password — store password outside repo).
4. Once provisioned, copy ONLY to your temporary local test config (never commit to Git):
   - Project URL (`https://<test-ref>.supabase.co`)
   - Publishable Anon Key

---

## Step 2 — Apply Migrations in Exact Forward-Only Order

Open **SQL Editor** in `LyricalChurch-Testing` and execute migrations strictly in numerical sequence:

1. `001` through `030` in order (`001_initial_schema.sql` ... `030_song_deletion_governance_and_version_default.sql`) — **unmodified**.
2. `031_ministry_suggestions_and_custom_sections.sql` (Batch 1 repaired draft).
3. `032_governance_capacities_swap_and_deletion_review.sql` (Batch 1 forward-only governance & deletion-review draft).

> Note: Check `012_super_admin_bootstrap.sql` / `014_owner_governance_audit_storage_comments.sql` seed email if using a test Owner account in Authentication -> Users.

---

## Step 3 — Provision Four Controlled Test Identities (In Testing Project Only)

In `LyricalChurch-Testing` -> **Authentication -> Users**:
1. **Owner:** Sign up or invite `ashlonpcce@gmail.com` (or testing Owner email matching `014` bootstrap before running `014`).
2. **Test Superadmin:** Create `test-superadmin@example.test`, then appoint to Slot #1 or Slot #2 via Owner Governance.
3. **Test Admin:** Create `test-admin@example.test`, then grant `admin` role as Owner.
4. **Test Ordinary User:** Create `test-user@example.test` (default `creator`/`user` role).
5. *(Zero-Active Check)* Test **both**:
   - Stage A: Owner ONLY (`0` Superadmins, `0` Admins) — verify all Owner workflows & public app operate normally.
   - Stage B: 2 Superadmins + 1 Admin + 1 User — verify swap (`move_up`/`move_down`), auto-compaction (`compact`), capacity limits (`1..10` Superadmin, `1..20` Admin), ordinary Admin rejection on `review_deletion_request`, and `031` ordinary Admin ministry/section RPC execution.

---

## Step 4 — Automated & Manual Batch 4 Test Matrix

1. Point `.env.local` temporarily to `LyricalChurch-Testing` (keeping `.env` untouched) ONLY during Batch 4 test runs, then switch `.env.local` back cleanly afterwards.
2. Run role-scoped verification tests covering:
   - `owner_manage_superadmin_slot` assign, vacate, swap (`23505`-free), and `compact`.
   - `owner_set_superadmin_capacity` (`1..10` bounds) & `owner_set_admin_capacity` (`1..20` bounds + rejection when below occupied).
   - `ministry_suggestions` submit -> ordinary Admin review -> invalid ID rejection -> duplicate guard -> verified `platform_ministries` update.
   - `manage_song_section_presets` by ordinary Admin -> `protect_platform_settings_write()` allows via `_internal_tx_locks` ONLY -> direct REST tamper rejected!
   - `submit_deletion_request` + ordinary Admin blocked from `review_deletion_request` + Superadmin/Owner approval executing cleanup cleanly without breaking linked presentations (`SET NULL`) or altering creator names.
3. After **every** Batch 4 check passes on `LyricalChurch-Testing`, present the **Production Migration Report** for explicit Owner approval before running `031` & `032` on production (`dbjmfkgacyvcdlotawlu`).
