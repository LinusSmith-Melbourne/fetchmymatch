/* Installable web app: service worker (offline + fast repeat visits) and an install prompt. */
import { $ } from "./util.js";
import { isNative, platform } from "./native.js";
import { track } from "./analytics.js";

export function initPwa() {
  if (isNative()) return;
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); });
  }
  if (platform() === "pwa") track("app_open");

  const box = $("install");
  if (!box) return;
  let deferred = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e;
    $("install-text").textContent = "Install Fetch my Match on this device: its own icon, opens full-screen, works offline.";
    $("install-btn").hidden = false;
    box.hidden = false;
  });
  $("install-btn").addEventListener("click", async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice.catch(() => {});
    deferred = null;
    box.hidden = true;
  });
  $("install-close").addEventListener("click", () => { box.hidden = true; try { sessionStorage.setItem("fmm-install-dismissed", "1"); } catch (e) {} });
  window.addEventListener("appinstalled", () => { box.hidden = true; });
  // iPhone/iPad Safari has no install prompt: show how to add it to the home screen
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
  let dismissed = false;
  try { dismissed = sessionStorage.getItem("fmm-install-dismissed") === "1"; } catch (e) {}
  if (ios && platform() === "web" && !dismissed) {
    $("install-text").textContent = "Get the app: tap the Share button, then “Add to Home Screen”.";
    $("install-btn").hidden = true;
    box.hidden = false;
  }
}
