/* The "Dogs near you" list: pages of dogs from the database (nearest first when a
   postcode is known), the user's own dogs, the nav bar, and the full dog view. */
import { sb, PAGE_SIZE, DISTANCES } from "./config.js";
import { $, el, button, setMsg, toast } from "./util.js";
import { state, uid, myPets, remember } from "./state.js";
import { normalize, card, cardBody, gallery, ownerBadge } from "./cards.js";
import { avatar } from "./profile.js";
import { openModal } from "./modals.js";
import { savedPostcode, savePostcode, validPostcode } from "./location.js";
import { likeFromOutside } from "./swipe.js";
import { openReport } from "./report.js";
import { editPet } from "./editpet.js";
import { loadHangouts } from "./hangouts.js";

let examples = [];

/* ── the user's own dogs ── */
export async function loadMine() {
  if (!uid()) { state.mine = []; renderNav(); return; }
  const r = await sb.from("pets")
    .select("id, owner_id, name, species, breed, age, energy, tag, bio, looking, area, postcode, hidden, created_at, pet_photos(id, path, thumb_path, position, created_at)")
    .eq("owner_id", uid())
    .order("created_at", { ascending: true });
  if (!r.error) state.mine = (r.data || []).map((d) => remember(normalize(d)));
  renderNav();
}

/* ── browsing ── */
function browseOrigin() {
  if (state.browse.postcode) return state.browse.postcode;
  const active = myPets().find((p) => p.id === state.activePet) || myPets()[0];
  return (active && active.postcode) || savedPostcode() || "";
}

let generation = 0; // a newer search always wins over one still loading

export function resetBrowse() {
  const b = state.browse;
  generation++;
  b.items = []; b.offset = 0; b.done = false; b.loaded = false; b.loading = false;
  return loadMore();
}

export async function loadMore() {
  const b = state.browse;
  if (b.loading || b.done) return;
  const gen = generation;
  b.loading = true;
  $("load-more").disabled = true;
  $("load-more").textContent = "Loading…";
  const timer = setTimeout(() => setMsg("pets-notice", "We can't reach the dog list right now. It will appear when the connection returns."), 10000);
  const origin = browseOrigin();
  const r = await sb.rpc("browse_pets", {
    p_postcode: origin || null,
    p_max_km: b.km ? Number(b.km) : null,
    p_looking: b.filter === "all" ? null : b.filter,
    p_exclude: [],
    p_limit: PAGE_SIZE,
    p_offset: b.offset
  });
  clearTimeout(timer);
  if (gen !== generation) return; // superseded by a newer search
  b.loading = false;
  if (r.error) { setMsg("pets-notice", "We couldn't load the dogs. Reload the page to try again."); renderGrid(); return; }
  setMsg("pets-notice", "");
  const rows = (r.data || []).map((d) => remember(normalize(d)));
  b.items = b.items.concat(rows);
  b.offset += rows.length;
  b.done = rows.length < PAGE_SIZE;
  b.loaded = true;
  renderGrid();
}

export function renderGrid() {
  renderNav();
  const grid = $("pet-grid");
  const b = state.browse;
  grid.textContent = "";
  const origin = browseOrigin();
  const shown = b.items.filter((p) => !state.blocks[p.owner_id]);
  const filtered = b.filter !== "all" || b.km;
  if (!shown.length) {
    if (!filtered) {
      examples.forEach((x) => grid.appendChild(x));
      $("pet-count").textContent = b.loaded ? "No dogs nearby yet. These are examples. Join with yours to be the first!" : "Example dogs";
    } else {
      grid.appendChild(el("p", "empty", "No dogs match that yet. Try a bigger distance or another filter."));
      $("pet-count").textContent = "No matches for those filters";
    }
  } else {
    $("pet-count").textContent = origin
      ? "Nearest to " + origin + (b.km ? ", within " + b.km + " km" : "")
      : "Newest dogs on The Dog Club";
    shown.forEach((p, i) => grid.appendChild(card(p, i, { onOpen: openPet })));
  }
  const more = $("load-more");
  more.hidden = b.done || !shown.length;
  more.disabled = false;
  more.textContent = "Show more dogs";
}

/* ── nav reflects who is signed in ── */
export function renderNav() {
  const inn = !!uid();
  document.querySelectorAll("[data-auth]").forEach((n) => { n.hidden = (n.getAttribute("data-auth") === "in") !== inn; });
  const has = myPets().length > 0;
  $("nav-cta").textContent = !inn ? "Join The Dog Club" : has ? "Add a dog" : "Add your dog";
  $("hero-cta").textContent = !inn ? "Join The Dog Club" : has ? "Add another dog" : "Add your dog";
  const me = $("nav-me");
  if (me) {
    const p = state.profile;
    me.textContent = "";
    if (inn && p && p.avatar_path) me.appendChild(avatar(p.display_name, p.avatar_path, "av-s"));
    me.appendChild(document.createTextNode(inn && p && p.display_name ? p.display_name : "Account"));
  }
}

/* ── one dog, full view ── */
export function openPet(p) {
  $("pet-title").textContent = p.name;
  const view = $("pet-view");
  view.textContent = "";
  const c = el("article", "swipe-card static");
  const gal = gallery(p, 0, "swipe-photo");
  const chip = ownerBadge(p, "owner-chip", null);
  if (chip) gal.appendChild(chip);
  c.appendChild(gal);
  c.appendChild(cardBody(p, 0, { full: true, noOwner: !!chip }));
  view.appendChild(c);
  const acts = $("pet-actions");
  acts.textContent = "";
  if (p.owner_id === uid()) {
    acts.appendChild(button("btn btn-red", "Edit " + p.name, () => editPet(p.id)));
  } else {
    acts.appendChild(button("btn btn-red", "Like " + p.name, async () => {
      if (await likeFromOutside(p)) toast("You liked " + p.name + ".");
    }));
    acts.appendChild(button("btn btn-white", "Report or block", () => openReport(p)));
  }
  openModal("m-pet");
}

export function initPets() {
  const grid = $("pet-grid");
  examples = Array.from(grid.children);
  const km = $("near-km");
  DISTANCES.forEach((d) => { const o = el("option", null, "Within " + d + " km"); o.value = String(d); km.appendChild(o); });
  const pc = $("near-postcode");
  pc.value = savedPostcode();
  pc.addEventListener("input", () => { pc.value = pc.value.replace(/\D/g, "").slice(0, 4); });
  $("near-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = pc.value.trim();
    if (v && !validPostcode(v)) { setMsg("pets-notice", "Enter a 4-digit Australian postcode."); return; }
    if (v) savePostcode(v);
    state.browse.postcode = v;
    state.browse.km = km.value;
    resetBrowse();
    loadHangouts();
  });
  document.querySelectorAll("[data-filter]").forEach((b) => {
    b.addEventListener("click", () => {
      state.browse.filter = b.getAttribute("data-filter");
      document.querySelectorAll("[data-filter]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      resetBrowse();
    });
  });
  $("load-more").addEventListener("click", loadMore);
  // keep the list fresh when dogs are added or changed
  let t = null;
  sb.channel("pets-feed")
    .on("postgres_changes", { event: "*", schema: "public", table: "pets" }, () => {
      clearTimeout(t);
      t = setTimeout(() => { if (state.browse.offset <= PAGE_SIZE) resetBrowse(); }, 600);
    })
    .subscribe();
}
