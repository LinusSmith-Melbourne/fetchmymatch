/* Australian postcodes: look up suburbs and wire a postcode + suburb picker. */
import { sb } from "./config.js";
import { el, recall, store } from "./util.js";

const cache = {};

export function validPostcode(v) { return /^\d{4}$/.test(String(v || "").trim()); }

/* → [{ locality, state }] for a 4-digit postcode (empty when unknown) */
export async function suburbsFor(postcode) {
  const pc = String(postcode || "").trim();
  if (!validPostcode(pc)) return [];
  if (cache[pc]) return cache[pc];
  const r = await sb.from("au_localities").select("locality, state").eq("postcode", pc).order("locality");
  cache[pc] = r.error ? [] : (r.data || []);
  return cache[pc];
}

/* The visitor's own postcode, remembered on this device for browsing as a guest. */
export function savedPostcode() { const v = recall("fmm-postcode"); return validPostcode(v) ? v : ""; }
export function savePostcode(v) { if (validPostcode(v)) store("fmm-postcode", v.trim()); }

/* Connect a postcode <input> to a suburb <select>. Returns { value(), set(postcode, area) }. */
export function postcodePicker(input, select, hint) {
  let token = 0;
  async function refresh(preferred) {
    const pc = input.value.trim();
    const mine = ++token;
    select.textContent = "";
    if (!validPostcode(pc)) {
      select.disabled = true;
      select.appendChild(el("option", null, "Enter your postcode first"));
      if (hint) hint.textContent = "";
      return;
    }
    select.disabled = true;
    select.appendChild(el("option", null, "Looking up " + pc + "…"));
    const list = await suburbsFor(pc);
    if (mine !== token) return;
    select.textContent = "";
    if (!list.length) {
      select.appendChild(el("option", null, "Postcode not found"));
      if (hint) hint.textContent = "We don't recognise " + pc + ". Check the 4 digits.";
      return;
    }
    list.forEach((s) => {
      const o = el("option", null, s.locality + ", " + s.state);
      o.value = s.locality + ", " + s.state;
      select.appendChild(o);
    });
    select.disabled = false;
    const want = (preferred || "").toLowerCase().split(",")[0].trim();
    const match = Array.from(select.options).find((o) => o.value.toLowerCase().split(",")[0] === want);
    if (match) select.value = match.value;
    if (hint) hint.textContent = list.length + (list.length === 1 ? " suburb" : " suburbs") + " in " + pc;
  }
  input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(0, 4);
    if (input.value.length === 4 || input.value.length === 0) refresh();
  });
  refresh();
  return {
    value() {
      const pc = input.value.trim();
      return { postcode: validPostcode(pc) ? pc : "", area: select.disabled ? "" : select.value };
    },
    async set(postcode, area) { input.value = postcode || ""; await refresh(area); },
    ready() { return !input.value.trim() || (validPostcode(input.value) && !select.disabled); }
  };
}
