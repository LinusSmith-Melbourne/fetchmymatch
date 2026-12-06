/* Clubs: small groups of dogs with the same energy. Members start, join and leave clubs and edit their own;
   the admin can edit or delete any club. */
import { sb } from "./config.js";
import { $, el, button, clean, setMsg, toast, friendly } from "./util.js";
import { uid } from "./state.js";
import { openModal, closeModals } from "./modals.js";
import { openAuth } from "./auth.js";
import { isAdmin } from "./profile.js";
import { track } from "./analytics.js";

const COLORS = { ball: "var(--ball)", pink: "var(--pink)", sky: "var(--sky)", lilac: "var(--lilac)" };
let clubs = [], generation = 0, editing = null;

export async function loadClubs() {
  const gen = ++generation;
  const r = await sb.rpc("list_clubs");
  if (gen !== generation) return;
  clubs = r.error ? [] : (r.data || []);
  render(!!r.error);
}

function initials(name) {
  return clean(name, 40).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("") || "DC";
}

function render(failed) {
  const list = $("club-list");
  list.textContent = "";
  if (!clubs.length) {
    list.appendChild(el("p", "empty", failed ? "We couldn't load clubs right now. Reload the page to try again."
      : "No clubs yet. Start the first one: small dogs, big dogs, beach lovers, whoever your crew is."));
    return;
  }
  clubs.forEach((c) => {
    const a = el("article", "club");
    const dot = el("span", "dot", initials(c.name));
    dot.style.background = COLORS[c.color] || COLORS.ball;
    dot.setAttribute("aria-hidden", "true");
    a.appendChild(dot);
    a.appendChild(el("h3", null, c.name));
    if (c.description) a.appendChild(el("p", null, c.description));
    const n = Number(c.members) || 0;
    a.appendChild(el("p", null, [c.area, n + (n === 1 ? " member" : " members")].filter(Boolean).join(" · ")));
    const j = button("join", c.joined ? "Joined ✓" : "Join", () => toggle(c, j));
    j.setAttribute("aria-pressed", String(!!c.joined));
    j.setAttribute("aria-label", (c.joined ? "Leave " : "Join ") + c.name);
    a.appendChild(j);
    if (isAdmin() || c.mine) a.appendChild(button("linkish small", "Edit club", () => openEditor(c)));
    list.appendChild(a);
  });
}

async function toggle(c, btn) {
  if (!uid()) { openAuth("signup", "Join The Dog Club free, then join as many clubs as you like."); return; }
  btn.disabled = true;
  const r = c.joined
    ? await sb.from("club_members").delete().eq("club_id", c.id).eq("user_id", uid())
    : await sb.from("club_members").insert({ club_id: c.id });
  btn.disabled = false;
  if (r.error && !/duplicate/i.test(r.error.message || "")) { toast(friendly(r.error, "That didn't save. Try again.")); return; }
  if (!c.joined) track("club_join");
  toast(c.joined ? "You left " + c.name + "." : "You joined " + c.name + "!");
  loadClubs();
}

/* ── organisers ── */
function openEditor(c) {
  if (!uid()) { openAuth("signup", "Join The Dog Club free to start a club."); return; }
  if (c && !(isAdmin() || c.mine)) return;
  editing = c || null;
  $("club-form").reset();
  setMsg("club-err", "");
  $("club-form-title").textContent = c ? "Edit club" : "Start a club";
  $("club-save").textContent = c ? "Save changes" : "Publish club";
  const del = $("club-delete");
  del.hidden = !c;
  del.dataset.confirm = "";
  del.textContent = "Delete club";
  if (c) {
    $("c-name").value = c.name || "";
    $("c-desc").value = c.description || "";
    $("c-area").value = c.area || "";
    $("c-color").value = COLORS[c.color] ? c.color : "ball";
  }
  openModal("m-club");
}

async function save(e) {
  e.preventDefault();
  const name = clean($("c-name").value, 40);
  if (name.length < 3) { setMsg("club-err", "Give the club a name (at least 3 letters)."); $("c-name").focus(); return; }
  const row = {
    name, description: clean($("c-desc").value, 200) || null, area: clean($("c-area").value, 60) || null,
    color: COLORS[$("c-color").value] ? $("c-color").value : "ball"
  };
  const btn = $("club-save");
  btn.disabled = true;
  const r = editing ? await sb.from("clubs").update(row).eq("id", editing.id) : await sb.from("clubs").insert(row);
  btn.disabled = false;
  if (r.error) { setMsg("club-err", friendly(r.error, "We couldn't save that club.")); return; }
  closeModals();
  toast(editing ? "Club updated." : "Club published.");
  loadClubs();
}

async function remove() {
  const b = $("club-delete");
  if (!editing) return;
  if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Tap again to delete it"; return; }
  b.disabled = true;
  const r = await sb.from("clubs").delete().eq("id", editing.id);
  b.disabled = false;
  if (r.error) { setMsg("club-err", friendly(r.error, "We couldn't delete that club.")); return; }
  closeModals();
  toast("Club deleted.");
  loadClubs();
}

export function initClubs() {
  $("club-add").addEventListener("click", () => openEditor(null));
  $("club-form").addEventListener("submit", save);
  $("club-delete").addEventListener("click", remove);
  loadClubs();
}
