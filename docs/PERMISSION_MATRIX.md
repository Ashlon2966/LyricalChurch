# LyricalChurch — Complete 4-Role Permission Matrix (Batch 1 Reference)

This document defines the authoritative permission model across **Owner**, **Superadmin**, **Admin**, and **User**.
Every rule is enforced in the PostgreSQL database (RLS policies, `BEFORE` triggers, `SECURITY DEFINER` RPCs with `OWNER TO postgres` and `_internal_tx_locks`) and in Supabase Edge Functions (`admin-auth`), mirrored cleanly in the frontend UI.

---

## 1. Leadership Structure & Configurable Capacities

- **Protected Permanent Owner:** Exactly **1** immutable Owner (`ashlonpcce@gmail.com`), Rank `0`. Cannot be deleted, demoted, replaced, suspended, or stripped of Owner privileges by any account (including self).
- **Superadmin Capacity:** Configurable by Owner from **Minimum 1 to Maximum 10** (`superadmin_slots` CHECK `1..10`, `owner_set_superadmin_capacity`). Ranks `1..10` (`Slot #1` highest below Owner). Supports **0 active Superadmins**.
- **Admin Capacity:** Configurable by Owner from **Minimum 1 to Maximum 20** (`owner_set_admin_capacity`, `admin_set_user_role` capacity lock). Rank `100` (`moderator` = `200`). Supports **0 active Admins**.
- **Zero-Active Operational Resilience:** With 1 Owner + 0 Superadmins + 0 Admins, the Owner retains 100% governance, deletion-review, content-moderation, branding, and user-management authority. No dummy administrator accounts are required.

---

## 2. Complete Module Permission Matrix

