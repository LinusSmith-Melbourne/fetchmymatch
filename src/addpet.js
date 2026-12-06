/* Join flow in four short steps: about you (photo, name, age), your dog, what you're after + postcode, check the card. */
import { sb, ENERGY, MAX_PHOTOS, MAX_PETS, MIN_AGE } from "./config.js";
import { $, clean, setMsg, toast, store, looksOf, formatAge, friendly, publicUrl } from "./util.js";
import { state, uid, myPets } from "./state.js";
import { openModal, registerAction } from "./modals.js";
import { card } from "./cards.js";
import { renderPhotoGrid, convert, uploadPhoto, photoProblem } from "./photos.js";
import { postcodePicker, savedPostcode, savePostcode } from "./location.js";
import { loadMine, resetBrowse } from "./pets.js";
import { openAuth } from "./auth.js";
import { sendPendingLikes } from "./swipe.js";
import { showMyPets } from "./editpet.js";
import { track } from "./analytics.js";
import { saveProfile, validAge, pickAvatar, drawAvatarPreview, AVATAR_ACCEPT, cleanInstagram, setupInstagram } from "./profile.js";

const STEPS = { 1: "About you", 2: "Your dog", 3: "What are you after?", 4: "Check your card", 5: "" };
let picker = null;
let mePhoto = null; // { thumb, src } picked in step 1

function profileComplete() {
  const p = state.profile || {};
  return !!(p.display_name && p.age && p.avatar_path);
}

export function startAddPet() {
  if (!uid()) {
    state.afterAuth = "addpet";
    openAuth("signup", "Create a free account first. Then add your photo and your dog in four quick steps.");
    return;
  }
  if (myPets().length >= MAX_PETS) { toast("Each account can list up to 5 dogs."); showMyPets(); return; }
  if (state.step === 5 || state.step === 1) resetAddPet();
  openModal("m-addpet");
}

function resetAddPet() {
  $("addpet-form").reset();
  state.newPhotos.forEach((p) => URL.revokeObjectURL(p.src));
  state.newPhotos = [];
  drawNewPhotos();
  const pc = savedPostcode() || (myPets()[0] && myPets()[0].postcode) || "";
  picker.set(pc, "");
  if (mePhoto) URL.revokeObjectURL(mePhoto.src);
  mePhoto = null;
  const p = state.profile || {};
  $("me-name").value = p.display_name || "";
  $("me-age").value = p.age || "";
  setupInstagram("me", p.instagram);
  drawAvatarPreview($("me-preview"), publicUrl(p.avatar_path));
  $("pet-energy").value = "Playful";
  goStep(profileComplete() ? 2 : 1);
}

function drawNewPhotos(busy) {
  renderPhotoGrid($("new-photos"), state.newPhotos, {
    async add(files) {
      drawNewPhotos(true);
      const errs = [];
      const list = await Promise.all(files.map((f) => convert(f).then(
        (c) => ({ ...c, src: URL.createObjectURL(c.thumb) }),
        (e) => { errs.push(e); return null; })));
      list.forEach((x) => { if (x && state.newPhotos.length < MAX_PHOTOS) state.newPhotos.push(x); });
      setMsg("addpet-err", photoProblem(errs));
      drawNewPhotos();
    },
    remove(i) {
      URL.revokeObjectURL(state.newPhotos[i].src);
      state.newPhotos.splice(i, 1);
      drawNewPhotos();
    },
    cover(i) { state.newPhotos.unshift(state.newPhotos.splice(i, 1)[0]); drawNewPhotos(); }
  }, busy);
}

function draft() {
  const loc = picker.value();
  const en = $("pet-energy").value;
  const p = state.profile || {};
  return {
    id: "preview", owner_id: uid(),
    name: clean($("pet-name").value, 40) || "Your dog",
    species: "Dog", energy: ENERGY.includes(en) ? en : null,
    owner: {
      name: clean($("me-name").value, 40) || p.display_name || "",
      age: validAge($("me-age").value) > 0 ? validAge($("me-age").value) : (p.age || null),
      avatar: mePhoto ? mePhoto.src : (p.avatar_path || null),
      instagram: cleanInstagram($("me-instagram").value) || null
    },
    breed: clean($("pet-breed").value, 40), age: formatAge($("pet-age").value),
    tag: clean($("pet-tag").value, 30), bio: clean($("pet-bio").value, 300),
    looking: looksOf($("addpet-form"), "look"),
    postcode: loc.postcode, area: loc.area, distance_km: null,
    photos: state.newPhotos.map((p) => ({ src: p.src }))
  };
}

function goStep(n) {
  state.step = n;
  $("addpet-form").querySelectorAll(".step").forEach((s) => { s.hidden = +s.getAttribute("data-step") !== n; });
  $("addpet-heading").textContent = STEPS[n] || "Welcome to The Dog Club!";
  $("step-label").textContent = n <= 4 ? "Step " + n + " of 4" : "Done";
  $("progress").querySelectorAll("li").forEach((li, i) => { li.className = i < n ? "on" : ""; });
  $("step-nav").hidden = n === 5;
  $("step-back").hidden = n === 1;
  const next = $("step-next");
  next.disabled = false;
  next.textContent = n === 4 ? "Join The Dog Club" : "Next";
  if (n === 4) {
    const box = $("card-preview");
    box.textContent = "";
    box.appendChild(card(draft(), 0, { preview: true }));
  }
  setMsg("addpet-err", "");
}

