# LyricalChurch

Full-stack Christian church worship music, lyrics, chords, presentation studio, Bible reader, and collaboration platform built with React 19, TypeScript, Vite, Tailwind CSS, and Supabase.

## Local Development

1. Copy `.env.example` to `.env` (already ignored by `.gitignore`) and fill in your Supabase project URL, anon/publishable key, and canonical app URL:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_APP_URL`
2. Never place `SUPABASE_SERVICE_ROLE_KEY`, database passwords, or Supabase CLI tokens in `.env` or any `VITE_*` frontend variable.
3. Install dependencies and start Vite:
   ```bash
   npm install
   npm run dev
   ```

## Vercel Deployment Configuration

- **Framework Preset:** Vite
- **Build Command:** `npm run build` (`tsc -b && vite build`)
- **Output Directory:** `dist`
- **SPA Routing & PWA Headers:** Configured in `vercel.json` (rewrites `/(.*)` to `/index.html`, disables SW caching on `/sw.js`, and sets `manifest.webmanifest` content type).
- **Required Vercel Environment Variables (Production & Preview):**
  - `VITE_SUPABASE_URL` — Public Supabase Project URL
  - `VITE_SUPABASE_ANON_KEY` — Public Supabase anon/publishable key
  - `VITE_APP_URL` — Canonical web URL (`https://lyrical-church.vercel.app`)

> Server-only credentials such as `SUPABASE_SERVICE_ROLE_KEY` belong exclusively in Supabase Edge Function secrets (never in Vercel client `VITE_*` variables).

## Quality Checks

```bash
npx tsc -b
npm run lint
npm run build
node --test tests/*.test.ts
```
