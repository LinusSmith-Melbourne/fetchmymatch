/* Matches and the built-in chat: conversation list, live messages, unread badges,
   unmatch, report a chat, and the "It's a match!" moment. Owners never see emails. */
import { sb } from "./config.js";
import { $, el, button, clean, setMsg, toast, friendly, shortTime } from "./util.js";
import { state, uid, myPets, petById } from "./state.js";
import { openModal, closeModals, isOpen, registerAction, onClose } from "./modals.js";
import { photoEl } from "./cards.js";
import { openAuth, loadBlocks } from "./auth.js";
import { startAddPet } from "./addpet.js";
import { startSwipe, showTop } from "./swipe.js";
import { renderGrid } from "./pets.js";
import { track } from "./analytics.js";

function convoPet(row) {
  return { name: row.their_pet_name, breed: row.their_breed, photos: row.their_photo_path ? [{ path: row.their_photo_path }] : [] };
}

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
    if (isOpen("m-matches")) drawConversations();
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

export function showMatches() {
  if (!uid()) { state.afterAuth = "swipe"; openAuth("login", "Log in to see your messages."); return; }
  closeChat();
  openModal("m-matches");
  const list = $("matches-list");
  if (!state.convos.length) { list.textContent = ""; list.appendChild(el("p", "hint", "Loading your messages…")); }
  loadConversations().then(drawConversations);
}

function drawConversations() {
  const list = $("matches-list");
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
  state.convos.forEach((c, i) => {
    const item = button("list-item convo" + (c.unread ? " unread" : ""), null, () => openChat(c.match_id));
    item.appendChild(photoEl(convoPet(c), i, 0, "thumb"));
    const info = el("div", "list-info");
    const top = el("div", "convo-top");
    top.appendChild(el("strong", null, clean(c.their_pet_name, 40)));
    top.appendChild(el("span", "convo-time", shortTime(c.last_at || c.matched_at)));
    info.appendChild(top);
    info.appendChild(el("span", "meta", "Matched with " + clean(c.my_pet_name, 40) + (c.their_owner_name ? " · " + clean(c.their_owner_name, 40) : "")));
    info.appendChild(el("span", "preview-line", c.last_body ? (c.last_mine ? "You: " : "") + c.last_body : "New match! Say hi."));
    item.appendChild(info);
    if (c.unread) { const bd = el("span", "badge", String(c.unread)); bd.setAttribute("aria-label", c.unread + " unread"); item.appendChild(bd); }
    list.appendChild(item);
  });
}

/* ── one conversation ── */
export function openChat(matchId) {
  const row = state.convos.find((c) => c.match_id === matchId);
  if (!row) {
    loadConversations().then(() => {
      if (state.convos.some((c) => c.match_id === matchId)) openChat(matchId);
      else { toast("That conversation has closed."); showMatches(); }
    });
    return;
  }
  closeChat();
  state.chat = { id: matchId, row, msgs: [], seen: {}, channel: null };
  const ph = $("chat-photo");
  ph.textContent = "";
  ph.appendChild(photoEl(convoPet(row), 0, 0, "thumb"));
  $("chat-title").textContent = clean(row.their_pet_name, 40);
  $("chat-sub").textContent = [clean(row.their_owner_name, 40), "matched with " + clean(row.my_pet_name, 40)].filter(Boolean).join(" · ");
  $("chat-contact").textContent = "Keep your conversation here. For everyone's safety, Fetch my Match never shares email addresses or other contact details.";
  $("chat-menu").hidden = true;
  $("chat-options").setAttribute("aria-expanded", "false");
  const un = $("chat-unmatch");
  un.dataset.confirm = "";
  un.textContent = "Unmatch";
  setMsg("chat-err", "");
  $("chat-input").value = "";
  $("chat-input").disabled = false;
  $("chat-send").disabled = false;
  const log = $("chat-log");
  log.textContent = "";
  log.appendChild(el("p", "chat-empty", "Loading…"));
  openModal("m-chat");
  setTimeout(() => $("chat-input").focus(), 50);

  const id = matchId;
  sb.from("messages").select("id, sender_id, body, created_at")
    .eq("match_id", id).order("id", { ascending: false }).limit(200)
    .then((r) => {
      if (!state.chat || state.chat.id !== id) return;
      if (r.error) { log.textContent = ""; log.appendChild(el("p", "chat-empty", "We couldn't load this chat. Close it and try again.")); return; }
      (r.data || []).reverse().forEach(addMsg);
      drawChat();
      markRead();
    });
  state.chat.channel = sb.channel("chat-" + id)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "match_id=eq." + id }, (payload) => {
      if (!state.chat || state.chat.id !== id) return;
      if (addMsg(payload.new)) { drawChat(); markRead(); }
    })
    .subscribe();
}

export function closeChat() {
  if (state.chat && state.chat.channel) sb.removeChannel(state.chat.channel);
  state.chat = null;
}

function addMsg(m) {
  if (!m || !state.chat || state.chat.seen[m.id]) return false;
  state.chat.seen[m.id] = true;
  state.chat.msgs.push({ id: m.id, sender_id: m.sender_id, body: String(m.body || ""), created_at: m.created_at });
  state.chat.msgs.sort((a, b) => a.id - b.id);
  return true;
}

