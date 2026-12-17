import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { clampZoomPct, computeFitScale, MAX_ZOOM_PCT, MIN_ZOOM_PCT, stepZoomPct } from '../src/lib/studioZoom.ts'
import { ALLOWED_COVER_MIME_TYPES, MAX_COVER_BYTES, validateSongCoverFile } from '../src/services/songStore.ts'

const MIGRATION_014 = readFileSync(
  new URL('../supabase/migrations/014_owner_governance_audit_storage_comments.sql', import.meta.url),
  'utf8'
)
const ADMIN_DASHBOARD = readFileSync(
  new URL('../src/pages/AdminDashboardPage.tsx', import.meta.url),
  'utf8'
)
const STUDIO_PAGE = readFileSync(
  new URL('../src/pages/PresentationStudioPage.tsx', import.meta.url),
  'utf8'
)

test('OWNER governance guarantees immutable single Owner bound to ashlonpcce@gmail.com and preserves super_admin role', () => {
  assert.match(MIGRATION_014, /^[\s\S]*?\bBEGIN;/m)
  assert.match(MIGRATION_014, /\bCOMMIT;\s*$/)
  assert.match(MIGRATION_014, /CREATE TABLE IF NOT EXISTS public\.platform_owner/)
  assert.match(MIGRATION_014, /CHECK \(id = TRUE\)/)
  assert.match(MIGRATION_014, /CHECK \(LOWER\(owner_auth_email\) = 'ashlonpcce@gmail\.com'\)/)
  assert.match(MIGRATION_014, /BEFORE INSERT OR UPDATE OR DELETE ON public\.platform_owner/)
  assert.match(MIGRATION_014, /BEFORE INSERT OR UPDATE OR DELETE ON public\.user_roles/)
  assert.match(MIGRATION_014, /BEFORE INSERT OR UPDATE OR DELETE ON public\.superadmin_slots/)
  assert.match(MIGRATION_014, /The permanent Owner cannot be assigned to a superadmin slot/)
  assert.match(MIGRATION_014, /JOIN auth\.users au ON au\.id = po\.owner_user_id/)
  assert.match(MIGRATION_014, /The permanent Owner account cannot be suspended or modified/)
  assert.match(MIGRATION_014, /OLD\.user_id = v_owner_id AND OLD\.role IN \('owner', 'super_admin'\)/)
  assert.match(MIGRATION_014, /The permanent Owner roles cannot be removed, demoted, or transferred/)
  assert.doesNotMatch(MIGRATION_014, /DELETE FROM public\.user_roles\s+WHERE user_id = v_owner\.id AND role = 'super_admin'/)
})

test('SUPERADMIN hierarchy enforces exactly 5 slots, strict rank ordering, and no trust in custom GUCs', () => {
  assert.match(MIGRATION_014, /slot_number SMALLINT PRIMARY KEY CHECK \(slot_number BETWEEN 1 AND 5\)/)
  assert.match(MIGRATION_014, /VALUES \(1, NULL\), \(2, NULL\), \(3, NULL\), \(4, NULL\), \(5, NULL\)/)
  assert.match(MIGRATION_014, /IF NOT public\.is_platform_owner\(auth\.uid\(\)\) THEN[\s\S]*?Only the permanent platform Owner can appoint or remove additional superadmins/)
  assert.match(MIGRATION_014, /v_caller_rank >= v_target_rank/)
  assert.match(MIGRATION_014, /Superadmins cannot modify their own privileged role assignments/)
  assert.match(MIGRATION_014, /CREATE OR REPLACE FUNCTION public\.owner_manage_superadmin_slot/)
  assert.doesNotMatch(MIGRATION_014, /lyricalchurch\.governance_rpc/)
  assert.match(MIGRATION_014, /role NOT IN \('owner', 'super_admin'\)/)
})

test('MIGRATION 014 is idempotent across all re-run policy drops', () => {
  assert.match(MIGRATION_014, /DROP POLICY IF EXISTS "Owner reads platform_owner" ON public\.platform_owner/)
  assert.match(MIGRATION_014, /DROP POLICY IF EXISTS "Only owner inserts roles directly" ON public\.user_roles/)
  assert.match(MIGRATION_014, /DROP POLICY IF EXISTS "Only owner updates roles directly" ON public\.user_roles/)
  assert.match(MIGRATION_014, /DROP POLICY IF EXISTS "Only owner revokes roles directly" ON public\.user_roles/)
})

