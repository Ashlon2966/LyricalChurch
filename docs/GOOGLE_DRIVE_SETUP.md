# Google Drive Testimony Video Integration Setup

LyricalChurch integrates directly with the signed-in user's own Google Drive using Google Identity Services (GIS) and the minimal OAuth scope `https://www.googleapis.com/auth/drive.file` (`src/lib/googleDrive.ts`).

## 1. Google Cloud Console Configuration

1. Open Google Cloud Console -> **APIs & Services** -> **Library** and enable **Google Drive API**.
2. Open **OAuth consent screen**:
   - App name: `LyricalChurch`
   - Authorized domains: `vercel.app`, `ashy404.cv`, `supabase.co`
   - Scopes: add `https://www.googleapis.com/auth/drive.file` (non-sensitive minimal file-created-by-app scope; private user notes remain unaffected).
3. Open **Credentials** -> **Create OAuth Client ID** -> **Web application**:
   - Authorized JavaScript origins:
     - `http://localhost:5173`
     - `https://lyrical-church.vercel.app`
     - `https://www.lyricalchurch.ashy404.cv`

## 2. Environment Variable

Add the Web Client ID (public client identifier, never a secret) to `.env.local` and Vercel Project Environment Variables:

```env
VITE_GOOGLE_CLIENT_ID=<your-google-oauth-web-client-id>
```

## 3. Privacy & Security Guarantees

- Tokens are cached strictly in `sessionStorage` keyed per user (`lc_gdrive_token:<userId>`) and cleared cleanly on sign-out (`clearAllGoogleDriveTokens()`).
- Private Bible Journal entries never leave Supabase / IndexedDB for Google Drive; only explicit testimony video uploads (`uploadVideoToDrive`) use Drive and keep default private permissions.
