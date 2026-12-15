import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getSemitoneDiff,
  parseChordProToAlignedLines,
  transposeChordPro,
  transposeChordToken,
} from '../src/lib/chords.ts'
import { extractYouTubeVideoId, getYouTubeEmbedUrl } from '../src/lib/youtube.ts'

test('transposeChordToken handles major, minor, slash, and flat keys', () => {
  assert.equal(transposeChordToken('C', 2), 'D')
  assert.equal(transposeChordToken('Am7', 2), 'Bm7')
  assert.equal(transposeChordToken('G/B', 2), 'A/C#')
  assert.equal(transposeChordToken('G', 3, true), 'Bb')
  assert.equal(transposeChordToken('D/F#', 1, true), 'Eb/G')
})

test('transposeChordPro transposes entire ChordPro stanza accurately', () => {
  const input = '[G]Amazing [C]grace how [D/F#]sweet the [G]sound'
  const diff = getSemitoneDiff('G', 'A')
  assert.equal(diff, 2)
  assert.equal(transposeChordPro(input, diff, 'A'), '[A]Amazing [D]grace how [E/G#]sweet the [A]sound')
})

test('parseChordProToAlignedLines aligns chords directly over syllables', () => {
  const lines = parseChordProToAlignedLines('[C]Amazing [G]grace')
  assert.equal(lines.length, 1)
  assert.equal(lines[0].hasChords, true)
  assert.equal(lines[0].lyricsLine, 'Amazing grace')
  assert.equal(lines[0].chordsLine, 'C       G')
})

test('YouTube URL parser supports watch, youtu.be, embed, shorts, and rejects invalid URLs', () => {
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(getYouTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0')
  assert.equal(extractYouTubeVideoId('https://example.com/not-youtube'), null)
})
