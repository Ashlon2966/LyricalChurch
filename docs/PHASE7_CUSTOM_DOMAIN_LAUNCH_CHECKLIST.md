# Phase 7 — Custom Domain, Multi-Origin Auth & Production Launch Checklist

Local preparation completed without touching DNS, Vercel, Supabase Auth, or Google Cloud Console:
- `public/icons/icon-192.png` and `public/icons/icon-512.png` generated and registered in `public/manifest.webmanifest` and `index.html`.
- `public/robots.txt` and `public/sitemap.xml` created for `https://www.lyricalchurch.ashy404.cv/`.
- `src/lib/appOrigin.ts` documents `CUSTOM_DOMAIN_APP_URL` alongside `CANONICAL_APP_URL`.
- `supabase/functions/admin-auth/index.ts` locally updated to allow CORS from `https://www.lyricalchurch.ashy404.cv`, `https://lyricalchurch.ashy404.cv`, `https://lyrical-church.vercel.app`, and localhost.

## External Launch Steps (Requires Owner Execution / Approval)

1. **DNS (Namecheap / Registrar — Leave root `ashy404.cv` independent!)**
   - Add CNAME record ONLY for subdomain:
     - Host: `www.lyricalchurch` (or `lyricalchurch` + `www.lyricalchurch` depending on DNS zone) -> Target: `cname.vercel-dns.com.`
   - Verify root `ashy404.cv` A/ALIAS records remain untouched.

2. **Vercel Project (`lyrical-church`)**
   - Add Domain: `www.lyricalchurch.ashy404.cv` (primary) and optional redirect `lyricalchurch.ashy404.cv` -> `www.lyricalchurch.ashy404.cv`.
   - Keep `lyrical-church.vercel.app` active.
   - Update Vercel Environment Variables:
     - `VITE_APP_URL=https://www.lyricalchurch.ashy404.cv`
     - `VITE_ENABLE_SHARE_BUNDLE_RPC=true` (verify Migration 023 live first)
     - `VITE_GOOGLE_CLIENT_ID=<web-client-id>`

3. **Supabase Dashboard -> Authentication -> URL Configuration & Edge Functions**
   - Site URL: `https://www.lyricalchurch.ashy404.cv`
   - Redirect URLs:
     - `https://www.lyricalchurch.ashy404.cv/auth/callback`
     - `https://lyrical-church.vercel.app/auth/callback`
     - `https://*-*.vercel.app/auth/callback`
     - `http://localhost:5173/auth/callback`
   - Deploy updated `admin-auth` Edge Function (`supabase functions deploy admin-auth`) so Superadmin operations succeed from the new domain.

4. **Google Cloud Console (Auth + Drive OAuth)**
   - Add `https://www.lyricalchurch.ashy404.cv` to Authorized JavaScript Origins alongside `https://lyrical-church.vercel.app`.
   - Verify `https://dbjmfkgacyvcdlotawlu.supabase.co/auth/v1/callback` remains in Authorized Redirect URIs for Supabase Google Login.

5. **Database Migrations (`031` already applied, `032` pending approval)**
   - Inspect & approve `supabase/migrations/032_governance_capacities_swap_and_deletion_review.sql` execution in Supabase SQL Editor.
