/* Fetch my Match: start-up. Each feature lives in its own module. */
import "./styles.css";
import { sb } from "./config.js";
import { state, uid } from "./state.js";
import { initModals, openModal, anyOpen, closeModals } from "./modals.js";
import { initPets, resetBrowse, renderNav } from "./pets.js";
import { initAuth, onSignedIn, onSignedOut } from "./auth.js";
import { initAddPet } from "./addpet.js";
import { initEditPet } from "./editpet.js";
import { initSwipe } from "./swipe.js";
import { initChat } from "./chat.js";
import { initReport } from "./report.js";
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
  else await resetBrowse();
  if (fromEmailLink) history.replaceState(null, "", location.pathname);
});
