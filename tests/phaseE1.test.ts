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

test('Phase E1 (1): Atmospheric sanctuary hero asset exists locally and enforces strict URL allowlist', () => {
  const heroAssetPath = path.join(root, 'public', 'hero-sanctuary.svg')
  assert.equal(existsSync(heroAssetPath), true)
  const svgContent = readFileSync(heroAssetPath, 'utf8')
  assert.match(svgContent, /<svg/i)
  assert.match(svgContent, /viewBox="0 0 1600 900"/)

  const def = resolveHeroBrandingConfig()
  assert.equal(def.imageUrl, DEFAULT_HERO_IMAGE_URL)
  assert.equal(def.source, 'default_local')
  assert.equal(def.overlayOpacity, DEFAULT_HERO_BRANDING.overlayOpacity)

  // Approved bundled local hero and Supabase platform-branding Storage URL pass
  assert.equal(isApprovedHeroImageUrl('/hero-sanctuary.svg'), true)
  assert.equal(
    isApprovedHeroImageUrl('https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/platform-branding/hero/sanctuary.webp'),
    true
  )
  // Arbitrary external HTTPS hosts, insecure HTTP, SVG uploads, traversal, and unsafe schemes are blocked
  assert.equal(isApprovedHeroImageUrl('https://cdn.example.org/sanctuary.webp'), false)
  assert.equal(isApprovedHeroImageUrl('https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/platform-branding/hero/x.svg'), false)
  assert.equal(isApprovedHeroImageUrl('http://insecure.example.org/sanctuary.jpg'), false)
  assert.equal(isApprovedHeroImageUrl('javascript:alert(1)'), false)
  assert.equal(isApprovedHeroImageUrl('data:text/html,<script>'), false)

  const customStorageUrl =
    'https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/platform-branding/hero/approved-hero.webp'
  const custom = resolveHeroBrandingConfig({
    imageUrl: customStorageUrl,
    overlayOpacity: 0.99,
    blurPx: 99,
  })
  assert.equal(custom.imageUrl, customStorageUrl)
  assert.equal(custom.source, 'platform_approved')
  assert.equal(custom.overlayOpacity, 0.92)
  assert.equal(custom.blurPx, 12)

  // Unapproved URL falls back gracefully to local sanctuary artwork
  const unsafeFallback = resolveHeroBrandingConfig({ imageUrl: 'https://unapproved.example/hero.jpg' })
  assert.equal(unsafeFallback.imageUrl, DEFAULT_HERO_IMAGE_URL)
  assert.equal(unsafeFallback.source, 'default_local')
})

test('Phase E1 (2): Homepage wires atmospheric hero via get_public_platform_branding RPC without unsafe localStorage override', () => {
  const homeSrc = readFileSync(path.join(root, 'src/pages/LandingHomePage.tsx'), 'utf8')
  const brandingSrc = readFileSync(path.join(root, 'src/lib/heroBranding.ts'), 'utf8')
  assert.match(homeSrc, /fetchPublicHeroBranding/)
  assert.match(homeSrc, /heroCopy\.primaryCtaLabel/)
  assert.match(homeSrc, /heroCopy\.secondaryCtaLabel/)
  assert.match(brandingSrc, /Open Presentation Studio/)
  assert.match(brandingSrc, /Browse Song Library/)
  assert.match(homeSrc, /Create Free Church Account/)
  assert.match(homeSrc, /onError=\{\(\) => setHeroImgFailed\(true\)\}/)
  assert.doesNotMatch(homeSrc, /localStorage\.setItem.*hero/i)
  assert.doesNotMatch(homeSrc, /\.from\(['"]platform_settings['"]\)\.upsert/)

  // Confirm Phase 1 prepared migrations 017-019 exist locally for manual review
  assert.equal(existsSync(path.join(root, 'supabase/migrations/017_presentation_publication_lifecycle.sql')), true)
  assert.equal(existsSync(path.join(root, 'supabase/migrations/018_platform_branding_and_resource_governance.sql')), true)
  assert.equal(existsSync(path.join(root, 'supabase/migrations/019_comment_likes_support.sql')), true)
})
