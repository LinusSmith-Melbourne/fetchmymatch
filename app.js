/* Fetch my Match — front end.
   Supabase holds: pets (public), contacts (private emails), swipes, matches,
   and the pet-photos bucket. Visitors get a silent anonymous account the first
   time they add a pet; it is remembered in their browser. */
(function () {
  "use strict";

  var BUCKET = "pet-photos";
  var LOOKS = ["Playmates", "Lovers", "Walk buddies"];
  var SPECIES = ["Dog", "Cat", "Rabbit", "Bird", "Other"];
  var TAG_CLASSES = ["c1", "c2", "c3", "c4"];
  var BG_COLORS = ["var(--t1)", "var(--t2)", "var(--t3)", "var(--t4)"];
  var NOT_READY = "Sign-ups open soon. The site isn't connected to its database yet.";

  var $ = function (id) { return document.getElementById(id); };
  var grid = $("pet-grid");
  var examples = Array.prototype.slice.call(grid.children);

  var state = {
    sb: null, uid: null, pets: [], loaded: false, filter: "all",
    photo: null, photoUrl: null, step: 1, justAdded: null,
    activePet: null, swiped: {}, deck: [], swiping: false
  };

  /* ───────── Supabase client ───────── */
  var cfg = window.FETCH_CONFIG || {};
  var configured = typeof cfg.supabaseUrl === "string" && /^https:\/\//.test(cfg.supabaseUrl) &&
    typeof cfg.supabaseAnonKey === "string" && cfg.supabaseAnonKey.indexOf("YOUR_") !== 0;
  if (configured && window.supabase && window.supabase.createClient) {
    state.sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true }
    });
  }

  /* ───────── helpers ───────── */
  function clean(v, max) { return String(v == null ? "" : v).trim().slice(0, max); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function notice(msg) { var n = $("pets-notice"); n.textContent = msg || ""; n.hidden = !msg; }
  function setErr(id, msg) { var e = $(id); e.textContent = msg || ""; e.hidden = !msg; }
  function photoUrl(path) {
    if (!state.sb || typeof path !== "string" || !path) return null;
    var url = state.sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    return /^https:\/\//.test(url) ? url : null;
  }
  function myPets() { return state.uid ? state.pets.filter(function (p) { return p.owner_id === state.uid; }) : []; }
  function store(key, val) { try { if (val == null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) {} }
  function recall(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function friendly(err, fallback) {
    var msg = (err && err.message) || "";
    if (/up to 5 pets/i.test(msg)) return "Each account can list up to 5 pets. Remove one to add another.";
    if (/anonymous/i.test(msg)) return "Sign-ups are switched off right now. Please try again later.";
    if (/rate limit|too many/i.test(msg)) return "Too much at once. Wait a minute and try again.";
    if (/size|payload/i.test(msg)) return "That photo is too big. Pick a smaller one.";
    if (/not available/i.test(msg)) return "That pet has left Fetch my Match.";
    return fallback;
  }

  /* ───────── modals: one at a time ───────── */
  var lastFocus = null;
  function openModal(id) {
    document.querySelectorAll(".modal").forEach(function (m) { m.hidden = m.id !== id; });
    if (!lastFocus) lastFocus = document.activeElement;
    document.body.classList.add("locked");
    var m = $(id);
    var f = m.querySelector("input:not([type=hidden]):not([type=file]), select, button:not(.close)");
    if (f) f.focus();
  }
  function closeModals() {
    document.querySelectorAll(".modal").forEach(function (m) { m.hidden = true; });
    document.body.classList.remove("locked");
    state.swiping = false;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    lastFocus = null;
  }
  function anyOpen() { return Array.prototype.some.call(document.querySelectorAll(".modal"), function (m) { return !m.hidden; }); }
  document.querySelectorAll(".modal").forEach(function (m) {
    m.addEventListener("click", function (e) { if (e.target === m) closeModals(); });
  });
  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-open],[data-swipe],[data-matches],[data-close]");
    if (!t) return;
    if (t.hasAttribute("data-close")) { if (t.getAttribute("href") !== "#pets") e.preventDefault(); closeModals(); return; }
    e.preventDefault();
    if (t.hasAttribute("data-open")) startSignup();
    else if (t.hasAttribute("data-swipe")) startSwipe();
    else if (t.hasAttribute("data-matches")) showMatches();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && anyOpen()) { closeModals(); return; }
    if (state.swiping && !$("swipe").hidden && document.activeElement.tagName !== "SELECT") {
      if (e.key === "ArrowLeft") { e.preventDefault(); decide(false); }
      if (e.key === "ArrowRight") { e.preventDefault(); decide(true); }
    }
  });

  /* ═════════ SIGN-UP: four steps ═════════ */
  var STEPS = {
    1: "Who's your pet?",
    2: "Show them off",
    3: "What are they looking for?",
    4: "Check their card",
    5: "You're in!"
  };
  var form = $("signup-form");

  function startSignup() {
    if (state.step === 5) resetSignup();
    openModal("signup");
    if (!state.sb) setErr("signup-err", NOT_READY);
  }
  function resetSignup() {
    form.reset();
    state.photo = null;
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
    state.photoUrl = null;
    $("photo-preview").hidden = true;
    $("dropzone-text").hidden = false;
    $("dropzone").classList.remove("has-photo");
    goStep(1);
  }
  function goStep(n) {
    state.step = n;
    form.querySelectorAll(".step").forEach(function (s) { s.hidden = +s.getAttribute("data-step") !== n; });
    $("signup-heading").textContent = n === 5 && state.justAdded ? state.justAdded + " is live!" : STEPS[n];
    $("step-label").textContent = n <= 4 ? "Step " + n + " of 4" : "Done";
    $("progress").querySelectorAll("li").forEach(function (li, i) { li.className = i < n ? "on" : ""; });
    $("step-nav").hidden = n === 5;
    $("step-back").hidden = n === 1;
    var next = $("step-next");
    next.disabled = false;
    next.textContent = n === 4 ? "Publish my pet" : (n === 2 && !state.photo ? "Skip for now" : "Next");
    if (n === 4) renderPreview();
    setErr("signup-err", "");
    var first = form.querySelector('.step[data-step="' + n + '"] input:not([type=file]), .step[data-step="' + n + '"] button');
    if (first && !$("signup").hidden) first.focus();
  }
  $("step-back").addEventListener("click", function () { goStep(Math.max(1, state.step - 1)); });

  function looks() {
    return Array.prototype.slice.call(form.querySelectorAll("input[name=look]:checked")).map(function (i) { return i.value; });
  }
  function draftPet() {
    var species = clean($("pet-species").value, 20);
    return {
      id: "preview", owner_id: state.uid,
      name: clean($("pet-name").value, 40) || "Your pet",
      species: SPECIES.indexOf(species) >= 0 ? species : "Other",
      breed: clean($("pet-breed").value, 40), age: clean($("pet-age").value, 20),
      tag: clean($("pet-tag").value, 30), looking: looks(),
      area: clean($("pet-area").value, 40), previewSrc: state.photoUrl
    };
  }
  function renderPreview() {
    var box = $("card-preview");
    box.textContent = "";
    box.appendChild(card(draftPet(), 0, { preview: true }));
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    setErr("signup-err", "");
    if (state.step === 1) {
      if (!clean($("pet-name").value, 40)) { setErr("signup-err", "Add your pet's name."); $("pet-name").focus(); return; }
      goStep(2);
    } else if (state.step === 2) {
      goStep(3);
    } else if (state.step === 3) {
      if (!looks().length) { setErr("signup-err", "Pick at least one thing your pet is looking for."); return; }
      goStep(4);
    } else if (state.step === 4) {
      publish();
    }
  });

  /* photo: shrink in the browser before upload */
  function takePhoto(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { setErr("signup-err", "That file isn't an image. Pick a JPG or PNG."); return; }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var s = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
      var c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * s);
      c.height = Math.round(img.naturalHeight * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(function (blob) {
        if (!blob) { setErr("signup-err", "We couldn't read that photo. Try a different file."); return; }
        if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
        state.photo = blob;
        state.photoUrl = URL.createObjectURL(blob);
        var p = $("photo-preview");
        p.src = state.photoUrl;
        p.alt = "Photo you chose";
        p.hidden = false;
        $("dropzone-text").hidden = true;
        $("dropzone").classList.add("has-photo");
        if (state.step === 2) $("step-next").textContent = "Next";
        setErr("signup-err", "");
      }, "image/jpeg", 0.82);
    };
    img.onerror = function () { URL.revokeObjectURL(url); setErr("signup-err", "We couldn't read that photo. Try a different file."); };
    img.src = url;
  }
  $("pet-photo").addEventListener("change", function () { takePhoto(this.files && this.files[0]); });
  var dz = $("dropzone");
  ["dragenter", "dragover"].forEach(function (t) { dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (t) { dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.remove("over"); }); });
  dz.addEventListener("drop", function (e) { takePhoto(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); });

  function ensureUser() {
    return state.sb.auth.getSession().then(function (r) {
      var session = r.data && r.data.session;
      if (session) return session.user.id;
      return state.sb.auth.signInAnonymously().then(function (res) {
        if (res.error) throw res.error;
        return res.data.user.id;
      });
    }).then(function (id) { state.uid = id; return id; });
  }

  function publish() {
    var email = clean($("owner-email").value, 120);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setErr("signup-err", "Add a valid email so matches can reach you."); $("owner-email").focus(); return; }
    if (!state.sb) { setErr("signup-err", NOT_READY); return; }
    var pet = draftPet();
    var btn = $("step-next");
    btn.disabled = true;
    btn.textContent = "Publishing…";
    var photoPath = null;

    ensureUser()
      .then(function (uid) {
        if (!state.photo) return null;
        var path = uid + "/" + (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now())) + ".jpg";
        return state.sb.storage.from(BUCKET).upload(path, state.photo, { contentType: "image/jpeg", upsert: false })
          .then(function (r) { if (r.error) throw r.error; photoPath = path; });
      })
      .then(function () {
        return state.sb.from("pets").insert({
          owner_id: state.uid, name: pet.name, species: pet.species,
          breed: pet.breed || null, age: pet.age || null, tag: pet.tag || null,
          looking: pet.looking, area: pet.area || null, photo_path: photoPath
        }).select("id").single();
      })
      .then(function (r) {
        if (r.error) throw r.error;
        state.activePet = r.data.id;
        store("fmm-active-pet", r.data.id);
        return state.sb.from("contacts").insert({ pet_id: r.data.id, owner_id: state.uid, email: email });
      })
      .then(function (r) {
        if (r && r.error) throw r.error;
        state.justAdded = pet.name;
        $("signup-done").textContent = "Their card is on Fetch my Match now. Start swiping to find " + pet.name + " a " +
          (pet.looking[0] === "Lovers" ? "sweetheart" : pet.looking[0] === "Walk buddies" ? "walk buddy" : "playmate") + ".";
        goStep(5);
        loadPets();
      })
      .catch(function (err) {
        setErr("signup-err", friendly(err, "We couldn't save that. Check your connection and press Publish again."));
        if (photoPath) state.sb.storage.from(BUCKET).remove([photoPath]);
        btn.disabled = false;
        btn.textContent = "Publish my pet";
      });
  }

  /* ═════════ PET LIST ═════════ */
  document.querySelectorAll("[data-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.filter = b.getAttribute("data-filter");
      document.querySelectorAll("[data-filter]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      render();
    });
  });

  function photoEl(p, i, cls) {
    var src = p.previewSrc || photoUrl(p.photo_path);
    if (src) {
      var im = el("img", cls || null);
      im.src = src;
      im.alt = p.name + (p.breed ? ", " + p.breed : "");
      im.draggable = false;
      return im;
    }
    var ph = el("div", "nophoto" + (cls ? " " + cls : ""), (p.name || "?").charAt(0).toUpperCase());
    ph.style.background = BG_COLORS[i % 4];
    ph.setAttribute("aria-hidden", "true");
    return ph;
  }
  function cardBody(p, i) {
    var b = el("div", "card-body");
    b.appendChild(el("strong", null, p.name));
    var meta = [p.breed || p.species, p.age].filter(Boolean).join(" · ");
    if (meta) b.appendChild(el("span", "meta", meta));
    if (p.area) b.appendChild(el("span", "meta", p.area));
    var tags = el("div", "tags");
    if (p.tag) tags.appendChild(el("span", "tag " + TAG_CLASSES[i % 4], p.tag));
    p.looking.forEach(function (l) { tags.appendChild(el("span", "look", l)); });
    b.appendChild(tags);
    return b;
  }
  function card(p, i, opts) {
    opts = opts || {};
    var a = el("article", "card");
    var im = photoEl(p, i);
    if (im.tagName === "IMG") im.loading = "lazy";
    a.appendChild(im);
    var b = cardBody(p, i);
    var mine = !opts.preview && state.uid && p.owner_id === state.uid;
    if (mine) b.insertBefore(el("span", "mine", "Your pet"), b.firstChild);
    if (mine) {
      var r = el("button", "remove", "Remove my pet");
      r.type = "button";
      r.addEventListener("click", function () {
        if (r.dataset.confirm !== "1") { r.dataset.confirm = "1"; r.textContent = "Tap again to remove"; return; }
        r.disabled = true;
        state.sb.from("pets").delete().eq("id", p.id).then(function (res) {
          if (res.error) { r.disabled = false; r.textContent = "Couldn't remove. Try again"; return; }
          if (p.photo_path) state.sb.storage.from(BUCKET).remove([p.photo_path]);
          if (state.activePet === p.id) { state.activePet = null; store("fmm-active-pet", null); }
          loadPets();
        });
      });
      b.appendChild(r);
    }
    a.appendChild(b);
    return a;
  }

  function render() {
    var mine = myPets();
    $("hero-swipe").hidden = !mine.length;
    $("nav-matches").hidden = !mine.length;
    $("nav-signup").textContent = mine.length ? "Add a pet" : "Sign up free";
    $("hero-signup").textContent = mine.length ? "Add another pet" : "Make a profile";

    grid.textContent = "";
    if (!state.pets.length) {
      examples.forEach(function (x) { grid.appendChild(x); });
      $("pet-count").textContent = state.loaded ? "No pets yet. These are examples. Add yours to be the first!" : "Example pets";
      return;
    }
    var n = state.pets.length;
    $("pet-count").textContent = n + (n === 1 ? " pet" : " pets") + " on Fetch my Match";
    var shown = state.pets.filter(function (p) { return state.filter === "all" || p.looking.indexOf(state.filter) >= 0; });
    if (!shown.length) { grid.appendChild(el("p", "empty", "No pets looking for " + state.filter.toLowerCase() + " yet.")); return; }
    shown.forEach(function (p, i) { grid.appendChild(card(p, i)); });
  }

  function normalize(d) {
    return {
      id: d.id, owner_id: d.owner_id,
      name: clean(d.name, 40) || "Unnamed pet",
      species: clean(d.species, 20), breed: clean(d.breed, 40), age: clean(d.age, 20),
      tag: clean(d.tag, 30),
      looking: Array.isArray(d.looking) ? d.looking.filter(function (l) { return LOOKS.indexOf(l) >= 0; }) : [],
      area: clean(d.area, 40), photo_path: d.photo_path
    };
  }

  var loading = null, again = false;
  function loadPets() {
    if (!state.sb) return Promise.resolve();
    if (loading) { again = true; return loading; }
    var timer = setTimeout(function () { notice("We can't reach the pet list right now. It will appear when the connection returns."); }, 10000);
    loading = state.sb.from("pets")
      .select("id, owner_id, name, species, breed, age, tag, looking, area, photo_path, created_at")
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

  /* ═════════ SWIPE ═════════ */
  function startSwipe() {
    openModal("swipe");
    state.swiping = true;
    setErr("swipe-err", "");
    var deck = $("deck");
    if (!state.sb) { showDeckMessage("Swiping opens soon", NOT_READY, null); return; }
    var mine = myPets();
    if (!mine.length) {
      showDeckMessage("First, make a profile", "You swipe as your pet, so add them first. It takes about a minute.", { label: "Make a profile", fn: startSignup });
      return;
    }
    if (!state.activePet || !mine.some(function (p) { return p.id === state.activePet; })) {
      var saved = recall("fmm-active-pet");
      state.activePet = mine.some(function (p) { return p.id === saved; }) ? saved : mine[0].id;
    }
    var sel = $("swipe-as");
    sel.textContent = "";
    mine.forEach(function (p) { var o = el("option", null, p.name); o.value = p.id; sel.appendChild(o); });
    sel.value = state.activePet;
    $("swipe-as-wrap").hidden = mine.length < 2;
    deck.textContent = "";
    deck.appendChild(el("p", "hint", "Finding pets…"));
    loadSwiped().then(buildDeck);
  }
  $("swipe-as").addEventListener("change", function () {
    state.activePet = this.value;
    store("fmm-active-pet", this.value);
    loadSwiped().then(buildDeck);
  });

  function activePet() { return state.pets.filter(function (p) { return p.id === state.activePet; })[0]; }

  function loadSwiped() {
    return state.sb.from("swipes").select("to_pet").eq("from_pet", state.activePet).then(function (r) {
      state.swiped = {};
      (r.data || []).forEach(function (s) { state.swiped[s.to_pet] = true; });
    });
  }

  function buildDeck() {
    var me = activePet();
    if (!me) return;
    var area = (me.area || "").toLowerCase();
    state.deck = state.pets.filter(function (p) {
      return p.owner_id !== state.uid && !state.swiped[p.id] &&
        p.looking.some(function (l) { return me.looking.indexOf(l) >= 0; });
    }).sort(function (a, b) {
      var na = area && (a.area || "").toLowerCase() === area ? 0 : 1;
      var nb = area && (b.area || "").toLowerCase() === area ? 0 : 1;
      return na - nb;
    });
    $("swipe-sub").textContent = "Showing pets looking for " + me.looking.join(" or ").toLowerCase() + ", like " + me.name + ".";
    showTop();
  }

  function showDeckMessage(title, text, action) {
    var deck = $("deck");
    deck.textContent = "";
    var box = el("div", "deck-empty");
    box.appendChild(el("strong", null, title));
    box.appendChild(el("p", null, text));
    if (action) {
      var b = el("button", "btn btn-red", action.label);
      b.type = "button";
      b.addEventListener("click", action.fn);
      box.appendChild(b);
    }
    deck.appendChild(box);
    $("swipe-actions").hidden = true;
    $("swipe-sub").textContent = state.activePet && activePet() ? $("swipe-sub").textContent : "";
  }

  function showTop() {
    var deck = $("deck");
    deck.textContent = "";
    if (!state.deck.length) {
      showDeckMessage("You've seen everyone for now",
        "New pets show up here as they join. Check your matches, or come back later.",
        { label: "My matches", fn: showMatches });
      return;
    }
    $("swipe-actions").hidden = false;
    // the next card peeks out behind the top one
    if (state.deck[1]) {
      var under = el("article", "swipe-card under");
      under.appendChild(photoEl(state.deck[1], 1, "swipe-photo"));
      under.setAttribute("aria-hidden", "true");
      deck.appendChild(under);
    }
    var p = state.deck[0];
    var c = el("article", "swipe-card");
    c.appendChild(photoEl(p, 0, "swipe-photo"));
    c.appendChild(el("span", "stamp stamp-like", "Like"));
    c.appendChild(el("span", "stamp stamp-pass", "Pass"));
    c.appendChild(cardBody(p, 0));
    deck.appendChild(c);
    drag(c);
  }

  function drag(c) {
    var startX = 0, dx = 0, down = false;
    c.addEventListener("pointerdown", function (e) {
      down = true; startX = e.clientX; dx = 0;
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
    function up() {
      if (!down) return;
      down = false;
      c.classList.remove("dragging");
      if (dx > 110) decide(true);
      else if (dx < -110) decide(false);
      else { c.style.transform = ""; c.classList.remove("show-like", "show-pass"); }
    }
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
  }

  $("btn-like").addEventListener("click", function () { decide(true); });
  $("btn-pass").addEventListener("click", function () { decide(false); });

  var deciding = false;
  function decide(liked) {
    if (deciding || !state.deck.length) return;
    deciding = true;
    var p = state.deck[0];
    var c = $("deck").querySelector(".swipe-card:not(.under)");
    if (c) {
      c.classList.add(liked ? "show-like" : "show-pass", "fly");
      c.style.transform = "translateX(" + (liked ? 600 : -600) + "px) rotate(" + (liked ? 24 : -24) + "deg)";
    }
    setErr("swipe-err", "");
    state.sb.rpc("swipe", { p_from: state.activePet, p_to: p.id, p_liked: liked }).then(function (r) {
      deciding = false;
      if (r.error) {
        setErr("swipe-err", friendly(r.error, "That didn't save. Check your connection and try again."));
        if (/not available/i.test(r.error.message || "")) { state.deck.shift(); }
        showTop();
        return;
      }
      state.swiped[p.id] = true;
      state.deck.shift();
      if (r.data === true) celebrate(p);
      else setTimeout(showTop, 180);
    });
  }

  /* ═════════ MATCHES ═════════ */
  function contactBlock(email, petName) {
    var box = el("div", "contact-row");
    if (!email) { box.appendChild(el("span", "hint", petName + "'s owner hasn't left an email.")); return box; }
    var addr = el("span", "email", email);
    box.appendChild(addr);
    var copy = el("button", "btn btn-white btn-small", "Copy email");
    copy.type = "button";
    copy.addEventListener("click", function () {
      var done = function () { copy.textContent = "Copied"; setTimeout(function () { copy.textContent = "Copy email"; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(email).then(done, function () { selectText(addr); });
      } else selectText(addr);
    });
    box.appendChild(copy);
    var mail = el("a", "btn btn-red btn-small", "Email them");
    mail.href = "mailto:" + encodeURIComponent(email).replace(/%40/g, "@") + "?subject=" + encodeURIComponent("We matched on Fetch my Match!");
    box.appendChild(mail);
    return box;
  }
  function selectText(node) {
    var r = document.createRange(); r.selectNodeContents(node);
    var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }

  function celebrate(p) {
    var me = activePet();
    var photos = $("match-photos");
    photos.textContent = "";
    if (me) photos.appendChild(photoEl(me, 0, "match-photo"));
    photos.appendChild(photoEl(p, 1, "match-photo"));
    $("match-text").textContent = (me ? me.name : "Your pet") + " and " + p.name + " both said yes. Say hi to " + p.name + "'s owner and plan a meetup somewhere public.";
    var contact = $("match-contact");
    contact.textContent = "";
    contact.appendChild(el("span", "hint", "Getting their contact…"));
    openModal("match");
    state.sb.rpc("my_matches").then(function (r) {
      contact.textContent = "";
      var row = (r.data || []).filter(function (m) { return m.their_pet_id === p.id; })[0];
      contact.appendChild(contactBlock(row ? row.their_email : null, p.name));
    });
  }
  $("match-continue").addEventListener("click", function () { openModal("swipe"); state.swiping = true; showTop(); });

  function showMatches() {
    openModal("matches");
    state.swiping = false;
    var list = $("matches-list");
    list.textContent = "";
    if (!state.sb || !myPets().length) {
      list.appendChild(el("p", null, "Make a profile and start swiping. When two pets like each other, they show up here."));
      return;
    }
    list.appendChild(el("p", "hint", "Loading your matches…"));
    state.sb.rpc("my_matches").then(function (r) {
      list.textContent = "";
      if (r.error) { list.appendChild(el("p", "err", "We couldn't load your matches. Close this and try again.")); return; }
      var rows = r.data || [];
      if (!rows.length) {
        list.appendChild(el("p", null, "No matches yet. Keep swiping! When a pet you liked likes yours back, they appear here."));
        var go = el("button", "btn btn-red", "Start swiping");
        go.type = "button";
        go.addEventListener("click", startSwipe);
        list.appendChild(go);
        return;
      }
      rows.forEach(function (m, i) {
        var item = el("article", "match-item");
        item.appendChild(photoEl({ name: m.their_pet_name, breed: m.their_breed, photo_path: m.their_photo_path }, i, "match-thumb"));
        var info = el("div", "match-info");
        info.appendChild(el("strong", null, clean(m.my_pet_name, 40) + " & " + clean(m.their_pet_name, 40)));
        var meta = [clean(m.their_breed, 40) || clean(m.their_species, 20), clean(m.their_area, 40)].filter(Boolean).join(" · ");
        if (meta) info.appendChild(el("span", "meta", meta));
        info.appendChild(contactBlock(clean(m.their_email, 120), clean(m.their_pet_name, 40)));
        item.appendChild(info);
        list.appendChild(item);
      });
    });
  }

  /* ═════════ START ═════════ */
  render();
  goStep(1);
  if (!state.sb) {
    $("pet-count").textContent = "Example pets";
    return;
  }
  state.sb.auth.getSession().then(function (r) {
    var s = r.data && r.data.session;
    state.uid = s ? s.user.id : null;
    loadPets();
  });
  var debounce = null;
  state.sb.channel("pets-feed")
    .on("postgres_changes", { event: "*", schema: "public", table: "pets" }, function () {
      clearTimeout(debounce);
      debounce = setTimeout(loadPets, 400);
    })
    .subscribe();
})();