test('ADMIN and REGULAR USER boundaries block Owner-only controls and complete audit history', () => {
  // DB level audit enforcement
  assert.match(MIGRATION_014, /REVOKE ALL ON TABLE public\.platform_audit_logs FROM PUBLIC, anon, authenticated/)
  assert.match(MIGRATION_014, /GRANT SELECT ON TABLE public\.platform_audit_logs TO authenticated/)
  assert.match(MIGRATION_014, /USING \(public\.is_platform_owner\(auth\.uid\(\)\)\)/)
  assert.match(MIGRATION_014, /IF NOT public\.is_platform_owner\(auth\.uid\(\)\) THEN[\s\S]*?Only the permanent platform Owner can view complete platform audit history/)
  assert.match(MIGRATION_014, /IF NOT public\.is_platform_owner\(auth\.uid\(\)\) THEN[\s\S]*?Only the permanent Owner may access Owner governance metrics/)

  // UI level Owner-only tab gating
  assert.match(ADMIN_DASHBOARD, /tab === 'governance' && isPlatformOwner/)
  assert.match(ADMIN_DASHBOARD, /tab === 'audit' && isPlatformOwner/)
  assert.match(ADMIN_DASHBOARD, /isPlatformOwner\s*\?\s*\['super_admin', 'admin', 'moderator', 'creator'\]\s*:\s*\['admin', 'moderator', 'creator'\]/)
})

test('AUDIT logging is append-only, covers DB triggers + guest submissions, and strips secrets/PII', () => {
  assert.match(MIGRATION_014, /BEFORE UPDATE OR DELETE ON public\.platform_audit_logs/)
  assert.match(MIGRATION_014, /prevent_audit_mutation/)
  assert.match(MIGRATION_014, /sanitize_audit_payload/)
  for (const sensitiveKey of [
    'email',
    'password',
    'token',
    'secret',
    'service_role_key',
    'jwt',
    'phone_number',
    'contact_email',
    'linkedin_url',
    'website_url',
    'instagram_url',
    'youtube_url',
    'other_links',
    'access_token',
    'refresh_token',
  ]) {
    assert.ok(MIGRATION_014.includes(`'${sensitiveKey}'`), `Expected sanitize_audit_payload to strip ${sensitiveKey}`)
  }

  // Verify every newly required domain table is included in audited_tables
  const requiredTables = [
    'song_artists', 'workspace_members', 'ministries', 'ministry_members', 'workspace_folders',
    'song_favourites', 'media_assets', 'user_fonts', 'presentation_slides', 'slide_elements',
    'presentation_assets', 'presentation_versions', 'template_favourites', 'template_copies',
    'collections', 'collection_songs', 'shared_links', 'invitations', 'activity_logs',
    'bible_bookmarks', 'bible_highlights', 'bible_journal_entries', 'bible_reading_progress',
    'bible_reading_history', 'bible_verse_collections', 'bible_verse_collection_items',
    'service_plans', 'service_plan_items', 'live_presentation_sessions', 'bible_notes',
    'journal_categories', 'master_slide_templates', 'presentation_animations', 'background_assets',
    'creator_contacts',
  ]
  for (const tbl of requiredTables) {
    assert.ok(MIGRATION_014.includes(`'${tbl}'`), `Expected audit coverage for ${tbl}`)
  }

  // Private Bible content redaction, signup attribution, Storage trigger, and Owner-only slot logs
  assert.match(MIGRATION_014, /cleaned := cleaned - 'body' - 'note_text' - 'note'/)
  assert.match(MIGRATION_014, /source := 'user_registration'/)
  assert.match(MIGRATION_014, /trg_audit_storage_objects/)
  assert.match(MIGRATION_014, /storage_object_uploaded/)
  assert.match(MIGRATION_014, /storage_trigger_unavailable/)
  assert.match(MIGRATION_014, /CREATE OR REPLACE FUNCTION public\.record_storage_audit_event/)
  assert.match(MIGRATION_014, /verified_storage_rpc/)
  assert.doesNotMatch(MIGRATION_014, /WHEN insufficient_privilege THEN/)
  assert.doesNotMatch(MIGRATION_014, /Trigger on storage\.objects skipped/)
  assert.doesNotMatch(MIGRATION_014, /INSERT INTO public\.activity_logs[\s\S]{0,180}owner_slot_/)
})

