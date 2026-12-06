# The Dog Club

**Where dogs and people make friends.** Made for 18–35s (everyone 18+ is welcome).
Two ways to meet: **swipe to match** for one-on-one meetups, and **weekly hangouts** at parks near you, plus **clubs** for dogs with the same energy.
Website on **Netlify**, accounts/data/photos/chat on **Supabase**, App Store and Google Play apps via **Capacitor**.

Live: https://fetchmymatch.netlify.app (the address and app ID still use the old name, Fetch my Match, until a new domain is set up)

## What it does

- **Join** in four steps: **about you** (your photo, first name, age 18+), **your dog** (name, breed, age, energy, up to 6 photos: JPG, PNG, **HEIC**, **PDF**), **what you're after** + **postcode/suburb**, then check your card. Every dog card shows the owner's photo, first name and age.
- **Browse and swipe without an account.** Dogs are shown **nearest first** from an Australian postcode, 24 at a time, with an optional distance limit (5–100 km). Guests' likes are saved and sent once they join.
- **Swipe to match:** the database picks the deck (unseen, compatible, nearest first, never blocked owners). A mutual like opens a **private chat** with meetup suggestions. **Members never see each other's email.**
- **Weekly hangouts:** the next three weeks of hangouts, nearest first, with who's going (members see photos and first names). Weekly hangouts roll forward automatically. **Any member can host a hangout** (up to 5 upcoming, 5 a day) and edit or cancel their own; members tap **I'm going**. The **admin** can edit or cancel anyone's.
- **Clubs:** any member can start a club (up to 3) and edit their own; join or leave with one tap. The admin can edit or delete any club.
- **Instagram:** owners can add their @handle (optional); it's shown on their dog's card.
- **Accounts:** instant sign-up, log in, password reset, edit photo/name/age, change password, delete account (removes everything).
- **Safety:** report/block; 3 reports hide a dog automatically; chat reports keep a copy for review.
- **App:** installable web app (offline page, home-screen icon) and native Android/iPhone apps.
- **Analytics:** anonymous funnel (no names, emails or IPs).

## Project layout

| Path | What it is |
|---|---|
| `index.html`, `privacy.html`, `terms.html`, `404.html` | Pages |
| `src/` | App code, one module per feature: `pets` (browse/paging), `swipe`, `chat`, `addpet` (join flow), `editpet`, `profile` (owner photo/name/age), `hangouts`, `clubs`, `auth`, `photos` (HEIC/PDF conversion, thumbnails), `location` (postcodes), `analytics`, `pwa`, `native`, `styles.css` |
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

- **Database rules** (82 checks; everything runs in a transaction that's undone): `npm run test:sql`
- **Browser tests** (guest browsing by postcode and paging, join flow with owner photo and age, HEIC+PDF photos, postcode → suburb, owner shown on cards, nearest-first deck, match → chat, no emails shown, hangout RSVP, clubs, account deletion): `npm run build && npm test`

Both need a database: `DATABASE_URL=postgresql://…` (a local Supabase: `supabase start`), or `SUPABASE_PROJECT_REF` plus a Supabase access token. Test accounts always use `@fetchmymatch.test` and are deleted afterwards.
**GitHub Actions runs everything against a throwaway Supabase on every push**, and builds a test Android APK (download it from the run's *Artifacts*).

## Supabase project

Project **FetchMyMatch** (`dzlqsgpjwrajtcqoyiwk`). Migrations are applied (also automatically by Supabase's GitHub integration when connected). Load the postcode seed once in a new project: paste `supabase/seed/au_localities.sql` into the SQL Editor.

Login settings: email + password, **instant sign-up (email confirmation off**, because Supabase's built-in email sends only 2 messages an hour), anonymous sign-ins off, 8-character passwords. Site URL and redirect: `https://fetchmymatch.netlify.app`.

## Day-to-day

- **Make someone an admin** (can edit or cancel anyone's hangouts and clubs): SQL Editor → `update profiles set is_admin = true where id = (select id from auth.users where email = '…');`
- **Who's going to hangouts:** `select * from hangout_rsvp_review;`
- **Sign-ups:** SQL Editor → `select * from signups;`
- **Funnel:** `select * from funnel;` (people reaching each step in the last 30 days: visit → swipe → sign-up → dog → like → match → message, plus RSVPs and club joins)
- **Reports:** Table Editor → `reports`; chats: `select * from chat_report_review;`. Un-hide a dog: `update pets set hidden = false where id = '…';`
- **Remove a person:** Authentication → Users → delete (everything attached is deleted).

## App stores

The apps load the same code as the website, bundled inside the app. Every change: `npm run app:sync` (build + copy into both apps).

### Google Play (Android)
1. Create a **Google Play developer account** (one-off US$25) at play.google.com/console.
2. Create an **upload key** once, on your computer (keep the file and passwords safe; you need them for every update):
   `keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`
3. In GitHub → repo **Settings → Secrets and variables → Actions**, add `ANDROID_KEYSTORE_BASE64` (`base64 -w0 upload.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`upload`), `ANDROID_KEY_PASSWORD`.
4. Each push now builds a signed **`.aab`**: GitHub → **Actions** → latest run → *Artifacts* → `android-app`.
5. In Play Console: create the app "The Dog Club", fill in the store listing, content rating, **Data safety** (email, first name, age, photos, messages; data can be deleted in-app) and privacy policy (`/privacy`), then upload the `.aab` to **Internal testing** first, then Production.

### App Store (iPhone)
1. Join the **Apple Developer Program** (US$99/year) at developer.apple.com.
2. On a **Mac with Xcode**: `npm install`, then `npm run app:ios`. In Xcode, select the **App** target → *Signing & Capabilities* → choose your Team (bundle ID `com.fetchmymatch.app`).
3. **Product → Archive → Distribute App → App Store Connect**, then submit in App Store Connect with screenshots, the privacy policy URL and a test account for the reviewer.
4. Apple's rules for apps with user content are covered: account deletion in the app, report and block, hiding reported content. They also require a **contact address for reports**: add one to the Privacy and Terms pages before submitting.
