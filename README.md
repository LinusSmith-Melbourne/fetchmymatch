# Fetch my Match

The matchmaking site for pets who love to play. A static site (HTML, CSS, JS) hosted on **Netlify**, with **Supabase** as the database, photo storage and sign-in.

- Anyone on the internet can browse pets. No account needed.
- Anyone can add their pet. They get a silent "anonymous" account in their browser, so they can remove their own pet later from the same browser.
- Sign-up is four short steps (pet, photo, looking for, email) with a preview of the card before it goes live.
- Owners swipe as their pet (drag, buttons or arrow keys) through pets looking for the same things, nearest neighborhood first.
- When two pets like each other it's a match: both owners see each other's email in **My matches**. Emails are never shown anywhere else on the site.
- New pets appear for everyone live, without a page reload.

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `styles.css` | The design |
| `app.js` | Sign-up, pet list, filters, live updates |
| `config.js` | **Your Supabase keys go here** |
| `supabase/schema.sql` | Creates the tables (pets, contacts, swipes, matches), security rules, the `swipe` and `my_matches` functions and the photo bucket |
| `netlify.toml` | Netlify settings and security headers |
| `img/` | Hero and example photos (public domain / CC0) |

## Setup (about 15 minutes)

### 1. Create the database (Supabase, free plan)
1. Sign up at **supabase.com** and click **New project**. Pick a name, a database password and the region closest to your users.
2. When it's ready, open **SQL Editor → New query**. Paste the whole of `supabase/schema.sql` and click **Run**. You should see "Success. No rows returned".
3. Go to **Authentication → Sign In / Providers** (on older dashboards, **Authentication → Providers**) and turn on **Allow anonymous sign-ins**. Save.
4. Go to **Project Settings → API** (or **API Keys**). Copy the **Project URL** and the **anon / publishable** key.

### 2. Connect the site
Open `config.js` and paste in those two values:

```js
window.FETCH_CONFIG = {
  supabaseUrl: "https://abcdefghijklm.supabase.co",
  supabaseAnonKey: "eyJhbGciOi..."
};
```

The anon key is designed to be public. **Never** paste the `service_role` / secret key into this file.

### 3. Put it online (Netlify, free plan)
Choose one:
- **Quickest:** go to **app.netlify.com/drop** and drag the whole `fetchmymatch` folder onto the page. You get a live `*.netlify.app` link in seconds.
- **Better for updates:** put the folder in a GitHub repository, then in Netlify choose **Add new site → Import an existing project** and pick the repo. Leave the build command empty; the publish directory is `.`. Every push then updates the site.

### 4. Use your own domain (optional)
Buy a domain such as `fetchmymatch.com` from any registrar. In Netlify, open **Domain management → Add a domain** and follow the DNS steps. Netlify adds HTTPS for free.

## Day-to-day

- **See sign-ups and emails:** Supabase → **Table Editor → contacts**, or run `select * from signups;` in the SQL Editor.
- **See matches:** Supabase → **Table Editor → matches**.
- **Remove a pet:** Supabase → **Table Editor → pets**, select the row and delete it. Its email, swipes and matches are deleted with it.
- **Remove a photo:** Supabase → **Storage → pet-photos**.

## Before you promote the site

- **Turn on CAPTCHA** to stop bots: Supabase → **Authentication → Attack Protection** → enable Cloudflare Turnstile or hCaptcha. The front end then needs a small addition (a CAPTCHA widget plus `captchaToken` in `signInAnonymously`). Ask Claude to add it once you have the site key.
- **Check the rate limits** under Authentication → Rate Limits. The anonymous sign-in limit defaults to a modest number per hour per IP.
- **Add a privacy policy** before collecting emails from the public, especially if you have users in the EU or California.
- Each account is capped at 5 pets. Change the number in `limit_pets_per_owner` in `schema.sql` if you need to.

## Notes
- If `config.js` still has the placeholder values, the site shows the four example pets and explains that sign-ups open soon. It's safe to deploy before the database is ready.
- The Supabase library loads from jsDelivr, pinned to version 2.45.4.
