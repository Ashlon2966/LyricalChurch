import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  DEFAULT_HERO_BRANDING,
  DEFAULT_HERO_IMAGE_URL,
  isApprovedHeroImageUrl,
  resolveHeroBrandingConfig,
} from '../src/lib/heroBranding.ts'

const root = process.cwd()

test('Phase E1 (1): Atmospheric sanctuary hero asset exists locally and resolves safely without unapproved writes', () => {
  const heroAssetPath = path.join(root, 'public', 'hero-sanctuary.svg')
  assert.equal(existsSync(heroAssetPath), true)
  const svgContent = readFileSync(heroAssetPath, 'utf8')
  assert.match(svgContent, /<svg/i)
  assert.match(svgContent, /viewBox="0 0 1600 900"/)

  // Default fallback resolution
  const def = resolveHeroBrandingConfig()
  assert.equal(def.imageUrl, DEFAULT_HERO_IMAGE_URL)
  assert.equal(def.source, 'default_local')
  assert.equal(def.overlayOpacity, DEFAULT_HERO_BRANDING.overlayOpacity)

  // Valid HTTPS platform-approved URL vs blocked unsafe schemes
  assert.equal(isApprovedHeroImageUrl('https://cdn.example.org/sanctuary.webp'), true)
  assert.equal(isApprovedHeroImageUrl('http://insecure.example.org/sanctuary.jpg'), false)
  assert.equal(isApprovedHeroImageUrl('javascript:alert(1)'), false)
  assert.equal(isApprovedHeroImageUrl('data:text/html,<script>'), false)

  const custom = resolveHeroBrandingConfig({
    imageUrl: 'https://cdn.example.org/approved-hero.webp',
    overlayOpacity: 0.99,
    blurPx: 99,
  })
  assert.equal(custom.imageUrl, 'https://cdn.example.org/approved-hero.webp')
  assert.equal(custom.source, 'platform_approved')
  assert.equal(custom.overlayOpacity, 0.92)
  assert.equal(custom.blurPx, 12)

  // Unsafe URL falls back gracefully to local sanctuary artwork
  const unsafeFallback = resolveHeroBrandingConfig({ imageUrl: 'http://bad.example/hero.jpg' })
  assert.equal(unsafeFallback.imageUrl, DEFAULT_HERO_IMAGE_URL)
  assert.equal(unsafeFallback.source, 'default_local')
})

test('Phase E1 (2): Homepage wires atmospheric hero safely with contrast overlay, no localStorage branding override, and preserves global visibility lock', () => {
  const homeSrc = readFileSync(path.join(root, 'src/pages/LandingHomePage.tsx'), 'utf8')
  assert.match(homeSrc, /resolveHeroBrandingConfig/)
  assert.match(homeSrc, /Open Presentation Studio/)
  assert.match(homeSrc, /Browse Song Library/)
  assert.match(homeSrc, /Create Free Church Account/)
  assert.match(homeSrc, /onError=\{\(\) => setHeroImgFailed\(true\)\}/)
  assert.doesNotMatch(homeSrc, /localStorage\.setItem.*hero/i)
  assert.doesNotMatch(homeSrc, /\.from\(['"]platform_settings['"]\)\.upsert/)

  // Confirm no migration files beyond 016 were created prematurely
  assert.equal(existsSync(path.join(root, 'supabase/migrations/017_presentation_publication_lifecycle.sql')), false)
  assert.equal(existsSync(path.join(root, 'supabase/migrations/018_platform_branding_and_template_governance.sql')), false)
})
