/* Reporting a dog, optionally blocking its owner. */
import { sb } from "./config.js";
import { $, clean, setMsg, toast, friendly } from "./util.js";
import { state, uid } from "./state.js";
import { openModal, closeModals } from "./modals.js";
import { openAuth, loadBlocks } from "./auth.js";
import { renderGrid } from "./pets.js";

export function openReport(p) {
  if (!uid()) { openAuth("login", "Log in to report or block someone."); return; }
  state.reporting = p;
  $("report-title").textContent = "Report " + p.name;
  $("report-form").reset();
  setMsg("report-err", "");
  openModal("m-report");
}

async function submit(e) {
  e.preventDefault();
  const p = state.reporting;
  if (!p) return;
  const reason = (document.querySelector("#report-form input[name=reason]:checked") || {}).value || "Other";
  const block = $("report-block").checked;
  try {
    const r = await sb.from("reports").insert({ pet_id: p.id, reason, details: clean($("report-details").value, 500) || null });
    if (r.error && !/duplicate|unique/i.test(r.error.message || "")) throw r.error;
    if (block) {
      const b = await sb.rpc("block_pet_owner", { p_pet: p.id });
      if (b.error) throw b.error;
      await loadBlocks();
    }
    state.deck = state.deck.filter((x) => x.id !== p.id && !state.blocks[x.owner_id]);
    renderGrid();
    closeModals();
    toast(block ? "Thanks. We've received your report and you won't see this owner or their dogs again." : "Thanks. We've received your report.");
  } catch (err) {
    setMsg("report-err", friendly(err, "We couldn't send that report. Try again."));
  }
}

export function initReport() {
  $("report-form").addEventListener("submit", submit);
}
