/* Swiping. The database picks the deck (unseen, compatible, nearest first);
   guests can browse-swipe too, and their likes are saved until their dog is live. */
import { sb, DECK_SIZE, DISTANCES } from "./config.js";
import { $, el, button, setMsg, toast, store, recall, friendly } from "./util.js";
import { state, uid, myPets, petById, remember } from "./state.js";
import { openModal, isOpen, ask, registerAction } from "./modals.js";
import { normalize, photoEl, gallery, cardBody, ownerBadge } from "./cards.js";
import { savedPostcode } from "./location.js";
import { openAuth } from "./auth.js";
import { startAddPet } from "./addpet.js";
import { openReport } from "./report.js";
import { celebrate, showMatches } from "./chat.js";
import { track } from "./analytics.js";

let fetching = false, exhausted = false, deciding = false;

export function pickActive() {
  const mine = myPets().filter((p) => !p.hidden);
  if (!mine.length) { state.activePet = null; return null; }
  if (!mine.some((p) => p.id === state.activePet)) {
    const saved = recall("fmm-active-pet");
    state.activePet = mine.some((p) => p.id === saved) ? saved : mine[0].id;
  }
  return petById(state.activePet);
}

export function startSwipe() {
  openModal("m-swipe");
  track("swipe_open");
  setMsg("swipe-err", "");
  const me = uid() ? pickActive() : null;
  const mine = myPets().filter((p) => !p.hidden);
  const sel = $("swipe-as");
  sel.textContent = "";
  mine.forEach((p) => { const o = el("option", null, p.name); o.value = p.id; sel.appendChild(o); });
  if (me) sel.value = me.id;
  $("swipe-as-wrap").hidden = mine.length < 2;
  $("deck-km").value = state.deckKm;
  reloadDeck();
}

function subtitle() {
  const me = state.activePet ? petById(state.activePet) : null;
  const km = state.deckKm ? "within " + state.deckKm + " km" : "nearest first";
  if (me) {
    return "Dogs and owners near " + me.name + ", " + km +
      (me.postcode ? " of " + me.postcode : " (add a postcode in My dogs to see distances)") + ". Like each other to plan a one-on-one meetup.";
  }
  const pc = savedPostcode();
  return (uid() ? "Add your dog to start liking. " : "You're browsing as a guest: like a dog and we'll save it while you join. ") +
    (pc ? "Showing dogs near " + pc + "." : "Enter your postcode above the dog list to see dogs near you.");
}

function reloadDeck() {
  state.deck = [];
  exhausted = false;
  $("swipe-sub").textContent = subtitle();
  const deck = $("deck");
  deck.textContent = "";
  deck.appendChild(el("p", "hint", "Finding dogs…"));
  refill().then(showTop);
}

async function refill() {
  if (fetching || exhausted) return;
  fetching = true;
  const km = state.deckKm ? Number(state.deckKm) : null;
  const have = new Set(state.deck.map((p) => p.id));
  let r;
  if (state.activePet) {
    r = await sb.rpc("swipe_deck", { p_pet: state.activePet, p_max_km: km, p_limit: DECK_SIZE });
  } else {
    const exclude = Object.keys(state.guestSeen).concat(state.pending, myPets().map((p) => p.id), Array.from(have));
    r = await sb.rpc("browse_pets", {
      p_postcode: savedPostcode() || null, p_max_km: km, p_looking: null,
      p_exclude: exclude, p_limit: DECK_SIZE, p_offset: 0
    });
  }
  fetching = false;
  if (r.error) { setMsg("swipe-err", friendly(r.error, "We couldn't load dogs to swipe. Try again.")); exhausted = true; return; }
  const fresh = (r.data || []).map((d) => remember(normalize(d)))
    .filter((p) => !have.has(p.id) && p.owner_id !== uid() && !state.blocks[p.owner_id]);
  state.deck = state.deck.concat(fresh);
  if (fresh.length === 0) exhausted = true;
}

