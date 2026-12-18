import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const root = process.cwd()

test('Supabase client configures realtime eventsPerSecond safety ceiling', () => {
  const src = readFileSync(path.join(root, 'src/lib/supabase.ts'), 'utf8')
  assert.match(src, /realtime:\s*\{[\s\S]*eventsPerSecond:\s*\d+/)
})

test('PresentationStudioPage throttles cursor broadcasts, avoids solo-edit broadcasts, and uses dedicated six-dot slide handle', () => {
  const src = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')
  assert.match(src, /onlineUsersCountRef\.current <= 1/)
  assert.match(src, /now - last\.at < 150/)
  assert.match(src, /isUuidDeck = \/\^\[0-9a-f-\]\{36\}\$\/i\.test\(deck\.id\)/)
  assert.match(src, /aria-label=\{`Drag slide \$\{idx \+ 1\} handle`\}/)

  // Ensure slide card container itself does not carry draggable attribute
  const slideCardMatch = /\{deck\.slides\.map\(\(slide, idx\) => \(\s*<div\s+key=\{slide\.id\}[\s\S]*?onDrop=\{[^}]+\}/.exec(src)
  assert.ok(slideCardMatch, 'Expected slide card map item')
  assert.equal(/\bdraggable\b/.test(slideCardMatch[0]), false, 'Slide card container must not set draggable directly')
})

test('LivePresentationPages throttles countdown state_sync broadcasts and avoids orphan channel creation', () => {
  const src = readFileSync(path.join(root, 'src/pages/LivePresentationPages.tsx'), 'utf8')
  assert.match(src, /now - prev\.at >= 15000/)
  assert.match(src, /stateChanged \|\| driftDue/)
  // RemoteControlPage sendRemoteCmd must not spin up a disposable unremoved supabase.channel
  const remoteSendSection = /const sendRemoteCmd = async[\s\S]*?if \(supabase && activeCode && user\)/.exec(src)
  assert.ok(remoteSendSection, 'Expected sendRemoteCmd implementation')
  assert.doesNotMatch(remoteSendSection[0], /supabase\.channel\(/)
})

test('ContactPage safely handles async errors and renders accessible click-outside-to-close seat dialog', () => {
  const src = readFileSync(path.join(root, 'src/pages/ContactPage.tsx'), 'utf8')
  assert.match(src, /try\s*\{[\s\S]*fetchContactPageConfig\(\)[\s\S]*catch/)
  assert.match(src, /role="dialog"[\s\S]*aria-modal="true"/)
  assert.match(src, /onClick=\{\(\) => setSelectedSeat\(null\)\}/)
})
