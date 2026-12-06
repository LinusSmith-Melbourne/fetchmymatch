/* Small DOM and formatting helpers. */
import { sb, BUCKET } from "./config.js";

export const $ = (id) => document.getElementById(id);

export function clean(v, max) { return String(v == null ? "" : v).trim().slice(0, max); }

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

export function button(cls, text, fn) {
  const b = el("button", cls, text);
  b.type = "button";
  if (fn) b.addEventListener("click", fn);
  return b;
}

export function setMsg(id, msg) {
  const e = $(id);
  if (!e) return;
  e.textContent = msg || "";
  e.hidden = !msg;
}

let toastTimer = null;
export function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3800);
}

export function store(key, val) {
  try { if (val == null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) { /* storage blocked */ }
}
export function recall(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

export function uuid() {
  return window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
}

export function publicUrl(path) {
  if (typeof path !== "string" || !path) return null;
  const url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  return /^https:\/\//.test(url) ? url : null;
}

export function looksOf(form, name) {
  return Array.from(form.querySelectorAll(`input[name='${name}']:checked`)).map((i) => i.value);
}

/* "6" -> "6 years", "1" -> "1 year"; anything else ("8 months", "2 yrs") stays as typed */
export function formatAge(a) {
  const t = clean(a, 20);
  if (/^\d+([.,]\d+)?$/.test(t)) return t + (parseFloat(t.replace(",", ".")) === 1 ? " year" : " years");
  return t;
}

export function formatKm(km) {
  if (km == null || km === "") return "";
  const n = Number(km);
  if (!isFinite(n)) return "";
  return n <= 1 ? "Under 1 km away" : n + " km away";
}

export function shortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function friendly(err, fallback) {
  const m = (err && (err.message || err.error_description)) || "";
  if (/up to 5 pets/i.test(m)) return "Each account can list up to 5 dogs.";
  if (/up to 6 photos/i.test(m)) return "Each dog can have up to 6 photos.";
  if (/postcode list/i.test(m)) return "We don't recognise that postcode. Check the 4 digits and try again.";
  if (/Invalid login credentials/i.test(m)) return "That email and password don't match. Try again, or reset your password.";
  if (/Email not confirmed/i.test(m)) return "Confirm your email first: click the link we sent you, then log in.";
  if (/already registered|already been registered/i.test(m)) return "There's already an account with that email. Log in instead.";
  if (/Password should be|password.*(short|characters)/i.test(m)) return "Use a password with at least 8 characters.";
  if ((err && err.code === "over_email_send_rate_limit") || /email rate limit/i.test(m))
    return "Lots of people are joining right now, so we can't send that email yet. Please try again in a few minutes.";
  if (/rate limit|too many|over_request_rate_limit|429/i.test(m) || (err && err.status === 429))
    return "The Dog Club is very busy right now. Please wait a moment and try again.";
  if (/age_check|profiles_age|check constraint.*age/i.test(m)) return "The Dog Club is for people aged 18 and over.";
  if (/Only admins|row-level security.*(hangouts|clubs)/i.test(m)) return "Only The Dog Club organisers can do that.";
  if (/^You can (host|add|start) up to/.test(m) || /^Hangouts can be up to/.test(m)) return m;
  if (/Daily swipe limit/i.test(m)) return "That's your swipes for today. Come back tomorrow!";
  if (/not available/i.test(m)) return "That dog isn't on The Dog Club any more.";
  if (/size|payload|too large/i.test(m)) return "That photo is too big. Pick a smaller one.";
  if (/Failed to fetch|NetworkError|network|Load failed/i.test(m)) return "We couldn't reach The Dog Club. Check your connection and try again.";
  return fallback;
}

export function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }
