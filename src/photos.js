/* Photo handling. Everything becomes JPEG in the browser before upload:
   JPG/PNG/WebP directly, HEIC/HEIF (iPhone "IMG_" files) via heic-to when the
   browser can't open them itself, and PDFs by drawing their first page.
   Each photo is saved twice: full size (1400px) and a thumbnail (480px). */
import { sb, BUCKET, MAX_PHOTOS } from "./config.js";
import { el, button, uuid } from "./util.js";
import { uid } from "./state.js";

export const PHOTO_ACCEPT = "image/*,.heic,.heif,.pdf,application/pdf";
const MAX_FILE = 30 * 1024 * 1024;
const FULL = 1400, THUMB = 480;

function fileKind(file) {
  const n = (file.name || "").toLowerCase(), t = (file.type || "").toLowerCase();
  if (t === "application/pdf" || /\.pdf$/.test(n)) return "pdf";
  if (/hei[cf]/.test(t) || /\.(heic|heif)$/.test(n)) return "heic";
  if (/^image\//.test(t) || /\.(jpe?g|png|webp|gif|bmp|avif)$/.test(n)) return "image";
  return null;
}

function decode(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("could not read")); };
    img.src = url;
  });
}

function toJpeg(source, w, h, max) {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => {
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("could not read"))), "image/jpeg", max === THUMB ? 0.78 : 0.85);
  });
}

async function both(source, w, h) {
  const [full, thumb] = await Promise.all([toJpeg(source, w, h, FULL), toJpeg(source, w, h, THUMB)]);
  return { full, thumb };
}

async function fromImage(file) {
  const img = await decode(file);
  return both(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
}

async function fromPdf(file) {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")
  ]);
  const lib = pdfjs.default && pdfjs.default.getDocument ? pdfjs.default : pdfjs;
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(4, FULL / Math.max(base.width, base.height)) });
  const c = document.createElement("canvas");
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return both(c, c.width, c.height);
}

async function fromHeic(file) {
  try { return await fromImage(file); } catch (e) { /* not Safari: convert below */ }
  let mod;
  try { mod = await import("heic-to/csp"); } catch (e) { throw new Error("converter unavailable"); }
  const jpeg = await mod.heicTo({ blob: file, type: "image/jpeg", quality: 0.9 });
  return fromImage(jpeg);
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timed out")), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/* any supported file → { full, thumb } JPEG blobs */
export function convert(file) {
  if (!file) return Promise.reject(new Error("unsupported"));
  if (file.size > MAX_FILE) return Promise.reject(new Error("file too large"));
  const kind = fileKind(file);
  if (kind === "pdf") return withTimeout(fromPdf(file), 90000);
  if (kind === "heic") return withTimeout(fromHeic(file), 90000);
  if (kind === "image") return withTimeout(fromImage(file), 60000);
  return Promise.reject(new Error("unsupported"));
}

export function photoProblem(errs) {
  if (!errs.length) return "";
  if (errs.some((e) => /too large/.test(e.message))) return "Some files were over 30 MB, so we skipped them.";
  if (errs.some((e) => /unsupported/.test(e.message))) return "Some files weren't photos or PDFs, so we skipped them. Use JPG, PNG, HEIC or PDF.";
  return "We couldn't open some files. Try saving them as JPG and adding them again.";
}

/* Upload one converted photo (full + thumbnail) and record it. */
export async function uploadPhoto(petId, photo, position) {
  const base = uid() + "/" + petId + "/" + uuid();
  const path = base + ".jpg", thumbPath = base + "_t.jpg";
  const store = sb.storage.from(BUCKET);
  const a = await store.upload(path, photo.full, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
  if (a.error) throw a.error;
  const b = await store.upload(thumbPath, photo.thumb, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
  const thumb = b.error ? null : thumbPath;
  const r = await sb.from("pet_photos").insert({ pet_id: petId, path, thumb_path: thumb, position });
  if (r.error) { store.remove([path, thumbPath]); throw r.error; }
  return path;
}

/* The photo manager used by "add pet" and "edit pet".
   items: [{ src }], handlers: { add(files), remove(i), cover(i) } */
export function renderPhotoGrid(box, items, h, busy) {
  box.textContent = "";
  items.forEach((it, i) => {
    const tile = el("div", "ph-tile");
    const im = el("img");
    im.src = it.src;
    im.alt = "Photo " + (i + 1);
    tile.appendChild(im);
    if (i === 0) tile.appendChild(el("span", "ph-badge", "Cover"));
    const bar = el("div", "ph-bar");
    if (i > 0) bar.appendChild(button("ph-btn", "Make cover", () => h.cover(i)));
    bar.appendChild(button("ph-btn", "Remove", () => h.remove(i)));
    tile.appendChild(bar);
    box.appendChild(tile);
  });
  if (items.length >= MAX_PHOTOS) return;
  const add = el("label", "ph-add");
  const inputId = box.id + "-input";
  add.setAttribute("for", inputId);
  add.appendChild(el("strong", null, busy ? "Uploading…" : "+ Add photo"));
  add.appendChild(el("span", "hint", "JPG, PNG, HEIC or PDF · " + (MAX_PHOTOS - items.length) + " left"));
  const input = el("input");
  input.type = "file";
  input.id = inputId;
  input.accept = PHOTO_ACCEPT;
  input.multiple = true;
  input.disabled = !!busy;
  const take = (list) => {
    const files = Array.from(list || []).slice(0, MAX_PHOTOS - items.length);
    if (files.length) h.add(files);
  };
  input.addEventListener("change", () => take(input.files));
  add.appendChild(input);
  ["dragenter", "dragover"].forEach((t) => add.addEventListener(t, (ev) => { ev.preventDefault(); add.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => add.addEventListener(t, (ev) => { ev.preventDefault(); add.classList.remove("over"); }));
  add.addEventListener("drop", (ev) => take(ev.dataTransfer && ev.dataTransfer.files));
  box.appendChild(add);
}
