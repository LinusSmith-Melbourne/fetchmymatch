/* Anonymous funnel analytics: a random id per browser and the step reached.
   No names, emails or IP addresses are stored. See the `funnel` view in Supabase. */
import { sb } from "./config.js";
import { recall, store, uuid } from "./util.js";
import { platform } from "./native.js";

const ONCE = { visit: 1, swipe_open: 1, signup_start: 1, app_open: 1 };
const sent = {};

function sessionId() {
  let id = recall("fmm-sid");
  if (!id || !/^[A-Za-z0-9-]{8,40}$/.test(id)) { id = uuid().slice(0, 36); store("fmm-sid", id); }
  return id;
}

export function track(name) {
  if (ONCE[name] && sent[name]) return;
  sent[name] = true;
  try {
    sb.from("events").insert({ name, session_id: sessionId(), platform: platform() }).then(() => {}, () => {});
  } catch (e) { /* analytics must never break the app */ }
}
