/* Matches and the built-in chat: conversation list, live messages, typing and "seen"
   (live, between people who are both online), unread badges, unmatch, report a chat,
   and the "It's a match!" moment. Members never see each other's emails. */
import { sb } from "./config.js";
import { $, el, button, clean, setMsg, toast, friendly, shortTime } from "./util.js";
import { state, uid, myPets, petById } from "./state.js";
import { openModal, closeModals, registerAction } from "./modals.js";
import { photoEl } from "./cards.js";
import { openAuth, loadBlocks } from "./auth.js";
import { startAddPet } from "./addpet.js";
import { startSwipe, showTop } from "./swipe.js";
import { renderGrid } from "./pets.js";
import { track } from "./analytics.js";
import { avatar } from "./profile.js";

const SUGGEST = ["Walk this weekend? 🐾", "Coffee and a lap of the park?", "Which park do you go to?", "Coming to a hangout this week?"];
const GROUP_MS = 5 * 60 * 1000;   // messages closer than this sit together
const TYPING_MS = 4500;           // how long "typing…" lasts without a new signal

function convoPet(row) {
  return { name: row.their_pet_name, breed: row.their_breed, photos: row.their_photo_path ? [{ path: row.their_photo_path }] : [] };
}

/* dog photo with the owner's face in the corner */
function duo(pet, ownerName, ownerAvatar, i, cls) {
  const w = el("div", "thumb-wrap");
  w.appendChild(photoEl(pet, i, 0, cls, true));
  if (ownerName || ownerAvatar) w.appendChild(avatar(ownerName, ownerAvatar));
  return w;
}

/* round face for lists and the chat header: the dog, with the owner's face as a badge */
function face(row, i, size) {
  const w = el("div", "face face-" + (size || "m"));
  w.appendChild(photoEl(convoPet(row), i || 0, 0, "face-img", true));
  if (row.their_owner_name || row.their_owner_avatar) w.appendChild(avatar(row.their_owner_name, row.their_owner_avatar, "face-badge"));
  return w;
}

/* "Omar & Noodle" */
function names(row) {
  const o = clean(row.their_owner_name, 40), d = clean(row.their_pet_name, 40);
  return o ? o + " & " + d : d;
}

function firstName(row) { return clean(row.their_owner_name, 40) || clean(row.their_pet_name, 40); }

/* ── conversation list + unread badge ── */
let convoLoading = null;
export function loadConversations() {
  if (!uid()) { state.convos = []; renderBadge(); return Promise.resolve([]); }
  if (convoLoading) return convoLoading;
  convoLoading = sb.rpc("my_conversations").then((r) => {
    convoLoading = null;
    if (r.error) return state.convos;
    state.convos = r.data || [];
    renderBadge();
    if (pageOpen()) drawConversations();
    return state.convos;
  });
  return convoLoading;
}

function renderBadge() {
  const n = state.convos.reduce((sum, c) => sum + (c.unread || 0), 0);
  const b = $("nav-unread");
  b.textContent = n > 99 ? "99+" : String(n);
  b.hidden = !n;
  b.setAttribute("aria-label", n + " unread");
}

/* ── the Messages page ── */
const PAGE = "#messages";
function pageOpen() { const p = $("messages"); return !!p && !p.hidden; }
function chatShown() { return pageOpen() && !!state.chat; }
function go(hash, replace) {
  if (location.hash === hash) return;
  if (replace) history.replaceState(null, "", hash); else history.pushState(null, "", hash);
}
function fitPage() {
  const h = document.querySelector(".top-band");
  document.documentElement.style.setProperty("--head-h", (h ? h.offsetHeight : 0) + "px");
}
function openPage() {
  if (!pageOpen()) {
    closeModals();
    $("messages").hidden = false;
    document.body.classList.add("on-messages");
    window.scrollTo(0, 0);
  }
  fitPage();
}
export function closePage() {
  if (!pageOpen()) return;
  closeChat();
  $("messages").hidden = true;
  document.body.classList.remove("on-messages", "in-chat");
  if (location.hash.startsWith(PAGE)) history.replaceState(null, "", location.pathname + location.search);
}
function showList() {
  $("chat-view").hidden = true;
  $("chat-none").hidden = false;
  document.body.classList.remove("in-chat");
  markActive();
}
function markActive() {
  const id = state.chat && state.chat.id;
  document.querySelectorAll("#messages [data-match]").forEach((b) => {
    const on = b.dataset.match === id;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
  });
}

