/* End-to-end tests: a real browser against a real (test) database.
   Run: npm run build && npm test   (see README → Tests). */
import { test, expect } from "@playwright/test";
import { sql, close, cleanup, userSql, asUser, TEST_DOMAIN } from "../helpers/db.mjs";

test.describe.configure({ mode: "serial" });

const OTHER = { id: "bbbbbbbb-0000-4000-8000-0000000000b1", email: `e2e-other@${TEST_DOMAIN}` };
const ADMIN = { id: "aaaaaaaa-0000-4000-8000-0000000000a1", email: `e2e-admin@${TEST_DOMAIN}`, password: "E2e-Test-Pass-94" };
const HANGOUT = "dddddddd-0000-4000-8000-0000000000d1";
const NOODLE = "11111111-0000-4000-8000-0000000000b1";
const ME = { email: `e2e-tester-${Date.now()}@${TEST_DOMAIN}`, password: "E2e-Test-Pass-91", name: "Tess" };
const PCS = ["3056", "3057", "3068", "3054", "3052", "3000"]; // around Fitzroy (3065)

test.beforeAll(async () => {
  await cleanup();
  let seed = userSql(OTHER.id, OTHER.email, "E2e-Test-Pass-92", "Omar");
  seed += `update public.profiles set age = 29, instagram = 'omar.and.noodle' where id = '${OTHER.id}';
           insert into public.pets (id, owner_id, name, species, breed, age, energy, tag, looking, postcode)
           values ('${NOODLE}', '${OTHER.id}', 'Noodle', 'Dog', 'Dachshund', '2 years', 'Zoomies', 'Zoomies expert', '{One-on-one meetups}', '3056');`;
  // an organiser, one hangout tomorrow near Fitzroy and one club
  seed += userSql(ADMIN.id, ADMIN.email, ADMIN.password, "Ada");
  seed += `update public.profiles set is_admin = true, age = 31 where id = '${ADMIN.id}';
           insert into public.hangouts (id, title, place, postcode, area, starts_at, duration_mins, repeats_weekly, created_by)
           values ('${HANGOUT}', 'E2E Park Hangout', 'Edinburgh Gardens', '3054', 'North Carlton, VIC', now() + interval '1 day', 90, true, '${ADMIN.id}');
           insert into public.clubs (name, description, color, created_by) values ('E2E Small Dogs', 'Under 10 kg', 'pink', '${ADMIN.id}');`;
  // 26 more pets (5 per owner) so the list needs "Show more"
  for (let o = 0; o < 6; o++) {
    const id = `cccccccc-0000-4000-8000-0000000000${String(o).padStart(2, "0")}`;
    seed += userSql(id, `e2e-bulk-${o}@${TEST_DOMAIN}`, "E2e-Test-Pass-93", "Bulk" + o);
    for (let k = 0; k < (o === 5 ? 1 : 5); k++) {
      seed += `insert into public.pets (owner_id, name, species, looking, postcode)
               values ('${id}', 'Pup ${o}-${k}', 'Dog', '{Walk buddies}', '${PCS[o]}');`;
    }
  }
  await sql(seed);
});

test.afterAll(async () => { await cleanup(); await close(); });

test("guests can browse dogs nearest to a postcode, 24 at a time, with their owners", async ({ page }) => {
  await page.goto("/");
  await page.fill("#near-postcode", "3056");
  await page.click("#near-form button");
  await expect(page.locator("#pet-count")).toHaveText(/Nearest to 3056/);
  await expect(page.locator("#pet-grid .card")).toHaveCount(24);
  await expect(page.locator("#pet-grid .card").first()).toContainText(/km away/);
  await expect(page.locator("#pet-grid .card", { hasText: "Noodle" })).toContainText("with Omar, 29");
  await expect(page.locator("#hangout-list")).toContainText("E2E Park Hangout");
  await expect(page.locator("#club-list")).toContainText("E2E Small Dogs");
  await page.click("#load-more");
  await expect.poll(() => page.locator("#pet-grid .card").count()).toBeGreaterThan(24);
});

