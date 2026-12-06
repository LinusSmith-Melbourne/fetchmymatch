/* The owner's own profile: photo, first name and age (18+). Members see these on every dog card. */
import { sb, BUCKET, MIN_AGE } from "./config.js";
import { $, el, clean, setMsg, toast, uuid, publicUrl, friendly } from "./util.js";
import { state, uid } from "./state.js";
import { convert, photoProblem } from "./photos.js";
import { track } from "./analytics.js";

export const AVATAR_ACCEPT = "image/*,.heic,.heif";

export async function loadProfile() {
  if (!uid()) { state.profile = null; return; }
  const r = await sb.rpc("my_profile");
  if (r.error || !r.data) {
    const f = await sb.from("profiles").select("display_name, age, avatar_path").eq("id", uid()).maybeSingle();
    state.profile = { is_admin: false, ...(f.data || { display_name: "", age: null, avatar_path: null }) };
  } else state.profile = r.data;
  document.body.classList.toggle("is-admin", !!state.profile.is_admin);
}

export function isAdmin() { return !!(state.profile && state.profile.is_admin); }

/* A round avatar: the photo if there is one, else the first letter. src may be a storage path or a blob URL. */
export function avatar(name, path, cls) {
  const a = el("span", "av" + (cls ? " " + cls : ""));
  const src = path && /^blob:/.test(path) ? path : publicUrl(path);
  if (src) {
    const im = el("img");
    im.src = src;
    im.alt = "";
    im.loading = "lazy";
    im.decoding = "async";
    a.appendChild(im);
  } else a.textContent = (clean(name, 40) || "?").charAt(0).toUpperCase();
  a.setAttribute("aria-hidden", "true");
  return a;
}

/* "Sam, 26" */
export function ownerLabel(o) {
  if (!o || !o.name) return "";
  return o.name + (o.age ? ", " + o.age : "");
}

/* "@Sam.Walks", "instagram.com/sam.walks/" → "sam.walks"; "" when empty; null when invalid */
export function cleanInstagram(v) {
  let t = String(v || "").trim();
  if (!t) return "";
  t = t.replace(/^https?:\/\//i, "").replace(/^(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(t) ? t : null;
}

/* the "+ Add Instagram" link reveals the field */
export function setupInstagram(prefix, value) {
  const add = $(prefix + "-ig-add"), wrap = $(prefix + "-ig-wrap"), input = $(prefix + "-instagram");
  input.value = value || "";
  wrap.hidden = !value;
  add.hidden = !!value;
  if (!add.dataset.ready) {
    add.dataset.ready = "1";
    add.addEventListener("click", () => { add.hidden = true; wrap.hidden = false; input.focus(); });
  }
}

/* "@handle" link to the owner's Instagram */
export function instagramLink(handle) {
  const h = cleanInstagram(handle);
  if (!h) return null;
  const a = el("a", "ig-link");
  a.href = "https://www.instagram.com/" + encodeURIComponent(h) + "/";
  a.target = "_blank";
  a.rel = "noopener noreferrer nofollow ugc";
  a.setAttribute("aria-label", "@" + h + " on Instagram");
  a.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.5" cy="6.5" r="1.3" fill="currentColor"/></svg>';
  a.appendChild(document.createTextNode("@" + h));
  return a;
}

export function validAge(v) {
  const t = clean(v, 3);
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = parseInt(t, 10);
  return n >= MIN_AGE && n <= 120 ? n : (n < MIN_AGE ? -1 : null);
}

/* Fill a big preview circle (#me-preview / #acct-avatar). */
export function drawAvatarPreview(box, src) {
  box.textContent = "";
  box.classList.toggle("has", !!src);
  if (src) {
    const im = el("img");
    im.src = src;
    im.alt = "Your photo";
    box.appendChild(im);
  } else box.textContent = "Your photo";
}

/* Picks a file, converts it and returns { thumb, src }, or null with the error shown. */
export async function pickAvatar(input, errId) {
  const f = input.files && input.files[0];
  input.value = "";
  if (!f) return null;
  try {
    const c = await convert(f);
    return { thumb: c.thumb, src: URL.createObjectURL(c.thumb) };
  } catch (e) {
    setMsg(errId, photoProblem([e]) || "We couldn't open that photo.");
    return null;
  }
}

/* Saves name, age and (optionally) a new photo. Throws on failure. */
export async function saveProfile({ name, age, photo, instagram }) {
  const patch = { display_name: name, age };
  if (instagram !== undefined) patch.instagram = instagram || null;
  let uploaded = null;
  const old = state.profile && state.profile.avatar_path;
  if (photo) {
    uploaded = uid() + "/me/" + uuid() + ".jpg";
    const up = await sb.storage.from(BUCKET).upload(uploaded, photo.thumb, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
    if (up.error) throw up.error;
    patch.avatar_path = uploaded;
  }
  const r = await sb.from("profiles").update(patch).eq("id", uid());
  if (r.error) {
    if (uploaded) sb.storage.from(BUCKET).remove([uploaded]);
    throw r.error;
  }
  state.profile = { ...(state.profile || {}), ...patch };
  if (uploaded) {
    track("profile_photo");
    if (old && old !== uploaded) sb.storage.from(BUCKET).remove([old]);
  }
  return state.profile;
}

/* ── account page: photo, name, age ── */
let acctPhoto = null;

export function fillAccountProfile() {
  const p = state.profile || {};
  if (acctPhoto) URL.revokeObjectURL(acctPhoto.src);
  acctPhoto = null;
  $("acct-name").value = p.display_name || "";
  $("acct-age").value = p.age || "";
  setupInstagram("acct", p.instagram);
  drawAvatarPreview($("acct-avatar"), publicUrl(p.avatar_path));
}

export function initProfile(onSaved) {
  $("acct-photo").accept = AVATAR_ACCEPT;
  $("acct-photo").addEventListener("change", async () => {
    setMsg("acct-err", "");
    const ph = await pickAvatar($("acct-photo"), "acct-err");
    if (!ph) return;
    if (acctPhoto) URL.revokeObjectURL(acctPhoto.src);
    acctPhoto = ph;
    drawAvatarPreview($("acct-avatar"), ph.src);
  });
  $("acct-name-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    setMsg("acct-err", "");
    const name = clean($("acct-name").value, 40);
    const age = validAge($("acct-age").value);
    if (!name) { setMsg("acct-err", "Add your first name."); $("acct-name").focus(); return; }
    if (age === -1) { setMsg("acct-err", "The Dog Club is for people aged " + MIN_AGE + " and over."); $("acct-age").focus(); return; }
    if (!age) { setMsg("acct-err", "Add your age in years."); $("acct-age").focus(); return; }
    const instagram = cleanInstagram($("acct-instagram").value);
    if (instagram === null) { setMsg("acct-err", "That doesn't look like an Instagram handle. Use letters, numbers, dots and underscores."); $("acct-instagram").focus(); return; }
    const btn = e.submitter || $("acct-name-form").querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await saveProfile({ name, age, photo: acctPhoto, instagram });
      setupInstagram("acct", instagram);
      acctPhoto = null;
      toast("Profile saved.");
      if (onSaved) onSaved();
    } catch (err) {
      setMsg("acct-err", friendly(err, "We couldn't save your profile. Try again."));
    } finally { btn.disabled = false; }
  });
}
