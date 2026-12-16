/* The Dog Club: start-up. Each feature lives in its own module. */
import "./styles.css";
import { sb } from "./config.js";
import { state, uid } from "./state.js";
import { initModals, openModal, anyOpen, closeModals } from "./modals.js";
import { initPets, resetBrowse, renderNav } from "./pets.js";
import { initAuth, onSignedIn, onSignedOut, openAuth } from "./auth.js";
import { initAddPet } from "./addpet.js";
import { initEditPet } from "./editpet.js";
import { initSwipe } from "./swipe.js";
import { initChat } from "./chat.js";
import { initReport } from "./report.js";
import { initHangouts } from "./hangouts.js";
import { initClubs } from "./clubs.js";
import { initNative } from "./native.js";
import { initPwa } from "./pwa.js";
import { track } from "./analytics.js";

initModals();
initPets();
initAuth();
initAddPet();
initEditPet();
initSwipe();
initChat();
initReport();
initHangouts();
initClubs();
drawTufts();
initPwa();
initNative({ anyOpen, closeModals });
renderNav();
track("visit");

const fromEmailLink = /type=(signup|recovery|magiclink|invite)/.test(location.hash) || /[?&]code=/.test(location.search);

sb.auth.onAuthStateChange((event, session) => {
  const was = uid();
  state.user = session ? session.user : null;
  if (event === "PASSWORD_RECOVERY") { setTimeout(() => openModal("m-newpw"), 0); return; }
  if (event === "SIGNED_OUT") { onSignedOut(); return; }
  // defer: never call Supabase inside this callback directly
  if (event === "SIGNED_IN" && !was && state.user) setTimeout(() => onSignedIn(true), 0);
});

sb.auth.getSession().then(async (r) => {
  const s = r.data && r.data.session;
  if (s && !state.user) state.user = s.user;
  if (state.user) await onSignedIn(fromEmailLink);
  else {
    await resetBrowse();
    if (location.hash.startsWith("#messages")) { history.replaceState(null, "", location.pathname); openAuth("login", "Log in to see your messages."); state.afterAuth = "matches"; }
  }
  if (fromEmailLink) history.replaceState(null, "", location.pathname);
});

/* little grass tufts along the hill in the hero */
function drawTufts() {
  const g = document.getElementById("tufts");
  if (!g) return;
  let d = "";
  for (let i = 0; i < 16; i++) {
    const x = 20 + i * 37 + (i % 3) * 6, y = 400 + ((i * 53) % 50);
    d += `M${x} ${y}l-6 -14M${x} ${y}l0 -18M${x} ${y}l6 -14`;
  }
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  g.appendChild(path);
}