function drawChat() {
  const log = $("chat-log");
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.textContent = "";
  const msgs = state.chat.msgs;
  if (!msgs.length) {
    log.appendChild(el("p", "chat-empty", "You matched! Say hi to " + clean(state.chat.row.their_pet_name, 40) + "'s owner here and plan a meetup somewhere public."));
    return;
  }
  let lastDay = "";
  msgs.forEach((m) => {
    const d = new Date(m.created_at);
    const day = d.toDateString();
    if (day !== lastDay) {
      lastDay = day;
      log.appendChild(el("div", "day", day === new Date().toDateString() ? "Today" : d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })));
    }
    const b = el("div", "bubble " + (m.sender_id === uid() ? "mine" : "theirs"));
    b.appendChild(document.createTextNode(m.body));
    const tm = el("time", null, d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    tm.dateTime = m.created_at;
    b.appendChild(tm);
    log.appendChild(b);
  });
  if (nearBottom || msgs.length < 15 || msgs[msgs.length - 1].sender_id === uid()) log.scrollTop = log.scrollHeight;
}

let readTimer = null;
function markRead() {
  if (!state.chat || !state.chat.msgs.length || document.hidden) return;
  const id = state.chat.id, last = state.chat.msgs[state.chat.msgs.length - 1].id;
  clearTimeout(readTimer);
  readTimer = setTimeout(() => {
    sb.rpc("mark_read", { p_match: id, p_last: last }).then(() => {
      state.convos.forEach((c) => { if (c.match_id === id) c.unread = 0; });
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

function autoGrow() {
  const t = $("chat-input");
  t.style.height = "auto";
  t.style.height = Math.min(140, t.scrollHeight) + "px";
}

async function send(e) {
  e.preventDefault();
  if (!state.chat) return;
  const input = $("chat-input");
  const body = input.value.replace(/\s+$/, "").slice(0, 2000);
  if (!body.trim()) return;
  const btn = $("chat-send");
  btn.disabled = true;
  btn.textContent = "Sending…";
  setMsg("chat-err", "");
  const id = state.chat.id;
  const ctrl = window.AbortController ? new AbortController() : null;
  const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 20000);
  let q = sb.from("messages").insert({ match_id: id, body }).select("id, sender_id, body, created_at");
  if (ctrl) q = q.abortSignal(ctrl.signal);
  let r;
  try { r = await q.single(); } catch (err) { r = { error: err || { message: "network" } }; }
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
  track("message_sent");
  input.value = "";
  autoGrow();
  if (addMsg(r.data)) drawChat();
  markRead();
  input.focus();
}

/* ── live unread badges: any new message I'm allowed to see ── */
export function subscribeInbox() {
  if (state.inbox || !uid()) return;
  let t = null;
  state.inbox = sb.channel("inbox-" + uid())
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
      const m = payload.new || {};
      if (m.sender_id === uid()) return;
      if (state.chat && state.chat.id === m.match_id && isOpen("m-chat")) return;
      clearTimeout(t);
      t = setTimeout(async () => {
        await loadConversations();
        const c = state.convos.find((x) => x.match_id === m.match_id);
        if (c && !isOpen("m-matches")) toast("New message from " + clean(c.their_owner_name || c.their_pet_name, 40) + ".");
      }, 300);
    })
    .subscribe();
}

export function unsubscribeInbox() {
  if (state.inbox) sb.removeChannel(state.inbox);
  state.inbox = null;
  closeChat();
  state.convos = [];
  renderBadge();
}

/* ── the "It's a match!" moment ── */
export function celebrate(p) {
  const me = petById(state.activePet);
  const photos = $("match-photos");
  photos.textContent = "";
  if (me) photos.appendChild(photoEl(me, 0, 0, "match-photo"));
  photos.appendChild(photoEl(p, 1, 0, "match-photo"));
  $("match-text").textContent = (me ? me.name : "Your pet") + " and " + p.name + " both said yes. Say hi and plan a meetup somewhere public.";
  $("match-contact").textContent = "";
  state.matchPet = p.id;
  track("match");
  openModal("m-match");
  loadConversations();
}

export function initChat() {
  $("chat-form").addEventListener("submit", send);
  $("chat-input").addEventListener("input", autoGrow);
  $("chat-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("chat-form").requestSubmit(); }
  });
  $("chat-options").addEventListener("click", function () {
    const m = $("chat-menu");
    m.hidden = !m.hidden;
    this.setAttribute("aria-expanded", String(!m.hidden));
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
    closeChat();
    await Promise.all([loadBlocks(), loadConversations()]);
    renderGrid();
    if (block) { closeModals(); toast("Thanks. We've received your report, and the chat is closed."); }
    else { toast("Thanks. We've received your report."); openChat(id); }
  });
  $("match-chat").addEventListener("click", async () => {
    const pid = state.matchPet;
    await loadConversations();
    const c = state.convos.find((x) => x.their_pet_id === pid && x.my_pet_id === state.activePet)
      || state.convos.find((x) => x.their_pet_id === pid);
    if (c) openChat(c.match_id); else showMatches();
  });
  $("match-continue").addEventListener("click", () => { openModal("m-swipe"); showTop(); });
  window.addEventListener("focus", () => { if (uid()) { loadConversations(); markRead(); } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && uid()) { loadConversations(); markRead(); } });
  onClose(() => { if (state.chat) closeChat(); });
  registerAction("matches", showMatches);
}
