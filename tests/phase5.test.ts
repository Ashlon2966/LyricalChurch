import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const ADMIN_STORE = readFileSync(new URL('../src/services/adminStore.ts', import.meta.url), 'utf8')
const ADMIN_DASHBOARD = readFileSync(new URL('../src/pages/AdminDashboardPage.tsx', import.meta.url), 'utf8')
const REQUIRE_ADMIN = readFileSync(new URL('../src/components/auth/RequireAdmin.tsx', import.meta.url), 'utf8')
const AUTH_CONTEXT = readFileSync(new URL('../src/contexts/AuthContext.tsx', import.meta.url), 'utf8')
const EDGE_FN = readFileSync(new URL('../supabase/functions/admin-auth/index.ts', import.meta.url), 'utf8')

test('Phase 5 Edge Function client sends caller JWT cleanly and never embeds service_role', () => {
  assert.match(ADMIN_STORE, /export async function adminAuthSetBan/)
  assert.match(ADMIN_STORE, /export async function adminAuthDeleteUser/)
  assert.match(ADMIN_STORE, /supabase\.auth\.getSession\(\)/)
  assert.match(ADMIN_STORE, /supabase\.functions\.invoke\('admin-auth'/)
  assert.match(ADMIN_STORE, /action:\s*'delete_user'/)
  assert.match(ADMIN_STORE, /action:\s*'update_auth_ban'/)
  assert.doesNotMatch(ADMIN_STORE, /service_role/i)
  assert.doesNotMatch(ADMIN_DASHBOARD, /service_role/i)
})

test('Phase 5 AdminDashboardPage enforces Owner-only Delete Auth, Superadmin Auth Ban, and DB suspension RPC', () => {
  assert.match(ADMIN_DASHBOARD, /adminSetAccountStatus/)
  assert.match(ADMIN_DASHBOARD, /isSuperAdmin && canModifyTarget && !targetSlot && !rec\.roles\.includes\('super_admin'\)[\s\S]*?Auth Ban/)
  assert.match(ADMIN_DASHBOARD, /isPlatformOwner && !isTargetOwner && rec\.profile\.id !== user\?\.id[\s\S]*?adminAuthDeleteUser/)
  assert.match(ADMIN_DASHBOARD, /isPlatformAdmin\s*\?\s*\(\[\s*\['users'/)
  assert.match(ADMIN_DASHBOARD, /tab === 'users' && isPlatformAdmin/)
  assert.match(ADMIN_DASHBOARD, /tab === 'settings' && isPlatformAdmin/)
  assert.match(ADMIN_DASHBOARD, /'auth\.users'/)
  assert.match(ADMIN_DASHBOARD, /'storage\.objects'/)
})

test('Phase 5 RequireAdmin and AuthContext verify permissions server-side and ignore client privilege tampering', () => {
  assert.match(REQUIRE_ADMIN, /\.rpc\('is_platform_moderator'/)
  assert.match(REQUIRE_ADMIN, /if \(isSuspended \|\| !isPlatformModerator \|\| !serverVerified\)/)
  assert.match(AUTH_CONTEXT, /supabase\.auth\.getUser\(\)/)
  assert.match(AUTH_CONTEXT, /\.rpc\('is_platform_owner'/)
  assert.match(AUTH_CONTEXT, /\.rpc\('get_caller_superadmin_slot'\)/)
  assert.doesNotMatch(AUTH_CONTEXT, /localStorage.*role/i)
})

test('Phase 5 admin-auth Edge Function enforces JWT, Owner-only delete_user, slot protection, and audit logs', () => {
  assert.match(EDGE_FN, /userClient\.auth\.getUser\(callerJwt\)/)
  assert.match(EDGE_FN, /userClient\.rpc\('is_super_admin'/)
  assert.match(EDGE_FN, /userClient\.rpc\('is_platform_owner'/)
  assert.match(EDGE_FN, /body\.action === 'delete_user' && !callerIsOwner/)
  assert.match(EDGE_FN, /from\('platform_owner'\)/)
  assert.match(EDGE_FN, /from\('superadmin_slots'\)/)
  assert.match(EDGE_FN, /from\('platform_audit_logs'\)\.insert/)
  assert.match(EDGE_FN, /actor_id:\s*caller\.id/)
})

test('Phase 5.1 protects Owner row in non-Owner Admin UI without leaking private slots or hardcoding email', () => {
  assert.match(ADMIN_DASHBOARD, /const isProtectedGovernanceTarget =\s*isTargetOwner \|\| \(!isPlatformOwner && rec\.roles\.includes\('super_admin'\)\)/)
  assert.match(ADMIN_DASHBOARD, /if \(rec\.roles\.includes\('super_admin'\)\) return isPlatformOwner \? (?:5|SUPERADMIN_CAPACITY_MAX) : 0/)
  assert.match(ADMIN_DASHBOARD, /Protected Governance Account/)
  assert.match(ADMIN_DASHBOARD, /\{isSuperAdmin && !isProtectedGovernanceTarget \?/)
  assert.match(ADMIN_DASHBOARD, /\{rec\.profile\.id === user\?\.id \|\| canModifyTarget \?/)
})

test('Phase 5.1 repository excludes .env from tracking and configures Vercel SPA build output', () => {
  const gitignore = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')
  const envExample = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
  const vercelCfg = readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(gitignore, /^\.env$/m)
  assert.match(gitignore, /^\.env\.\*$/m)
  assert.match(gitignore, /^!\.env\.example$/m)
  assert.doesNotMatch(envExample, /SUPABASE_SERVICE_ROLE_KEY\s*=|eyJhbGciOi|sbp_/)
  assert.match(envExample, /VITE_SUPABASE_URL=https:\/\/your-project-ref\.supabase\.co/)
  assert.match(envExample, /VITE_SUPABASE_ANON_KEY=your-supabase-anon-key/)
  assert.match(vercelCfg, /"destination":\s*"\/index\.html"/)
  assert.match(readme, /VITE_SUPABASE_URL/)
  assert.match(readme, /VITE_SUPABASE_ANON_KEY/)
  assert.match(readme, /VITE_APP_URL/)
})