test("joins: profile photo, name and age (18+), then a dog with HEIC and PDF photos and a postcode", async ({ page }) => {
  await page.goto("/");
  await page.click("#nav-cta");
  await page.fill("#auth-name", ME.name);
  await page.fill("#auth-email", ME.email);
  await page.fill("#auth-password", ME.password);
  await page.click("#auth-submit");
  await expect(page.locator("#m-addpet")).toBeVisible({ timeout: 20000 });

  // step 1: about you
  await expect(page.locator("#addpet-heading")).toHaveText("About you");
  await expect(page.locator("#me-name")).toHaveValue(ME.name);
  await page.fill("#me-age", "26");
  await page.click("#step-next");
  await expect(page.locator("#addpet-err")).toContainText("photo of yourself");
  await page.setInputFiles("#me-photo", "public/img/noodle.jpg");
  await expect(page.locator("#me-preview img")).toBeVisible({ timeout: 30000 });
  await page.fill("#me-age", "16");
  await page.click("#step-next");
  await expect(page.locator("#addpet-err")).toContainText("18 and over");
  await page.fill("#me-age", "26");
  await page.click("#me-ig-add");
  await page.fill("#me-instagram", "@Tess.Walks");
  await page.click("#step-next");

  // step 2: your dog
  await expect(page.locator("#addpet-heading")).toHaveText("Your dog");
  await page.fill("#pet-name", "Biscuit");
  await page.fill("#pet-age", "3");
  await page.selectOption("#pet-energy", "Zoomies");
  await page.setInputFiles("#new-photos-input", ["tests/fixtures/IMG_4021.HEIC", "tests/fixtures/pet-photo.pdf"]);
  await expect(page.locator("#new-photos .ph-tile")).toHaveCount(2, { timeout: 90000 });
  await page.click("#step-next");

  // step 3: what you're after + postcode
  await page.fill("#pet-postcode", "3065");
  await expect(page.locator("#pet-suburb")).toBeEnabled();
  await expect(page.locator("#pet-suburb")).toHaveValue("Fitzroy, VIC");
  await page.click("#step-next");
  await expect(page.locator("#card-preview")).toContainText("Fitzroy, VIC");
  await expect(page.locator("#card-preview")).toContainText("3 years");
  await expect(page.locator("#card-preview")).toContainText("with Tess, 26");
  await expect(page.locator("#card-preview")).toContainText("Zoomies");
  await expect(page.locator("#card-preview .ig-link")).toHaveText("@Tess.Walks");
  await page.click("#step-next");
  await expect(page.locator("#addpet-heading")).toHaveText("Welcome to The Dog Club!", { timeout: 60000 });
  await expect(page.locator("#nav-me")).toContainText(ME.name);

  const rows = await sql(`select p.postcode, p.area, p.energy, p.lat is not null as located, pr.age,
      pr.avatar_path like pr.id::text || '/me/%' as avatar, pr.instagram,
      (select count(*) from public.pet_photos ph where ph.pet_id = p.id and ph.thumb_path is not null)::int as photos
    from public.pets p join auth.users u on u.id = p.owner_id join public.profiles pr on pr.id = u.id where u.email = '${ME.email}'`);
  expect(rows).toEqual([{ postcode: "3065", area: "Fitzroy, VIC", energy: "Zoomies", located: true, age: 26, avatar: true, instagram: "Tess.Walks", photos: 2 }]);
});

