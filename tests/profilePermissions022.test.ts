import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  EDITABLE_PROFILE_KEYS,
  updateOwnProfileSafely,
  type ProfileRecoveryClient,
} from '../src/lib/profileRecovery.ts'

const root = process.cwd()

function createMockProfileClient(opts: {
  liveUserId?: string
  existingProfile?: Record<string, unknown>
  onUpdate?: (
    values: Record<string, unknown>,
    eqCol: string,
    eqVal: string
  ) => { data: Record<string, unknown> | null; error: unknown }
}) {
  const userId = opts.liveUserId ?? 'user-111'
  const baseProfile = opts.existingProfile ?? {
    id: userId,
    email: 'worshipper@church.org',
    full_name: 'Hannah Grace',
    display_name: 'Hannah',
    is_public: true,
    account_status: 'active',
    share_bible_progress: false,
  }
  const updateCalls: Array<{ values: Record<string, unknown>; eqCol: string; eqVal: string }> = []

  const client: ProfileRecoveryClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: userId, email: 'worshipper@church.org' } },
        error: null,
      }),
    },
    from: (table: string) => {
      assert.equal(table, 'profiles')
      return {
        select: () => ({
          eq: (_col: string, val: string) => ({
            maybeSingle: async () => ({
              data: val === userId ? baseProfile : null,
              error: null,
            }),
          }),
        }),
        insert: async () => ({ error: null }),
        update: (values: Record<string, unknown>) => ({
          eq: (eqCol: string, eqVal: string) => ({
            select: () => ({
              single: async () => {
                updateCalls.push({ values, eqCol, eqVal })
                if (opts.onUpdate) {
                  return opts.onUpdate(values, eqCol, eqVal)
                }
                return {
                  data: { ...baseProfile, ...values },
                  error: null,
                }
              },
            }),
          }),
        }),
      }
    },
  }

  return { client, updateCalls }
}

test('authenticated user can update permitted profile fields including share_bible_progress once Migration 022 is active', async () => {
  const { client, updateCalls } = createMockProfileClient({})

  const res = await updateOwnProfileSafely(client, 'user-111', {
    display_name: 'Hannah G.',
    bio: 'Worship team pianist',
    share_bible_progress: true,
  })

  assert.equal(res.error, null)
  assert.equal(res.warning ?? null, null)
  assert.equal(updateCalls.length, 1)
  assert.equal(updateCalls[0].eqCol, 'id')
  assert.equal(updateCalls[0].eqVal, 'user-111')
  assert.deepEqual(updateCalls[0].values, {
    display_name: 'Hannah G.',
    bio: 'Worship team pianist',
    share_bible_progress: true,
  })
  assert.equal(res.data?.share_bible_progress, true)
})

test('pre-Migration-022 schema saves core profile/settings fields without triggering a missing-column error', async () => {
  // Simulate live DB before Migration 022 (SELECT * does not contain share_bible_progress)
  const { client, updateCalls } = createMockProfileClient({
    existingProfile: {
      id: 'user-111',
      email: 'worshipper@church.org',
      full_name: 'Hannah Grace',
      display_name: 'Hannah',
      is_public: true,
      account_status: 'active',
    },
    onUpdate: (values) => {
      if ('share_bible_progress' in values) {
        return {
          data: null,
          error: { code: 'PGRST204', message: "Could not find the 'share_bible_progress' column of 'profiles' in the schema cache" },
        }
      }
      return {
        data: { id: 'user-111', ...values },
        error: null,
      }
    },
  })

  // Saving with share_bible_progress: false succeeds silently without warning
  const quietSave = await updateOwnProfileSafely(client, 'user-111', {
    preferred_theme: 'dark',
    share_bible_progress: false,
  })
  assert.equal(quietSave.error, null)
  assert.equal(quietSave.warning ?? null, null)
  assert.equal(updateCalls.length, 1)
  assert.equal('share_bible_progress' in updateCalls[0].values, false)

  // Enabling share_bible_progress: true still saves core fields and informs user truthfully
  const optInSave = await updateOwnProfileSafely(client, 'user-111', {
    display_name: 'Hannah Updated',
    share_bible_progress: true,
  })
  assert.equal(optInSave.error, null)
  assert.match(optInSave.warning ?? '', /Migration 022/i)
  assert.equal(optInSave.data?.display_name, 'Hannah Updated')
})