export function showMatches(fromHistory) {
  if (!uid()) { state.afterAuth = "matches"; openAuth("login", "Log in to see your messages."); return; }
  closeChat();
  openPage();
  showList();
  if (fromHistory !== true) go(PAGE, location.hash.startsWith(PAGE + "/"));
  const list = $("matches-list");
  if (!state.convos.length) { list.textContent = ""; list.appendChild(el("p", "inbox-empty", "Loading your messages…")); }
  loadConversations().then(drawConversations);
}

function emptyInbox(list, text, label, fn) {
  const box = el("div", "inbox-empty");
  box.appendChild(el("span", "inbox-empty-icon", "🐾"));
  box.appendChild(el("p", null, text));
  box.appendChild(button("btn btn-red", label, fn));
  list.appendChild(box);
}

function drawConversations() {
  const list = $("matches-list"), strip = $("match-strip");
  list.textContent = "";
  strip.textContent = "";
  $("new-matches").hidden = true;
  $("convos-label").hidden = true;
  if (!myPets().length) {
    emptyInbox(list, "Add your dog and start swiping. When you like each other, you can chat here and plan a meetup.", "Add your dog", startAddPet);
    return;
  }
  if (!state.convos.length) {
    emptyInbox(list, "No matches yet. When someone you liked likes you back, you can chat here.", "Start swiping", startSwipe);
    return;
  }
  const fresh = state.convos.filter((c) => !c.last_body);
  const chats = state.convos.filter((c) => c.last_body);
  if (fresh.length) {
    $("new-matches").hidden = false;
    fresh.forEach((c, i) => {
      const b = button("strip-item", null, () => openChat(c.match_id));
      b.dataset.match = c.match_id;
      b.setAttribute("aria-label", "New match: " + names(c));
      b.appendChild(face(c, i, "l"));
      b.appendChild(el("span", "strip-name", firstName(c)));
      strip.appendChild(b);
    });
  }
  if (chats.length) $("convos-label").hidden = !fresh.length;
  if (!chats.length) {
    list.appendChild(el("p", "inbox-hint", "Tap a new match above to say hi."));
    return;
  }
  chats.forEach((c, i) => {
    const item = button("convo-row" + (c.unread ? " unread" : ""), null, () => openChat(c.match_id));
    item.dataset.match = c.match_id;
    item.appendChild(face(c, i, "m"));
    const info = el("div", "convo-info");
    const top = el("div", "convo-top");
    top.appendChild(el("strong", "convo-name", names(c)));
    top.appendChild(el("span", "convo-time", shortTime(c.last_at || c.matched_at)));
    info.appendChild(top);
    const bottom = el("div", "convo-bottom");
    bottom.appendChild(el("span", "convo-preview", (c.last_mine ? "You: " : "") + c.last_body));
    if (c.unread) {
      const bd = el("span", "unread-count", c.unread > 99 ? "99+" : String(c.unread));
      bd.setAttribute("aria-label", c.unread + " unread");
      bottom.appendChild(bd);
    }
    info.appendChild(bottom);
    item.appendChild(info);
    list.appendChild(item);
  });
  markActive();
}

