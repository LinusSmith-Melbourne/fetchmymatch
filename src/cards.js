/* Dog cards (with the owner), photos and the tap-through gallery. */
import { LOOKS, ENERGY } from "./config.js";
import { el, button, clean, publicUrl, formatAge, formatKm } from "./util.js";
import { uid } from "./state.js";
import { avatar, ownerLabel, instagramLink } from "./profile.js";

const TAGS = ["c1", "c2", "c3", "c4"];
const BGS = ["var(--t1)", "var(--t2)", "var(--t3)", "var(--t4)"];

/* Accepts rows from the database (browse_pets/swipe_deck JSON or table rows). */
export function normalize(d) {
  const raw = d.photos || d.pet_photos || [];
  const photos = raw.slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || ((a.created_at || "") < (b.created_at || "") ? -1 : 1))
    .map((ph) => ({ id: ph.id, path: ph.path, thumb_path: ph.thumb_path || null }));
  return {
    id: d.id, owner_id: d.owner_id,
    name: clean(d.name, 40) || "Unnamed dog",
    species: clean(d.species, 20), breed: clean(d.breed, 40), age: clean(d.age, 20),
    tag: clean(d.tag, 30), bio: clean(d.bio, 300), area: clean(d.area, 60),
    postcode: clean(d.postcode, 4),
    looking: Array.isArray(d.looking) ? d.looking.filter((l) => LOOKS.includes(l)) : [],
    energy: ENERGY.includes(d.energy) ? d.energy : null,
    owner: d.owner ? { name: clean(d.owner.name, 40), age: d.owner.age ? Number(d.owner.age) || null : null, avatar: d.owner.avatar || null, instagram: d.owner.instagram || null } : null,
    hidden: !!d.hidden,
    distance_km: d.distance_km == null ? null : Number(d.distance_km),
    photos
  };
}

function photoSrc(p, i, small) {
  const ph = p.photos && p.photos[i];
  if (!ph) return null;
  if (ph.src) return ph.src;
  return publicUrl(small && ph.thumb_path ? ph.thumb_path : ph.path);
}

export function photoEl(p, colorIndex, photoIndex, cls, small) {
  const src = photoSrc(p, photoIndex || 0, small);
  if (src) {
    const im = el("img", cls || null);
    im.src = src;
    im.alt = p.name + (p.breed ? ", " + p.breed : "");
    im.draggable = false;
    im.decoding = "async";
    return im;
  }
  const ph = el("div", "nophoto" + (cls ? " " + cls : ""), (p.name || "?").charAt(0).toUpperCase());
  ph.style.background = BGS[colorIndex % 4];
  ph.setAttribute("aria-hidden", "true");
  return ph;
}

/* photo area with tap-to-flip through photos and dots */
export function gallery(p, colorIndex, cls) {
  const wrap = el("div", "gallery");
  let i = 0;
  const n = (p.photos || []).length;
  const img = photoEl(p, colorIndex, 0, cls);
  wrap.appendChild(img);
  if (n > 1) {
    const dots = el("div", "dots");
    for (let k = 0; k < n; k++) dots.appendChild(el("span", k === 0 ? "on" : ""));
    wrap.appendChild(dots);
    const prev = button("gal-nav gal-prev", "");
    const next = button("gal-nav gal-next", "");
    prev.setAttribute("aria-label", "Previous photo");
    next.setAttribute("aria-label", "Next photo");
    const show = (j) => {
      i = (j + n) % n;
      img.src = photoSrc(p, i);
      Array.from(dots.children).forEach((d, k) => { d.className = k === i ? "on" : ""; });
    };
    prev.addEventListener("click", (e) => { e.stopPropagation(); show(i - 1); });
    next.addEventListener("click", (e) => { e.stopPropagation(); show(i + 1); });
    wrap.appendChild(prev);
    wrap.appendChild(next);
    wrap.flip = (dir) => show(i + dir);
  }
  return wrap;
}

export function cardBody(p, i, opts = {}) {
  const b = el("div", "card-body");
  if (!opts.preview && uid() && p.owner_id === uid()) b.appendChild(el("span", "mine", "Your dog"));
  b.appendChild(el("strong", null, p.name));
  if (!opts.noOwner) {
    const o = ownerBadge(p, "owner-line", "av-s");
    if (o) b.appendChild(o);
  }
  const meta = [p.breed || p.species, formatAge(p.age), p.energy].filter(Boolean).join(" · ");
  if (meta) b.appendChild(el("span", "meta", meta));
  const where = [p.area, formatKm(p.distance_km)].filter(Boolean).join(" · ");
  if (where) b.appendChild(el("span", "meta", where));
  const tags = el("div", "tags");
  if (p.tag) tags.appendChild(el("span", "tag " + TAGS[i % 4], p.tag));
  p.looking.forEach((l) => tags.appendChild(el("span", "look", l)));
  b.appendChild(tags);
  if (opts.full && p.bio) b.appendChild(el("p", "bio", p.bio));
  if ((opts.full || opts.preview) && p.owner && p.owner.instagram) {
    const ig = instagramLink(p.owner.instagram);
    if (ig) {
      if (opts.preview) ig.addEventListener("click", (e) => e.preventDefault());
      b.appendChild(ig);
    }
  }
  return b;
}

export function card(p, i, opts = {}) {
  const a = el("article", "card");
  if (opts.preview) a.appendChild(gallery(p, i));
  else {
    const im = photoEl(p, i, 0, null, true);
    if (im.tagName === "IMG") im.loading = "lazy";
    a.appendChild(im);
    if (p.photos.length > 1) a.appendChild(el("span", "count-badge", p.photos.length + " photos"));
  }
  a.appendChild(cardBody(p, i, opts));
  if (!opts.preview && opts.onOpen) {
    a.tabIndex = 0;
    a.setAttribute("role", "button");
    a.setAttribute("aria-label", "View " + p.name);
    a.classList.add("clickable");
    a.addEventListener("click", () => opts.onOpen(p));
    a.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); opts.onOpen(p); } });
  }
  return a;
}

/* "[photo] with Sam, 26" */
export function ownerBadge(p, cls, avCls) {
  if (!p.owner || !p.owner.name) return null;
  const line = el("span", cls);
  line.appendChild(avatar(p.owner.name, p.owner.avatar, avCls));
  line.appendChild(el("span", null, "with " + ownerLabel(p.owner)));
  return line;
}
