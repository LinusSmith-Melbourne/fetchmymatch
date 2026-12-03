/* Runs inside the App Store / Google Play app (Capacitor) and as an installed web app.
   On the normal website these functions do nothing. */
import { Capacitor } from "@capacitor/core";

export function isNative() { return Capacitor.isNativePlatform(); }

export function platform() {
  if (isNative()) return Capacitor.getPlatform() === "ios" ? "ios" : "android";
  const standalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches;
  return standalone || navigator.standalone ? "pwa" : "web";
}

/* Android back button closes the open screen first, then leaves the app. */
export async function initNative({ anyOpen, closeModals }) {
  if (!isNative()) return;
  document.documentElement.classList.add("native");
  try {
    const [{ App }, { StatusBar, Style }, { SplashScreen }] = await Promise.all([
      import("@capacitor/app"), import("@capacitor/status-bar"), import("@capacitor/splash-screen")
    ]);
    App.addListener("backButton", () => { if (anyOpen()) closeModals(); else App.exitApp(); });
    if (Capacitor.getPlatform() === "android") {
      await StatusBar.setBackgroundColor({ color: "#FFF6E0" }).catch(() => {});
    }
    await StatusBar.setStyle({ style: Style.Light }).catch(() => {});
    await SplashScreen.hide().catch(() => {});
  } catch (e) { /* plugins unavailable: the app still works */ }
}
