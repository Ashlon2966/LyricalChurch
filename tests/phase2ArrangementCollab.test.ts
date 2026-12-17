import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  decodeArrangementNotes,
  duplicateChordProSectionAt,
  duplicateLabelCandidate,
  encodeArrangementNotes,
  expandChordProByArrangement,
  expandSongSectionsByArrangement,
  parseChordProSections,
} from '../src/lib/songArrangement.ts'
import { normalizeRemoteCode, parseJoinSessionInput } from '../src/services/collaborationService.ts'
import type { LyricSection } from '../src/types/database.ts'

const root = process.cwd()

const SAMPLE_SECTIONS: LyricSection[] = [
  {
    id: 'sec-intro',
    lyrics_id: 'lyr-1',
    song_id: 'song-1',
    section_type: 'intro',
    section_label: 'Intro',
    sort_order: 1,
    content: '(Keys & Acoustic)',
    created_at: '',
    updated_at: '',
  },
  {
    id: 'sec-v1',
    lyrics_id: 'lyr-1',
    song_id: 'song-1',
    section_type: 'verse',
    section_label: 'Verse 1',
    sort_order: 2,
    content: 'Grace like a river flows',
    created_at: '',
    updated_at: '',
  },
  {
    id: 'sec-ch',
    lyrics_id: 'lyr-1',
    song_id: 'song-1',
    section_type: 'chorus',
    section_label: 'Chorus',
    sort_order: 3,
    content: 'Holy is the Lamb',
    created_at: '',
    updated_at: '',
  },
  {
    id: 'sec-inst',
    lyrics_id: 'lyr-1',
    song_id: 'song-1',
    section_type: 'interlude',
    section_label: 'Instrumental',
    sort_order: 4,
    content: '(Guitar build)',
    created_at: '',
    updated_at: '',
  },
]

test('Phase 2 (1): expandSongSectionsByArrangement repeats sections in worship order without retyping', () => {
  const expanded = expandSongSectionsByArrangement(SAMPLE_SECTIONS, [
    'sec-intro',
    'sec-v1',
    'sec-ch',
    'sec-inst',
    'sec-ch',
    'Chorus',
  ])
  assert.deepEqual(
    expanded.map((e) => e.section.section_label),
    ['Intro', 'Verse 1', 'Chorus', 'Instrumental', 'Chorus', 'Chorus']
  )
  assert.equal(expanded[2].isRepeat, false)
  assert.equal(expanded[4].isRepeat, true)
  assert.equal(expanded[4].occurrenceNumber, 2)
  assert.equal(expanded[5].occurrenceNumber, 3)
  assert.equal(expanded[5].totalOccurrences, 3)
})

test('Phase 2 (2): duplicateChordProSectionAt creates independent numbered sections for alternate chords', () => {
  const raw = `[Verse 1]\n[C]Grace like a [G]river\n\n[Chorus]\n[F]Holy [C]is the [G]Lamb`
  const parsed = parseChordProSections(raw)
  assert.equal(parsed.length, 2)
  assert.equal(parsed[1].label, 'Chorus')

  const duplicated = duplicateChordProSectionAt(raw, 1)
  const after = parseChordProSections(duplicated)
  assert.equal(after.length, 3)
  assert.equal(after[1].label, 'Chorus')
  assert.equal(after[2].label, 'Chorus 2')
  assert.equal(after[2].body, '[F]Holy [C]is the [G]Lamb')

  assert.equal(duplicateLabelCandidate('Bridge', ['Bridge', 'Bridge 2']), 'Bridge 3')
})

test('Phase 2 (3): expandChordProByArrangement repeats ChordPro sections & encodes notes cleanly', () => {
  const chordPro = `[Verse 1]\n[C]Line one\n\n[Chorus]\n[G]Chorus chords`
  const arranged = expandChordProByArrangement(chordPro, SAMPLE_SECTIONS, [
    'sec-v1',
    'sec-ch',
    'sec-ch',
  ])
  const blocks = parseChordProSections(arranged)
  assert.deepEqual(
    blocks.map((b) => b.label),
    ['Verse 1', 'Chorus', 'Chorus (Repeat)']
  )

  const encoded = encodeArrangementNotes('Capo 2 worship band note', ['sec-intro', 'sec-ch'])
  const decoded = decodeArrangementNotes(encoded)
  assert.equal(decoded.plainNotes, 'Capo 2 worship band note')
  assert.deepEqual(decoded.arrangement, ['sec-intro', 'sec-ch'])
})

test('Phase 2 (4): collaborationService parses remote codes, invite links, and Studio URLs accurately', () => {
  assert.equal(normalizeRemoteCode(' a7f9-c2 '), 'A7F9C2')
  assert.equal(normalizeRemoteCode('https://lyrical-church.vercel.app/remote/k8m2p4?deck=123'), 'K8M2P4')

  assert.deepEqual(parseJoinSessionInput('A7F9C2'), {
    kind: 'remote_code',
    value: 'A7F9C2',
    deckIdHint: null,
  })
  assert.deepEqual(
    parseJoinSessionInput('https://lyrical-church.vercel.app/collaboration?invite=tok_1234567890&deck=11111111-1111-1111-1111-111111111111'),
    {
      kind: 'invite_token',
      value: 'tok_1234567890',
      deckIdHint: '11111111-1111-1111-1111-111111111111',
    }
  )
  assert.deepEqual(
    parseJoinSessionInput('https://lyrical-church.vercel.app/studio/11111111-1111-1111-1111-111111111111'),
    {
      kind: 'deck_id',
      value: '11111111-1111-1111-1111-111111111111',
      deckIdHint: '11111111-1111-1111-1111-111111111111',
    }
  )
})

test('Phase 2 (5): Mobile Remote (/remote), Collab Hub, Service Planner setlists, and Migration 020 wired safely', () => {
  const appSrc = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
  assert.match(appSrc, /path="\/remote"\s+element=\{<RemoteControlPage \/>\}/)

  const liveSrc = readFileSync(path.join(root, 'src/pages/LivePresentationPages.tsx'), 'utf8')
  assert.match(liveSrc, /lookupLiveRemoteSession/)
  assert.match(liveSrc, /remoteChannelRef/)
  assert.match(liveSrc, /handlePasteCode/)

  const plannerSrc = readFileSync(path.join(root, 'src/pages/ServicePlannerPage.tsx'), 'utf8')
  assert.match(plannerSrc, /\+ Song from Library/)
  assert.match(plannerSrc, /expandSongSectionsByArrangement/)

  const mig020 = readFileSync(
    path.join(root, 'supabase/migrations/020_song_governance_and_arrangements.sql'),
    'utf8'
  )
  const preserveSection = mig020.split('-- 2. HARDEN')[1].split('-- 3.')[0]
  assert.match(preserveSection, /CREATE OR REPLACE FUNCTION public\.preserve_song_creator\(\)/)
  assert.doesNotMatch(preserveSection, /SECURITY DEFINER/)
  assert.match(mig020, /arrangement_order JSONB NOT NULL DEFAULT '\[\]'::jsonb/)
  assert.match(mig020, /accept_collaboration_invitation_by_token/)
})
