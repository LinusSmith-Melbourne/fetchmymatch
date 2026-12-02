/* Fetch my Match — front end.
   Talks to Supabase: the `pets` table (public), the `contacts` table (private emails)
   and the `pet-photos` storage bucket. Visitors get a silent anonymous account the
   first time they add a pet, so they can later remove their own pet from this browser. */
(function () {
  "use strict";

  var BUCKET = "pet-photos";
  var LOOKS = ["Playmates", "Lovers", "Walk buddies"];
  var SPECIES = ["Dog", "Cat", "Rabbit", "Bird", "Other"];
  var TAG_CLASSES = ["c1", "c2", "c3", "c4"];
  var BG_COLORS = ["var(--t1)", "var(--t2)", "var(--t3)", "var(--t4)"];

  var $ = function (id) { return document.getElementById(id); };
  var grid = $("pet-grid");
  var examples = Array.prototype.slice.call(grid.children);
  var modal = $("signup");
  var form = $("signup-form");

  var state = { sb: null, uid: null, pets: [], loaded: false, filter: "all", photo: null };

  /* ---------- Supabase client ---------- */
  var cfg = window.FETCH_CONFIG || {};
  var configured = typeof cfg.supabaseUrl === "string" && /^https:\/\//.test(cfg.supabaseUrl) &&
    typeof cfg.supabaseAnonKey === "string" && cfg.supabaseAnonKey.indexOf("YOUR_") !== 0;
  if (configured && window.supabase && window.supabase.createClient) {
    state.sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true }
    });
  }

  /* ---------- helpers ---------- */
  function clean(v, max) { return String(v == null ? "" : v).trim().slice(0, max); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function notice(msg) { var n = $("pets-notice"); n.textContent = msg || ""; n.hidden = !msg; }
  function showErr(msg) { var e = $("signup-err"); e.textContent = msg || ""; e.hidden = !msg; }
  function photoUrl(path) {
    if (!state.sb || typeof path !== "string" || !path) return null;
    var url = state.sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    return /^https:\/\//.test(url) ? url : null;
  }

  /* ---------- modal ---------- */
  function openModal(e) {
    e.preventDefault();
    modal.hidden = false;
    showErr(state.sb ? "" : "Sign-ups open soon. The site isn't connected to its database yet.");
    $("pet-name").focus();
  }
  function closeModal() { modal.hidden = true; }
  document.querySelectorAll("[data-open]").forEach(function (a) { a.addEventListener("click", openModal); });
  document.querySelectorAll("[data-close]").forEach(function (b) { b.addEventListener("click", closeModal); });
  modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !modal.hidden) closeModal(); });

  /* ---------- photo: shrink before upload ---------- */
  $("pet-photo").addEventListener("change", function () {
    var file = this.files && this.files[0];
    state.photo = null;
    $("photo-preview").hidden = true;
    if (!file) return;
    if (!/^image\//.test(file.type)) { showErr("That file isn't an image. Pick a JPG or PNG."); return; }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var max = 1000;
      var s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      var c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * s);
      c.height = Math.round(img.naturalHeight * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(function (blob) {
        if (!blob) { showErr("We couldn't read that photo. Try a different file."); return; }
        state.photo = blob;
        var p = $("photo-preview");
        p.src = URL.createObjectURL(blob);
        p.hidden = false;
        showErr("");
      }, "image/jpeg", 0.82);
    };
    img.onerror = function () { URL.revokeObjectURL(url); showErr("We couldn't read that photo. Try a different file."); };
    img.src = url;
  });

  /* ---------- account (anonymous, remembered in this browser) ---------- */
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

  /* ---------- submit ---------- */
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    showErr("");
    var name = clean($("pet-name").value, 40);
    var email = clean($("owner-email").value, 120);
    var looks = Array.prototype.slice.call(form.querySelectorAll("input[name=look]:checked")).map(function (i) { return i.value; });
    if (!name) { showErr("Add your pet's name."); $("pet-name").focus(); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { showErr("Add a valid email so we can reach you about matches."); $("owner-email").focus(); return; }
    if (!looks.length) { showErr("Pick at least one thing your pet is looking for."); return; }
    if (!state.sb) { showErr("Sign-ups open soon. The site isn't connected to its database yet."); return; }

    var species = clean($("pet-species").value, 20);
    if (SPECIES.indexOf(species) < 0) species = "Other";
    var btn = $("signup-submit");
    btn.disabled = true;
    btn.textContent = "Saving…";
    var photoPath = null;

    ensureUser()
      .then(function (uid) {
        if (!state.photo) return null;
        var path = uid + "/" + (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now())) + ".jpg";
        return state.sb.storage.from(BUCKET).upload(path, state.photo, { contentType: "image/jpeg", upsert: false })
          .then(function (r) { if (r.error) throw r.error; photoPath = path; return path; });
      })
      .then(function () {
        return state.sb.from("pets").insert({
          owner_id: state.uid,
          name: name,
          species: species,
          breed: clean($("pet-breed").value, 40) || null,
          age: clean($("pet-age").value, 20) || null,
          tag: clean($("pet-tag").value, 30) || null,
          looking: looks,
          area: clean($("pet-area").value, 40) || null,
          photo_path: photoPath
        }).select("id").single();
      })
      .then(function (r) {
        if (r.error) throw r.error;
        return state.sb.from("contacts").insert({ pet_id: r.data.id, owner_id: state.uid, email: email });
      })
      .then(function (r) {
        if (r && r.error) throw r.error;
        $("signup-fields").hidden = true;
        var d = $("signup-done");
        d.textContent = name + " is live on Fetch my Match! Close this to see the card.";
        d.hidden = false;
        loadPets();
      })
      .catch(function (err) {
        var msg = (err && err.message) || "";
        if (/up to 5 pets/i.test(msg)) showErr("Each account can list up to 5 pets. Remove one to add another.");
        else if (/anonymous/i.test(msg)) showErr("Sign-ups are switched off right now. Please try again later.");
        else if (/rate limit|too many/i.test(msg)) showErr("Too many sign-ups at once. Wait a minute and try again.");
        else if (/size|payload/i.test(msg)) showErr("That photo is too big. Pick a smaller one.");
        else showErr("We couldn't save that. Check your connection and press Add my pet again.");
        if (photoPath) state.sb.storage.from(BUCKET).remove([photoPath]);
      })
      .then(function () { btn.disabled = false; btn.textContent = "Add my pet"; });
  });

  /* ---------- filters ---------- */
  document.querySelectorAll("[data-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.filter = b.getAttribute("data-filter");
      document.querySelectorAll("[data-filter]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      render();
    });
  });

  /* ---------- cards ---------- */
  function card(p, i) {
    var a = el("article", "card");
    var src = photoUrl(p.photo_path);
    if (src) {
      var im = el("img");
      im.src = src;
      im.alt = p.name + (p.breed ? ", " + p.breed : "");
      im.loading = "lazy";
      a.appendChild(im);
    } else {
      var ph = el("div", "nophoto", (p.name || "?").charAt(0).toUpperCase());
      ph.style.background = BG_COLORS[i % 4];
      ph.setAttribute("aria-hidden", "true");
      a.appendChild(ph);
    }
    var b = el("div", "card-body");
    var mine = state.uid && p.owner_id === state.uid;
    if (mine) b.appendChild(el("span", "mine", "Your pet"));
    b.appendChild(el("strong", null, p.name));
    var meta = [p.breed || p.species, p.age].filter(Boolean).join(" · ");
    if (meta) b.appendChild(el("span", "meta", meta));
    if (p.area) b.appendChild(el("span", "meta", p.area));
    var tags = el("div", "tags");
    if (p.tag) tags.appendChild(el("span", "tag " + TAG_CLASSES[i % 4], p.tag));
    p.looking.forEach(function (l) { tags.appendChild(el("span", "look", l)); });
    b.appendChild(tags);
    if (mine) {
      var r = el("button", "remove", "Remove my pet");
      r.type = "button";
      r.addEventListener("click", function () {
        if (r.dataset.confirm !== "1") { r.dataset.confirm = "1"; r.textContent = "Tap again to remove"; return; }
        r.disabled = true;
        state.sb.from("pets").delete().eq("id", p.id).then(function (res) {
          if (res.error) { r.disabled = false; r.textContent = "Couldn't remove. Try again"; return; }
          if (p.photo_path) state.sb.storage.from(BUCKET).remove([p.photo_path]);
          loadPets();
        });
      });
      b.appendChild(r);
    }
    a.appendChild(b);
    return a;
  }

  function render() {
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
      id: d.id,
      owner_id: d.owner_id,
      name: clean(d.name, 40) || "Unnamed pet",
      species: clean(d.species, 20),
      breed: clean(d.breed, 40),
      age: clean(d.age, 20),
      tag: clean(d.tag, 30),
      looking: Array.isArray(d.looking) ? d.looking.filter(function (l) { return LOOKS.indexOf(l) >= 0; }) : [],
      area: clean(d.area, 40),
      photo_path: d.photo_path
    };
  }

  /* ---------- load + live updates ---------- */
  var loading = null, again = false;
  function loadPets() {
    if (!state.sb) return;
    if (loading) { again = true; return; }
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
      .then(function () { loading = null; if (again) { again = false; loadPets(); } });
  }

  render();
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