test('PROFILE security enforces cross-user authority rank and protects Owner/admin emails', () => {
  assert.match(MIGRATION_014, /IF NEW\.email IS DISTINCT FROM OLD\.email AND NOT public\.is_platform_owner\(auth\.uid\(\)\) THEN/)
  assert.match(MIGRATION_014, /IF OLD\.id <> auth\.uid\(\) THEN[\s\S]*?OLD\.id = v_owner_id OR v_caller_rank >= v_target_rank/)
  assert.match(MIGRATION_014, /Users cannot modify another user''s profile/)
})

test('GUEST suggestions enforce 32 KB limit and concurrency-safe rolling 24h rate limit', () => {
  assert.match(MIGRATION_014, /CREATE OR REPLACE FUNCTION public\.submit_guest_song_suggestion/)
  assert.match(MIGRATION_014, /GRANT EXECUTE ON FUNCTION public\.submit_guest_song_suggestion.*TO anon, authenticated/)
  assert.match(MIGRATION_014, /pg_column_size\(v_payload\) > 32768/)
  assert.match(MIGRATION_014, /pg_advisory_xact_lock\(hashtext\('guest_suggestion:' \|\| p_song_id::text\)\)/)
  assert.match(MIGRATION_014, /INTERVAL '24 hours'/)
  assert.match(MIGRATION_014, /v_recent_count >= 5/)
})

test('PRESENTATION viewport calculates responsive fit zoom for desktop, tablet, and mobile without altering exports', () => {
  // Desktop large viewport fits 1920x1080 comfortably (~45-55%, not cramped)
  const desktopFit = computeFitScale(1920, 1080, 960, 640)
  assert.ok(desktopFit > 0.45 && desktopFit <= 0.6, `Unexpected desktop fit scale: ${desktopFit}`)
  assert.equal(Math.round((1920 * desktopFit) / (1080 * desktopFit) * 100), Math.round((16 / 9) * 100))

  // Tablet viewport scales proportionately
  const tabletFit = computeFitScale(1920, 1080, 680, 480)
  assert.ok(tabletFit >= 0.3 && tabletFit <= 0.45, `Unexpected tablet fit scale: ${tabletFit}`)

  // Mobile viewport scales neatly to container without horizontal overflow
  const mobileFit = computeFitScale(1920, 1080, 340, 360)
  assert.ok(mobileFit >= 0.15 && mobileFit <= 0.25, `Unexpected mobile fit scale: ${mobileFit}`)
  assert.ok(Math.round(1920 * mobileFit) <= 340)

  // Vertical 9:16 presentation fits height without overflow
  const verticalFit = computeFitScale(1080, 1920, 900, 560)
  assert.ok(Math.round(1920 * verticalFit) <= 560)

  // Step & clamp zoom controls
  assert.equal(clampZoomPct(100), 100)
  assert.equal(clampZoomPct(5), MIN_ZOOM_PCT)
  assert.equal(clampZoomPct(500), MAX_ZOOM_PCT)
  assert.equal(stepZoomPct(48, 10), 60)
  assert.equal(stepZoomPct(100, -10), 90)

  // Studio renders Fit & 100% reset + preserves export scale independence
  assert.match(STUDIO_PAGE, /setZoomMode\('fit'\)/)
  assert.match(STUDIO_PAGE, /setManualZoomPct\(100\)/)
  assert.match(STUDIO_PAGE, /ZoomIn/)
  assert.match(STUDIO_PAGE, /ZoomOut/)
})

