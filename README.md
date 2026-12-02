# Fetch my Match

The matchmaking site for pets who love to play. A static site (HTML, CSS, JS) on **Netlify**, with **Supabase** for accounts, the database and photo storage.

## What it does

- **Anyone can browse and swipe**, no account needed. Liking a pet asks the visitor to create an account; the like is saved and sent once their pet is live.
- **Accounts** with email and password: sign up (with email confirmation), log in, reset a forgotten password, change name or password, log out, delete account.
- **Add a pet** in four steps, with **up to 6 photos** (first photo is the cover), personality, bio, what they're looking for and neighborhood.
- **My pets**: edit details, add, remove or reorder photos, delete a pet. Up to 5 pets per account.
- **Swipe** as your pet through pets looking for the same things, nearest neighborhood first (drag, buttons or arrow keys; tap a photo to see the next one).
- **Matches**: when two pets like each other, both owners see each other's first name and email. Unmatch any time.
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

Login settings (Authentication): email + password on, email confirmation on, anonymous sign-ins off, minimum password length 8. **Site URL** and **Redirect URLs** must be your live Netlify address, or confirmation and reset links won't come back to the site.

## Day-to-day

- **Everyone who signed up:** SQL Editor → `select * from signups;` (pets, owners' emails, report counts).
- **Reports:** Table Editor → `reports`. To un-hide a pet after review: `update pets set hidden = false where id = '…';`
- **Remove a pet or a person:** Table Editor → `pets`, or Authentication → Users → delete. Everything attached is deleted with it (photos files: Storage → pet-photos).
- **Matches:** Table Editor → `matches`.

## Before you promote the site

- **Email sending.** Supabase's built-in email sends only a few messages per hour, for testing. Set up your own sender (e.g. Resend, Postmark or SendGrid) under **Authentication → Emails → SMTP Settings** before launch, or sign-ups will stall waiting for confirmation emails.
- **CAPTCHA** against bots: Authentication → Attack Protection.
- **Privacy policy and terms**: you collect emails and photos from the public.
- Limits you can change in the migration: 5 pets per account, 6 photos per pet, 300 swipes per pet per day, 3 reports to auto-hide.