async function publish() {
  if (!uid()) { openAuth("login", "Your session ended. Log in to finish joining."); return; }
  const d = draft();
  const btn = $("step-next");
  btn.disabled = true;
  btn.textContent = "Publishing…";
  try {
    const p = state.profile || {};
    const name = clean($("me-name").value, 40), age = validAge($("me-age").value);
    const instagram = cleanInstagram($("me-instagram").value) || "";
    if (mePhoto || name !== p.display_name || age !== p.age || instagram !== (p.instagram || "")) {
      await saveProfile({ name, age, photo: mePhoto, instagram });
      if (mePhoto) URL.revokeObjectURL(mePhoto.src);
      mePhoto = null;
    }
    const r = await sb.from("pets").insert({
      name: d.name, species: "Dog", energy: d.energy, breed: d.breed || null, age: d.age || null,
      tag: d.tag || null, bio: d.bio || null, looking: d.looking,
      postcode: d.postcode || null, area: d.area || null
    }).select("id").single();
    if (r.error) throw r.error;
    const petId = r.data.id;
    let failed = 0;
    for (let i = 0; i < state.newPhotos.length; i++) {
      try { await uploadPhoto(petId, state.newPhotos[i], i); } catch (e) { failed++; }
    }
    if (d.postcode) savePostcode(d.postcode);
    state.activePet = petId;
    store("fmm-active-pet", petId);
    track("pet_added");
    $("addpet-done").textContent = failed
      ? failed + " photo" + (failed > 1 ? "s" : "") + " didn't upload. You can add them again from My dogs. Everything else is live."
      : "You and " + d.name + " are on The Dog Club now." + (state.pending.length ? " We're sending the likes you saved." : " Swipe to find a one-on-one meetup, or join a hangout this week.");
    goStep(5);
    await loadMine();
    resetBrowse();
    if (state.pending.length) sendPendingLikes();
  } catch (err) {
    setMsg("addpet-err", friendly(err, "We couldn't publish that. Check your connection and try again."));
    btn.disabled = false;
    btn.textContent = "Join The Dog Club";
  }
}

function submit(e) {
  e.preventDefault();
  setMsg("addpet-err", "");
  const form = $("addpet-form");
  if (state.step === 1) {
    const hasPhoto = mePhoto || (state.profile && state.profile.avatar_path);
    if (!hasPhoto) { setMsg("addpet-err", "Add a photo of yourself, so people know who they're meeting."); return; }
    if (!clean($("me-name").value, 40)) { setMsg("addpet-err", "Add your first name."); $("me-name").focus(); return; }
    const age = validAge($("me-age").value);
    if (age === -1) { setMsg("addpet-err", "The Dog Club is for people aged " + MIN_AGE + " and over."); $("me-age").focus(); return; }
    if (!age) { setMsg("addpet-err", "Add your age in years."); $("me-age").focus(); return; }
    if (cleanInstagram($("me-instagram").value) === null) {
      setMsg("addpet-err", "That doesn't look like an Instagram handle. Use letters, numbers, dots and underscores."); $("me-instagram").focus(); return;
    }
    goStep(2);
  } else if (state.step === 2) {
    if (!clean($("pet-name").value, 40)) { setMsg("addpet-err", "Add your dog's name."); $("pet-name").focus(); return; }
    goStep(3);
  } else if (state.step === 3) {
    if (!looksOf(form, "look").length) { setMsg("addpet-err", "Pick at least one thing you're after."); return; }
    const loc = picker.value();
    if (!loc.postcode) { setMsg("addpet-err", "Add your 4-digit postcode so nearby dogs can find you."); $("pet-postcode").focus(); return; }
    if (!picker.ready()) { setMsg("addpet-err", "We don't recognise that postcode. Check the 4 digits."); return; }
    goStep(4);
  } else if (state.step === 4) publish();
}

export function initAddPet() {
  picker = postcodePicker($("pet-postcode"), $("pet-suburb"), $("pet-suburb-hint"));
  $("addpet-form").addEventListener("submit", submit);
  $("step-back").addEventListener("click", () => goStep(Math.max(1, state.step - 1)));
  $("me-photo").accept = AVATAR_ACCEPT;
  $("me-photo").addEventListener("change", async () => {
    setMsg("addpet-err", "");
    const ph = await pickAvatar($("me-photo"), "addpet-err");
    if (!ph) return;
    if (mePhoto) URL.revokeObjectURL(mePhoto.src);
    mePhoto = ph;
    drawAvatarPreview($("me-preview"), ph.src);
  });
  drawNewPhotos();
  goStep(1);
  registerAction("addpet", startAddPet);
}