function deckMessage(title, text, action) {
  const deck = $("deck");
  deck.textContent = "";
  const box = el("div", "deck-empty");
  box.appendChild(el("strong", null, title));
  box.appendChild(el("p", null, text));
  if (action) box.appendChild(button("btn btn-red", action.label, action.fn));
  deck.appendChild(box);
  $("swipe-actions").hidden = true;
}

export function showTop() {
  const deck = $("deck");
  deck.textContent = "";
  if (!state.deck.length) {
    const wider = state.deckKm ? " Try a bigger distance above." : "";
    if (state.activePet) {
      deckMessage("You've seen everyone for now", "New dogs show up here as they join. Meanwhile, check this week's hangouts." + wider, { label: "My matches", fn: showMatches });
    } else {
      deckMessage("That's everyone for now", "Join with your dog so other owners can like you back." + wider,
        { label: uid() ? "Add your dog" : "Join The Dog Club", fn: () => { state.afterAuth = "addpet"; startAddPet(); } });
    }
    return;
  }
  $("swipe-actions").hidden = false;
  if (state.deck[1]) {
    const under = el("article", "swipe-card under");
    under.appendChild(photoEl(state.deck[1], 1, 0, "swipe-photo"));
    under.setAttribute("aria-hidden", "true");
    deck.appendChild(under);
  }
  const p = state.deck[0];
  const c = el("article", "swipe-card");
  const gal = gallery(p, 0, "swipe-photo");
  const chip = ownerBadge(p, "owner-chip", null);
  if (chip) gal.appendChild(chip);
  c.appendChild(gal);
  c.appendChild(el("span", "stamp stamp-like", "Like"));
  c.appendChild(el("span", "stamp stamp-pass", "Pass"));
  const body = cardBody(p, 0, { full: true, noOwner: !!chip });
  if (uid()) body.appendChild(button("linkish small", "Report or block", () => openReport(p)));
  c.appendChild(body);
  deck.appendChild(c);
  drag(c, gal);
  if (state.deck.length < 4) refill();
}

function drag(c, gal) {
  let startX = 0, startY = 0, dx = 0, down = false, onPhoto = false;
  c.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, a")) return;
    down = true; startX = e.clientX; startY = e.clientY; dx = 0;
    onPhoto = !!e.target.closest(".gallery");
    c.setPointerCapture(e.pointerId);
    c.classList.add("dragging");
  });
  c.addEventListener("pointermove", (e) => {
    if (!down) return;
    dx = e.clientX - startX;
    c.style.transform = "translateX(" + dx + "px) rotate(" + dx / 18 + "deg)";
    c.classList.toggle("show-like", dx > 40);
    c.classList.toggle("show-pass", dx < -40);
  });
  const up = (e) => {
    if (!down) return;
    down = false;
    c.classList.remove("dragging");
    const tap = Math.abs(dx) < 6 && Math.abs((e.clientY || startY) - startY) < 6;
    if (dx > 110) decide(true);
    else if (dx < -110) decide(false);
    else {
      c.style.transform = "";
      c.classList.remove("show-like", "show-pass");
      if (tap && onPhoto && gal.flip) {
        const r = gal.getBoundingClientRect();
        gal.flip(e.clientX < r.left + r.width / 2 ? -1 : 1);
      }
    }
  };
  c.addEventListener("pointerup", up);
  c.addEventListener("pointercancel", up);
}

function fly(liked) {
  const c = $("deck").querySelector(".swipe-card:not(.under)");
  if (!c) return;
  c.classList.add(liked ? "show-like" : "show-pass", "fly");
  c.style.transform = "translateX(" + (liked ? 600 : -600) + "px) rotate(" + (liked ? 24 : -24) + "deg)";
}

