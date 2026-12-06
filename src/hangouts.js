/* Weekly hangouts: group meetups at parks and dog-friendly places.
   Anyone can see them; members add them, say they're going, and edit or cancel their own.
   The admin can edit or cancel any hangout. */
import { sb } from "./config.js";
import { $, el, button, clean, setMsg, toast, friendly } from "./util.js";
import { state, uid, myPets } from "./state.js";
import { openModal, closeModals } from "./modals.js";
import { savedPostcode, postcodePicker } from "./location.js";
import { openAuth } from "./auth.js";
import { avatar, isAdmin } from "./profile.js";
import { track } from "./analytics.js";

let items = [], loaded = false, generation = 0, picker = null, editing = null;

function origin() {
  if (state.browse.postcode) return state.browse.postcode;
  const active = myPets().find((p) => p.id === state.activePet) || myPets()[0];
  return (active && active.postcode) || savedPostcode() || "";
}

export async function loadHangouts() {
  const gen = ++generation;
  const pc = origin();
  const r = await sb.rpc("upcoming_hangouts", { p_postcode: pc || null, p_max_km: null, p_days: 21 });
  if (gen !== generation) return;
  loaded = true;
  if (r.error) {
    items = [];
    $("hangout-count").textContent = "We couldn't load hangouts right now. Reload the page to try again.";
    render(true);
    return;
  }
  items = r.data || [];
  render();
}

function when(h) {
  const d = new Date(h.next_at);
  return {
    day: d.toLocaleDateString("en-AU", { day: "numeric" }),
    wk: d.toLocaleDateString("en-AU", { weekday: "short" }),
    mon: d.toLocaleDateString("en-AU", { month: "short" }),
    time: d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "").toLowerCase()
  };
}

function goingText(h) {
  const n = Number(h.going) || 0;
  if (h.i_am_going) return n > 1 ? "You and " + (n - 1) + " more going" : "You're going";
  return n ? n + " going" : "Be the first to say you're going";
}

function goButton(h, cls) {
  const b = button(cls || "go", h.i_am_going ? "Going ✓" : "I'm going");
  b.setAttribute("aria-pressed", String(!!h.i_am_going));
  b.addEventListener("click", () => rsvp(h, b));
  return b;
}

function row(h) {
  const w = when(h);
  const a = el("article", "ev");
  const date = el("div", "date");
  date.appendChild(el("span", null, w.wk));
  date.appendChild(el("b", null, w.day));
  date.appendChild(el("span", null, w.mon));
  a.appendChild(date);

  const info = el("div");
  const t = el("h3", null, h.title);
  if (h.repeats_weekly) t.appendChild(el("span", "weekly", "Weekly"));
  info.appendChild(t);
  const where = [h.place, h.area && h.area.split(",")[0], h.distance_km != null ? h.distance_km + " km away" : ""].filter(Boolean).join(" · ");
  info.appendChild(el("p", null, w.time + " · " + where));
  if (h.audience) info.appendChild(el("p", null, h.audience));
  if (h.details) info.appendChild(el("p", null, h.details));
  if (h.host && h.host.name) {
    const host = el("div", "who host");
    host.appendChild(avatar(h.host.name, h.host.avatar));
    host.appendChild(el("span", null, h.mine ? "Hosted by you" : "Hosted by " + h.host.name));
    info.appendChild(host);
  }
  const who = el("div", "who");
  (h.attendees || []).forEach((x) => who.appendChild(avatar(x.name, x.avatar)));
  who.appendChild(el("span", null, goingText(h)));
  info.appendChild(who);
  a.appendChild(info);

  const side = el("div", "side");
  side.appendChild(goButton(h));
  if (isAdmin() || h.mine) side.appendChild(button("edit-link", "Edit", () => openEditor(h)));
  a.appendChild(side);
  return a;
}

function render(failed) {
  const list = $("hangout-list");
  list.textContent = "";
  if (!failed) {
    const pc = origin();
    $("hangout-count").textContent = items.length
      ? items.length + (items.length === 1 ? " hangout" : " hangouts") + " in the next three weeks" + (pc ? ", nearest to " + pc : "") + "."
      : "No hangouts on yet.";
  }
  if (!items.length && !failed) {
    const box = el("div", "ev-empty");
    box.appendChild(el("p", null, "No hangouts near you yet. Start one: pick a park, a time, and whether it repeats every week."));
    box.appendChild(button("btn btn-blue btn-small", "Host a hangout", () => openEditor(null)));
    list.appendChild(box);
  }
  items.forEach((h) => list.appendChild(row(h)));
  renderHero();
}

/* The card on the hero photo shows the next hangout. */
function renderHero() {
  const box = $("hero-next");
  if (!box) return;
  box.textContent = "";
  const h = items[0];
  if (!h) {
    box.appendChild(el("small", null, "Weekly hangouts"));
    box.appendChild(el("b", null, loaded ? "Park meetups, every week" : "Loading hangouts…"));
    box.appendChild(el("span", null, "Meet the whole crew at a park near you."));
    const a = el("a", "btn btn-white btn-small", "See hangouts");
    a.href = "#hangouts";
    box.appendChild(a);
    return;
  }
  const w = when(h);
  box.appendChild(el("small", null, "Next hangout · " + w.wk + " " + w.time));
  box.appendChild(el("b", null, h.title));
  box.appendChild(el("span", null, [h.place, goingText(h)].filter(Boolean).join(" · ")));
  box.appendChild(goButton(h, "go btn-small"));
}