/* ── one conversation ── */
export function openChat(matchId, fromHistory) {
  if (!uid()) { state.afterAuth = "matches"; openAuth("login", "Log in to see your messages."); return; }
  const row = state.convos.find((c) => c.match_id === matchId);
  if (!row) {
    loadConversations().then(() => {
      if (state.convos.some((c) => c.match_id === matchId)) openChat(matchId, fromHistory);
      else { toast("That conversation has closed."); showMatches(); }
    });
    return;
  }
  closeChat();
  state.chat = { id: matchId, row, msgs: [], seen: {}, pending: [], channel: null, loaded: false,
                 theirRead: 0, typing: false, typingTimer: null, online: false, lastTypingSent: 0 };
  const ph = $("chat-photo");
  ph.textContent = "";
  ph.appendChild(face(row, 0, "s"));
  $("chat-title").textContent = names(row);
  drawStatus();
  $("chat-contact").textContent = "For everyone's safety, The Dog Club never shares email addresses. Meet somewhere public the first time.";
  closeMenu();
  const un = $("chat-unmatch");
  un.dataset.confirm = "";
  un.textContent = "Unmatch";
  setMsg("chat-err", "");
  $("chat-input").value = "";
  $("chat-input").disabled = false;
  autoGrow();
  $("chat-suggest").textContent = "";
  $("chat-jump").hidden = true;
  const log = $("chat-log");
  log.textContent = "";
  log.appendChild(el("div", "chat-loading", ""));
  const wasPage = pageOpen();
  openPage();
  $("chat-none").hidden = true;
  $("chat-view").hidden = false;
  document.body.classList.add("in-chat");
  autoGrow();
  if (fromHistory !== true) go(PAGE + "/" + matchId, wasPage && location.hash.startsWith(PAGE + "/"));
  if (!state.convos.length || !$("matches-list").childElementCount) drawConversations(); else markActive();
  if (window.matchMedia && matchMedia("(hover: hover)").matches) setTimeout(() => $("chat-input").focus(), 50);

  const id = matchId;
  sb.from("messages").select("id, sender_id, body, created_at")
    .eq("match_id", id).order("id", { ascending: false }).limit(200)
    .then((r) => {
      if (!state.chat || state.chat.id !== id) return;
      if (r.error) { log.textContent = ""; log.appendChild(el("p", "chat-empty", "We couldn't load this chat. Close it and try again.")); return; }
      (r.data || []).reverse().forEach(addMsg);
      state.chat.loaded = true;
      drawChat(true);
      markRead();
    });

  const me = uid();
  const ch = sb.channel("chat-" + id, { config: { presence: { key: me }, broadcast: { self: false } } });
  ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "match_id=eq." + id }, (payload) => {
      if (!state.chat || state.chat.id !== id) return;
      const m = payload.new || {};
      if (m.sender_id !== me) setTyping(false);
      if (addMsg(m)) { drawChat(); markRead(); }
    })
    .on("broadcast", { event: "typing" }, (p) => {
      if (!state.chat || state.chat.id !== id || !p.payload || p.payload.user === me) return;
      setTyping(!!p.payload.on);
    })
    .on("broadcast", { event: "read" }, (p) => {
      if (!state.chat || state.chat.id !== id || !p.payload || p.payload.user === me) return;
      const n = Number(p.payload.last) || 0;
      if (n > state.chat.theirRead) { state.chat.theirRead = n; drawChat(); }
    })
    .on("presence", { event: "sync" }, () => {
      if (!state.chat || state.chat.id !== id) return;
      const wasOnline = state.chat.online;
      state.chat.online = Object.keys(ch.presenceState()).some((k) => k !== me);
      if (!state.chat.online) setTyping(false);
      drawStatus();
      if (state.chat.online && !wasOnline) sendRead(); // let them know what I've seen
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED" && state.chat && state.chat.id === id) {
        ch.track({ at: Date.now() }).catch(() => {});
        sendRead();
      }
    });
  state.chat.channel = ch;
}

export function closeChat() {
  const c = state.chat;
  if (c) {
    clearTimeout(c.typingTimer);
    if (c.channel) { sendTyping(false); sb.removeChannel(c.channel); }
  }
  state.chat = null;
  closeMenu();
}

function addMsg(m) {
  if (!m || !state.chat || state.chat.seen[m.id]) return false;
  state.chat.seen[m.id] = true;
  // my message coming back from the server replaces its "sending" copy
  if (m.sender_id === uid()) {
    const i = state.chat.pending.findIndex((p) => p.body === String(m.body || "") && p.status !== "failed");
    if (i >= 0) state.chat.pending.splice(i, 1);
  }
  state.chat.msgs.push({ id: m.id, sender_id: m.sender_id, body: String(m.body || ""), created_at: m.created_at });
  state.chat.msgs.sort((a, b) => a.id - b.id);
  return true;
}

