# Fetch my Match

The matchmaking app for pets who love to play: playmates, walk buddies and sweethearts nearby.
Website on **Netlify**, accounts/data/photos/chat on **Supabase**, App Store and Google Play apps via **Capacitor**.

Live: https://fetchmymatch.netlify.app

## What it does

- **Browse and swipe without an account.** Pets are shown **nearest first** from an Australian postcode, 24 at a time ("Show more"), with an optional distance limit (5–100 km). Guests' likes are saved and sent once their pet is live.
- **Accounts** with email and password: instant sign-up, log in, password reset, change name/password, log out, delete account (removes everything).
- **Add a pet** in four steps: details, **up to 6 photos** (JPG, PNG, **HEIC**, **PDF**; converted to JPG in the browser with a thumbnail), what they're looking for, **postcode + suburb**. Ages like `6` show as "6 years".
- **Swipe deck** chosen by the database: unseen, compatible (looking for the same things), nearest first, never blocked owners.
- **Matches and chat:** live messages, unread badges, unmatch, report a chat. **Owners never see each other's email**; they only talk in the built-in chat.
- **Safety:** report/block pets; 3 reports hide a pet automatically; chat reports keep a copy for review.
- **App:** installable web app (offline page, home-screen icon) and native Android/iPhone apps.
- **Analytics:** anonymous funnel (no names, emails or IPs).

## Project layout

| Path | What it is |
|---|---|
| `index.html`, `privacy.html`, `terms.html`, `404.html` | Pages |
| `src/` | App code, one module per feature: `pets` (browse/paging), `swipe`, `chat`, `addpet`, `editpet`, `auth`, `photos` (HEIC/PDF conversion, thumbnails), `location` (postcodes), `analytics`, `pwa`, `native`, `styles.css` |
| `public/` | Static files copied as-is: images, icons, `sw.js` (offline), `manifest.webmanifest`, `robots.txt`, `sitemap.xml` |
| `supabase/migrations/` | The whole database, in order (tables, rules, functions, storage) |
| `supabase/seed/au_localities.sql` | 18,559 Australian suburbs / 3,170 postcodes with coordinates (GeoNames, CC BY 4.0) |
| `android/`, `ios/`, `capacitor.config.json`, `assets/` | Native apps and their icon/splash artwork |
| `tests/` | Browser tests (`e2e/`), database rule tests (`sql/`), sample HEIC/PDF photos |
| `.github/workflows/ci.yml` | Runs all tests and builds the Android and iPhone apps on every push |

## Developing

```bash
npm install
npm run dev        # http://localhost:5173 (uses the live Supabase unless VITE_SUPABASE_URL is set)
npm run build      # production build in dist/ (Netlify runs this)
```

Netlify builds automatically on every push to `main` (`npm ci && npm run build`, publishes `dist/`).

## Tests

- **Database rules** (58 checks; everything runs in a transaction that's undone): `npm run test:sql`
- **Browser tests** (guest browsing by postcode and paging, sign-up, HEIC+PDF photos, postcode → suburb, nearest-first deck, match → chat, no emails shown, account deletion): `npm run build && npm test`

Both need a database: `DATABASE_URL=postgresql://…` (a local Supabase: `supabase start`), or `SUPABASE_PROJECT_REF` plus a Supabase access token. Test accounts always use `@fetchmymatch.test` and are deleted afterwards.
**GitHub Actions runs everything against a throwaway Supabase on every push**, and builds a test Android APK (download it from the run's *Artifacts*).

## Supabase project

Project **FetchMyMatch** (`dzlqsgpjwrajtcqoyiwk`). Migrations are applied (also automatically by Supabase's GitHub integration when connected). Load the postcode seed once in a new project: paste `supabase/seed/au_localities.sql` into the SQL Editor.

Login settings: email + password, **instant sign-up (email confirmation off**, because Supabase's built-in email sends only 2 messages an hour), anonymous sign-ins off, 8-character passwords. Site URL and redirect: `https://fetchmymatch.netlify.app`.

## Day-to-day

- **Sign-ups:** SQL Editor → `select * from signups;`
- **Funnel:** `select * from funnel;` (people reaching each step in the last 30 days: visit → swipe → sign-up → pet → like → match → message)
- **Reports:** Table Editor → `reports`; chats: `select * from chat_report_review;`. Un-hide a pet: `update pets set hidden = false where id = '…';`
- **Remove a person:** Authentication → Users → delete (everything attached is deleted).

## App stores

The apps load the same code as the website, bundled inside the app. Every change: `npm run app:sync` (build + copy into both apps).

### Google Play (Android)
1. Create a **Google Play developer account** (one-off US$25) at play.google.com/console.
2. Create an **upload key** once, on your computer (keep the file and passwords safe; you need them for every update):
   `keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`
3. In GitHub → repo **Settings → Secrets and variables → Actions**, add `ANDROID_KEYSTORE_BASE64` (`base64 -w0 upload.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`upload`), `ANDROID_KEY_PASSWORD`.
4. Each push now builds a signed **`.aab`**: GitHub → **Actions** → latest run → *Artifacts* → `android-app`.
5. In Play Console: create the app "Fetch my Match", fill in the store listing, content rating, **Data safety** (email, name, photos, messages; data can be deleted in-app) and privacy policy (`/privacy`), then upload the `.aab` to **Internal testing** first, then Production.

### App Store (iPhone)
1. Join the **Apple Developer Program** (US$99/year) at developer.apple.com.
2. On a **Mac with Xcode**: `npm install`, then `npm run app:ios`. In Xcode, select the **App** target → *Signing & Capabilities* → choose your Team (bundle ID `com.fetchmymatch.app`).
3. **Product → Archive → Distribute App → App Store Connect**, then submit in App Store Connect with screenshots, the privacy policy URL and a test account for the reviewer.
4. Apple's rules for apps with user content are covered: account deletion in the app, report and block, hiding reported content. They also require a **contact address for reports**: add one to the Privacy and Terms pages before submitting.
