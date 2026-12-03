/* Fetch my Match — front end.
   Supabase holds accounts, pets, pet_photos, swipes, matches, blocks and reports
   (see supabase/migrations). All security is enforced by the database rules;
   this file only decides what to show. */
(function () {
  "use strict";

  /* ═════════ constants & state ═════════ */
  var BUCKET = "pet-photos";
  var LOOKS = ["Playmates", "Lovers", "Walk buddies"];
  var SPECIES = ["Dog", "Cat", "Rabbit", "Bird", "Other"];
  var TAGS = ["c1", "c2", "c3", "c4"];
  var BGS = ["var(--t1)", "var(--t2)", "var(--t3)", "var(--t4)"];
  var MAX_PHOTOS = 6;
  var NOT_READY = "Fetch my Match isn't connected to its database yet. Please try again soon.";

  var state = {
    sb: null, user: null, profile: null,
    pets: [], loaded: false, filter: "all", blocks: {},
    activePet: null, swiped: {}, deck: [], guestSeen: {},
    pending: [], afterAuth: null, authMode: "signup",
    step: 1, newPhotos: [], editing: null, reporting: null, prompted: false
  };

  var $ = function (id) { return document.getElementById(id); };
  var grid = $("pet-grid");
  var examples = Array.prototype.slice.call(grid.children);

  var cfg = window.FETCH_CONFIG || {};
  if (typeof cfg.supabaseUrl === "string" && /^https:\/\//.test(cfg.supabaseUrl) &&
      typeof cfg.supabaseAnonKey === "string" && cfg.supabaseAnonKey.indexOf("YOUR_") !== 0 &&
      window.supabase && window.supabase.createClient) {
    state.sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  }

  /* ═════════ small helpers ═════════ */
  function clean(v, max) { return String(v == null ? "" : v).trim().slice(0, max); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(cls, text, fn) {
    var b = el("button", cls, text);
    b.type = "button";
    if (fn) b.addEventListener("click", fn);
    return b;
  }
  function setMsg(id, msg) { var e = $(id); if (!e) return; e.textContent = msg || ""; e.hidden = !msg; }
  function notice(msg) { setMsg("pets-notice", msg); }
  var toastTimer = null;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3800);
  }
  function store(key, val) { try { if (val == null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) {} }
  function recall(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function uuid() { return window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2); }
  function publicUrl(path) {
    if (!state.sb || typeof path !== "string" || !path) return null;
    var url = state.sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    return /^https:\/\//.test(url) ? url : null;
  }
  function uid() { return state.user ? state.user.id : null; }
  function myPets() { var me = uid(); return me ? state.pets.filter(function (p) { return p.owner_id === me; }) : []; }
  function petById(id) { return state.pets.filter(function (p) { return p.id === id; })[0] || null; }
  function looksOf(form, name) {
    return Array.prototype.slice.call(form.querySelectorAll("input[name='" + name + "']:checked")).map(function (i) { return i.value; });
  }
  function friendly(err, fallback) {
    var m = (err && (err.message || err.error_description)) || "";
    if (/up to 5 pets/i.test(m)) return "Each account can list up to 5 pets.";
    if (/up to 6 photos/i.test(m)) return "Each pet can have up to 6 photos.";
    if (/Invalid login credentials/i.test(m)) return "That email and password don't match. Try again, or reset your password.";
    if (/Email not confirmed/i.test(m)) return "Confirm your email first: click the link we sent you, then log in.";
    if (/already registered|already been registered/i.test(m)) return "There's already an account with that email. Log in instead.";
    if (/Password should be|password.*(short|characters)/i.test(m)) return "Use a password with at least 8 characters.";
    if ((err && err.code === "over_email_send_rate_limit") || /email rate limit/i.test(m))
      return "Lots of people are joining right now, so we can't send your confirmation email yet. Please try again in a few minutes.";
    if (/rate limit|too many|over_request_rate_limit|429/i.test(m) || (err && err.status === 429))
      return "Fetch my Match is very busy right now. Please wait a moment and try again.";
    if (/Daily swipe limit/i.test(m)) return "That's your swipes for today. Come back tomorrow!";
    if (/not available/i.test(m)) return "That pet isn't on Fetch my Match any more.";
    if (/size|payload|too large/i.test(m)) return "That photo is too big. Pick a smaller one.";
    if (/Failed to fetch|NetworkError|network/i.test(m)) return "We couldn't reach Fetch my Match. Check your connection and try again.";
    return fallback;
  }
  /* "6" -> "6 years", "1" -> "1 year"; anything else ("8 months", "2 yrs") stays as typed */
  function formatAge(a) {
    var t = clean(a, 20);
    if (/^\d+([.,]\d+)?$/.test(t)) return t + (parseFloat(t.replace(",", ".")) === 1 ? " year" : " years");
    return t;
  }
  function needDb() { if (!state.sb) { toast(NOT_READY); return false; } return true; }

  /* ═════════ PHOTO CONVERSION ═════════
     Everything becomes a JPEG in the browser before upload:
     JPG/PNG/WebP directly, HEIC/HEIF (iPhone "IMG_" files) via heic2any when the
     browser can't open them itself, and PDFs by drawing their first page. */
  var LIBS = {
    heic: "https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/csp/heic-to.min.js",
    pdf: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.min.js",
    pdfWorker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js"
  };
  var PHOTO_ACCEPT = "image/*,.heic,.heif,.pdf,application/pdf";
  var MAX_FILE = 30 * 1024 * 1024;
  var scripts = {};
  function loadScript(src) {
    if (!scripts[src]) {
      scripts[src] = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = src;
        s.async = true;
        s.onload = resolve;
        s.onerror = function () { delete scripts[src]; reject(new Error("converter unavailable")); };
        document.head.appendChild(s);
      });
    }
    return scripts[src];
  }
  function fileKind(file) {
    var n = (file.name || "").toLowerCase(), t = (file.type || "").toLowerCase();
    if (t === "application/pdf" || /\.pdf$/.test(n)) return "pdf";
    if (/hei[cf]/.test(t) || /\.(heic|heif)$/.test(n)) return "heic";
    if (/^image\//.test(t) || /\.(jpe?g|png|webp|gif|bmp|avif)$/.test(n)) return "image";
    return null;
  }
  function decode(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("could not read")); };
      img.src = url;
    });
  }
  function canvasToJpeg(c) {
    return new Promise(function (resolve, reject) {
      c.toBlob(function (b) { if (b) resolve(b); else reject(new Error("could not read")); }, "image/jpeg", 0.85);
    });
  }
  function imageToJpeg(img) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var s = Math.min(1, 1400 / Math.max(w, h));
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    var ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return canvasToJpeg(c);
  }
  function pdfToJpeg(file) {
    return loadScript(LIBS.pdf)
      .then(function () {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
        return file.arrayBuffer();
      })
      .then(function (buf) { return window.pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise; })
      .then(function (doc) { return doc.getPage(1); })
      .then(function (page) {
        var base = page.getViewport({ scale: 1 });
        var vp = page.getViewport({ scale: Math.min(4, 1400 / Math.max(base.width, base.height)) });
        var c = document.createElement("canvas");
        c.width = Math.round(vp.width);
        c.height = Math.round(vp.height);
        var ctx = c.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, c.width, c.height);
        return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () { return canvasToJpeg(c); });
      });
  }
  function heicToJpeg(file) {
    // Safari opens HEIC itself; other browsers use heic-to (WebAssembly, no eval).
    return decode(file).then(imageToJpeg, function () {
      return import(LIBS.heic)
        .catch(function () { throw new Error("converter unavailable"); })
        .then(function (mod) { return mod.heicTo({ blob: file, type: "image/jpeg", quality: 0.9 }); })
        .then(decode)
        .then(imageToJpeg);
    });
  }
  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error("timed out")); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }
  /* any supported file → small JPEG blob */
  function shrink(file) {
    if (!file) return Promise.reject(new Error("unsupported"));
    if (file.size > MAX_FILE) return Promise.reject(new Error("file too large"));
    var kind = fileKind(file);
    if (kind === "pdf") return withTimeout(pdfToJpeg(file), 90000);
    if (kind === "heic") return withTimeout(heicToJpeg(file), 90000);
    if (kind === "image") return withTimeout(decode(file).then(imageToJpeg), 60000);
    return Promise.reject(new Error("unsupported"));
  }
  function photoProblem(errs) {
    if (!errs.length) return "";
    var big = errs.filter(function (e) { return /too large/.test(e.message); }).length;
    var odd = errs.filter(function (e) { return /unsupported/.test(e.message); }).length;
    if (big) return "Some files were over 30 MB, so we skipped them.";
    if (odd) return "Some files weren't photos or PDFs, so we skipped them. Use JPG, PNG, HEIC or PDF.";
    return "We couldn't open some files. Try saving them as JPG and adding them again.";
  }

  /* ═════════ modals ═════════ */
  var lastFocus = null;
  function openModal(id) {
    document.querySelectorAll(".modal").forEach(function (m) { m.hidden = m.id !== id; });
    if (!lastFocus) lastFocus = document.activeElement;
    document.body.classList.add("locked");
    var f = $(id).querySelector("input:not([type=file]):not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, button:not(.close)");
    if (f) setTimeout(function () { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }, 0);
  }
  function closeModals() {
    if (state.chat) closeChat();
    document.querySelectorAll(".modal").forEach(function (m) { m.hidden = true; });
    document.body.classList.remove("locked");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    lastFocus = null;
  }
  function isOpen(id) { return !$(id).hidden; }
  function anyOpen() { return Array.prototype.some.call(document.querySelectorAll(".modal"), function (m) { return !m.hidden; }); }
  document.querySelectorAll(".modal").forEach(function (m) {
    m.addEventListener("click", function (e) { if (e.target === m) closeModals(); });
  });
  function ask(title, text, actions) {
    $("ask-title").textContent = title;
    $("ask-text").textContent = text;
    var box = $("ask-actions");
    box.textContent = "";
    actions.forEach(function (a, i) { box.appendChild(button("btn " + (i === 0 ? "btn-red" : "btn-white"), a.label, a.fn)); });
    openModal("m-ask");
  }

  /* one click handler for every data-action / data-close */
  var ACTIONS = {
    swipe: function () { startSwipe(); },
    matches: function () { showMatches(); },
    mypets: function () { showMyPets(); },
    account: function () { showAccount(); },
    login: function () { openAuth("login"); },
    addpet: function () { startAddPet(); }
  };
  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-action],[data-close]");
    if (!t) return;
    if (t.hasAttribute("data-close")) { e.preventDefault(); closeModals(); return; }
    var fn = ACTIONS[t.getAttribute("data-action")];
    if (fn) { e.preventDefault(); fn(); }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && anyOpen()) { closeModals(); return; }
    if (isOpen("m-swipe") && !/SELECT|INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
      if (e.key === "ArrowLeft") { e.preventDefault(); decide(false); }
      if (e.key === "ArrowRight") { e.preventDefault(); decide(true); }
    }
  });

  /* ═════════ ACCOUNTS ═════════ */
  function openAuth(mode, why) {
    if (!needDb()) return;
    setAuthMode(mode || "signup");
    setMsg("auth-why", why || "");
    setMsg("auth-err", "");
    setMsg("auth-ok", "");
    openModal("m-auth");
  }
  function setAuthMode(mode) {
    state.authMode = mode;
    var titles = { signup: "Create your account", login: "Welcome back", forgot: "Reset your password" };
    $("auth-title").textContent = titles[mode];
    document.querySelectorAll("#auth-form .tab").forEach(function (t) { t.setAttribute("aria-selected", String(t.getAttribute("data-mode") === mode)); });
    document.querySelector("#auth-form .tabs").hidden = mode === "forgot";
    $("auth-name-wrap").hidden = mode !== "signup";
    $("auth-password-wrap").hidden = mode === "forgot";
    $("auth-terms").hidden = mode !== "signup";
    $("auth-forgot").hidden = mode !== "login";
    $("auth-forgot").textContent = "Forgot your password?";
    $("auth-pw-hint").hidden = mode !== "signup";
    $("auth-password").autocomplete = mode === "signup" ? "new-password" : "current-password";
    $("auth-submit").textContent = mode === "signup" ? "Create account" : mode === "login" ? "Log in" : "Email me a reset link";
    $("auth-submit").hidden = false;
    setMsg("auth-err", "");
    setMsg("auth-ok", "");
  }
  document.querySelectorAll("#auth-form .tab").forEach(function (t) {
    t.addEventListener("click", function () { setAuthMode(t.getAttribute("data-mode")); });
  });
  $("auth-forgot").addEventListener("click", function () { setAuthMode("forgot"); });

  $("auth-form").addEventListener("submit", function (e) {
    e.preventDefault();
    setMsg("auth-err", "");
    setMsg("auth-ok", "");
    var email = clean($("auth-email").value, 120);
    var pw = $("auth-password").value;
    var name = clean($("auth-name").value, 40);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setMsg("auth-err", "Enter a valid email address."); $("auth-email").focus(); return; }
    if (state.authMode !== "forgot" && pw.length < (state.authMode === "signup" ? 8 : 1)) {
      setMsg("auth-err", state.authMode === "signup" ? "Use a password with at least 8 characters." : "Enter your password.");
      $("auth-password").focus();
      return;
    }
    if (state.authMode === "signup" && !name) { setMsg("auth-err", "Add your first name."); $("auth-name").focus(); return; }
    var btn = $("auth-submit");
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "One moment…";
    var redirect = location.origin + "/";
    var p;
    // Retry once, quietly, when Supabase reports a short-lived busy limit.
    function busyRetry(call) {
      return call().then(function (r) {
        var e = r && r.error;
        var emailLimit = e && (e.code === "over_email_send_rate_limit" || /email rate limit/i.test(e.message || ""));
        var busy = e && !emailLimit && (e.status === 429 || /rate limit|too many/i.test(e.message || ""));
        if (!busy) return r;
        btn.textContent = "Busy, trying again…";
        return new Promise(function (res) { setTimeout(res, 2500 + Math.random() * 1500); }).then(call);
      });
    }
    if (state.authMode === "signup") {
      p = busyRetry(function () {
        return state.sb.auth.signUp({ email: email, password: pw, options: { data: { display_name: name }, emailRedirectTo: redirect } });
      })
        .then(function (r) {
          if (r.error) throw r.error;
          var u = r.data && r.data.user;
          if (u && Array.isArray(u.identities) && u.identities.length === 0) {
            // That email already has an account: switch to logging in, keep what they typed.
            setAuthMode("login");
            $("auth-email").value = email;
            setMsg("auth-ok", "You already have an account with " + email + ". Enter your password to log in.");
            $("auth-password").focus();
            return;
          }
          if (r.data.session) { state.afterAuth = state.afterAuth || "addpet"; return; } // signed in straight away
          store("fmm-next", state.afterAuth || "addpet");
          setMsg("auth-ok", "Almost there! We sent a confirmation link to " + email + ". Open it on this device, and you'll come straight back here to add your pet.");
          $("auth-submit").hidden = true;
        });
    } else if (state.authMode === "login") {
      p = busyRetry(function () { return state.sb.auth.signInWithPassword({ email: email, password: pw }); })
        .then(function (r) { if (r.error) throw r.error; });
    } else {
      p = state.sb.auth.resetPasswordForEmail(email, { redirectTo: redirect }).then(function (r) {
        if (r.error) throw r.error;
        setMsg("auth-ok", "If there's an account for " + email + ", a reset link is on its way. Open it on this device.");
        $("auth-submit").hidden = true;
      });
    }
    p.catch(function (err) {
      if (state.authMode === "signup" && /already registered|already been registered|user_already_exists/i.test((err && (err.message || err.code)) || "")) {
        setAuthMode("login");
        $("auth-email").value = email;
        setMsg("auth-ok", "You already have an account with " + email + ". Enter your password to log in.");
        $("auth-password").focus();
        return;
      }
      setMsg("auth-err", friendly(err, "Something went wrong. Please try again."));
    })
      .then(function () { btn.disabled = false; btn.textContent = label; });
  });

  $("newpw-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var pw = $("newpw").value;
    if (pw.length < 8) { setMsg("newpw-err", "Use at least 8 characters."); return; }
    state.sb.auth.updateUser({ password: pw }).then(function (r) {
      if (r.error) { setMsg("newpw-err", friendly(r.error, "We couldn't save that password. Try again.")); return; }
      closeModals();
      toast("Password saved. You're logged in.");
    });
  });

  function onSignedIn(fresh) {
    if (fresh && state.welcomed) fresh = false;
    if (fresh) state.welcomed = true;
    return Promise.all([loadProfile(), loadBlocks(), loadPets()]).then(function () {
      subscribeInbox();
      loadConversations();
      if (!fresh) return;
      var next = state.afterAuth || recall("fmm-next");
      state.afterAuth = null;
      store("fmm-next", null);
      if (isOpen("m-auth")) closeModals();
      var name = state.profile && state.profile.display_name;
      toast("Welcome" + (name ? ", " + name : "") + "!");
      if (!myPets().length && (next === "addpet" || state.pending.length)) startAddPet();
      else if (state.pending.length && myPets().length) { pickActive(); sendPendingLikes(); }
      else if (next === "swipe") startSwipe();
    });
  }

  function loadProfile() {
    if (!uid()) { state.profile = null; return Promise.resolve(); }
    return state.sb.from("profiles").select("display_name").eq("id", uid()).maybeSingle()
      .then(function (r) { state.profile = r.data || { display_name: "" }; });
  }
  function loadBlocks() {
    state.blocks = {};
    if (!uid()) return Promise.resolve();
    return state.sb.from("blocks").select("blocked_id").then(function (r) {
      (r.data || []).forEach(function (b) { state.blocks[b.blocked_id] = true; });
    });
  }

  /* account page */
  function showAccount() {
    if (!uid()) { openAuth("login"); return; }
    $("acct-email").textContent = state.user.email || "";
    $("acct-name").value = (state.profile && state.profile.display_name) || "";
    $("acct-pw").value = "";
    $("acct-del-confirm").value = "";
    setMsg("acct-err", "");
    openModal("m-account");
  }
  $("acct-name-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = clean($("acct-name").value, 40);
    if (!name) { setMsg("acct-err", "Add your first name."); return; }
    state.sb.from("profiles").update({ display_name: name }).eq("id", uid()).then(function (r) {
      if (r.error) { setMsg("acct-err", friendly(r.error, "We couldn't save your name.")); return; }
      state.profile = { display_name: name };
      setMsg("acct-err", "");
      toast("Name saved.");
    });
  });
  $("acct-pw-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var pw = $("acct-pw").value;
    if (pw.length < 8) { setMsg("acct-err", "Use a password with at least 8 characters."); return; }
    state.sb.auth.updateUser({ password: pw }).then(function (r) {
      if (r.error) { setMsg("acct-err", friendly(r.error, "We couldn't change your password.")); return; }
      $("acct-pw").value = "";
      setMsg("acct-err", "");
      toast("Password changed.");
    });
  });
  $("acct-logout").addEventListener("click", function () {
    state.sb.auth.signOut().then(function () { closeModals(); toast("You're logged out."); });
  });
  $("acct-delete").addEventListener("click", function () {
    if ($("acct-del-confirm").value.trim() !== "DELETE") { setMsg("acct-err", "Type DELETE in the box to confirm."); return; }
    var btn = $("acct-delete");
    btn.disabled = true;
    btn.textContent = "Deleting…";
    var paths = [];
    myPets().forEach(function (p) { p.photos.forEach(function (ph) { paths.push(ph.path); }); });
    var removeFiles = paths.length ? state.sb.storage.from(BUCKET).remove(paths) : Promise.resolve();
    removeFiles
      .then(function (r) { if (r && r.error) throw r.error; return state.sb.rpc("delete_my_account"); })
      .then(function (r) {
        if (r.error) throw r.error;
        return state.sb.auth.signOut({ scope: "local" });
      })
      .then(function () {
        store("fmm-active-pet", null);
        closeModals();
        toast("Your account and everything in it has been deleted.");
      })
      .catch(function (err) { setMsg("acct-err", friendly(err, "We couldn't delete your account. Try again.")); })
      .then(function () { btn.disabled = false; btn.textContent = "Delete everything"; });
  });

  /* nav reflects who is signed in */
  function renderNav() {
    var inn = !!uid();
    document.querySelectorAll("[data-auth]").forEach(function (n) { n.hidden = (n.getAttribute("data-auth") === "in") !== inn; });
    var has = myPets().length > 0;
    $("nav-cta").textContent = !inn ? "Sign up free" : has ? "Add a pet" : "Add your pet";
    $("hero-cta").textContent = has ? "Add another pet" : "Make a profile";
  }

  /* ═════════ PHOTO GRID (used by "add pet" and "edit pet") ═════════ */
  /* items: [{src, id?}], handlers: {add(files), remove(i), cover(i)} */
  function renderPhotoGrid(box, items, h, busy) {
    box.textContent = "";
    items.forEach(function (it, i) {
      var tile = el("div", "ph-tile");
      var im = el("img");
      im.src = it.src;
      im.alt = "Photo " + (i + 1);
      tile.appendChild(im);
      if (i === 0) tile.appendChild(el("span", "ph-badge", "Cover"));
      var bar = el("div", "ph-bar");
      if (i > 0) bar.appendChild(button("ph-btn", "Make cover", function () { h.cover(i); }));
      bar.appendChild(button("ph-btn", "Remove", function () { h.remove(i); }));
      tile.appendChild(bar);
      box.appendChild(tile);
    });
    if (items.length < MAX_PHOTOS) {
      var add = el("label", "ph-add");
      var inputId = box.id + "-input";
      add.setAttribute("for", inputId);
      add.appendChild(el("strong", null, busy ? "Uploading…" : "+ Add photo"));
      add.appendChild(el("span", "hint", "JPG, PNG, HEIC or PDF · " + (MAX_PHOTOS - items.length) + " left"));
      var input = el("input");
      input.type = "file";
      input.id = inputId;
      input.accept = PHOTO_ACCEPT;
      input.multiple = true;
      input.disabled = !!busy;
      input.addEventListener("change", function () {
        var files = Array.prototype.slice.call(input.files || []).slice(0, MAX_PHOTOS - items.length);
        if (files.length) h.add(files);
      });
      add.appendChild(input);
      ["dragenter", "dragover"].forEach(function (t) { add.addEventListener(t, function (ev) { ev.preventDefault(); add.classList.add("over"); }); });
      ["dragleave", "drop"].forEach(function (t) { add.addEventListener(t, function (ev) { ev.preventDefault(); add.classList.remove("over"); }); });
      add.addEventListener("drop", function (ev) {
        var files = Array.prototype.slice.call((ev.dataTransfer && ev.dataTransfer.files) || []).slice(0, MAX_PHOTOS - items.length);
        if (files.length) h.add(files);
      });
      box.appendChild(add);
    }
  }

  /* ═════════ ADD A PET (four steps) ═════════ */
  var STEPS = { 1: "Who's your pet?", 2: "Show them off", 3: "What are they looking for?", 4: "Check their card", 5: "" };
  var addForm = $("addpet-form");

  function startAddPet() {
    if (!needDb()) return;
    if (!uid()) {
      state.afterAuth = "addpet";
      openAuth("signup", "Create a free account first. Then you'll add your pet in four quick steps.");
      return;
    }
    if (myPets().length >= 5) { toast("Each account can list up to 5 pets."); showMyPets(); return; }
    if (state.step === 5 || state.step === 1) resetAddPet();
    openModal("m-addpet");
  }
  function resetAddPet() {
    addForm.reset();
    state.newPhotos.forEach(function (p) { URL.revokeObjectURL(p.src); });
    state.newPhotos = [];
    drawNewPhotos();
    goStep(1);
  }
  function drawNewPhotos(busy) {
    renderPhotoGrid($("new-photos"), state.newPhotos, {
      add: function (files) {
        drawNewPhotos(true);
        var errs = [];
        Promise.all(files.map(function (f) { return shrink(f).then(function (b) { return { blob: b, src: URL.createObjectURL(b) }; }, function (e) { errs.push(e); return null; }); }))
          .then(function (list) {
            list.forEach(function (x) { if (x && state.newPhotos.length < MAX_PHOTOS) state.newPhotos.push(x); });
            setMsg("addpet-err", photoProblem(errs));
            drawNewPhotos();
            if (state.step === 2) $("step-next").textContent = "Next";
          });
      },
      remove: function (i) { URL.revokeObjectURL(state.newPhotos[i].src); state.newPhotos.splice(i, 1); drawNewPhotos(); if (state.step === 2 && !state.newPhotos.length) $("step-next").textContent = "Skip for now"; },
      cover: function (i) { state.newPhotos.unshift(state.newPhotos.splice(i, 1)[0]); drawNewPhotos(); }
    }, busy);
  }
  function goStep(n) {
    state.step = n;
    addForm.querySelectorAll(".step").forEach(function (s) { s.hidden = +s.getAttribute("data-step") !== n; });
    $("addpet-heading").textContent = STEPS[n] || (draft().name + " is live!");
    $("step-label").textContent = n <= 4 ? "Step " + n + " of 4" : "Done";
    $("progress").querySelectorAll("li").forEach(function (li, i) { li.className = i < n ? "on" : ""; });
    $("step-nav").hidden = n === 5;
    $("step-back").hidden = n === 1;
    var next = $("step-next");
    next.disabled = false;
    next.textContent = n === 4 ? "Publish my pet" : (n === 2 && !state.newPhotos.length ? "Skip for now" : "Next");
    if (n === 4) {
      var box = $("card-preview");
      box.textContent = "";
      box.appendChild(card(draft(), 0, { preview: true }));
    }
    setMsg("addpet-err", "");
  }
  $("step-back").addEventListener("click", function () { goStep(Math.max(1, state.step - 1)); });

  function draft() {
    var sp = clean($("pet-species").value, 20);
    return {
      id: "preview", owner_id: uid(),
      name: clean($("pet-name").value, 40) || "Your pet",
      species: SPECIES.indexOf(sp) >= 0 ? sp : "Other",
      breed: clean($("pet-breed").value, 40), age: formatAge($("pet-age").value),
      tag: clean($("pet-tag").value, 30), bio: clean($("pet-bio").value, 300),
      looking: looksOf(addForm, "look"), area: clean($("pet-area").value, 40),
      photos: state.newPhotos.map(function (p) { return { src: p.src }; })
    };
  }

  addForm.addEventListener("submit", function (e) {
    e.preventDefault();
    setMsg("addpet-err", "");
    if (state.step === 1) {
      if (!clean($("pet-name").value, 40)) { setMsg("addpet-err", "Add your pet's name."); $("pet-name").focus(); return; }
      goStep(2);
    } else if (state.step === 2) goStep(3);
    else if (state.step === 3) {
      if (!looksOf(addForm, "look").length) { setMsg("addpet-err", "Pick at least one thing your pet is looking for."); return; }
      goStep(4);
    } else if (state.step === 4) publishPet();
  });
  drawNewPhotos();

  function uploadPhoto(petId, blob, position) {
    var path = uid() + "/" + petId + "/" + uuid() + ".jpg";
    return state.sb.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false })
      .then(function (r) {
        if (r.error) throw r.error;
        return state.sb.from("pet_photos").insert({ pet_id: petId, path: path, position: position });
      })
      .then(function (r) {
        if (r.error) { state.sb.storage.from(BUCKET).remove([path]); throw r.error; }
        return path;
      });
  }

  function publishPet() {
    if (!uid()) { openAuth("login", "Your session ended. Log in to publish your pet."); return; }
    var d = draft();
    var btn = $("step-next");
    btn.disabled = true;
    btn.textContent = "Publishing…";
    var petId = null, failed = 0;
    state.sb.from("pets").insert({
      name: d.name, species: d.species, breed: d.breed || null, age: d.age || null,
      tag: d.tag || null, bio: d.bio || null, looking: d.looking, area: d.area || null
    }).select("id").single()
      .then(function (r) {
        if (r.error) throw r.error;
        petId = r.data.id;
        var chain = Promise.resolve();
        state.newPhotos.forEach(function (ph, i) {
          chain = chain.then(function () { return uploadPhoto(petId, ph.blob, i).catch(function () { failed++; }); });
        });
        return chain;
      })
      .then(function () {
        state.activePet = petId;
        store("fmm-active-pet", petId);
        $("addpet-done").textContent = failed
          ? failed + " photo" + (failed > 1 ? "s" : "") + " didn't upload. You can add them again from My pets. Everything else is live."
          : d.name + "'s card is on Fetch my Match now." + (state.pending.length ? " We're sending the likes you saved." : " Start swiping to find them a match.");
        goStep(5);
        return loadPets();
      })
      .then(function () { if (state.pending.length) sendPendingLikes(); })
      .catch(function (err) {
        setMsg("addpet-err", friendly(err, "We couldn't publish that. Check your connection and try again."));
        btn.disabled = false;
        btn.textContent = "Publish my pet";
      });
  }

  /* ═════════ EDIT / DELETE A PET ═════════ */
  var editForm = $("editpet-form");
  function editPet(id) {
    var p = petById(id);
    if (!p || p.owner_id !== uid()) return;
    state.editing = id;
    $("editpet-title").textContent = "Edit " + p.name;
    $("e-name").value = p.name;
    $("e-species").value = p.species;
    $("e-breed").value = p.breed;
    $("e-age").value = p.age;
    $("e-tag").value = p.tag;
    $("e-bio").value = p.bio;
    $("e-area").value = p.area;
    editForm.querySelectorAll("input[name='e-look']").forEach(function (c) { c.checked = p.looking.indexOf(c.value) >= 0; });
    setMsg("editpet-err", "");
    var del = $("editpet-delete");
    del.dataset.confirm = "";
    del.textContent = "Delete pet";
    drawEditPhotos();
    openModal("m-editpet");
  }
  function drawEditPhotos(busy) {
    var p = petById(state.editing);
    if (!p) return;
    var items = p.photos.map(function (ph) { return { src: publicUrl(ph.path), id: ph.id, path: ph.path }; });
    renderPhotoGrid($("edit-photos"), items, {
      add: function (files) {
        drawEditPhotos(true);
        var chain = Promise.resolve(), pos = items.length, errs = [];
        files.forEach(function (f) {
          chain = chain.then(function () {
            return shrink(f).then(function (b) { return uploadPhoto(p.id, b, pos++); }).catch(function (e) { errs.push(e); });
          });
        });
        chain.then(loadPets).then(function () {
          setMsg("editpet-err", photoProblem(errs));
          drawEditPhotos();
        });
      },
      remove: function (i) {
        var it = items[i];
        drawEditPhotos(true);
        state.sb.from("pet_photos").delete().eq("id", it.id)
          .then(function (r) { if (r.error) throw r.error; return state.sb.storage.from(BUCKET).remove([it.path]); })
          .then(function (r) {
            if (r && r.error) throw r.error;
            var rest = items.filter(function (x, j) { return j !== i; }).map(function (x) { return x.id; });
            return rest.length ? state.sb.rpc("set_photo_order", { p_pet: p.id, p_ids: rest }) : null;
          })
          .catch(function (err) { setMsg("editpet-err", friendly(err, "We couldn't remove that photo.")); })
          .then(loadPets).then(function () { drawEditPhotos(); });
      },
      cover: function (i) {
        var ids = items.map(function (x) { return x.id; });
        ids.unshift(ids.splice(i, 1)[0]);
        drawEditPhotos(true);
        state.sb.rpc("set_photo_order", { p_pet: p.id, p_ids: ids })
          .then(function (r) { if (r.error) setMsg("editpet-err", friendly(r.error, "We couldn't change the cover.")); })
          .then(loadPets).then(function () { drawEditPhotos(); });
      }
    }, busy);
  }
  editForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var name = clean($("e-name").value, 40);
    var looks = looksOf(editForm, "e-look");
    if (!name) { setMsg("editpet-err", "Add your pet's name."); return; }
    if (!looks.length) { setMsg("editpet-err", "Pick at least one thing your pet is looking for."); return; }
    var sp = clean($("e-species").value, 20);
    var btn = $("editpet-save");
    btn.disabled = true;
    state.sb.from("pets").update({
      name: name, species: SPECIES.indexOf(sp) >= 0 ? sp : "Other",
      breed: clean($("e-breed").value, 40) || null, age: formatAge($("e-age").value) || null,
      tag: clean($("e-tag").value, 30) || null, bio: clean($("e-bio").value, 300) || null,
      looking: looks, area: clean($("e-area").value, 40) || null
    }).eq("id", state.editing).then(function (r) {
      btn.disabled = false;
      if (r.error) { setMsg("editpet-err", friendly(r.error, "We couldn't save those changes.")); return; }
      loadPets().then(function () { toast(name + " is updated."); showMyPets(); });
    });
  });
  $("editpet-delete").addEventListener("click", function () {
    var b = $("editpet-delete");
    var p = petById(state.editing);
    if (!p) return;
    if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Tap again to delete " + p.name; return; }
    b.disabled = true;
    var paths = p.photos.map(function (ph) { return ph.path; });
    state.sb.from("pets").delete().eq("id", p.id)
      .then(function (r) {
        if (r.error) throw r.error;
        return paths.length ? state.sb.storage.from(BUCKET).remove(paths) : null;
      })
      .then(function (r) {
        if (r && r.error) throw r.error;
        if (state.activePet === p.id) { state.activePet = null; store("fmm-active-pet", null); }
        return loadPets();
      })
      .then(function () { toast(p.name + " has been removed."); showMyPets(); })
      .catch(function (err) { setMsg("editpet-err", friendly(err, "We couldn't delete that pet.")); })
      .then(function () { b.disabled = false; });
  });

  /* ═════════ MY PETS ═════════ */
  function showMyPets() {
    if (!uid()) { openAuth("login"); return; }
    var list = $("mypets-list");
    list.textContent = "";
    var mine = myPets();
    if (!mine.length) list.appendChild(el("p", null, "You haven't added a pet yet. It takes about a minute."));
    mine.forEach(function (p, i) {
      var row = el("article", "list-item");
      row.appendChild(photoEl(p, i, 0, "thumb"));
      var info = el("div", "list-info");
      info.appendChild(el("strong", null, p.name));
      info.appendChild(el("span", "meta", [p.breed || p.species, p.photos.length + (p.photos.length === 1 ? " photo" : " photos")].join(" · ")));
      if (p.hidden) info.appendChild(el("span", "warn", "Hidden after reports. Contact us if you think this is a mistake."));
      var acts = el("div", "row-actions");
      acts.appendChild(button("btn btn-white btn-small", "Edit", function () { editPet(p.id); }));
      if (!p.hidden) acts.appendChild(button("btn btn-red btn-small", "Swipe as " + p.name, function () { state.activePet = p.id; store("fmm-active-pet", p.id); startSwipe(); }));
      info.appendChild(acts);
      row.appendChild(info);
      list.appendChild(row);
    });
    $("mypets-add").hidden = mine.length >= 5;
    $("mypets-add").textContent = mine.length ? "Add another pet" : "Add your pet";
    openModal("m-mypets");
  }

  /* ═════════ CARDS & GALLERY ═════════ */
  function photoSrc(p, i) {
    var ph = p.photos && p.photos[i];
    if (!ph) return null;
    return ph.src || publicUrl(ph.path);
  }
  function photoEl(p, colorIndex, photoIndex, cls) {
    var src = photoSrc(p, photoIndex || 0);
    if (src) {
      var im = el("img", cls || null);
      im.src = src;
      im.alt = p.name + (p.breed ? ", " + p.breed : "");
      im.draggable = false;
      return im;
    }
    var ph = el("div", "nophoto" + (cls ? " " + cls : ""), (p.name || "?").charAt(0).toUpperCase());
    ph.style.background = BGS[colorIndex % 4];
    ph.setAttribute("aria-hidden", "true");
    return ph;
  }
  /* photo area with tap-to-flip through photos and dots */
  function gallery(p, colorIndex, cls) {
    var wrap = el("div", "gallery");
    var i = 0;
    var n = (p.photos || []).length;
    var img = photoEl(p, colorIndex, 0, cls);
    wrap.appendChild(img);
    if (n > 1) {
      var dots = el("div", "dots");
      for (var k = 0; k < n; k++) dots.appendChild(el("span", k === 0 ? "on" : ""));
      wrap.appendChild(dots);
      var prev = button("gal-nav gal-prev", "", null);
      var next = button("gal-nav gal-next", "", null);
      prev.setAttribute("aria-label", "Previous photo");
      next.setAttribute("aria-label", "Next photo");
      var show = function (j) {
        i = (j + n) % n;
        img.src = photoSrc(p, i);
        Array.prototype.forEach.call(dots.children, function (d, k2) { d.className = k2 === i ? "on" : ""; });
      };
      prev.addEventListener("click", function (e) { e.stopPropagation(); show(i - 1); });
      next.addEventListener("click", function (e) { e.stopPropagation(); show(i + 1); });
      wrap.appendChild(prev);
      wrap.appendChild(next);
      wrap.flip = function (dir) { show(i + dir); };
    }
    return wrap;
  }
  function cardBody(p, i, opts) {
    var b = el("div", "card-body");
    if (!opts.preview && uid() && p.owner_id === uid()) b.appendChild(el("span", "mine", "Your pet"));
    b.appendChild(el("strong", null, p.name));
    var meta = [p.breed || p.species, formatAge(p.age)].filter(Boolean).join(" · ");
    if (meta) b.appendChild(el("span", "meta", meta));
    if (p.area) b.appendChild(el("span", "meta", p.area));
    var tags = el("div", "tags");
    if (p.tag) tags.appendChild(el("span", "tag " + TAGS[i % 4], p.tag));
    p.looking.forEach(function (l) { tags.appendChild(el("span", "look", l)); });
    b.appendChild(tags);
    if (opts.full && p.bio) b.appendChild(el("p", "bio", p.bio));
    return b;
  }
  function card(p, i, opts) {
    opts = opts || {};
    var a = el("article", "card");
    if (opts.preview) a.appendChild(gallery(p, i));
    else {
      var im = photoEl(p, i, 0);
      if (im.tagName === "IMG") im.loading = "lazy";
      a.appendChild(im);
      if (p.photos.length > 1) a.appendChild(el("span", "count-badge", p.photos.length + " photos"));
    }
    a.appendChild(cardBody(p, i, opts));
    if (!opts.preview) {
      a.tabIndex = 0;
      a.setAttribute("role", "button");
      a.setAttribute("aria-label", "View " + p.name);
      a.classList.add("clickable");
      a.addEventListener("click", function () { openPet(p.id); });
      a.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPet(p.id); } });
    }
    return a;
  }

  /* ═════════ PET LIST ═════════ */
  document.querySelectorAll("[data-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.filter = b.getAttribute("data-filter");
      document.querySelectorAll("[data-filter]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      render();
    });
  });
  function visiblePets() {
    return state.pets.filter(function (p) { return !p.hidden && !state.blocks[p.owner_id]; });
  }
  function render() {
    renderNav();
    grid.textContent = "";
    var all = visiblePets();
    if (!all.length) {
      examples.forEach(function (x) { grid.appendChild(x); });
      $("pet-count").textContent = state.loaded ? "No pets yet. These are examples. Add yours to be the first!" : "Example pets";
      return;
    }
    $("pet-count").textContent = all.length + (all.length === 1 ? " pet" : " pets") + " on Fetch my Match";
    var shown = all.filter(function (p) { return state.filter === "all" || p.looking.indexOf(state.filter) >= 0; });
    if (!shown.length) { grid.appendChild(el("p", "empty", "No pets looking for " + state.filter.toLowerCase() + " yet.")); return; }
    shown.forEach(function (p, i) { grid.appendChild(card(p, i)); });
  }
  function normalize(d) {
    var photos = (d.pet_photos || []).slice().sort(function (a, b) { return a.position - b.position || (a.created_at < b.created_at ? -1 : 1); });
    return {
      id: d.id, owner_id: d.owner_id,
      name: clean(d.name, 40) || "Unnamed pet",
      species: clean(d.species, 20), breed: clean(d.breed, 40), age: clean(d.age, 20),
      tag: clean(d.tag, 30), bio: clean(d.bio, 300), area: clean(d.area, 40),
      looking: Array.isArray(d.looking) ? d.looking.filter(function (l) { return LOOKS.indexOf(l) >= 0; }) : [],
      hidden: !!d.hidden,
      photos: photos.map(function (ph) { return { id: ph.id, path: ph.path }; })
    };
  }
  var loading = null, again = false;
  function loadPets() {
    if (!state.sb) return Promise.resolve();
    if (loading) { again = true; return loading; }
    var timer = setTimeout(function () { notice("We can't reach the pet list right now. It will appear when the connection returns."); }, 10000);
    loading = state.sb.from("pets")
      .select("id, owner_id, name, species, breed, age, tag, bio, looking, area, hidden, created_at, pet_photos(id, path, position, created_at)")
      .order("created_at", { ascending: false })
      .limit(500)
      .then(function (r) {
        clearTimeout(timer);
        if (r.error) { notice("We couldn't load the pets. Reload the page to try again."); return; }
        notice("");
        state.loaded = true;
        state.pets = (r.data || []).map(normalize);
        render();
      })
      .then(function () { loading = null; if (again) { again = false; return loadPets(); } });
    return loading;
  }

  /* ═════════ ONE PET (full view) ═════════ */
  function openPet(id) {
    var p = petById(id);
    if (!p) return;
    $("pet-title").textContent = p.name;
    var view = $("pet-view");
    view.textContent = "";
    var c = el("article", "swipe-card static");
    c.appendChild(gallery(p, 0, "swipe-photo"));
    c.appendChild(cardBody(p, 0, { full: true }));
    view.appendChild(c);
    var acts = $("pet-actions");
    acts.textContent = "";
    if (p.owner_id === uid()) {
      acts.appendChild(button("btn btn-red", "Edit " + p.name, function () { editPet(p.id); }));
    } else {
      acts.appendChild(button("btn btn-red", "Like " + p.name, function () {
        likeFromOutside(p).then(function (sent) { if (sent) toast("You liked " + p.name + "."); });
      }));
      acts.appendChild(button("btn btn-white", "Report or block", function () { openReport(p); }));
    }
    openModal("m-pet");
  }

  /* ═════════ SWIPING (open to everyone) ═════════ */
  function pickActive() {
    var mine = myPets().filter(function (p) { return !p.hidden; });
    if (!mine.length) { state.activePet = null; return null; }
    if (!mine.some(function (p) { return p.id === state.activePet; })) {
      var saved = recall("fmm-active-pet");
      state.activePet = mine.some(function (p) { return p.id === saved; }) ? saved : mine[0].id;
    }
    return petById(state.activePet);
  }
  function startSwipe() {
    if (!needDb()) return;
    openModal("m-swipe");
    setMsg("swipe-err", "");
    var me = uid() ? pickActive() : null;
    var mine = myPets().filter(function (p) { return !p.hidden; });
    var sel = $("swipe-as");
    sel.textContent = "";
    mine.forEach(function (p) { var o = el("option", null, p.name); o.value = p.id; sel.appendChild(o); });
    if (me) sel.value = me.id;
    $("swipe-as-wrap").hidden = mine.length < 2;
    $("deck").textContent = "";
    $("deck").appendChild(el("p", "hint", "Finding pets…"));
    (me ? loadSwiped() : Promise.resolve()).then(buildDeck);
  }
  $("swipe-as").addEventListener("change", function () {
    state.activePet = this.value;
    store("fmm-active-pet", this.value);
    loadSwiped().then(buildDeck);
  });
  function loadSwiped() {
    state.swiped = {};
    if (!state.activePet) return Promise.resolve();
    return state.sb.from("swipes").select("to_pet").eq("from_pet", state.activePet).then(function (r) {
      (r.data || []).forEach(function (s) { state.swiped[s.to_pet] = true; });
    });
  }
  function buildDeck() {
    var me = state.activePet ? petById(state.activePet) : null;
    var others = visiblePets().filter(function (p) { return p.owner_id !== uid(); });
    if (me) {
      var area = (me.area || "").toLowerCase();
      state.deck = others.filter(function (p) {
        return !state.swiped[p.id] && p.looking.some(function (l) { return me.looking.indexOf(l) >= 0; });
      }).sort(function (a, b) {
        return (area && a.area.toLowerCase() === area ? 0 : 1) - (area && b.area.toLowerCase() === area ? 0 : 1);
      });
      $("swipe-sub").textContent = "Showing pets looking for " + me.looking.join(" or ").toLowerCase() + ", like " + me.name + ".";
    } else {
      state.deck = others.filter(function (p) { return !state.guestSeen[p.id]; });
      $("swipe-sub").textContent = uid()
        ? "Add your pet to start liking. Until then, have a look around."
        : "You're browsing as a guest. Like a pet and we'll save it while you create your account.";
    }
    showTop();
  }
  function deckMessage(title, text, action) {
    var deck = $("deck");
    deck.textContent = "";
    var box = el("div", "deck-empty");
    box.appendChild(el("strong", null, title));
    box.appendChild(el("p", null, text));
    if (action) box.appendChild(button("btn btn-red", action.label, action.fn));
    deck.appendChild(box);
    $("swipe-actions").hidden = true;
  }
  function showTop() {
    var deck = $("deck");
    deck.textContent = "";
    if (!state.deck.length) {
      if (!visiblePets().filter(function (p) { return p.owner_id !== uid(); }).length) {
        deckMessage("No pets to swipe yet", "Fetch my Match is brand new. Add your pet and be one of the first!", uid() ? { label: "Add your pet", fn: startAddPet } : { label: "Create an account", fn: function () { state.afterAuth = "addpet"; openAuth("signup"); } });
      } else if (state.activePet) {
        deckMessage("You've seen everyone for now", "New pets show up here as they join. Check your matches, or come back later.", { label: "My matches", fn: showMatches });
      } else {
        deckMessage("That's everyone for now", "Create your pet's profile so other owners can like you back.", { label: uid() ? "Add your pet" : "Create an account", fn: function () { state.afterAuth = "addpet"; startAddPet(); } });
      }
      return;
    }
    $("swipe-actions").hidden = false;
    if (state.deck[1]) {
      var under = el("article", "swipe-card under");
      under.appendChild(photoEl(state.deck[1], 1, 0, "swipe-photo"));
      under.setAttribute("aria-hidden", "true");
      deck.appendChild(under);
    }
    var p = state.deck[0];
    var c = el("article", "swipe-card");
    var gal = gallery(p, 0, "swipe-photo");
    c.appendChild(gal);
    c.appendChild(el("span", "stamp stamp-like", "Like"));
    c.appendChild(el("span", "stamp stamp-pass", "Pass"));
    var body = cardBody(p, 0, { full: true });
    if (uid()) body.appendChild(button("linkish small", "Report or block", function () { openReport(p); }));
    c.appendChild(body);
    deck.appendChild(c);
    drag(c, gal);
  }
  function drag(c, gal) {
    var startX = 0, startY = 0, dx = 0, down = false, onPhoto = false;
    c.addEventListener("pointerdown", function (e) {
      if (e.target.closest("button")) return;
      down = true; startX = e.clientX; startY = e.clientY; dx = 0;
      onPhoto = !!e.target.closest(".gallery");
      c.setPointerCapture(e.pointerId);
      c.classList.add("dragging");
    });
    c.addEventListener("pointermove", function (e) {
      if (!down) return;
      dx = e.clientX - startX;
      c.style.transform = "translateX(" + dx + "px) rotate(" + (dx / 18) + "deg)";
      c.classList.toggle("show-like", dx > 40);
      c.classList.toggle("show-pass", dx < -40);
    });
    function up(e) {
      if (!down) return;
      down = false;
      c.classList.remove("dragging");
      var tap = Math.abs(dx) < 6 && Math.abs((e.clientY || startY) - startY) < 6;
      if (dx > 110) decide(true);
      else if (dx < -110) decide(false);
      else {
        c.style.transform = "";
        c.classList.remove("show-like", "show-pass");
        if (tap && onPhoto && gal.flip) {
          var r = gal.getBoundingClientRect();
          gal.flip(e.clientX < r.left + r.width / 2 ? -1 : 1);
        }
      }
    }
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
  }
  $("btn-like").addEventListener("click", function () { decide(true); });
  $("btn-pass").addEventListener("click", function () { decide(false); });

  var deciding = false;
  function fly(liked) {
    var c = $("deck").querySelector(".swipe-card:not(.under)");
    if (!c) return;
    c.classList.add(liked ? "show-like" : "show-pass", "fly");
    c.style.transform = "translateX(" + (liked ? 600 : -600) + "px) rotate(" + (liked ? 24 : -24) + "deg)";
  }
  function decide(liked) {
    if (deciding || !state.deck.length || !isOpen("m-swipe")) return;
    var p = state.deck[0];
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
    state.sb.rpc("swipe", { p_from: state.activePet, p_to: p.id, p_liked: liked }).then(function (r) {
      deciding = false;
      if (r.error) {
        setMsg("swipe-err", friendly(r.error, "That didn't save. Check your connection and try again."));
        if (/not available/i.test(r.error.message || "")) state.deck.shift();
        showTop();
        return;
      }
      state.swiped[p.id] = true;
      state.deck.shift();
      if (r.data === true) celebrate(p);
      else setTimeout(showTop, 180);
    });
  }

  /* likes saved before having an account or a pet */
  function savePending(p) {
    if (state.pending.indexOf(p.id) < 0) state.pending.push(p.id);
    store("fmm-pending", JSON.stringify(state.pending.slice(-50)));
    if (state.prompted) { toast("Saved! We'll send your like to " + p.name + " once your pet is set up."); return; }
    state.prompted = true;
    if (!uid()) {
      ask(p.name + " caught your eye!", "Create a free account and add your pet, and we'll send your like to " + p.name + ". We've saved it for you.", [
        { label: "Create account", fn: function () { state.afterAuth = "addpet"; openAuth("signup"); } },
        { label: "Keep browsing", fn: function () { openModal("m-swipe"); showTop(); } }
      ]);
    } else {
      ask("Add your pet to like " + p.name, "You like as your pet, so add them first. We've saved your like and will send it as soon as they're live.", [
        { label: "Add my pet", fn: startAddPet },
        { label: "Keep browsing", fn: function () { openModal("m-swipe"); showTop(); } }
      ]);
    }
  }
  function likeFromOutside(p) {
    if (!state.sb) return Promise.resolve(false);
    if (!uid() || !pickActive()) { savePending(p); return Promise.resolve(false); }
    return state.sb.rpc("swipe", { p_from: state.activePet, p_to: p.id, p_liked: true }).then(function (r) {
      if (r.error) { toast(friendly(r.error, "That like didn't save. Try again.")); return false; }
      state.swiped[p.id] = true;
      if (r.data === true) { celebrate(p); return false; }
      return true;
    });
  }
  function sendPendingLikes() {
    var ids = state.pending.slice();
    if (!ids.length || !state.activePet) return Promise.resolve();
    state.pending = [];
    store("fmm-pending", null);
    var matched = [];
    var chain = Promise.resolve();
    ids.forEach(function (id) {
      var p = petById(id);
      if (!p || p.owner_id === uid()) return;
      chain = chain.then(function () {
        return state.sb.rpc("swipe", { p_from: state.activePet, p_to: id, p_liked: true })
          .then(function (r) { if (!r.error && r.data === true) matched.push(p); });
      });
    });
    return chain.then(function () {
      if (matched.length) celebrate(matched[0]);
      else toast("Sent " + ids.length + " saved like" + (ids.length > 1 ? "s" : "") + ". We'll tell you when it's a match.");
    });
  }

  /* ═════════ MATCHES & CHAT ═════════ */
  state.convos = [];
  state.chat = null;          // { id, row, msgs: [], seen: {}, channel }
  state.inbox = null;         // realtime channel for unread badges

  function contactBlock(email, owner, petName) {
    var box = el("div", "contact-row");
    if (!email) { box.appendChild(el("span", "hint", petName + "'s owner can't be reached right now.")); return box; }
    if (owner) box.appendChild(el("span", "owner", owner + " ·"));
    var addr = el("span", "email", email);
    box.appendChild(addr);
    var copy = button("btn btn-white btn-small", "Copy email", function () {
      var done = function () { copy.textContent = "Copied"; setTimeout(function () { copy.textContent = "Copy email"; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(email).then(done, function () { selectText(addr); });
      else selectText(addr);
    });
    box.appendChild(copy);
    return box;
  }
  function selectText(node) {
    var r = document.createRange(); r.selectNodeContents(node);
    var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  function convoPet(row) {
    return { name: row.their_pet_name, breed: row.their_breed, photos: row.their_photo_path ? [{ path: row.their_photo_path }] : [] };
  }
  function shortTime(iso) {
    if (!iso) return "";
    var d = new Date(iso), now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "short" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  /* conversation list + unread badge */
  var convoLoading = null;
  function loadConversations() {
    if (!uid() || !state.sb) { state.convos = []; renderBadge(); return Promise.resolve([]); }
    if (convoLoading) return convoLoading;
    convoLoading = state.sb.rpc("my_conversations").then(function (r) {
      convoLoading = null;
      if (r.error) return state.convos;
      state.convos = r.data || [];
      renderBadge();
      if (isOpen("m-matches")) drawConversations();
      return state.convos;
    });
    return convoLoading;
  }
  function renderBadge() {
    var n = state.convos.reduce(function (sum, c) { return sum + (c.unread || 0); }, 0);
    var b = $("nav-unread");
    b.textContent = n > 99 ? "99+" : String(n);
    b.hidden = !n;
    b.setAttribute("aria-label", n + " unread");
  }
  function showMatches() {
    if (!uid()) { state.afterAuth = "swipe"; openAuth("login", "Log in to see your messages."); return; }
    closeChat();
    openModal("m-matches");
    var list = $("matches-list");
    if (!state.convos.length) { list.textContent = ""; list.appendChild(el("p", "hint", "Loading your messages…")); }
    loadConversations().then(drawConversations);
  }
  function drawConversations() {
    var list = $("matches-list");
    list.textContent = "";
    if (!myPets().length) {
      list.appendChild(el("p", null, "Add your pet and start swiping. When two pets like each other, you can chat here."));
      list.appendChild(button("btn btn-red", "Add your pet", startAddPet));
      return;
    }
    if (!state.convos.length) {
      list.appendChild(el("p", null, "No matches yet. Keep swiping! When a pet you liked likes yours back, you can chat here."));
      list.appendChild(button("btn btn-red", "Start swiping", startSwipe));
      return;
    }
    state.convos.forEach(function (c, i) {
      var item = button("list-item convo" + (c.unread ? " unread" : ""), null, function () { openChat(c.match_id); });
      item.appendChild(photoEl(convoPet(c), i, 0, "thumb"));
      var info = el("div", "list-info");
      var top = el("div", "convo-top");
      top.appendChild(el("strong", null, clean(c.their_pet_name, 40)));
      top.appendChild(el("span", "convo-time", shortTime(c.last_at || c.matched_at)));
      info.appendChild(top);
      info.appendChild(el("span", "meta", "Matched with " + clean(c.my_pet_name, 40) + (c.their_owner_name ? " · " + clean(c.their_owner_name, 40) : "")));
      var preview = c.last_body ? (c.last_mine ? "You: " : "") + c.last_body : "New match! Say hi.";
      info.appendChild(el("span", "preview-line", preview));
      item.appendChild(info);
      if (c.unread) { var bd = el("span", "badge", String(c.unread)); bd.setAttribute("aria-label", c.unread + " unread"); item.appendChild(bd); }
      list.appendChild(item);
    });
  }

  /* one conversation */
  function openChat(matchId) {
    var row = state.convos.filter(function (c) { return c.match_id === matchId; })[0];
    if (!row) { loadConversations().then(function () { if (state.convos.some(function (c) { return c.match_id === matchId; })) openChat(matchId); else { toast("That conversation has closed."); showMatches(); } }); return; }
    closeChat();
    state.chat = { id: matchId, row: row, msgs: [], seen: {}, channel: null };
    var ph = $("chat-photo");
    ph.textContent = "";
    ph.appendChild(photoEl(convoPet(row), 0, 0, "thumb"));
    $("chat-title").textContent = clean(row.their_pet_name, 40);
    $("chat-sub").textContent = [clean(row.their_owner_name, 40), "matched with " + clean(row.my_pet_name, 40)].filter(Boolean).join(" · ");
    var contact = $("chat-contact");
    contact.textContent = "";
    contact.appendChild(contactBlock(clean(row.their_email, 120), clean(row.their_owner_name, 40), clean(row.their_pet_name, 40)));
    $("chat-menu").hidden = true;
    $("chat-options").setAttribute("aria-expanded", "false");
    var un = $("chat-unmatch");
    un.dataset.confirm = "";
    un.textContent = "Unmatch";
    setMsg("chat-err", "");
    $("chat-input").value = "";
    $("chat-input").disabled = false;
    $("chat-send").disabled = false;
    var log = $("chat-log");
    log.textContent = "";
    log.appendChild(el("p", "chat-empty", "Loading…"));
    openModal("m-chat");
    setTimeout(function () { $("chat-input").focus(); }, 50);

    var id = matchId;
    state.sb.from("messages").select("id, sender_id, body, created_at")
      .eq("match_id", id).order("id", { ascending: false }).limit(200)
      .then(function (r) {
        if (!state.chat || state.chat.id !== id) return;
        if (r.error) { log.textContent = ""; log.appendChild(el("p", "chat-empty", "We couldn't load this chat. Close it and try again.")); return; }
        (r.data || []).reverse().forEach(addMsg);
        drawChat();
        markRead();
      });
    state.chat.channel = state.sb.channel("chat-" + id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "match_id=eq." + id }, function (payload) {
        if (!state.chat || state.chat.id !== id) return;
        if (addMsg(payload.new)) { drawChat(); markRead(); }
      })
      .subscribe();
  }
  function closeChat() {
    if (state.chat && state.chat.channel) state.sb.removeChannel(state.chat.channel);
    state.chat = null;
  }
  function addMsg(m) {
    if (!m || !state.chat || state.chat.seen[m.id]) return false;
    state.chat.seen[m.id] = true;
    state.chat.msgs.push({ id: m.id, sender_id: m.sender_id, body: String(m.body || ""), created_at: m.created_at });
    state.chat.msgs.sort(function (a, b) { return a.id - b.id; });
    return true;
  }
  function drawChat() {
    var log = $("chat-log");
    var nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    log.textContent = "";
    var msgs = state.chat.msgs;
    if (!msgs.length) {
      log.appendChild(el("p", "chat-empty", "You matched! Say hi to " + clean(state.chat.row.their_pet_name, 40) + "'s owner and plan a meetup somewhere public."));
      return;
    }
    var lastDay = "";
    msgs.forEach(function (m) {
      var d = new Date(m.created_at);
      var day = d.toDateString();
      if (day !== lastDay) {
        lastDay = day;
        log.appendChild(el("div", "day", day === new Date().toDateString() ? "Today" : d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })));
      }
      var b = el("div", "bubble " + (m.sender_id === uid() ? "mine" : "theirs"));
      b.appendChild(document.createTextNode(m.body));
      var tm = el("time", null, d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      tm.dateTime = m.created_at;
      b.appendChild(tm);
      log.appendChild(b);
    });
    if (nearBottom || msgs.length < 15 || msgs[msgs.length - 1].sender_id === uid()) log.scrollTop = log.scrollHeight;
  }
  var readTimer = null;
  function markRead() {
    if (!state.chat || !state.chat.msgs.length || document.hidden) return;
    var id = state.chat.id, last = state.chat.msgs[state.chat.msgs.length - 1].id;
    clearTimeout(readTimer);
    readTimer = setTimeout(function () {
      state.sb.rpc("mark_read", { p_match: id, p_last: last }).then(function () {
        state.convos.forEach(function (c) { if (c.match_id === id) c.unread = 0; });
        renderBadge();
      });
    }, 300);
  }
  function chatClosed() {
    setMsg("chat-err", "This conversation has closed. The other owner may have unmatched.");
    $("chat-input").disabled = true;
    $("chat-send").disabled = true;
    loadConversations();
  }
  $("chat-form").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!state.chat) return;
    var input = $("chat-input");
    var body = input.value.replace(/\s+$/, "").slice(0, 2000);
    if (!body.trim()) return;
    var btn = $("chat-send");
    btn.disabled = true;
    btn.textContent = "Sending…";
    setMsg("chat-err", "");
    var id = state.chat.id;
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);
    var q = state.sb.from("messages").insert({ match_id: id, body: body }).select("id, sender_id, body, created_at");
    if (ctrl) q = q.abortSignal(ctrl.signal);
    q.single()
      .then(null, function (err) { return { error: err || { message: "network" } }; })
      .then(function (r) {
        clearTimeout(timer);
        btn.disabled = false;
        btn.textContent = "Send";
        if (r.error && ctrl && ctrl.signal.aborted) r.error = { message: "Failed to fetch" };
        if (!state.chat || state.chat.id !== id) return;
        if (r.error) {
          if (/too fast/i.test(r.error.message || "")) setMsg("chat-err", "You're sending messages too fast. Wait a moment.");
          else if (/row-level security|violates|closed/i.test(r.error.message || "")) chatClosed();
          else setMsg("chat-err", friendly(r.error, "That message didn't send. Try again."));
          return;
        }
        input.value = "";
        autoGrow();
        if (addMsg(r.data)) drawChat();
        markRead();
        input.focus();
      });
  });
  function autoGrow() {
    var t = $("chat-input");
    t.style.height = "auto";
    t.style.height = Math.min(140, t.scrollHeight) + "px";
  }
  $("chat-input").addEventListener("input", autoGrow);
  $("chat-input").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("chat-form").requestSubmit(); }
  });
  $("chat-options").addEventListener("click", function () {
    var m = $("chat-menu");
    m.hidden = !m.hidden;
    this.setAttribute("aria-expanded", String(!m.hidden));
  });
  $("chat-unmatch").addEventListener("click", function () {
    var b = this, c = state.chat;
    if (!c) return;
    if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Tap again to unmatch. The chat closes for both of you."; return; }
    state.sb.rpc("unmatch", { p_mine: c.row.my_pet_id, p_theirs: c.row.their_pet_id }).then(function (r) {
      if (r.error) { setMsg("chat-err", friendly(r.error, "We couldn't unmatch. Try again.")); return; }
      toast("Unmatched. The chat is closed.");
      closeChat();
      state.convos = state.convos.filter(function (x) { return x.match_id !== c.id; });
      showMatches();
    });
  });
  $("chat-report").addEventListener("click", function () {
    if (!state.chat) return;
    $("chatreport-form").reset();
    setMsg("chatreport-err", "");
    state.reportingChat = state.chat.id;
    openModal("m-chatreport");
  });
  $("chatreport-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var id = state.reportingChat;
    if (!id) return;
    var reason = (document.querySelector("#chatreport-form input[name=creason]:checked") || {}).value || "Other";
    var block = $("chatreport-block").checked;
    state.sb.rpc("report_chat", { p_match: id, p_reason: reason, p_details: clean($("chatreport-details").value, 500) || null, p_block: block })
      .then(function (r) {
        if (r.error) { setMsg("chatreport-err", friendly(r.error, "We couldn't send that report. Try again.")); return; }
        closeChat();
        return Promise.all([loadBlocks(), loadConversations()]).then(function () {
          render();
          if (block) { closeModals(); toast("Thanks. We've received your report, and the chat is closed."); }
          else { toast("Thanks. We've received your report."); openChat(id); }
        });
      });
  });

  /* live unread badges: any new message I'm allowed to see */
  function subscribeInbox() {
    if (state.inbox || !uid()) return;
    var t = null;
    state.inbox = state.sb.channel("inbox-" + uid())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, function (payload) {
        var m = payload.new || {};
        if (m.sender_id === uid()) return;
        if (state.chat && state.chat.id === m.match_id && isOpen("m-chat")) return;
        clearTimeout(t);
        t = setTimeout(function () {
          loadConversations().then(function () {
            var c = state.convos.filter(function (x) { return x.match_id === m.match_id; })[0];
            if (c && !isOpen("m-matches")) toast("New message from " + clean(c.their_owner_name || c.their_pet_name, 40) + ".");
          });
        }, 300);
      })
      .subscribe();
  }
  function unsubscribeInbox() {
    if (state.inbox) state.sb.removeChannel(state.inbox);
    state.inbox = null;
    closeChat();
    state.convos = [];
    renderBadge();
  }
  window.addEventListener("focus", function () { if (uid()) { loadConversations(); markRead(); } });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && uid()) { loadConversations(); markRead(); } });

  /* the "It's a match!" moment */
  function celebrate(p) {
    var me = petById(state.activePet);
    var photos = $("match-photos");
    photos.textContent = "";
    if (me) photos.appendChild(photoEl(me, 0, 0, "match-photo"));
    photos.appendChild(photoEl(p, 1, 0, "match-photo"));
    $("match-text").textContent = (me ? me.name : "Your pet") + " and " + p.name + " both said yes. Say hi and plan a meetup somewhere public.";
    $("match-contact").textContent = "";
    state.matchPet = p.id;
    openModal("m-match");
    loadConversations();
  }
  $("match-chat").addEventListener("click", function () {
    var pid = state.matchPet;
    loadConversations().then(function () {
      var c = state.convos.filter(function (x) { return x.their_pet_id === pid && x.my_pet_id === state.activePet; })[0]
           || state.convos.filter(function (x) { return x.their_pet_id === pid; })[0];
      if (c) openChat(c.match_id); else showMatches();
    });
  });
  $("match-continue").addEventListener("click", function () { openModal("m-swipe"); showTop(); });

  /* ═════════ REPORT & BLOCK ═════════ */
  function openReport(p) {
    if (!uid()) { openAuth("login", "Log in to report or block a pet."); return; }
    state.reporting = p;
    $("report-title").textContent = "Report " + p.name;
    $("report-form").reset();
    setMsg("report-err", "");
    openModal("m-report");
  }
  $("report-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var p = state.reporting;
    if (!p) return;
    var reason = (document.querySelector("#report-form input[name=reason]:checked") || {}).value || "Other";
    var block = $("report-block").checked;
    state.sb.from("reports").insert({ pet_id: p.id, reason: reason, details: clean($("report-details").value, 500) || null })
      .then(function (r) {
        if (r.error && !/duplicate|unique/i.test(r.error.message || "")) throw r.error;
        return block ? state.sb.rpc("block_pet_owner", { p_pet: p.id }) : null;
      })
      .then(function (r) {
        if (r && r.error) throw r.error;
        return block ? loadBlocks() : null;
      })
      .then(function () {
        state.deck = state.deck.filter(function (x) { return x.id !== p.id && !state.blocks[x.owner_id]; });
        render();
        closeModals();
        toast(block ? "Thanks. We've received your report and you won't see this owner's pets again." : "Thanks. We've received your report.");
      })
      .catch(function (err) { setMsg("report-err", friendly(err, "We couldn't send that report. Try again.")); });
  });

  /* ═════════ START ═════════ */
  try { state.pending = JSON.parse(recall("fmm-pending") || "[]").filter(function (x) { return typeof x === "string"; }); } catch (e) { state.pending = []; }
  render();
  goStep(1);
  if (!state.sb) {
    $("pet-count").textContent = "Example pets";
    return;
  }
  var fromEmailLink = /type=(signup|recovery|magiclink|invite)/.test(location.hash) || /[?&]code=/.test(location.search);
  state.sb.auth.onAuthStateChange(function (event, session) {
    var was = uid();
    state.user = session ? session.user : null;
    if (event === "PASSWORD_RECOVERY") { setTimeout(function () { openModal("m-newpw"); }, 0); return; }
    if (event === "SIGNED_OUT") {
      state.profile = null; state.blocks = {}; state.activePet = null; state.swiped = {}; state.welcomed = false;
      unsubscribeInbox();
      render();
      return;
    }
    if (event === "SIGNED_IN" && !was && state.user) {
      // defer: never call Supabase inside this callback directly
      setTimeout(function () { onSignedIn(true); }, 0);
    }
  });
  state.sb.auth.getSession().then(function (r) {
    var s = r.data && r.data.session;
    if (s && !state.user) state.user = s.user;
    if (state.user) return onSignedIn(fromEmailLink);
    return loadPets();
  }).then(function () {
    if (fromEmailLink) history.replaceState(null, "", location.pathname);
  });
  var debounce = null;
  state.sb.channel("pets-feed")
    .on("postgres_changes", { event: "*", schema: "public", table: "pets" }, function () {
      clearTimeout(debounce);
      debounce = setTimeout(loadPets, 400);
    })
    .subscribe();
})();