async function rsvp(h, btn) {
  if (!uid()) {
    openAuth("signup", "Join The Dog Club free to say you're going. The others see your photo and first name.");
    return;
  }
  const going = !h.i_am_going;
  btn.disabled = true;
  const pet = myPets().find((p) => p.id === state.activePet) || myPets()[0];
  const r = await sb.rpc("set_rsvp", { p_hangout: h.id, p_going: going, p_pet: pet ? pet.id : null });
  btn.disabled = false;
  if (r.error) { toast(friendly(r.error, "That didn't save. Try again.")); return; }
  if (going) track("rsvp");
  toast(going ? "You're going to " + h.title + "!" : "OK, you're no longer going.");
  loadHangouts();
}

/* ── organisers: add, edit, cancel ── */
function pad(n) { return String(n).padStart(2, "0"); }

async function openEditor(h) {
  if (!uid()) {
    openAuth("signup", "Join The Dog Club free to host a hangout. It takes about two minutes.");
    return;
  }
  if (h && !(isAdmin() || h.mine)) return;
  editing = h || null;
  $("hangout-form").reset();
  setMsg("hangout-err", "");
  $("hangout-form-title").textContent = h ? "Edit hangout" : "Add a hangout";
  $("hangout-save").textContent = h ? "Save changes" : "Publish hangout";
  setMsg("hangout-host-note", h ? "" : "You'll be shown as the host, with your photo and first name.");
  $("hangout-cancel-event").hidden = !h;
  $("hangout-cancel-event").dataset.confirm = "";
  $("hangout-cancel-event").textContent = "Cancel this hangout";
  const d = h ? new Date(h.next_at) : new Date(Date.now() + 2 * 864e5);
  $("h-date").value = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  $("h-time").value = h ? pad(d.getHours()) + ":" + pad(d.getMinutes()) : "10:00";
  if (h) {
    $("h-title").value = h.title || "";
    $("h-place").value = h.place || "";
    $("h-audience").value = h.audience || "";
    $("h-details").value = h.details || "";
    $("h-duration").value = String(h.duration_mins || 90);
    $("h-weekly").checked = !!h.repeats_weekly;
  }
  openModal("m-hangout");
  await picker.set(h ? h.postcode || "" : "", h ? h.area || "" : "");
}

async function save(e) {
  e.preventDefault();
  setMsg("hangout-err", "");
  const title = clean($("h-title").value, 60), place = clean($("h-place").value, 80);
  const loc = picker.value();
  if (title.length < 3) { setMsg("hangout-err", "Give the hangout a name."); $("h-title").focus(); return; }
  if (place.length < 3) { setMsg("hangout-err", "Say where to meet."); $("h-place").focus(); return; }
  if (!loc.postcode || !picker.ready()) { setMsg("hangout-err", "Add the 4-digit postcode of the place, so people nearby see it."); $("h-postcode").focus(); return; }
  const start = new Date($("h-date").value + "T" + ($("h-time").value || "10:00"));
  if (isNaN(start)) { setMsg("hangout-err", "Pick a date and start time."); return; }
  if (!editing && start < new Date()) { setMsg("hangout-err", "Pick a time in the future."); return; }
  const row = {
    title, place, postcode: loc.postcode, area: loc.area || null,
    starts_at: start.toISOString(), duration_mins: Number($("h-duration").value) || 90,
    repeats_weekly: $("h-weekly").checked,
    audience: clean($("h-audience").value, 40) || null, details: clean($("h-details").value, 300) || null
  };
  const btn = $("hangout-save");
  btn.disabled = true;
  const r = editing
    ? await sb.from("hangouts").update(row).eq("id", editing.id)
    : await sb.from("hangouts").insert(row);
  btn.disabled = false;
  if (r.error) { setMsg("hangout-err", friendly(r.error, "We couldn't save that hangout.")); return; }
  closeModals();
  toast(editing ? "Hangout updated." : "Hangout published.");
  loadHangouts();
}

async function cancelEvent() {
  const b = $("hangout-cancel-event");
  if (!editing) return;
  if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Tap again to cancel it"; return; }
  b.disabled = true;
  const r = await sb.from("hangouts").update({ cancelled: true }).eq("id", editing.id);
  b.disabled = false;
  if (r.error) { setMsg("hangout-err", friendly(r.error, "We couldn't cancel that hangout.")); return; }
  closeModals();
  toast("Hangout cancelled.");
  loadHangouts();
}

export function initHangouts() {
  picker = postcodePicker($("h-postcode"), $("h-suburb"), $("h-suburb-hint"));
  $("hangout-add").addEventListener("click", () => openEditor(null));
  $("hangout-form").addEventListener("submit", save);
  $("hangout-cancel-event").addEventListener("click", cancelEvent);
  renderHero();
  loadHangouts();
}