/* ── status line: typing… / online / about them ── */
function drawStatus() {
  const c = state.chat;
  if (!c) return;
  const s = $("chat-sub");
  s.classList.toggle("live", c.typing || c.online);
  if (c.typing) s.textContent = "typing…";
  else if (c.online) s.textContent = "Online now";
  else s.textContent = [clean(c.row.their_breed, 40), clean(c.row.their_area, 60).split(",")[0]].filter(Boolean).join(" · ") || "Matched with " + clean(c.row.my_pet_name, 40);
}

function setTyping(on) {
  const c = state.chat;
  if (!c) return;
  clearTimeout(c.typingTimer);
  if (on) c.typingTimer = setTimeout(() => setTyping(false), TYPING_MS);
  if (c.typing === on) return;
  c.typing = on;
  drawStatus();
  drawChat();
}

function sendTyping(on) {
  const c = state.chat;
  if (!c || !c.channel) return;
  const now = Date.now();
  if (on && now - c.lastTypingSent < 2500) return;
  c.lastTypingSent = on ? now : 0;
  c.channel.send({ type: "broadcast", event: "typing", payload: { user: uid(), on } }).catch(() => {});
}

function sendRead() {
  const c = state.chat;
  if (!c || !c.channel || !c.msgs.length || document.hidden) return;
  c.channel.send({ type: "broadcast", event: "read", payload: { user: uid(), last: c.msgs[c.msgs.length - 1].id } }).catch(() => {});
}

