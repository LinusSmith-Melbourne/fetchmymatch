/* Add a pet in four short steps: who, photos, looking for + postcode, check the card. */
import { sb, SPECIES, MAX_PHOTOS, MAX_PETS } from "./config.js";
import { $, clean, setMsg, toast, store, looksOf, formatAge, friendly } from "./util.js";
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

const STEPS = { 1: "Who's your pet?", 2: "Show them off", 3: "Where and what for?", 4: "Check their card", 5: "" };
let picker = null;

export function startAddPet() {
  if (!uid()) {
    state.afterAuth = "addpet";
    openAuth("signup", "Create a free account first. Then you'll add your pet in four quick steps.");
    return;
  }
  if (myPets().length >= MAX_PETS) { toast("Each account can list up to 5 pets."); showMyPets(); return; }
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
  goStep(1);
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
      if (state.step === 2) $("step-next").textContent = "Next";
    },
    remove(i) {
      URL.revokeObjectURL(state.newPhotos[i].src);
      state.newPhotos.splice(i, 1);
      drawNewPhotos();
      if (state.step === 2 && !state.newPhotos.length) $("step-next").textContent = "Skip for now";
    },
    cover(i) { state.newPhotos.unshift(state.newPhotos.splice(i, 1)[0]); drawNewPhotos(); }
  }, busy);
}

function draft() {
  const sp = clean($("pet-species").value, 20);
  const loc = picker.value();
  return {
    id: "preview", owner_id: uid(),
    name: clean($("pet-name").value, 40) || "Your pet",
    species: SPECIES.includes(sp) ? sp : "Other",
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
  $("addpet-heading").textContent = STEPS[n] || (draft().name + " is live!");
  $("step-label").textContent = n <= 4 ? "Step " + n + " of 4" : "Done";
  $("progress").querySelectorAll("li").forEach((li, i) => { li.className = i < n ? "on" : ""; });
  $("step-nav").hidden = n === 5;
  $("step-back").hidden = n === 1;
  const next = $("step-next");
  next.disabled = false;
  next.textContent = n === 4 ? "Publish my pet" : (n === 2 && !state.newPhotos.length ? "Skip for now" : "Next");
  if (n === 4) {
    const box = $("card-preview");
    box.textContent = "";
    box.appendChild(card(draft(), 0, { preview: true }));
  }
  setMsg("addpet-err", "");
}

async function publish() {
  if (!uid()) { openAuth("login", "Your session ended. Log in to publish your pet."); return; }
  const d = draft();
  const btn = $("step-next");
  btn.disabled = true;
  btn.textContent = "Publishing…";
  try {
    const r = await sb.from("pets").insert({
      name: d.name, species: d.species, breed: d.breed || null, age: d.age || null,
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
      ? failed + " photo" + (failed > 1 ? "s" : "") + " didn't upload. You can add them again from My pets. Everything else is live."
      : d.name + "'s card is on Fetch my Match now." + (state.pending.length ? " We're sending the likes you saved." : " Start swiping to find them a match.");
    goStep(5);
    await loadMine();
    resetBrowse();
    if (state.pending.length) sendPendingLikes();
  } catch (err) {
    setMsg("addpet-err", friendly(err, "We couldn't publish that. Check your connection and try again."));
    btn.disabled = false;
    btn.textContent = "Publish my pet";
  }
}

function submit(e) {
  e.preventDefault();
  setMsg("addpet-err", "");
  const form = $("addpet-form");
  if (state.step === 1) {
    if (!clean($("pet-name").value, 40)) { setMsg("addpet-err", "Add your pet's name."); $("pet-name").focus(); return; }
    goStep(2);
  } else if (state.step === 2) goStep(3);
  else if (state.step === 3) {
    if (!looksOf(form, "look").length) { setMsg("addpet-err", "Pick at least one thing your pet is looking for."); return; }
    const loc = picker.value();
    if (!loc.postcode) { setMsg("addpet-err", "Add your 4-digit postcode so nearby pets can find you."); $("pet-postcode").focus(); return; }
    if (!picker.ready()) { setMsg("addpet-err", "We don't recognise that postcode. Check the 4 digits."); return; }
    goStep(4);
  } else if (state.step === 4) publish();
}

export function initAddPet() {
  picker = postcodePicker($("pet-postcode"), $("pet-suburb"), $("pet-suburb-hint"));
  $("addpet-form").addEventListener("submit", submit);
  $("step-back").addEventListener("click", () => goStep(Math.max(1, state.step - 1)));
  drawNewPhotos();
  goStep(1);
  registerAction("addpet", startAddPet);
}
