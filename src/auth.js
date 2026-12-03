/* Accounts: sign up, log in, reset password, account page, sign-in lifecycle. */
import { sb, BUCKET, SITE_URL } from "./config.js";
import { $, clean, setMsg, toast, store, recall, friendly, delay } from "./util.js";
import { state, uid, myPets } from "./state.js";
import { openModal, closeModals, isOpen, registerAction } from "./modals.js";
import { loadMine, resetBrowse, renderNav } from "./pets.js";
import { startAddPet } from "./addpet.js";
import { startSwipe, pickActive, sendPendingLikes } from "./swipe.js";
import { subscribeInbox, unsubscribeInbox, loadConversations } from "./chat.js";
import { isNative } from "./native.js";
import { track } from "./analytics.js";

/* Email links (reset, confirmation) must open the website, also from the app. */
function redirectUrl() { return (isNative() ? SITE_URL : location.origin) + "/"; }

export function openAuth(mode, why) {
  setAuthMode(mode || "signup");
  setMsg("auth-why", why || "");
  openModal("m-auth");
  if ((mode || "signup") === "signup") track("signup_start");
}

function setAuthMode(mode) {
  state.authMode = mode;
  const titles = { signup: "Create your account", login: "Welcome back", forgot: "Reset your password" };
  $("auth-title").textContent = titles[mode];
  document.querySelectorAll("#auth-form .tab").forEach((t) => t.setAttribute("aria-selected", String(t.getAttribute("data-mode") === mode)));
  document.querySelector("#auth-form .tabs").hidden = mode === "forgot";
  $("auth-name-wrap").hidden = mode !== "signup";
  $("auth-password-wrap").hidden = mode === "forgot";
  $("auth-terms").hidden = mode !== "signup";
  $("auth-forgot").hidden = mode !== "login";
  $("auth-pw-hint").hidden = mode !== "signup";
  $("auth-password").autocomplete = mode === "signup" ? "new-password" : "current-password";
  $("auth-submit").textContent = mode === "signup" ? "Create account" : mode === "login" ? "Log in" : "Email me a reset link";
  $("auth-submit").hidden = false;
  setMsg("auth-err", "");
  setMsg("auth-ok", "");
}

function switchToLogin(email) {
  setAuthMode("login");
  $("auth-email").value = email;
  setMsg("auth-ok", "You already have an account with " + email + ". Enter your password to log in.");
  $("auth-password").focus();
}

/* Retry once, quietly, when Supabase reports a short-lived busy limit. */
async function busyRetry(call, btn) {
  const r = await call();
  const e = r && r.error;
  const emailLimit = e && (e.code === "over_email_send_rate_limit" || /email rate limit/i.test(e.message || ""));
  const busy = e && !emailLimit && (e.status === 429 || /rate limit|too many/i.test(e.message || ""));
  if (!busy) return r;
  btn.textContent = "Busy, trying again…";
  await delay(2500 + Math.random() * 1500);
  return call();
}

