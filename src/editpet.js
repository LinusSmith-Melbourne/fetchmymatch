/* "My dogs", editing a dog (details, postcode, photos) and deleting it. */
import { sb, BUCKET, ENERGY, MAX_PETS } from "./config.js";
import { $, el, button, clean, setMsg, toast, store, looksOf, formatAge, friendly, publicUrl } from "./util.js";
import { state, uid, myPets, petById } from "./state.js";
import { openModal, registerAction } from "./modals.js";
import { photoEl } from "./cards.js";
import { renderPhotoGrid, convert, uploadPhoto, photoProblem } from "./photos.js";
import { postcodePicker } from "./location.js";
import { loadMine, resetBrowse } from "./pets.js";
import { openAuth } from "./auth.js";
import { startSwipe } from "./swipe.js";

let picker = null;

export function showMyPets() {
  if (!uid()) { openAuth("login"); return; }
  const list = $("mypets-list");
  list.textContent = "";
  const mine = myPets();
  if (!mine.length) list.appendChild(el("p", null, "You haven't added a dog yet. It takes about a minute."));
  mine.forEach((p, i) => {
    const row = el("article", "list-item");
    row.appendChild(photoEl(p, i, 0, "thumb", true));
    const info = el("div", "list-info");
    info.appendChild(el("strong", null, p.name));
    info.appendChild(el("span", "meta", [p.breed || p.species, p.energy, p.photos.length + (p.photos.length === 1 ? " photo" : " photos")].filter(Boolean).join(" · ")));
    if (!p.postcode) info.appendChild(el("span", "warn", "Add a postcode so nearby dogs can find " + p.name + "."));
    if (p.hidden) info.appendChild(el("span", "warn", "Hidden after reports. Contact us if you think this is a mistake."));
    const acts = el("div", "row-actions");
    acts.appendChild(button("btn btn-white btn-small", "Edit", () => editPet(p.id)));
    if (!p.hidden) acts.appendChild(button("btn btn-red btn-small", "Swipe as " + p.name, () => {
      state.activePet = p.id; store("fmm-active-pet", p.id); startSwipe();
    }));
    info.appendChild(acts);
    row.appendChild(info);
    list.appendChild(row);
  });
  $("mypets-add").hidden = mine.length >= MAX_PETS;
  $("mypets-add").textContent = mine.length ? "Add another dog" : "Add your dog";
  openModal("m-mypets");
}

export async function editPet(id) {
  const p = petById(id);
  if (!p || p.owner_id !== uid()) return;
  state.editing = id;
  $("editpet-title").textContent = "Edit " + p.name;
  $("e-name").value = p.name;
  $("e-species").value = p.species;
  $("e-breed").value = p.breed;
  $("e-age").value = p.age;
  $("e-energy").value = p.energy || "";
  $("e-tag").value = p.tag;
  $("e-bio").value = p.bio;
  $("editpet-form").querySelectorAll("input[name='e-look']").forEach((c) => { c.checked = p.looking.includes(c.value); });
  setMsg("editpet-err", "");
  const del = $("editpet-delete");
  del.dataset.confirm = "";
  del.textContent = "Delete dog";
  drawEditPhotos();
  openModal("m-editpet");
  await picker.set(p.postcode, p.area);
}

function drawEditPhotos(busy) {
  const p = petById(state.editing);
  if (!p) return;
  const items = p.photos.map((ph) => ({ src: publicUrl(ph.thumb_path || ph.path), id: ph.id, path: ph.path, thumb: ph.thumb_path }));
  const refresh = async () => { await loadMine(); drawEditPhotos(); };
  renderPhotoGrid($("edit-photos"), items, {
    async add(files) {
      drawEditPhotos(true);
      let pos = items.length;
      const errs = [];
      for (const f of files) {
        try { await uploadPhoto(p.id, await convert(f), pos++); } catch (e) { errs.push(e); }
      }
      await refresh();
      setMsg("editpet-err", photoProblem(errs));
    },
    async remove(i) {
      const it = items[i];
      drawEditPhotos(true);
      try {
        const r = await sb.from("pet_photos").delete().eq("id", it.id);
        if (r.error) throw r.error;
        const s = await sb.storage.from(BUCKET).remove([it.path, it.thumb].filter(Boolean));
        if (s.error) throw s.error;
        const rest = items.filter((x, j) => j !== i).map((x) => x.id);
        if (rest.length) await sb.rpc("set_photo_order", { p_pet: p.id, p_ids: rest });
      } catch (err) { setMsg("editpet-err", friendly(err, "We couldn't remove that photo.")); }
      await refresh();
    },
    async cover(i) {
      const ids = items.map((x) => x.id);
      ids.unshift(ids.splice(i, 1)[0]);
      drawEditPhotos(true);
      const r = await sb.rpc("set_photo_order", { p_pet: p.id, p_ids: ids });
      if (r.error) setMsg("editpet-err", friendly(r.error, "We couldn't change the cover."));
      await refresh();
    }
  }, busy);
}

async function save(e) {
  e.preventDefault();
  const form = $("editpet-form");
  const name = clean($("e-name").value, 40);
  const looks = looksOf(form, "e-look");
  const loc = picker.value();
  if (!name) { setMsg("editpet-err", "Add your dog's name."); return; }
  if (!looks.length) { setMsg("editpet-err", "Pick at least one thing you're after."); return; }
  if ($("e-postcode").value.trim() && !loc.postcode) { setMsg("editpet-err", "Enter a 4-digit Australian postcode."); return; }
  if (loc.postcode && !picker.ready()) { setMsg("editpet-err", "We don't recognise that postcode. Check the 4 digits."); return; }
  const btn = $("editpet-save");
  btn.disabled = true;
  const r = await sb.from("pets").update({
    name, energy: ENERGY.includes($("e-energy").value) ? $("e-energy").value : null,
    breed: clean($("e-breed").value, 40) || null, age: formatAge($("e-age").value) || null,
    tag: clean($("e-tag").value, 30) || null, bio: clean($("e-bio").value, 300) || null,
    looking: looks, postcode: loc.postcode || null, area: loc.area || null
  }).eq("id", state.editing);
  btn.disabled = false;
  if (r.error) { setMsg("editpet-err", friendly(r.error, "We couldn't save those changes.")); return; }
  await loadMine();
  resetBrowse();
  toast(name + " is updated.");
  showMyPets();
}

async function removePet() {
  const b = $("editpet-delete");
  const p = petById(state.editing);
  if (!p) return;
  if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Tap again to delete " + p.name; return; }
  b.disabled = true;
  const paths = [];
  p.photos.forEach((ph) => { paths.push(ph.path); if (ph.thumb_path) paths.push(ph.thumb_path); });
  try {
    const r = await sb.from("pets").delete().eq("id", p.id);
    if (r.error) throw r.error;
    if (paths.length) {
      const s = await sb.storage.from(BUCKET).remove(paths);
      if (s.error) throw s.error;
    }
    if (state.activePet === p.id) { state.activePet = null; store("fmm-active-pet", null); }
    await loadMine();
    resetBrowse();
    toast(p.name + " has been removed.");
    showMyPets();
  } catch (err) { setMsg("editpet-err", friendly(err, "We couldn't delete that dog.")); }
  b.disabled = false;
}

export function initEditPet() {
  picker = postcodePicker($("e-postcode"), $("e-suburb"), $("e-suburb-hint"));
  $("editpet-form").addEventListener("submit", save);
  $("editpet-delete").addEventListener("click", removePet);
  registerAction("mypets", showMyPets);
}
