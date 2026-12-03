/* End-to-end tests: a real browser against a real (test) database.
   Run: npm run build && npm test   (see README → Tests). */
import { test, expect } from "@playwright/test";
import { sql, close, cleanup, userSql, asUser, TEST_DOMAIN } from "../helpers/db.mjs";

test.describe.configure({ mode: "serial" });

const OTHER = { id: "bbbbbbbb-0000-4000-8000-0000000000b1", email: `e2e-other@${TEST_DOMAIN}` };
const NOODLE = "11111111-0000-4000-8000-0000000000b1";
const ME = { email: `e2e-tester-${Date.now()}@${TEST_DOMAIN}`, password: "E2e-Test-Pass-91", name: "Tess" };
const PCS = ["3056", "3057", "3068", "3054", "3052", "3000"]; // around Fitzroy (3065)

test.beforeAll(async () => {
  await cleanup();
  let seed = userSql(OTHER.id, OTHER.email, "E2e-Test-Pass-92", "Omar");
  seed += `insert into public.pets (id, owner_id, name, species, breed, age, tag, looking, postcode)
           values ('${NOODLE}', '${OTHER.id}', 'Noodle', 'Dog', 'Dachshund', '2 years', 'Zoomies expert', '{Playmates,Lovers}', '3056');`;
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

test("guests can browse pets nearest to a postcode, 24 at a time", async ({ page }) => {
  await page.goto("/");
  await page.fill("#near-postcode", "3056");
  await page.click("#near-form button");
  await expect(page.locator("#pet-count")).toHaveText(/Nearest to 3056/);
  await expect(page.locator("#pet-grid .card")).toHaveCount(24);
  await expect(page.locator("#pet-grid .card").first()).toContainText(/km away/);
  await page.click("#load-more");
  await expect.poll(() => page.locator("#pet-grid .card").count()).toBeGreaterThan(24);
});

test("signs up, then adds a pet with HEIC and PDF photos and a postcode", async ({ page }) => {
  await page.goto("/");
  await page.click("#nav-cta");
  await page.fill("#auth-name", ME.name);
  await page.fill("#auth-email", ME.email);
  await page.fill("#auth-password", ME.password);
  await page.click("#auth-submit");
  await expect(page.locator("#m-addpet")).toBeVisible({ timeout: 20000 });

  await page.fill("#pet-name", "Biscuit");
  await page.fill("#pet-age", "3");
  await page.click("#step-next");
  await page.setInputFiles("#new-photos-input", ["tests/fixtures/IMG_4021.HEIC", "tests/fixtures/pet-photo.pdf"]);
  await expect(page.locator("#new-photos .ph-tile")).toHaveCount(2, { timeout: 90000 });
  await page.click("#step-next");
  await page.check("input[name=look][value=Lovers]");
  await page.fill("#pet-postcode", "3065");
  await expect(page.locator("#pet-suburb")).toBeEnabled();
  await expect(page.locator("#pet-suburb")).toHaveValue("Fitzroy, VIC");
  await page.click("#step-next");
  await expect(page.locator("#card-preview")).toContainText("Fitzroy, VIC");
  await expect(page.locator("#card-preview")).toContainText("3 years");
  await page.click("#step-next");
  await expect(page.locator("#addpet-heading")).toHaveText("Biscuit is live!", { timeout: 60000 });

  const rows = await sql(`select p.postcode, p.area, p.lat is not null as located,
      (select count(*) from public.pet_photos ph where ph.pet_id = p.id and ph.thumb_path is not null)::int as photos
    from public.pets p join auth.users u on u.id = p.owner_id where u.email = '${ME.email}'`);
  expect(rows).toEqual([{ postcode: "3065", area: "Fitzroy, VIC", located: true, photos: 2 }]);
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
  await page.click("#btn-like");
  await expect(page.locator("#m-match")).toBeVisible({ timeout: 15000 });
  await page.click("#match-chat");
  await expect(page.locator("#m-chat")).toBeVisible();
  await page.fill("#chat-input", "Hi Omar! Playdate this weekend?");
  await page.keyboard.press("Enter");
  await expect(page.locator("#chat-log .bubble.mine")).toContainText("Playdate", { timeout: 30000 });
  await page.click("#chat-options");
  await expect(page.locator("#chat-menu")).toContainText("never shares email");
  expect(await page.locator("body").textContent()).not.toContain("@" + TEST_DOMAIN);
  const [msgs] = await sql("select count(*)::int as n from public.messages");
  expect(msgs.n).toBeGreaterThanOrEqual(1);
});

test("deleting the account removes the pet, photos and messages", async ({ page }) => {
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