async function submit(e) {
  e.preventDefault();
  setMsg("auth-err", "");
  setMsg("auth-ok", "");
  const email = clean($("auth-email").value, 120);
  const pw = $("auth-password").value;
  const name = clean($("auth-name").value, 40);
  const mode = state.authMode;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setMsg("auth-err", "Enter a valid email address."); $("auth-email").focus(); return; }
  if (mode !== "forgot" && pw.length < (mode === "signup" ? 8 : 1)) {
    setMsg("auth-err", mode === "signup" ? "Use a password with at least 8 characters." : "Enter your password.");
    $("auth-password").focus();
    return;
  }
  if (mode === "signup" && !name) { setMsg("auth-err", "Add your first name."); $("auth-name").focus(); return; }
  const btn = $("auth-submit");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "One moment…";
  try {
    if (mode === "signup") {
      const r = await busyRetry(() => sb.auth.signUp({
        email, password: pw, options: { data: { display_name: name }, emailRedirectTo: redirectUrl() }
      }), btn);
      if (r.error) throw r.error;
      const u = r.data && r.data.user;
      if (u && Array.isArray(u.identities) && u.identities.length === 0) { switchToLogin(email); return; }
      track("signup_done");
      if (r.data.session) { state.afterAuth = state.afterAuth || "addpet"; return; } // signed in straight away
      store("fmm-next", state.afterAuth || "addpet");
      setMsg("auth-ok", "Almost there! We sent a confirmation link to " + email + ". Open it, and you'll come back here to add your pet.");
      $("auth-submit").hidden = true;
    } else if (mode === "login") {
      const r = await busyRetry(() => sb.auth.signInWithPassword({ email, password: pw }), btn);
      if (r.error) throw r.error;
      track("login");
    } else {
      const r = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
      if (r.error) throw r.error;
      setMsg("auth-ok", "If there's an account for " + email + ", a reset link is on its way.");
      $("auth-submit").hidden = true;
    }
  } catch (err) {
    if (mode === "signup" && /already registered|already been registered|user_already_exists/i.test((err && (err.message || err.code)) || "")) {
      switchToLogin(email);
    } else {
      setMsg("auth-err", friendly(err, "Something went wrong. Please try again."));
    }
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

/* ── after signing in ── */
export async function onSignedIn(fresh) {
  if (fresh && state.welcomed) fresh = false;
  if (fresh) state.welcomed = true;
  await Promise.all([loadProfile(), loadBlocks(), loadMine()]);
  pickActive();
  resetBrowse();
  subscribeInbox();
  loadConversations();
  if (!fresh) return;
  const next = state.afterAuth || recall("fmm-next");
  state.afterAuth = null;
  store("fmm-next", null);
  if (isOpen("m-auth")) closeModals();
  const name = state.profile && state.profile.display_name;
  toast("Welcome" + (name ? ", " + name : "") + "!");
  if (!myPets().length && (next === "addpet" || state.pending.length)) startAddPet();
  else if (state.pending.length && myPets().length) sendPendingLikes();
  else if (next === "swipe") startSwipe();
}

export function onSignedOut() {
  state.profile = null; state.blocks = {}; state.activePet = null; state.welcomed = false; state.mine = [];
  unsubscribeInbox();
  renderNav();
  resetBrowse();
}

async function loadProfile() {
  if (!uid()) { state.profile = null; return; }
  const r = await sb.from("profiles").select("display_name").eq("id", uid()).maybeSingle();
  state.profile = r.data || { display_name: "" };
}

export async function loadBlocks() {
  state.blocks = {};
  if (!uid()) return;
  const r = await sb.from("blocks").select("blocked_id");
  (r.data || []).forEach((b) => { state.blocks[b.blocked_id] = true; });
}

/* ── account page ── */
function showAccount() {
  if (!uid()) { openAuth("login"); return; }
  $("acct-email").textContent = state.user.email || "";
  $("acct-name").value = (state.profile && state.profile.display_name) || "";
  $("acct-pw").value = "";
  $("acct-del-confirm").value = "";
  setMsg("acct-err", "");
  openModal("m-account");
}

async function deleteAccount() {
  if ($("acct-del-confirm").value.trim() !== "DELETE") { setMsg("acct-err", "Type DELETE in the box to confirm."); return; }
  const btn = $("acct-delete");
  btn.disabled = true;
  btn.textContent = "Deleting…";
  try {
    const paths = [];
    myPets().forEach((p) => p.photos.forEach((ph) => { paths.push(ph.path); if (ph.thumb_path) paths.push(ph.thumb_path); }));
    if (paths.length) {
      const s = await sb.storage.from(BUCKET).remove(paths);
      if (s.error) throw s.error;
    }
    const r = await sb.rpc("delete_my_account");
    if (r.error) throw r.error;
    await sb.auth.signOut({ scope: "local" });
    store("fmm-active-pet", null);
    closeModals();
    toast("Your account and everything in it has been deleted.");
  } catch (err) {
    setMsg("acct-err", friendly(err, "We couldn't delete your account. Try again."));
  } finally {
    btn.disabled = false;
    btn.textContent = "Delete everything";
  }
}

export function initAuth() {
  document.querySelectorAll("#auth-form .tab").forEach((t) => t.addEventListener("click", () => setAuthMode(t.getAttribute("data-mode"))));
  $("auth-forgot").addEventListener("click", () => setAuthMode("forgot"));
  $("auth-form").addEventListener("submit", submit);
  $("newpw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = $("newpw").value;
    if (pw.length < 8) { setMsg("newpw-err", "Use at least 8 characters."); return; }
    const r = await sb.auth.updateUser({ password: pw });
    if (r.error) { setMsg("newpw-err", friendly(r.error, "We couldn't save that password. Try again.")); return; }
    closeModals();
    toast("Password saved. You're logged in.");
  });
  $("acct-name-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = clean($("acct-name").value, 40);
    if (!name) { setMsg("acct-err", "Add your first name."); return; }
    const r = await sb.from("profiles").update({ display_name: name }).eq("id", uid());
    if (r.error) { setMsg("acct-err", friendly(r.error, "We couldn't save your name.")); return; }
    state.profile = { display_name: name };
    setMsg("acct-err", "");
    toast("Name saved.");
  });
  $("acct-pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = $("acct-pw").value;
    if (pw.length < 8) { setMsg("acct-err", "Use a password with at least 8 characters."); return; }
    const r = await sb.auth.updateUser({ password: pw });
    if (r.error) { setMsg("acct-err", friendly(r.error, "We couldn't change your password.")); return; }
    $("acct-pw").value = "";
    setMsg("acct-err", "");
    toast("Password changed.");
  });
  $("acct-logout").addEventListener("click", async () => { await sb.auth.signOut(); closeModals(); toast("You're logged out."); });
  $("acct-delete").addEventListener("click", deleteAccount);
  registerAction("login", () => openAuth("login"));
  registerAction("account", showAccount);
}
