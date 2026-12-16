import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { isValidHttpUrl, isValidPhoneNumber } from '../src/services/communityStore.ts'

function collectTsFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      results.push(...collectTsFiles(full))
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      results.push(full)
    }
  }
  return results
}

test('URL validation only allows http/https or empty string', () => {
  assert.equal(isValidHttpUrl(''), true)
  assert.equal(isValidHttpUrl('https://lyrical-church.vercel.app'), true)
  assert.equal(isValidHttpUrl('http://example.org/worship'), true)
  assert.equal(isValidHttpUrl('javascript:alert(1)'), false)
  assert.equal(isValidHttpUrl('data:text/html,<script>'), false)
  assert.equal(isValidHttpUrl('ftp://example.com/file'), false)
  assert.equal(isValidHttpUrl('not-a-valid-url'), false)
})

test('International phone validation verifies country calling code and phone digits', () => {
  assert.equal(isValidPhoneNumber('+1', ''), true)
  assert.equal(isValidPhoneNumber('+91', '98230 12345'), true)
  assert.equal(isValidPhoneNumber('+1', '(555) 123-4567'), true)
  assert.equal(isValidPhoneNumber('91', '9823012345'), false)
  assert.equal(isValidPhoneNumber('+01', '9823012345'), false)
  assert.equal(isValidPhoneNumber('+91', 'abc'), false)
  assert.equal(isValidPhoneNumber('+44', '12'), false)
})

test('App routing protects /admin with RequireAdmin and exposes /creator/:username', () => {
  const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(appSource, /path="\/admin"\s+element=\{<RequireAdmin>/)
  assert.ok(appSource.includes('path="/creator/:username"'))

  const guardSource = readFileSync(new URL('../src/components/auth/RequireAdmin.tsx', import.meta.url), 'utf8')
  assert.match(guardSource, /rpc\('is_platform_moderator'/)
  assert.match(guardSource, /isSuspended/)
})

test('SongDetailPage enforces creator/admin ownership instead of hardcoded bypass', () => {
  const detailSource = readFileSync(new URL('../src/pages/SongDetailPage.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(detailSource, /const\s+canEditSong\s*=\s*true/)
  assert.match(detailSource, /song\.created_by\s*===\s*user\.id\s*\|\|\s*isPlatformAdmin/)
  assert.match(detailSource, /!isSuspended/)
})

test('Frontend source never hardcodes admin email privileges or exposes service_role key', () => {
  const srcDir = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
  for (const file of collectTsFiles(srcDir)) {
    const content = readFileSync(file, 'utf8')
    assert.doesNotMatch(content, /ashlonpcce@gmail\.com/i, `Unexpected hardcoded admin email in ${file}`)
    assert.doesNotMatch(content, /SUPABASE_SERVICE_ROLE_KEY/, `Service role secret reference in frontend ${file}`)
  }
})

test('Migration 013 grants anon helper function execution, blocks arbitrary UUID probing, and enforces account suspension', () => {
  const mig013 = readFileSync(
    new URL('../supabase/migrations/013_suspension_enforcement.sql', import.meta.url),
    'utf8'
  )
  assert.match(mig013, /GRANT EXECUTE ON FUNCTION public\.is_platform_admin\(UUID\) TO anon, authenticated/)
  assert.match(mig013, /uid <> auth\.uid\(\)/)
  assert.match(mig013, /NOT public\.is_user_suspended\(auth\.uid\(\)\)/)
  assert.match(mig013, /CREATE OR REPLACE FUNCTION public\.admin_moderate_content/)
  assert.match(mig013, /IF NOT FOUND THEN/)
  assert.match(mig013, /ON public\.template_copies/)
  assert.match(mig013, /ON public\.bible_reading_progress/)
  assert.match(mig013, /ON public\.activity_logs/)
  assert.match(mig013, /ON storage\.objects/)
  assert.match(mig013, /bucket_id = 'avatars'/)
  assert.match(mig013, /bucket_id = 'media-assets'/)
  assert.match(mig013, /bucket_id = 'user-fonts'/)
})

test('AccountPage blocks avatar upload UI and handler when suspended', () => {
  const accountSource = readFileSync(
    new URL('../src/pages/AccountPage.tsx', import.meta.url),
    'utf8'
  )
  assert.match(accountSource, /if \(isSuspended\)/)
  assert.match(accountSource, /disabled=\{uploadingAvatar \|\| isSuspended\}/)
})

test('admin-auth Edge Function fails closed on role lookup error and avoids raw error leakage', () => {
  const edgeSource = readFileSync(
    new URL('../supabase/functions/admin-auth/index.ts', import.meta.url),
    'utf8'
  )
  assert.match(edgeSource, /is_super_admin/)
  assert.match(edgeSource, /targetRoleErr/)
  assert.match(edgeSource, /body\.targetUserId === caller\.id/)
  assert.match(edgeSource, /Administrative operation failed\./)
})

test('RequireAuth waits for rolesLoaded before unlocking private routes', () => {
  const requireAuthSource = readFileSync(
    new URL('../src/components/auth/RequireAuth.tsx', import.meta.url),
    'utf8'
  )
  assert.match(requireAuthSource, /user && !rolesLoaded/)
  assert.match(requireAuthSource, /if \(isSuspended/)
})

test('Song writes propagate online Supabase RLS and constraint errors cleanly', () => {
  const storeSource = readFileSync(new URL('../src/services/songStore.ts', import.meta.url), 'utf8')
  assert.match(storeSource, /if \(insertErr\)/)
  assert.match(storeSource, /if \(updErr\)/)
})