test("the deck is nearest first, a match opens a chat, and no email is ever shown", async ({ page }) => {
  // Omar's Noodle already likes Biscuit
  const [biscuit] = await sql(`select p.id from public.pets p join auth.users u on u.id = p.owner_id where u.email = '${ME.email}'`);
  await sql(asUser(OTHER.id, `perform public.swipe('${NOODLE}', '${biscuit.id}', true)`));

  await page.goto("/");
  await page.click("nav [data-action=login]");
  await page.fill("#auth-email", ME.email);
  await page.fill("#auth-password", ME.password);
  await page.click("#auth-submit");
  await expect(page.locator("nav [data-action=account]")).toBeVisible({ timeout: 20000 });

  await page.click(".hero [data-action=swipe]");
  const top = page.locator(".swipe-card:not(.under)");
  await expect(top).toContainText("Noodle", { timeout: 15000 });
  await expect(top).toContainText(/\d+ km away/);
  await expect(top.locator(".owner-chip")).toContainText("with Omar, 29");
  await expect(top.locator(".ig-link")).toHaveAttribute("href", "https://www.instagram.com/omar.and.noodle/");
  await page.click("#btn-like");
  await expect(page.locator("#m-match")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#match-text")).toContainText("Omar and Noodle");
  await page.click("#match-chat");
  await expect(page.locator("#chat-view")).toBeVisible();
  await expect(page).toHaveURL(/#messages\//);
  await expect(page.locator("#chat-title")).toHaveText("Omar & Noodle");
  await page.click("#chat-suggest button >> nth=0");
  await expect(page.locator("#chat-input")).toHaveValue("Walk this weekend? 🐾");
  await page.fill("#chat-input", "Hi Omar! Playdate this weekend?");
  await page.keyboard.press("Enter");
  await expect(page.locator("#chat-log .msg.me .bubble")).toContainText("Playdate", { timeout: 30000 });
  await expect(page.locator("#chat-log .msg-meta").last()).toContainText(/Sent|Seen/, { timeout: 30000 });
  await page.click("#chat-options");
  await expect(page.locator("#chat-menu")).toContainText("never shares email");
  expect(await page.locator("body").textContent()).not.toContain("@" + TEST_DOMAIN);
  const [msgs] = await sql("select count(*)::int as n from public.messages");
  expect(msgs.n).toBeGreaterThanOrEqual(1);
});

test("members say they're going to a hangout and join a club", async ({ page }) => {
  await page.goto("/");
  await page.click("nav [data-action=login]");
  await page.fill("#auth-email", ME.email);
  await page.fill("#auth-password", ME.password);
  await page.click("#auth-submit");
  await expect(page.locator("nav [data-action=account]")).toBeVisible({ timeout: 20000 });

  const ev = page.locator("#hangout-list .ev", { hasText: "E2E Park Hangout" });
  await expect(ev).toContainText("Weekly");
  await expect(ev).toContainText(/\d+ km away/);
  await ev.getByRole("button", { name: "I'm going" }).click();
  await expect(ev).toContainText("You're going", { timeout: 15000 });
  await expect(ev.locator(".who:not(.host) .av")).toHaveCount(1);
  const [r] = await sql(`select count(*)::int as n from public.hangout_rsvps where hangout_id = '${HANGOUT}'`);
  expect(r.n).toBe(1);

  const club = page.locator("#club-list .club", { hasText: "E2E Small Dogs" });
  await club.getByRole("button", { name: /Join E2E Small Dogs/ }).click();
  await expect(club).toContainText("1 member", { timeout: 15000 });
  await expect(club.locator(".join")).toHaveText("Joined ✓");
});

test("members host a hangout and start a club; the admin can edit anyone's", async ({ page }) => {
  await page.goto("/");
  await page.click("nav [data-action=login]");
  await page.fill("#auth-email", ME.email);
  await page.fill("#auth-password", ME.password);
  await page.click("#auth-submit");
  await expect(page.locator("nav [data-action=account]")).toBeVisible({ timeout: 20000 });
  // can't edit the admin's hangout
  await expect(page.locator("#hangout-list .ev", { hasText: "E2E Park Hangout" }).locator(".edit-link")).toHaveCount(0);
  await page.click("#hangout-add");
  await page.fill("#h-title", "E2E Beach Walk");
  await page.fill("#h-place", "St Kilda foreshore");
  await page.fill("#h-postcode", "3182");
  await expect(page.locator("#h-suburb")).toBeEnabled();
  const d = new Date(Date.now() + 3 * 864e5);
  await page.fill("#h-date", d.toISOString().slice(0, 10));
  await page.fill("#h-time", "09:30");
  await page.click("#hangout-save");
  const mine = page.locator("#hangout-list .ev", { hasText: "E2E Beach Walk" });
  await expect(mine).toContainText("Hosted by you", { timeout: 15000 });
  await expect(mine.locator(".edit-link")).toHaveCount(1);

  await page.click("#club-add");
  await page.fill("#c-name", "E2E Zoomies Crew");
  await page.fill("#c-desc", "Big energy dogs");
  await page.click("#club-save");
  await expect(page.locator("#club-list .club", { hasText: "E2E Zoomies Crew" })).toContainText("Edit club", { timeout: 15000 });
  const [h] = await sql(`select postcode, lat is not null as located from public.hangouts where title = 'E2E Beach Walk'`);
  expect(h).toEqual({ postcode: "3182", located: true });

  // the admin sees Edit on everyone's hangouts and can cancel one
  const admin = await page.context().browser().newPage();
  await admin.goto("/");
  await admin.click("nav [data-action=login]");
  await admin.fill("#auth-email", ADMIN.email);
  await admin.fill("#auth-password", ADMIN.password);
  await admin.click("#auth-submit");
  const theirs = admin.locator("#hangout-list .ev", { hasText: "E2E Beach Walk" });
  await expect(theirs).toContainText("Hosted by Tess", { timeout: 20000 });
  await theirs.locator(".edit-link").click();
  await admin.click("#hangout-cancel-event");
  await admin.click("#hangout-cancel-event");
  await expect(admin.locator("#hangout-list")).not.toContainText("E2E Beach Walk", { timeout: 15000 });
  await admin.close();
});

test("deleting the account removes the dog, photos, profile photo and messages", async ({ page }) => {
  await page.goto("/");
  await page.click("nav [data-action=login]");
  await page.fill("#auth-email", ME.email);
  await page.fill("#auth-password", ME.password);
  await page.click("#auth-submit");
  await expect(page.locator("nav [data-action=account]")).toBeVisible({ timeout: 20000 });
  await page.click("nav [data-action=account]");
  await page.click("#m-account summary");
  await page.fill("#acct-del-confirm", "DELETE");
  await page.click("#acct-delete");
  await expect(page.locator("#toast")).toContainText("deleted", { timeout: 20000 });
  const [left] = await sql(`select
      (select count(*) from auth.users where email = '${ME.email}')::int as users,
      (select count(*) from storage.objects o join auth.users u on o.name like u.id::text || '/%' where u.email = '${ME.email}')::int as files`);
  expect(left).toEqual({ users: 0, files: 0 });
});