test('SONG ARTWORK validates MIME types, file size, storage ownership RLS, and broken-image fallback', () => {
  assert.ok(ALLOWED_COVER_MIME_TYPES.has('image/png'))
  assert.ok(ALLOWED_COVER_MIME_TYPES.has('image/jpeg'))
  assert.ok(ALLOWED_COVER_MIME_TYPES.has('image/webp'))
  assert.equal(validateSongCoverFile({ type: 'image/webp', size: 250_000 }), null)
  assert.ok(validateSongCoverFile({ type: 'image/svg+xml', size: 1024 }))
  assert.ok(validateSongCoverFile({ type: 'application/pdf', size: 1024 }))
  assert.ok(validateSongCoverFile({ type: 'image/png', size: MAX_COVER_BYTES + 1 }))

  assert.match(MIGRATION_014, /VALUES \('song-covers', 'song-covers', true\)/)
  assert.match(MIGRATION_014, /s\.created_by = auth\.uid\(\)/)
  assert.match(MIGRATION_014, /NOT public\.is_user_suspended\(auth\.uid\(\)\)/)

  const cardSrc = readFileSync(new URL('../src/components/songs/SongCard.tsx', import.meta.url), 'utf8')
  const detailSrc = readFileSync(new URL('../src/pages/SongDetailPage.tsx', import.meta.url), 'utf8')
  const songStoreSrc = readFileSync(new URL('../src/services/songStore.ts', import.meta.url), 'utf8')
  const accountSrc = readFileSync(new URL('../src/pages/AccountPage.tsx', import.meta.url), 'utf8')
  assert.match(cardSrc, /onError=\{\(\) => setFailedCoverUrl\(song\.cover_url \|\| null\)\}/)
  assert.match(detailSrc, /onError=\{\(\) => setCoverImgError\(true\)\}/)
  assert.match(detailSrc, /canEditSong \? \([\s\S]*?handleCoverUpload/)
  assert.match(songStoreSrc, /record_storage_audit_event/)
  assert.match(accountSrc, /record_storage_audit_event/)
})

test('THREADED COMMENTS support songs, templates, quotes, immutable metadata on UPDATE, and suspension checks', () => {
  assert.match(MIGRATION_014, /CHECK \(resource_type IN \('presentation', 'song', 'template', 'quote', 'collection', 'workspace'\)\)/)
  assert.match(MIGRATION_014, /p\.id = comments\.parent_comment_id/)
  assert.match(MIGRATION_014, /NOT public\.is_user_suspended\(auth\.uid\(\)\)/)
  assert.match(MIGRATION_014, /CREATE OR REPLACE FUNCTION public\.protect_comment_immutable_fields/)
  assert.match(MIGRATION_014, /BEFORE UPDATE ON public\.comments/)
  assert.match(MIGRATION_014, /NEW\.author_id IS DISTINCT FROM OLD\.author_id/)

  const commentsSrc = readFileSync(new URL('../src/components/community/CommentsSection.tsx', import.meta.url), 'utf8')
  assert.match(commentsSrc, /parent_comment_id/)
  assert.match(commentsSrc, /isSuspended/)

  const sectionSrc = readFileSync(new URL('../src/pages/SectionPages.tsx', import.meta.url), 'utf8')
  const quotesSrc = readFileSync(new URL('../src/pages/QuotesLibraryPage.tsx', import.meta.url), 'utf8')
  const songSrc = readFileSync(new URL('../src/pages/SongDetailPage.tsx', import.meta.url), 'utf8')
  assert.match(songSrc, /<CommentsSection resourceType="song"/)
  assert.match(sectionSrc, /<CommentsSection[\s\S]*?resourceType="template"/)
  assert.match(quotesSrc, /<CommentsSection[\s\S]*?resourceType="quote"/)
})

test('ADMIN-AUTH Edge Function restricts permanent deletion to Owner, restricts CORS, fails closed, and logs directly to platform_audit_logs', () => {
  const edgeSrc = readFileSync(new URL('../supabase/functions/admin-auth/index.ts', import.meta.url), 'utf8')
  assert.match(edgeSrc, /rpc\('is_platform_owner'/)
  assert.match(edgeSrc, /body\.action === 'delete_user' && !callerIsOwner/)
  assert.match(edgeSrc, /from\('superadmin_slots'\)/)
  assert.match(edgeSrc, /!ownerRow\?\.owner_user_id/)
  assert.match(edgeSrc, /DEFAULT_ALLOWED_ORIGIN = 'https:\/\/lyrical-church\.vercel\.app'/)
  assert.doesNotMatch(edgeSrc, /'Access-Control-Allow-Origin': '\*'/)
  assert.match(edgeSrc, /from\('platform_audit_logs'\)\.insert/)
  assert.match(edgeSrc, /edge_function_admin_auth/)
})