| Module / Action | Owner (Rank 0) | Superadmin (Slots 1–10) | Admin (Rank 100) | Ordinary User (Rank 1000) | Database / Backend Enforcement |
|---|---|---|---|---|---|
| **Superadmin Capacity (1–10), Slot Assign/Vacate/Swap/Compact** | **Allowed (Full)** | Denied | Denied | Denied | `014`, `024`, `032` `superadmin_slots`, `owner_manage_superadmin_slot`, `owner_set_superadmin_capacity` |
| **Admin Capacity (1–20)** | **Allowed (Full)** | Denied | Denied | Denied | `032` `owner_set_admin_capacity`, `admin_set_user_role` capacity check |
| **Grant / Revoke `admin`, `moderator`, `creator` roles** | **Allowed (All non-Owner)** | Allowed (Strictly lower rank; cannot assign Owner/Superadmin) | Denied | Denied | `032` `admin_set_user_role` + `user_roles` direct-write RLS lock |
| **Suspend / Restore Account + Auth Login Ban** | **Allowed (Non-Owner)** | Allowed (Lower rank only) | Denied / Users only | Denied | `014` `admin_set_account_status` + `admin-auth` Edge Function |
| **Permanent Auth User Deletion (`auth.users`)** | **Owner Only** | Denied | Denied | Deferred (Self-delete) | `supabase/functions/admin-auth/index.ts` |
| **Complete Platform Audit History (`platform_audit_logs`)** | **Owner Only (Read-Only Append)** | Denied | Denied | Denied | `014` `platform_audit_logs` RLS + `prevent_audit_mutation()` |
| **Platform Branding Uploads (`hero`, `contact`, `seats`) & Hero/Contact Settings** | **Allowed** | Allowed | Denied | Denied | `018`, `021`, `032` Storage `platform-branding` RLS + `protect_platform_settings_write` |
| **Song & Version Creation / Edit Own Drafts & Versions** | **Allowed** | Allowed | Allowed | Allowed | `002`, `029`, `030` `songs` & `song_versions` RLS |
| **Direct Edit Owner / Unattributed (`NULL`) Songs** | **Owner Only** | Denied (Suggest Edit / New Version) | Denied | Denied | `030` `protect_song_governance` |
| **Set Personal Default Song Version** | **Allowed** | Allowed | Allowed | Allowed (Personal IDB pref) | Per-user `preferred_song_versions` |
| **Promote Global Default Canonical Song Version** | **Allowed (All)** | Allowed (Non-Owner / lower rank) | Non-Owner public songs prohibited; own only | Own canonical songs only | `030` `set_default_song_version` |
| **Archive / Restore Songs (`removed` snapshot)** | **Allowed (All)** | Allowed (Excluding Owner & >= slot) | Denied on published/foreign songs | Denied | `030`, `032` `delete_song_safe(id, false)`, `restore_archived_song_safe`, `admin_moderate_content` |
| **Global Custom Song Section Presets** | **Allowed** | Allowed | Allowed (via `manage_song_section_presets` RPC) | Denied (Local label on own song) | `031` `validate_song_section_presets_config`, `manage_song_section_presets`, `_internal_tx_locks` |
| **Templates: Approve / Feature / Edit / Merge Duplicates** | **Allowed (All)** | Allowed (Excluding Owner & >= slot) | Moderate/edit non-Owner, non-Superadmin only | Create/edit/delete own private unapproved draft only | `028`, `032` `protect_template_ownership_and_moderation`, `can_delete_template_by_actor` |
| **Presentations: Create / Edit Draft / Submit Review / Withdraw** | **Allowed** | Allowed | Allowed | Allowed (own / workspace editors / invited edit) | `017`, `023`, `030` `protect_presentation_publication_lifecycle` |
| **Presentations: Approve / Reject Publication (`under_review`)** | **Allowed** | Allowed | Allowed | Denied | `017` `review_presentation_publication()` |
| **Ministries (Platform Directory & Workspace Ministries)** | **Full (Except default delete requires Owner)** | Platform CRUD & Suggestion Review | Review/Apply Ministry Suggestions (`031`); Manage workspace non-default | **Cannot direct-edit/delete/archive**; Submit/track `ministry_suggestions` only | `031` `ministry_suggestions`, `review_ministry_suggestion`, `protect_default_ministries_row` |
| **Service Planner & Workspaces** | Own / Workspace member | Own / Workspace member | Own / Workspace member | Own / Workspace member (`owner`/`admin`/`editor`) | `002`, `006`, `013` strict membership RLS |
| **Prayers & Prayer Audio Library** | **Full** | Full (`public_prayers`, `prayer-audio`, review suggestions) | Review prayer suggestions? (`025` restricts prayer management to `is_super_admin`) | Suggest prayers, listen, save favourites | `025` RLS + `admin_review_prayer_suggestion` |
| **Christian Quotes** | **Full** | Full | Add & edit (No permanent delete of public quotes) | Add own & edit own; delete private draft only | `007`, `032` tightened `christian_quotes` policies |
| **Testimonies (`explicit_consent` moderated)** | **Full** | Full + Permanent Delete | Moderate (`approved`/`rejected`), NO permanent delete of published | Submit draft/pending; delete own draft/rejected only | `025`, `032` `admin_moderate_testimony` & tightened DELETE RLS |
| **Private Bible Notes, Bookmarks, Highlights, Journal, Progress** | **Strictly Own Only** | Strictly Own Only | Strictly Own Only | Strictly Own Only (Opt-in showcase progress only) | `006`, `022`, `025` `user_id = auth.uid()` |
| **Content Reports** | **Review / Resolve** | Review / Resolve | Review / Resolve (no direct permanent delete) | Submit reports & view own | `011`, `013` `content_reports` |
| **Submit Permanent Deletion Request** | **Allowed** | Allowed (Excluding higher/Owner unless Owner) | Allowed (Non-Owner / non-Superadmin content) | Own created content only | `032` `submit_deletion_request()` |
| **Approve / Reject & Execute Permanent Deletion** | **Allowed (All)** | Allowed (Excluding Owner & >= slot) | **EXPLICITLY DENIED** | **EXPLICITLY DENIED** | `032` `review_deletion_request()` (`is_super_admin`) + closed DELETE RLS policies |

---

## 3. Verification Requirement

Every permission cell above must be validated in **Batch 4** against a separate testing Supabase project with four real authenticated identities (`Owner`, `Superadmin`, `Admin`, `User`), verifying both positive access and explicit rejection under direct PostgREST REST calls and RPC invocations.