export async function decide(liked) {
  if (deciding || !state.deck.length || !isOpen("m-swipe")) return;
  const p = state.deck[0];
  setMsg("swipe-err", "");
  if (!state.activePet) {
    // guests and owners without a pet: passes stay local, likes are saved for later
    fly(liked);
    state.guestSeen[p.id] = true;
    state.deck.shift();
    if (liked) savePending(p);
    setTimeout(showTop, 220);
    return;
  }
  deciding = true;
  fly(liked);
  const r = await sb.rpc("swipe", { p_from: state.activePet, p_to: p.id, p_liked: liked });
  deciding = false;
  if (r.error) {
    setMsg("swipe-err", friendly(r.error, "That didn't save. Check your connection and try again."));
    if (/not available/i.test(r.error.message || "")) state.deck.shift();
    showTop();
    return;
  }
  state.deck.shift();
  if (liked) track("like");
  if (r.data === true) celebrate(p);
  else setTimeout(showTop, 180);
}

/* likes saved before having an account or a pet */
function savePending(p) {
  if (!state.pending.includes(p.id)) state.pending.push(p.id);
  store("fmm-pending", JSON.stringify(state.pending.slice(-50)));
  if (state.prompted) { toast("Saved! We'll send your like to " + p.name + " once you've joined."); return; }
  state.prompted = true;
  const back = { label: "Keep browsing", fn: () => { openModal("m-swipe"); showTop(); } };
  if (!uid()) {
    ask(p.name + " caught your eye!", "Join The Dog Club free with your dog, and we'll send your like to " + p.name + ". We've saved it for you.", [
      { label: "Join The Dog Club", fn: () => { state.afterAuth = "addpet"; openAuth("signup"); } }, back
    ]);
  } else {
    ask("Add your dog to like " + p.name, "You like as you and your dog, so add them first. We've saved your like and will send it as soon as they're live.", [
      { label: "Add my dog", fn: startAddPet }, back
    ]);
  }
}

export async function likeFromOutside(p) {
  if (!uid() || !pickActive()) { savePending(p); return false; }
  const r = await sb.rpc("swipe", { p_from: state.activePet, p_to: p.id, p_liked: true });
  if (r.error) { toast(friendly(r.error, "That like didn't save. Try again.")); return false; }
  track("like");
  if (r.data === true) { celebrate(p); return false; }
  return true;
}

export async function sendPendingLikes() {
  const ids = state.pending.slice();
  if (!ids.length || !pickActive()) return;
  state.pending = [];
  store("fmm-pending", null);
  const matched = [];
  for (const id of ids) {
    const r = await sb.rpc("swipe", { p_from: state.activePet, p_to: id, p_liked: true });
    if (!r.error && r.data === true) matched.push(petById(id) || { id, name: "a new friend", looking: [], photos: [] });
  }
  if (matched.length) celebrate(matched[0]);
  else toast("Sent " + ids.length + " saved like" + (ids.length > 1 ? "s" : "") + ". We'll tell you when it's a match.");
}

export function initSwipe() {
  try { state.pending = JSON.parse(recall("fmm-pending") || "[]").filter((x) => typeof x === "string"); } catch (e) { state.pending = []; }
  const km = $("deck-km");
  DISTANCES.forEach((d) => { const o = el("option", null, "Within " + d + " km"); o.value = String(d); km.appendChild(o); });
  state.deckKm = recall("fmm-deck-km") || "";
  km.addEventListener("change", () => { state.deckKm = km.value; store("fmm-deck-km", km.value || null); reloadDeck(); });
  $("swipe-as").addEventListener("change", function () {
    state.activePet = this.value;
    store("fmm-active-pet", this.value);
    reloadDeck();
  });
  $("btn-like").addEventListener("click", () => decide(true));
  $("btn-pass").addEventListener("click", () => decide(false));
  document.addEventListener("keydown", (e) => {
    if (!isOpen("m-swipe") || /SELECT|INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); decide(false); }
    if (e.key === "ArrowRight") { e.preventDefault(); decide(true); }
  });
  registerAction("swipe", startSwipe);
}
