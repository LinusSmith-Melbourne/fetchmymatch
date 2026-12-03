/* One modal at a time, a shared click handler for data-action buttons,
   and a small "ask" dialog. */
import { $, button } from "./util.js";

const actions = {};
const closeHooks = [];
let lastFocus = null;

export function registerAction(name, fn) { actions[name] = fn; }
export function onClose(fn) { closeHooks.push(fn); }

export function openModal(id) {
  document.querySelectorAll(".modal").forEach((m) => { m.hidden = m.id !== id; });
  if (!lastFocus) lastFocus = document.activeElement;
  document.body.classList.add("locked");
  const f = $(id).querySelector(
    "input:not([type=file]):not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, button:not(.close)"
  );
  if (f) setTimeout(() => { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }, 0);
}

export function closeModals() {
  closeHooks.forEach((fn) => fn());
  document.querySelectorAll(".modal").forEach((m) => { m.hidden = true; });
  document.body.classList.remove("locked");
  if (lastFocus && lastFocus.focus) lastFocus.focus();
  lastFocus = null;
}

export function isOpen(id) { const m = $(id); return !!m && !m.hidden; }
export function anyOpen() { return Array.from(document.querySelectorAll(".modal")).some((m) => !m.hidden); }

export function ask(title, text, choices) {
  $("ask-title").textContent = title;
  $("ask-text").textContent = text;
  const box = $("ask-actions");
  box.textContent = "";
  choices.forEach((a, i) => box.appendChild(button("btn " + (i === 0 ? "btn-red" : "btn-white"), a.label, a.fn)));
  openModal("m-ask");
}

export function initModals() {
  document.querySelectorAll(".modal").forEach((m) => {
    m.addEventListener("click", (e) => { if (e.target === m) closeModals(); });
  });
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-action],[data-close]");
    if (!t) return;
    if (t.hasAttribute("data-close")) { e.preventDefault(); closeModals(); return; }
    const fn = actions[t.getAttribute("data-action")];
    if (fn) { e.preventDefault(); fn(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && anyOpen()) closeModals();
  });
}