/* ── drawing the conversation ── */
function dayLabel(d) {
  const today = new Date(), y = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  const opts = { weekday: "short", day: "numeric", month: "short" };
  if (d.getFullYear() !== today.getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString("en-AU", opts);
}

function clock(d) { return d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ").toLowerCase(); }

/* up to 3 emoji and nothing else → shown big, without a bubble */
function emojiOnly(t) {
  const s = t.replace(/\s/g, "");
  if (!s || s.length > 24 || /[\p{L}\p{N}]/u.test(s.replace(/\p{Extended_Pictographic}/gu, ""))) return false;
  const n = (s.match(/\p{Extended_Pictographic}/gu) || []).length;
  return n >= 1 && n <= 3;
}

function hello() {
  const c = state.chat, row = c.row;
  const box = el("div", "chat-hello");
  const pics = el("div", "hello-pics");
  const mine = petById(row.my_pet_id);
  if (mine) pics.appendChild(photoEl(mine, 0, 0, "hello-pic", true));
  pics.appendChild(photoEl(convoPet(row), 1, 0, "hello-pic", true));
  box.appendChild(pics);
  box.appendChild(el("strong", null, "You matched with " + names(row) + "!"));
  box.appendChild(el("p", null, "Say hi to " + firstName(row) + " and plan a meetup somewhere public."));
  return box;
}

function drawSuggestions() {
  const box = $("chat-suggest");
  box.textContent = "";
  const c = state.chat;
  if (!c || !c.loaded || c.msgs.some((m) => m.sender_id === uid()) || c.pending.length) return;
  SUGGEST.forEach((t) => box.appendChild(button("chip-suggest", t, () => {
    const input = $("chat-input");
    input.value = t;
    autoGrow();
    input.focus();
  })));
}

function bubbleRow(m, mine, pos, showFace, extra) {
  const r = el("div", "msg " + (mine ? "me" : "them") + " " + pos);
  if (!mine) {
    const slot = el("div", "msg-face");
    if (showFace) slot.appendChild(avatar(state.chat.row.their_owner_name, state.chat.row.their_owner_avatar));
    r.appendChild(slot);
  }
  const big = emojiOnly(m.body);
  const b = el("div", "bubble" + (big ? " emoji" : "") + (m.status === "failed" ? " failed" : "") + (m.status === "sending" ? " sending" : ""));
  b.appendChild(document.createTextNode(m.body));
  if (m.created_at) b.title = new Date(m.created_at).toLocaleString("en-AU");
  r.appendChild(b);
  if (extra) r.appendChild(extra);
  return r;
}

function drawChat(forceBottom) {
  const c = state.chat;
  if (!c) return;
  const log = $("chat-log");
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 120;
  const prevLast = log.dataset.last || "";
  log.textContent = "";
  drawSuggestions();
  if (!c.loaded) { log.appendChild(el("div", "chat-loading", "")); return; }
  const me = uid();
  const all = c.msgs.concat(c.pending);
  if (!all.length && !c.typing) { log.appendChild(hello()); log.dataset.last = ""; return; }
  if (c.msgs.length < 200) log.appendChild(hello());

  // index of my last delivered message, for "Seen" / "Sent"
  let myLast = -1;
  c.msgs.forEach((m, i) => { if (m.sender_id === me) myLast = i; });
  let lastDay = "";
  all.forEach((m, i) => {
    const d = m.created_at ? new Date(m.created_at) : new Date();
    const day = d.toDateString();
    if (day !== lastDay) {
      lastDay = day;
      log.appendChild(el("div", "day", dayLabel(d)));
    }
    const prev = all[i - 1], next = all[i + 1];
    const t = (x) => (x && x.created_at ? new Date(x.created_at).getTime() : Date.now());
    const joinPrev = prev && prev.sender_id === m.sender_id && new Date(t(prev)).toDateString() === day && t(m) - t(prev) < GROUP_MS;
    const joinNext = next && next.sender_id === m.sender_id && new Date(t(next)).toDateString() === day && t(next) - t(m) < GROUP_MS;
    const pos = joinPrev && joinNext ? "mid" : joinPrev ? "end" : joinNext ? "start" : "solo";
    const mine = m.sender_id === me;
    let meta = null;
    if (m.status === "failed") {
      meta = el("div", "msg-meta fail");
      meta.appendChild(el("span", null, "Not sent · "));
      meta.appendChild(button("linkish small", "Retry", () => retry(m)));
      meta.appendChild(el("span", null, " · "));
      meta.appendChild(button("linkish small", "Delete", () => { c.pending = c.pending.filter((x) => x !== m); drawChat(); }));
    } else if (m.status === "sending") {
      if (!joinNext) meta = el("div", "msg-meta", "Sending…");
    } else if (!joinNext) {
      let text = clock(d);
      if (mine && i === myLast && !c.pending.length) text += c.theirRead >= m.id ? " · Seen" : " · Sent";
      meta = el("div", "msg-meta", text);
    }
    log.appendChild(bubbleRow(m, mine, pos, !mine && !joinNext, null));
    if (meta) {
      const wrap = el("div", "msg-meta-row " + (mine ? "me" : "them"));
      wrap.appendChild(meta);
      log.appendChild(wrap);
    }
  });
  if (c.typing) {
    const r = el("div", "msg them solo typing-row");
    const slot = el("div", "msg-face");
    slot.appendChild(avatar(c.row.their_owner_name, c.row.their_owner_avatar));
    r.appendChild(slot);
    const b = el("div", "bubble typing");
    b.setAttribute("aria-label", firstName(c.row) + " is typing");
    for (let k = 0; k < 3; k++) b.appendChild(el("span"));
    r.appendChild(b);
    log.appendChild(r);
  }
  const last = all[all.length - 1];
  const lastKey = last ? String(last.id || last.tmp) : "";
  const fromMe = last && last.sender_id === me;
  if (forceBottom || nearBottom || fromMe) {
    log.scrollTop = log.scrollHeight;
    $("chat-jump").hidden = true;
  } else if (lastKey !== prevLast) {
    $("chat-jump").hidden = false;
  }
  log.dataset.last = lastKey;
}

let readTimer = null;
function markRead() {
  if (!state.chat || !state.chat.msgs.length || document.hidden) return;
  const id = state.chat.id, last = state.chat.msgs[state.chat.msgs.length - 1].id;
  clearTimeout(readTimer);
  readTimer = setTimeout(() => {
    sendRead();
    sb.rpc("mark_read", { p_match: id, p_last: last }).then(() => {
      state.convos.forEach((c) => { if (c.match_id === id) c.unread = 0; });
      renderBadge();
    });
  }, 300);
}

function chatClosed() {
  setMsg("chat-err", "This conversation has closed. The other person may have unmatched.");
  $("chat-input").disabled = true;
  $("chat-send").disabled = true;
  loadConversations();
}

function autoGrow() {
  const t = $("chat-input");
  t.style.height = "auto";
  // measuring while the chat is still hidden gives 0: leave the CSS height alone then
  t.style.height = t.scrollHeight ? Math.min(140, t.scrollHeight) + "px" : "";
  $("chat-send").disabled = !t.value.trim() || t.disabled;
}

/* ── sending: show it straight away, then confirm ── */
async function deliver(p) {
  const c = state.chat;
  const id = c.id;
  const ctrl = window.AbortController ? new AbortController() : null;
  const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 20000);
  let q = sb.from("messages").insert({ match_id: id, body: p.body }).select("id, sender_id, body, created_at");
  if (ctrl) q = q.abortSignal(ctrl.signal);
  let r;
  try { r = await q.single(); } catch (err) { r = { error: err || { message: "network" } }; }
  clearTimeout(timer);
  if (r.error && ctrl && ctrl.signal.aborted) r.error = { message: "Failed to fetch" };
  if (!state.chat || state.chat.id !== id) return;
  if (r.error) {
    const msg = r.error.message || "";
    if (/row-level security|violates|closed/i.test(msg)) { c.pending = c.pending.filter((x) => x !== p); drawChat(); chatClosed(); return; }
    p.status = "failed";
    setMsg("chat-err", /too fast/i.test(msg) ? "You're sending messages too fast. Wait a moment, then tap Retry." : friendly(r.error, "That message didn't send. Check your connection, then tap Retry."));
    drawChat();
    return;
  }
  track("message_sent");
  c.pending = c.pending.filter((x) => x !== p);
  addMsg(r.data);
  drawChat();
  markRead();
}

function send(e) {
  e.preventDefault();
  const c = state.chat;
  if (!c) return;
  const input = $("chat-input");
  const body = input.value.replace(/\s+$/, "").replace(/^\s+\n/, "").slice(0, 2000);
  if (!body.trim()) return;
  setMsg("chat-err", "");
  const p = { tmp: "t" + Date.now() + Math.random(), sender_id: uid(), body, created_at: new Date().toISOString(), status: "sending" };
  c.pending.push(p);
  input.value = "";
  autoGrow();
  sendTyping(false);
  drawChat(true);
  input.focus();
  deliver(p);
}

function retry(p) {
  if (!state.chat) return;
  setMsg("chat-err", "");
  p.status = "sending";
  drawChat(true);
  deliver(p);
}

/* ── options menu ── */
function closeMenu() {
  const m = $("chat-menu");
  if (!m) return;
  m.hidden = true;
  $("chat-options").setAttribute("aria-expanded", "false");
}

/* ── live unread badges: any new message I'm allowed to see ── */
export function subscribeInbox() {
  if (state.inbox || !uid()) return;
  let t = null;
  state.inbox = sb.channel("inbox-" + uid())
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
      const m = payload.new || {};
      if (m.sender_id === uid()) return;
      if (state.chat && state.chat.id === m.match_id && chatShown() && !document.hidden) return;
      clearTimeout(t);
      t = setTimeout(async () => {
        await loadConversations();
        const c = state.convos.find((x) => x.match_id === m.match_id);
        if (c && !pageOpen()) toast("New message from " + firstName(c) + ".");
      }, 300);
    })
    .subscribe();
}