test('retries without share_bible_progress if PostgreSQL rejects it with 42501 permission denied for table profiles', async () => {
  const { client, updateCalls } = createMockProfileClient({
    onUpdate: (values) => {
      if ('share_bible_progress' in values) {
        return {
          data: null,
          error: { code: '42501', status: 403, message: 'permission denied for table profiles' },
        }
      }
      return {
        data: { id: 'user-111', ...values },
        error: null,
      }
    },
  })

  const res = await updateOwnProfileSafely(client, 'user-111', {
    full_name: 'Hannah Grace',
    preferred_theme: 'light',
    share_bible_progress: true,
  })

  assert.equal(res.error, null)
  assert.equal(updateCalls.length, 2)
  assert.equal('share_bible_progress' in updateCalls[0].values, true)
  assert.equal('share_bible_progress' in updateCalls[1].values, false)
  assert.match(res.warning ?? '', /Migration 022/i)
  assert.equal(res.data?.preferred_theme, 'light')
})

test('surfaces actionable error when permission denied for table profiles affects core permitted columns', async () => {
  const { client, updateCalls } = createMockProfileClient({
    onUpdate: () => ({
      data: null,
      error: { code: '42501', status: 403, message: 'permission denied for table profiles' },
    }),
  })

  const res = await updateOwnProfileSafely(client, 'user-111', {
    full_name: 'Hannah Grace',
    share_bible_progress: true,
  })

  assert.equal(updateCalls.length, 2)
  assert.equal(res.data, null)
  assert.match(res.error ?? '', /Permission denied for table profiles/i)
})

test('strips protected columns and refuses updates targeting another user profile', async () => {
  const { client, updateCalls } = createMockProfileClient({
    liveUserId: 'user-111',
  })

  // Cross-user attempt rejected before any SQL UPDATE
  const crossUser = await updateOwnProfileSafely(client, 'user-222', {
    display_name: 'Hijacked',
  })
  assert.match(crossUser.error ?? '', /mismatch|different user/i)
  assert.equal(updateCalls.length, 0)

  // Protected fields stripped on own update
  const selfRes = await updateOwnProfileSafely(client, 'user-111', {
    display_name: 'Hannah',
    id: 'user-222',
    email: 'evil@example.com',
    account_status: 'active',
    suspended_reason: '',
    suspended_by: null,
    roles: ['super_admin'],
  })
  assert.equal(selfRes.error, null)
  assert.equal(updateCalls.length, 1)
  assert.deepEqual(Object.keys(updateCalls[0].values), ['display_name'])
  for (const forbidden of ['id', 'email', 'account_status', 'suspended_reason', 'suspended_by', 'roles']) {
    assert.equal(EDITABLE_PROFILE_KEYS.includes(forbidden as never), false)
  }
})

test('Migration 022 preserves least-privilege column ACLs and Migration 010/014 RLS/trigger protection', () => {
  const m010 = readFileSync(path.join(root, 'supabase/migrations/010_roles_profiles_privacy.sql'), 'utf8')
  const m014 = readFileSync(path.join(root, 'supabase/migrations/014_owner_governance_audit_storage_comments.sql'), 'utf8')
  const m022 = readFileSync(path.join(root, 'supabase/migrations/022_bible_progress_sharing.sql'), 'utf8')

  // 022 must explicitly grant INSERT/UPDATE on share_bible_progress while preserving column restrictions
  assert.match(m022, /REVOKE ALL ON TABLE public\.profiles FROM anon;/i)
  assert.match(m022, /GRANT SELECT ON TABLE public\.profiles TO authenticated;/i)
  assert.match(m022, /GRANT INSERT\s*\([^)]*share_bible_progress[^)]*\)\s*ON TABLE public\.profiles TO authenticated;/is)
  assert.match(m022, /GRANT UPDATE\s*\([^)]*share_bible_progress[^)]*\)\s*ON TABLE public\.profiles TO authenticated;/is)

  // Never grant table-wide INSERT/UPDATE or permissive USING(true)/WITH CHECK(true)
  assert.doesNotMatch(m022, /GRANT\s+(ALL|INSERT|UPDATE)\s+ON\s+TABLE\s+public\.profiles\s+TO/i)
  assert.doesNotMatch(m022, /USING\s*\(\s*true\s*\)|WITH\s+CHECK\s*\(\s*true\s*\)/i)

  // Public RPC still strictly gates on public, active, opted-in sharing
  assert.match(m022, /p\.is_public = TRUE[\s\S]*p\.account_status = 'active'[\s\S]*COALESCE\(p\.share_bible_progress, FALSE\) = TRUE/)

  // RLS & cross-user protection trigger remain active in 010/014
  assert.match(m010, /CREATE POLICY "Users can update own profile"[\s\S]*auth\.uid\(\) = id AND account_status = 'active'/)
  assert.match(m014, /IF OLD\.id <> auth\.uid\(\) THEN[\s\S]*Users cannot modify another user''s profile\./)
})
