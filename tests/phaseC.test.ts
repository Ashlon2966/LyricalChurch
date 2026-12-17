import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import {
  SubmitGuard,
  isValidEmail,
  validateEmailAddress,
  validateEmailChangeInputs,
  validateNumericRange,
  validatePasswordPair,
  validateRequiredText,
} from '../src/lib/formValidation.ts'
import {
  appendToastList,
  formatSaveOutcomeMessage,
  getDefaultToastDuration,
  isQuotaExceededError,
  shouldDedupeToast,
} from '../src/lib/toastMessages.ts'
import { buildProfileMenuTargets } from '../src/lib/navigationGuard.ts'
import { canToggleGlobalVisibility } from '../src/lib/deckManager.ts'

const root = process.cwd()

test('Phase C (1): Global presentation visibility remains strictly disabled until backend RLS enforcement', () => {
  assert.equal(canToggleGlobalVisibility({ userId: null, isOnline: true, isSuspended: false }).allowed, false)
  assert.equal(canToggleGlobalVisibility({ userId: 'u1', isOnline: false, isSuspended: false }).allowed, false)
  assert.equal(canToggleGlobalVisibility({ userId: 'u1', isOnline: true, isSuspended: true }).allowed, false)
  assert.equal(
    canToggleGlobalVisibility({ userId: 'u2', isOnline: true, isSuspended: false, deckCreatedBy: 'u1' }).allowed,
    false
  )
  const creatorAttempt = canToggleGlobalVisibility({
    userId: 'u1',
    isOnline: true,
    isSuspended: false,
    deckCreatedBy: 'u1',
  })
  assert.equal(creatorAttempt.allowed, false)
  assert.match(creatorAttempt.reason, /disabled|backend|RLS|private drafts/i)

  const studioSrc = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')
  assert.match(studioSrc, /Save Globally \(Locked\)/)
  assert.doesNotMatch(studioSrc, /setSession\(\(prev\) => \(\{[\s\S]*isPublic: true/)
})

test('Phase C (2): Profile dropdown menu targets, outside click / Escape close, and navigation guard wiring', () => {
  const publicTargets = buildProfileMenuTargets({ username: 'grace-choir', is_public: true })
  assert.equal(publicTargets.viewProfileTo, '/creator/grace-choir')
  assert.equal(publicTargets.editProfileTo, '/account?section=profile#profile')
  assert.equal(publicTargets.settingsTo, '/settings')
  assert.equal(publicTargets.myAccountTo, '/account')

  const privateTargets = buildProfileMenuTargets({ username: 'hidden-user', is_public: false })
  assert.equal(privateTargets.viewProfileTo, '/account?section=profile#profile')

  const dropdownSrc = readFileSync(path.join(root, 'src/components/layout/ProfileDropdown.tsx'), 'utf8')
  assert.match(dropdownSrc, /View Profile/)
  assert.match(dropdownSrc, /Edit Profile/)
  assert.match(dropdownSrc, /Settings/)
  assert.match(dropdownSrc, /My Account/)
  assert.match(dropdownSrc, /Logout/)
  assert.match(dropdownSrc, /GuardedLink/)
  assert.match(dropdownSrc, /requestNavigation/)
  assert.match(dropdownSrc, /Escape/)
  assert.match(dropdownSrc, /pointerdown/)
  assert.match(dropdownSrc, /aria-expanded/)
})

test('Phase C (3-4): Email change validation, password validation, required text, numeric bounds, and duplicate-submit guard', async () => {
  // Email formatting & change checks
  assert.equal(isValidEmail('worship@church.org'), true)
  assert.equal(isValidEmail('not-an-email'), false)
  assert.equal(validateEmailAddress('   ').ok, false)

  assert.equal(
    validateEmailChangeInputs('old@church.org', 'old@church.org', 'old@church.org').ok,
    false
  )
  assert.equal(
    validateEmailChangeInputs('old@church.org', 'new@church.org', 'mismatch@church.org').ok,
    false
  )
  const validEmailChange = validateEmailChangeInputs(
    'old@church.org',
    '  NEW@church.org ',
    'new@church.org'
  )
  assert.deepEqual(validEmailChange, { ok: true, value: 'new@church.org' })

  // Password validation
  assert.equal(validatePasswordPair('   ', '   ', 6).ok, false)
  assert.equal(validatePasswordPair('12345', '12345', 6).ok, false)
  assert.equal(validatePasswordPair('secret12', 'different12', 6).ok, false)
  assert.deepEqual(validatePasswordPair('secret12', 'secret12', 6), { ok: true, value: 'secret12' })

  // Whitespace-only & length bounds
  assert.equal(validateRequiredText('   \t\n ', 'Song title').ok, false)
  assert.deepEqual(validateRequiredText('  Amazing Grace  ', 'Song title'), {
    ok: true,
    value: 'Amazing Grace',
  })

  // Numeric range bounds
  assert.equal(validateNumericRange('', 'Tempo (BPM)', 20, 300, { optional: true }).ok, true)
  assert.equal(validateNumericRange('', 'Tempo (BPM)', 20, 300).ok, false)
  assert.equal(validateNumericRange('15', 'Tempo (BPM)', 20, 300).ok, false)
  assert.equal(validateNumericRange('450', 'Tempo (BPM)', 20, 300).ok, false)
  assert.deepEqual(validateNumericRange('76', 'Tempo (BPM)', 20, 300), { ok: true, value: 76 })

  // Duplicate submit guard
  const guard = new SubmitGuard()
  let executions = 0
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const firstRun = guard.run(async () => {
    executions += 1
    await gate
    return 'done'
  })
  assert.equal(guard.isBusy(), true)
  const blockedRun = await guard.run(async () => {
    executions += 1
    return 'duplicate'
  })
  assert.equal(blockedRun.executed, false)
  release()
  const finished = await firstRun
  assert.equal(finished.executed, true)
  assert.equal(executions, 1)
  assert.equal(guard.isBusy(), false)
})

test('Phase C (5): Unified toast system dedupe, duration policy, and honest save outcome formatting', () => {
  assert.ok(getDefaultToastDuration('error') > getDefaultToastDuration('success'))
  assert.ok(getDefaultToastDuration('warning') > getDefaultToastDuration('info'))

  const firstList = appendToastList([], {
    id: 't1',
    type: 'success',
    message: 'Changes saved locally and synced to cloud.',
    createdAt: 1000,
    durationMs: 3500,
  })
  assert.equal(firstList.length, 1)
  assert.equal(
    shouldDedupeToast(firstList, 'success', 'Changes saved locally and synced to cloud.', undefined, 2000),
    true
  )
  const dedupedList = appendToastList(firstList, {
    id: 't2',
    type: 'success',
    message: 'Changes saved locally and synced to cloud.',
    createdAt: 2000,
    durationMs: 3500,
  })
  assert.equal(dedupedList.length, 1)

  assert.equal(isQuotaExceededError('QuotaExceededError: Storage full'), true)
  const quotaMsg = formatSaveOutcomeMessage({
    savedLocally: false,
    localError: 'QuotaExceededError: storage full',
    itemLabel: 'Journal',
  })
  assert.equal(quotaMsg.tone, 'error')
  assert.match(quotaMsg.text, /quota/i)

  const queuedMsg = formatSaveOutcomeMessage({
    savedLocally: true,
    queued: true,
    itemLabel: 'Service plan',
  })
  assert.equal(queuedMsg.tone, 'info')
  assert.match(queuedMsg.text, /saved locally/i)
  assert.match(queuedMsg.text, /offline|sync/i)

  const cloudMsg = formatSaveOutcomeMessage({
    savedLocally: true,
    syncedToCloud: true,
    itemLabel: 'Service plan',
  })
  assert.equal(cloudMsg.tone, 'success')
  assert.match(cloudMsg.text, /synced/i)

  const conflictMsg = formatSaveOutcomeMessage({
    savedLocally: true,
    conflict: true,
    itemLabel: 'Deck',
  })
  assert.equal(conflictMsg.tone, 'warning')
  assert.match(conflictMsg.text, /conflict/i)
})

test('Phase C (6): Static integration checks across Account, Auth, Comments, Journal, ServicePlanner, Quotes, and AppShell', () => {
  const accountSrc = readFileSync(path.join(root, 'src/pages/AccountPage.tsx'), 'utf8')
  assert.match(accountSrc, /id="profile"/)
  assert.match(accountSrc, /id="contacts"/)
  assert.match(accountSrc, /id="security"/)
  assert.match(accountSrc, /requestEmailChange/)
  assert.match(accountSrc, /validateEmailChangeInputs/)
  assert.match(accountSrc, /validatePasswordPair/)

  const settingsSrc = readFileSync(path.join(root, 'src/pages/SettingsPage.tsx'), 'utf8')
  assert.match(settingsSrc, /Export My Data/)
  assert.match(settingsSrc, /Sync Now/)

  const commentsSrc = readFileSync(path.join(root, 'src/components/community/CommentsSection.tsx'), 'utf8')
  assert.match(commentsSrc, /loadComments = useCallback\(/)
  assert.match(commentsSrc, /await loadComments\(true\)/)

  const quotesSrc = readFileSync(path.join(root, 'src/pages/QuotesLibraryPage.tsx'), 'utf8')
  assert.match(quotesSrc, /if \(insErr\) throw insErr/)

  const journalSrc = readFileSync(path.join(root, 'src/pages/JournalPage.tsx'), 'utf8')
  assert.match(journalSrc, /if \(!cacheRes\.ok\)/)

  const plannerSrc = readFileSync(path.join(root, 'src/pages/ServicePlannerPage.tsx'), 'utf8')
  assert.match(plannerSrc, /if \(!cacheRes\.ok\)/)

  const appShellSrc = readFileSync(path.join(root, 'src/components/layout/AppShell.tsx'), 'utf8')
  assert.match(appShellSrc, /ProfileDropdown/)
  assert.match(appShellSrc, /overflow-x-clip/)
})