export function unsubscribeInbox() {
  if (state.inbox) sb.removeChannel(state.inbox);
  state.inbox = null;
  closePage();
  state.convos = [];
  renderBadge();
}

/* ── the "It's a match!" moment ── */
export function celebrate(p) {
  const me = petById(state.activePet);
  const prof = state.profile || {};
  const photos = $("match-photos");
  photos.textContent = "";
  if (me) photos.appendChild(duo(me, prof.display_name, prof.avatar_path, 0, "match-photo"));
  photos.appendChild(duo(p, p.owner && p.owner.name, p.owner && p.owner.avatar, 1, "match-photo"));
  const them = p.owner && p.owner.name ? p.owner.name + " and " + p.name : p.name;
  $("match-text").textContent = "You and " + them + " both said yes. Say hi and plan a one-on-one meetup somewhere public.";
  $("match-contact").textContent = "";
  state.matchPet = p.id;
  track("match");
  openModal("m-match");
  loadConversations();
}

export function initChat() {
  const input = $("chat-input");
  $("chat-form").addEventListener("submit", send);
  input.addEventListener("input", () => { autoGrow(); if (input.value.trim()) sendTyping(true); else sendTyping(false); });
  input.addEventListener("blur", () => sendTyping(false));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("chat-form").requestSubmit(); }
  });
  $("chat-log").addEventListener("scroll", () => {
    const log = $("chat-log");
    if (log.scrollHeight - log.scrollTop - log.clientHeight < 60) $("chat-jump").hidden = true;
  }, { passive: true });
  $("chat-jump").addEventListener("click", () => {
    const log = $("chat-log");
    log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
    $("chat-jump").hidden = true;
  });
  $("chat-options").addEventListener("click", (e) => {
    e.stopPropagation();
    const m = $("chat-menu");
    m.hidden = !m.hidden;
    $("chat-options").setAttribute("aria-expanded", String(!m.hidden));
  });
  document.addEventListener("click", (e) => {
    if (!$("chat-menu").hidden && !e.target.closest("#chat-menu, #chat-options")) closeMenu();
  });
  $("chat-unmatch").addEventListener("click", async function () {
    const c = state.chat;
    if (!c) return;
    if (this.dataset.confirm !== "1") { this.dataset.confirm = "1"; this.textContent = "Tap again to unmatch. The chat closes for both of you."; return; }
    const r = await sb.rpc("unmatch", { p_mine: c.row.my_pet_id, p_theirs: c.row.their_pet_id });
    if (r.error) { setMsg("chat-err", friendly(r.error, "We couldn't unmatch. Try again.")); return; }
    toast("Unmatched. The chat is closed.");
    closeChat();
    state.convos = state.convos.filter((x) => x.match_id !== c.id);
    showMatches();
  });
  $("chat-report").addEventListener("click", () => {
    if (!state.chat) return;
    closeMenu();
    $("chatreport-form").reset();
    setMsg("chatreport-err", "");
    state.reportingChat = state.chat.id;
    openModal("m-chatreport");
  });
  $("chatreport-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = state.reportingChat;
    if (!id) return;
    const reason = (document.querySelector("#chatreport-form input[name=creason]:checked") || {}).value || "Other";
    const block = $("chatreport-block").checked;
    const r = await sb.rpc("report_chat", { p_match: id, p_reason: reason, p_details: clean($("chatreport-details").value, 500) || null, p_block: block });
    if (r.error) { setMsg("chatreport-err", friendly(r.error, "We couldn't send that report. Try again.")); return; }
    closeModals();
    closeChat();
    await Promise.all([loadBlocks(), loadConversations()]);
    renderGrid();
    if (block) { toast("Thanks. We've received your report, and the chat is closed."); showMatches(); }
    else { toast("Thanks. We've received your report."); openChat(id); }
  });
  $("match-chat").addEventListener("click", async () => {
    const pid = state.matchPet;
    await loadConversations();
    const c = state.convos.find((x) => x.their_pet_id === pid && x.my_pet_id === state.activePet)
      || state.convos.find((x) => x.their_pet_id === pid);
    if (c) openChat(c.match_id); else showMatches();
  });
  $("match-continue").addEventListener("click", () => { closePage(); openModal("m-swipe"); showTop(); });
  window.addEventListener("focus", () => { if (uid()) { loadConversations(); markRead(); } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && uid()) { loadConversations(); markRead(); } });
  registerAction("matches", showMatches);
  window.addEventListener("resize", () => { if (pageOpen()) fitPage(); });
  // the browser's Back and Forward buttons move between the list, a chat and the rest of the site
  window.addEventListener("popstate", routeFromUrl);
  window.addEventListener("hashchange", routeFromUrl);
}

/* #messages opens the list, #messages/<id> opens that chat, anything else leaves the page */
export function routeFromUrl() {
  const h = location.hash;
  if (!h.startsWith(PAGE)) {
    if (!pageOpen()) return;
    closePage();
    const t = h.length > 1 && document.getElementById(decodeURIComponent(h.slice(1)));
    if (t) t.scrollIntoView();
    return;
  }
  if (!uid()) return;
  const id = h.slice(PAGE.length + 1);
  if (id) { if (!state.chat || state.chat.id !== id) openChat(decodeURIComponent(id), true); }
  else if (state.chat || !pageOpen()) showMatches(true);
}
