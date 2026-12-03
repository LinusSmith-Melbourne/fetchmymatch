# Fetch my Match

The matchmaking site for pets who love to play. A static site (HTML, CSS, JS) on **Netlify**, with **Supabase** for accounts, the database and photo storage.

## What it does

- **Anyone can browse and swipe**, no account needed. Liking a pet asks the visitor to create an account; the like is saved and sent once their pet is live.
- **Accounts** with email and password: sign up (with email confirmation), log in, reset a forgotten password, change name or password, log out, delete account.
- **Add a pet** in four steps, with **up to 6 photos** (first photo is the cover), personality, bio, what they're looking for and neighborhood. Photos can be **JPG, PNG, HEIC/HEIF (iPhone) or PDF**; everything is converted to JPG in the browser (a PDF's first page becomes the photo).
- **My pets**: edit details, add, remove or reorder photos, delete a pet. Up to 5 pets per account.
- **Swipe** as your pet through pets looking for the same things, nearest neighborhood first (drag, buttons or arrow keys; tap a photo to see the next one).
- **Matches and chat**: when two pets like each other, their owners get a private live chat (**Messages**, with unread badges). Owners never see each other's email addresses: they talk only through the built-in chat. Unmatching or blocking closes the chat for both.
- **Report a chat**: saves a copy of the conversation for you to review, and can block the other owner.
- **Safety**: report a pet and/or block its owner. A pet reported by 3 different people is hidden until you review it.

## Files

| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The site |
| `config.js` | Supabase project URL and public anon key (safe to publish) |
| `supabase/migrations/` | The whole database: tables, security rules, functions, photo bucket |
| `netlify.toml` | Netlify settings and security headers |
| `img/` | Hero and example photos (public domain / CC0) |

## Supabase project

The database lives in the Supabase project **FetchMyMatch** (`dzlqsgpjwrajtcqoyiwk`). The migration in `supabase/migrations/` has already been applied. If Supabase's GitHub integration is connected to this repository, new migration files are applied automatically; otherwise paste them into **SQL Editor → Run** (each one is safe to run more than once).

Login settings (Authentication): email + password on, **email confirmation off** (instant sign-up: Supabase's built-in email service only sends 2 emails an hour, which blocked sign-ups), anonymous sign-ins off, minimum password length 8. Once a proper email sender (SMTP) is set up, confirmation can be turned back on under Authentication → Sign In / Providers → Email → Confirm email. **Site URL** and **Redirect URLs** must be your live Netlify address, or confirmation and reset links won't come back to the site.

## Day-to-day

- **Everyone who signed up:** SQL Editor → `select * from signups;` (pets, owners' emails, report counts).
- **Reports:** Table Editor → `reports`. To un-hide a pet after review: `update pets set hidden = false where id = '…';`
- **Remove a pet or a person:** Table Editor → `pets`, or Authentication → Users → delete. Everything attached is deleted with it (photos files: Storage → pet-photos).
- **Matches:** Table Editor → `matches`. Messages: Table Editor → `messages`.
- **Chat reports:** SQL Editor → `select * from chat_report_review;` (includes a copy of the conversation).

## Before you promote the site

- **Email sending.** Supabase's built-in email sends only 2 messages per hour, which still limits **password-reset** emails. Set up your own sender (e.g. Resend, Postmark or SendGrid) under **Authentication → Emails → SMTP Settings** once the custom domain is live.
- **CAPTCHA** against bots: Authentication → Attack Protection.
- **Privacy policy and terms**: you collect emails and photos from the public.
- Limits you can change in the migrations: 5 pets per account, 6 photos per pet, 300 swipes per pet per day, 3 reports to auto-hide, 30 chat messages per minute.

## Third-party code loaded in the browser

- `@supabase/supabase-js` 2.45.4 (MIT)
- `pdfjs-dist` 3.11.174 (Apache-2.0), only when someone adds a PDF
- `heic-to` 1.6.7 (LGPL-3.0, unmodified, CSP-safe build), only when a browser can't open HEIC itself

## SEO

- Title, description, canonical URL, Open Graph and Twitter tags, share image (`img/og-image.jpg`, 1200×630).
- Structured data (JSON-LD): WebSite, Organization, WebApplication, FAQPage.
- `robots.txt`, `sitemap.xml`, `manifest.webmanifest`, app icons, FAQ section, `/privacy`, `/terms`, `404.html`.
- **When the custom domain goes live**, replace `https://fetchmymatch.netlify.app` with the new address in `index.html`, `privacy.html`, `terms.html`, `404.html`, `robots.txt` and `sitemap.xml`, and add the new address to Supabase → Authentication → URL Configuration.
