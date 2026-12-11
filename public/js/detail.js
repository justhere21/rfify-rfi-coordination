import { api, esc, fmtDate, fmtTime, money, SEV, sevText, statusBadge, triBadge, tip, toast, busy, dueText, ICON, errorBox } from "./ui.js";
import { ctx } from "./app.js";

const KIND_LABEL = { Drawing_Page: "Drawing", Daily_Log_File: "Daily log", Linked_Log_Refs: "Log entries", Submittal_File: "Submittal", Inspection_File: "Inspection record", Additional: "Document" };
const MSG_LABEL = { question: "Question", reply: "Reply", note: "Added by the GC", answer: "Answer", rejection: "Rejection", rejection_request: "Rejection requested", revision: "Revision requested", routing: "Message to the reviewer" };
let undoTimer = null;

export async function detailPage(el, [id]) {
  clearInterval(undoTimer);
  const state = { d: await api(`/rfis/${encodeURIComponent(id)}`), ui: {}, error: "" };
  const me = ctx.me;
  const draw = () => {
    clearInterval(undoTimer);
    const d = state.d;
    const body = me.role === "gc" ? gcBody(d, state) : me.role === "sub" ? subBody(d, state) : designBody(d, state);
    el.innerHTML = `<div class="page narrow"><a class="back" href="#/rfis">← RFIs</a>${head(d, me)}${state.error ? errorBox(state.error) : ""}${body}</div>`;
    bindCommon(el, state, draw);
    if (me.role === "gc") bindGc(el, state, draw);
    if (me.role === "sub") bindSub(el, state, draw);
    if (me.role === "design") bindDesign(el, state, draw);
    startUndoClock(el, state, draw);
  };
  draw();
}

async function act(state, draw, path, body, { text, done } = {}) {
  state.error = "";
  const stop = text ? busy(text) : null;
  try {
    state.d = await api(`/rfis/${encodeURIComponent(state.d.rfi.RFI_ID)}/${path}`, { method: "POST", body });
    if (done) toast(done);
    return true;
  } catch (error) {
    state.error = error.message;
    return false;
  } finally {
    stop?.();
    draw();
  }
}

function head(d, me) {
  const r = d.rfi;
  const sevField = me.role === "gc" && !["Complete", "Rejected"].includes(r.Status)
    ? `<select id="severity" aria-label="Severity">${["H", "M", "L"].map((s) => `<option value="${s}" ${r.Severity === s ? "selected" : ""}>${SEV[s]}</option>`).join("")}</select>`
    : sevText(r.Severity);
  const open = !["Complete", "Rejected"].includes(r.Status);
  return `<section class="card">
    <div class="detail-head"><div><div class="meta">${esc(r.RFI_ID)} · ${esc(r.Subcontractor)}${d.submitter ? ` · ${esc(d.submitter.name)}` : ""}</div><h1>${esc(r.Title)}</h1></div>${statusBadge(r.Status)}</div>
    <dl class="facts">
      <div><dt>Next action by${tip("Next action by", "The person or team who has to act next to move this RFI forward. It changes as the RFI moves between the subcontractor, the GC and design.")}</dt><dd>${esc(d.next_by)}</dd></div>
      <div><dt>Severity${me.role === "gc" ? tip("Severity", "Starts at the highest severity the AI flagged. Change it if you see the risk differently; the change is saved to the audit history.") : ""}</dt><dd>${sevField}</dd></div>
      <div><dt>Due</dt><dd>${dueText(d.today, r.Due_Date, open)}</dd></div>
      <div><dt>${open ? "Open" : "Closed"}</dt><dd>${d.days_open ?? 0} day${d.days_open === 1 ? "" : "s"} (sent ${fmtDate(r.Date_Sent)})</dd></div>
    </dl>
    <p class="problem">${esc(r.Simple_Problem)}</p></section>`;
}

function undoBanner(d) {
  if (!d.undo) return "";
  return `<div class="alert green" id="undo-box"><div class="grow"><strong>${esc(d.undo.label)}</strong></div><button class="btn small secondary" id="undo" data-left="${d.undo.seconds}">Undo · <span id="undo-left">${d.undo.seconds}</span>s</button></div>`;
}

function startUndoClock(el, state, draw) {
  const btn = el.querySelector("#undo");
  if (!btn) return;
  let left = Number(btn.dataset.left);
  undoTimer = setInterval(() => {
    left -= 1;
    const span = el.querySelector("#undo-left");
    if (!span) { clearInterval(undoTimer); return; }
    if (left <= 0) { clearInterval(undoTimer); el.querySelector("#undo-box")?.remove(); state.d.undo = null; return; }
    span.textContent = left;
  }, 1000);
  btn.onclick = () => act(state, draw, "undo", {}, { done: "Undone." });
}

function threadSection(d, openIt = false) {
  const t = d.thread;
  const last = t.at(-1);
  return `<details class="sec" ${openIt ? "open" : ""}><summary><span class="title">Questions and replies</span><span class="sum">${t.length ? `${t.length} message${t.length === 1 ? "" : "s"} · last ${fmtDate(last.at)}` : "None yet"}</span></summary>
    <div class="sec-body">${t.length ? `<div class="thread">${t.map((m) => `<div class="msg ${esc(m.kind)}"><div class="by">${esc(MSG_LABEL[m.kind] ?? "Message")} · ${m.mine ? "You" : esc(m.from_name)} · ${esc(m.from_company)}${m.on_behalf_of ? ` · sent for ${esc(m.on_behalf_of)}` : ""} · ${esc(fmtTime(m.at))}</div>${esc(m.text)}</div>`).join("")}</div>` : '<p class="muted" style="margin:0">No questions or replies yet.</p>'}</div></details>`;
}

function refsSection(d, { canAdd = true, evidence = false } = {}) {
  const r = d.rfi;
  const files = d.attachments;
  const parts = [r.Drawing_Page, r.Linked_Log_Refs?.length ? `${r.Linked_Log_Refs.length} linked log entr${r.Linked_Log_Refs.length === 1 ? "y" : "ies"}` : null, files.length ? `${files.length} file${files.length === 1 ? "" : "s"}` : null].filter(Boolean);
  return `<details class="sec"><summary><span class="title">References and attachments</span><span class="sum">${esc(parts.join(" · ") || "None")}</span></summary>
    <div class="sec-body"><dl class="refs">
      <dt>Assigned reviewer</dt><dd>${d.reviewer ? `${esc(d.reviewer.name)} · ${esc(d.reviewer.company)}` : '<span class="muted">Not routed yet</span>'}</dd>
      <dt>Drawing page</dt><dd>${esc(r.Drawing_Page || "Not supplied")}</dd>
      <dt>Daily log day</dt><dd>${r.Daily_Log_File ? fmtDate(r.Daily_Log_File, true) : "Not supplied"}</dd>
      <dt>Linked log entries</dt><dd>${r.Linked_Log_Refs?.length ? r.Linked_Log_Refs.map(esc).join("<br>") : "Not supplied"}</dd>
      <dt>Submittal / Inspection</dt><dd>${esc(r.Submittal_File || "Not supplied")} / ${esc(r.Inspection_File || "Not supplied")}</dd>
      <dt>Files</dt><dd>${files.length ? files.map((f) => `<a href="/api/rfis/${encodeURIComponent(r.RFI_ID)}/files/${esc(f.id)}" target="_blank" rel="noopener">${esc(f.name)}</a> <span class="muted small">${esc(KIND_LABEL[f.kind] ?? "")}${f.description ? ` · ${esc(f.description)}` : ""} · ${esc(f.by)}</span>`).join("<br>") : "None"}</dd>
    </dl>
    ${evidence && d.evidence.length ? `<div><strong>Daily log evidence used by the AI</strong><div class="thread" style="margin-top:8px">${d.evidence.map((e) => `<div class="msg"><div class="by">${fmtDate(e.date, true)} · ${e.kind === "work_log" ? `${esc(e.company_or_crew)}${e.workers != null ? ` · ${e.workers} workers` : ""}${e.total_hours != null ? ` · ${e.total_hours} h` : ""}` : "Note"} · ref ${esc(e.reference_number.slice(0, 8))}</div>${esc(e.text)}</div>`).join("")}</div></div>` : ""}
    ${canAdd ? `<div class="row"><input type="text" id="file-desc" placeholder="What is this file? (optional)" style="max-width:320px"><label class="btn secondary small" style="cursor:pointer">Add a file<input type="file" id="add-file" class="hidden" accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg"></label></div>` : ""}
    </div></details>`;
}

function auditSection(d) {
  const a = d.audit ?? [];
  return `<details class="sec"><summary><span class="title">History</span><span class="sum">${a.length} change${a.length === 1 ? "" : "s"}${a.length ? ` · last ${fmtDate(a[0].at)}` : ""}</span></summary>
    <div class="sec-body"><ol class="audit">${a.map((x) => `<li><span class="when">${esc(fmtTime(x.at))} · ${esc(x.by === "System" ? "System" : x.by_name ?? x.by)}</span> · ${esc(x.text)}</li>`).join("")}</ol></div></details>`;
}

function bindCommon(el, state, draw) {
  const f = el.querySelector("#add-file");
  if (f) f.onchange = async () => {
    const file = f.files[0];
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("kind", "Additional");
    form.append("description", el.querySelector("#file-desc")?.value ?? "");
    const stop = busy(`Uploading ${file.name}…`);
    try { state.d = await api(`/rfis/${encodeURIComponent(state.d.rfi.RFI_ID)}/files`, { method: "POST", form }); toast(`${file.name} added.`); } catch (error) { state.error = error.message; } finally { stop(); draw(); }
  };
}

function aiDefaults(d) {
  const r = d.rfi;
  const t = r.Triage ?? {};
  const flags = t.Flagged_Conflicts ?? [];
  const live = flags.filter((f) => f.review?.decision !== "Dismissed" && f.conflict_type !== "Cost Impact");
  const firstSentence = (s) => (/^.*?[.!?](\s|$)/.exec(s)?.[0] ?? s).trim();
  const lastRevision = [...d.thread].reverse().find((m) => m.kind === "revision");
  const suggestedIsSub = d.suggested && d.suggested.company === r.Subcontractor;
  let action = d.suggested ? (suggestedIsSub ? "clarify" : "route") : "route";
  if (r.Status === "Answered") action = "approve";
  if (r.Rejection_Requested) action = "reject";
  const clarify = [
    `Please confirm the following so we can move ${r.RFI_ID} forward:`,
    ...(live.length ? live.map((f) => `- ${firstSentence(f.details)}`) : ["- (add your question)"]),
    ...(lastRevision ? ["", `${lastRevision.from_company} also asked: ${lastRevision.text}`] : [])
  ].join("\n");
  return {
    action,
    msgs: {
      clarify,
      route: `Please review ${r.RFI_ID} and answer the question.${lastRevision ? `\n\nUpdate after ${lastRevision.from_company}'s revision request: ` : ""}`,
      approve: r.Simple_Answer ?? "",
      reject: r.Rejection_Requested ? r.Rejection_Reason ?? "" : ""
    },
    assignee: !suggestedIsSub && d.suggested ? d.suggested.email : (d.reviewer?.email ?? d.route_options[0]?.email ?? "")
  };
}

function gcBody(d, state) {
  const r = d.rfi;
  const t = r.Triage ?? {};
  const flags = t.Flagged_Conflicts ?? [];
  const open = d.open_flags;
  const closed = ["Complete", "Rejected"].includes(r.Status);
  const ui = state.ui;
  if (!ui.init || ui.forStatus !== `${r.Status}|${r.Next?.type}|${t.Triaged_At}`) {
    Object.assign(ui, aiDefaults(d), { init: true, forStatus: `${r.Status}|${r.Next?.type}|${t.Triaged_At}`, override: "", note: "", due: r.Due_Date });
  }
  const parts = [];
  if (r.Rejection_Requested && !closed && d.rejection_by) {
    const req = [...d.thread].reverse().find((m) => m.kind === "rejection_request");
    parts.push(`<div class="alert red">${ICON.warn}<div class="grow"><strong>Rejection requested by ${esc(d.rejection_by.name)} (${esc(d.rejection_by.company)})${req ? `, ${fmtDate(req.at)}` : ""}.</strong> "${esc(r.Rejection_Reason)}" Decide below.</div></div>`);
  }
  if (t.Error && !closed) parts.push(`<div class="alert red">${ICON.warn}<div class="grow"><strong>The AI review didn't finish.</strong> ${esc(t.Error.message)} You can try again, or review the RFI yourself.</div><button class="btn small secondary" id="rerun">Try again</button></div>`);
  if (t.Stale && !closed) parts.push(`<div class="alert yellow"><div class="grow"><strong>New information since the last AI review.</strong> ${esc(t.Stale.why)}. Run the review again so the flags reflect it. Flags you've already handled stay handled.</div><button class="btn small secondary" id="rerun">Run AI review again</button></div>`);
  if (t.Triaged_At) {
    const aiOpen = open > 0 && !closed;
    parts.push(`<details class="sec" ${aiOpen ? "open" : ""} id="ai-sec"><summary><span class="title">AI review</span>${triBadge(t.Triage_Status)}<span class="small" style="font-weight:600;color:${open ? "#A23B35" : "#0B5A2B"}">${flags.length ? (open ? `${open} of ${flags.length} flag${flags.length === 1 ? "" : "s"} to review` : `All ${flags.length} flag${flags.length === 1 ? "" : "s"} reviewed`) : "No flags"}</span>${tip("AI review", "The AI compares the RFI with the daily logs and suggests who should act next. It's advice only: confirm or dismiss each flag before you route or close the RFI.")}<span class="sum">${esc(fmtTime(t.Triaged_At))}</span></summary>
      <div class="sec-body">
        <p style="margin:0">${esc(t.Recommended_Action)}</p>
        ${flags.map((f) => {
          const refs = f.evidence_refs?.length ? `${f.evidence_refs.length} log entr${f.evidence_refs.length === 1 ? "y" : "ies"}` : "RFI only";
          return `<article class="flag ${f.review ? "done" : ""}"><div class="flag-top"><strong>${esc(f.conflict_type)}</strong><span class="sev">Severity: ${SEV[f.severity]}</span><span class="muted small">Evidence: ${refs}</span>
            <span class="state">${f.review ? `<span class="badge st-${f.review.decision}">${f.review.decision}</span>${closed ? "" : `<button class="link-btn small" data-flag="${esc(f.id)}" data-dec="">Undo</button>`}` : ""}</span></div>
            <p>${esc(f.details)}</p>
            ${!f.review && !closed ? `<div class="row"><button class="btn small" data-flag="${esc(f.id)}" data-dec="confirm">Confirm</button><button class="btn small secondary" data-flag="${esc(f.id)}" data-dec="dismiss">Dismiss</button></div>` : ""}</article>`;
        }).join("")}
        ${closed ? "" : `<div><button class="btn secondary small" id="rerun2">Reassess with AI</button></div>`}
      </div></details>`);
  } else if (!t.Error && !closed) {
    parts.push(`<div class="alert blue"><div class="grow"><strong>No AI review yet.</strong> ${d.ai_ready ? "Run it to compare the RFI with the daily logs." : "The AI isn't connected, so review the RFI yourself."}</div>${d.ai_ready ? '<button class="btn small secondary" id="rerun">Run AI review</button>' : ""}</div>`);
  }
  parts.push(undoBanner(d));
  if (d.my_action) parts.push(gcDecision(d, state));
  else if (!closed && r.Next?.type === "company" && d.asker?.role === "Design") parts.push(gcAddBox(d, state));
  else if (!closed && r.Next?.type === "company") parts.push(`<div class="alert blue"><div class="grow"><strong>Waiting on ${esc(r.Subcontractor)}'s reply to your question.</strong> You'll get a notification when they answer.</div></div>`);
  else if (!closed && r.Next?.type === "user" && d.next_person) parts.push(`<div class="alert blue"><div class="grow"><strong>With ${esc(d.next_person.name)} (${esc(d.next_person.company)}).</strong> It comes back to you when they answer, ask for a revision or request rejection.</div></div>`);
  if (closed) parts.push(closedBox(r));
  parts.push(delaySection(d, state));
  parts.push(refsSection(d, { evidence: true }));
  parts.push(threadSection(d));
  if (r.Internal_Notes?.length) parts.push(`<details class="sec"><summary><span class="title">Internal notes</span><span class="sum">GC only · ${r.Internal_Notes.length}</span></summary><div class="sec-body"><div class="thread">${r.Internal_Notes.map((n) => `<div class="msg"><div class="by">${esc(fmtTime(n.at))}</div>${esc(n.text)}</div>`).join("")}</div></div></details>`);
  parts.push(auditSection(d));
  return parts.join("");
}

function closedBox(r) {
  if (r.Status === "Rejected") return `<div class="alert red"><div class="grow"><strong>Rejected ${fmtDate(r.Rejected_Date)}.</strong> ${esc(r.Rejection_Reason)}</div></div>`;
  return `<section class="card"><div class="card-head"><h2>Answer</h2><span class="right muted small">Closed ${fmtDate(r.Date_Closed, true)}</span></div><p style="margin:0;white-space:pre-wrap">${esc(r.Simple_Answer)}</p></section>`;
}

const GC_ACTIONS = {
  clarify: ["Request clarification", "Ask the subcontractor for more information.", "Message to", "Pre-filled from the AI review. Edit as needed.", "Send", "orange", false],
  route: ["Route", "Send it to a reviewer to answer.", "Message to the reviewer", "Shown to the reviewer with the RFI.", "Route", "orange", true],
  approve: ["Approve & close", "Answer it yourself and close the RFI.", "Answer (required)", "Shown to the subcontractor. Closes the RFI as Complete.", "Approve & close", "green", true],
  reject: ["Reject", "Close it without an answer.", "Reason (required)", "Shown to the subcontractor.", "Reject RFI", "red", false]
};

function gcDecision(d, state) {
  const r = d.rfi;
  const ui = state.ui;
  const cur = GC_ACTIONS[ui.action];
  const gated = cur[6] && d.open_flags > 0;
  const suggestion = d.suggested ? (d.suggested.company === r.Subcontractor ? `Request clarification from ${d.suggested.name} (${d.suggested.company})` : `Route to ${d.suggested.name} (${d.suggested.company})`) : null;
  const designAnswer = r.Status === "Answered" ? [...d.thread].reverse().find((m) => m.kind === "answer") : null;
  const lastRevision = r.Status === "Under Review" ? [...d.thread].reverse().find((m) => m.kind === "revision") : null;
  const goLabel = ui.action === "clarify" ? `Send to ${r.Subcontractor}` : ui.action === "route" ? `Route to ${d.route_options.find((o) => o.email === ui.assignee)?.name ?? "reviewer"}` : cur[4];
  const differs = ui.action === "route" && d.suggested && ui.assignee !== d.suggested.email;
  return `<section class="card decision stack" aria-labelledby="dec-h"><h2 id="dec-h">Your decision</h2>
    ${designAnswer ? `<div class="quote"><div class="by">Answer from ${esc(designAnswer.from_name)} · ${esc(designAnswer.from_company)} · ${esc(fmtTime(designAnswer.at))}</div>${esc(designAnswer.text)}</div>` : ""}
    ${lastRevision && !designAnswer ? `<div class="quote"><div class="by">Revision requested by ${esc(lastRevision.from_name)} · ${esc(lastRevision.from_company)} · ${esc(fmtTime(lastRevision.at))}</div>${esc(lastRevision.text)}</div>` : ""}
    ${suggestion && !designAnswer ? `<div class="suggest">AI suggests: <strong>${esc(suggestion)}</strong></div>` : ""}
    <div class="choices" role="group" aria-label="Action">${Object.entries(GC_ACTIONS).map(([k, a]) => `<button class="choice ${ui.action === k ? "on" : ""}" aria-pressed="${ui.action === k}" data-action="${k}"><strong>${a[0]}</strong><span>${a[1]}</span></button>`).join("")}</div>
    ${ui.action === "route" ? `<label class="field">Route to<select id="assignee">${d.route_options.map((o) => `<option value="${esc(o.email)}" ${o.email === ui.assignee ? "selected" : ""}>${esc(o.name)} · ${esc(o.company)} · ${esc(o.role)}${d.suggested?.email === o.email ? " (AI suggestion)" : ""}</option>`).join("")}</select></label>
      ${differs ? `<label class="field">Why not the AI's suggestion? <span class="hint">Required when you don't follow the AI's suggestion. Saved to the history.</span><input type="text" id="override" value="${esc(ui.override)}"></label>` : ""}` : ""}
    ${ui.action === "clarify" ? `<div><span class="muted">To</span> <strong>${d.submitter ? `${esc(d.submitter.name)} and everyone` : "Everyone"} at ${esc(r.Subcontractor)}</strong></div>` : ""}
    <label class="field">${ui.action === "clarify" ? `Message to ${esc(r.Subcontractor)}` : cur[2]} <span class="hint">${cur[3]}</span><textarea id="msg" rows="5">${esc(ui.msgs[ui.action])}</textarea></label>
    <details><summary class="small" style="font-weight:600;color:var(--slate)">Internal note and due date ▾</summary>
      <div class="grid2" style="margin-top:10px"><label class="field">Internal note (GC only)<textarea id="note" rows="2">${esc(ui.note)}</textarea></label>
      <label class="field">Due date <span class="hint">Changes are saved to the history.</span><input type="date" id="due" value="${esc(ui.due ?? "")}"></label></div></details>
    <div class="row"><button class="btn ${cur[5]}" id="go" ${gated ? "disabled" : ""}>${esc(goLabel)}</button><span class="muted small">${gated ? `Review the AI flags above first (${d.open_flags} left).` : cur[6] && (r.Triage?.Flagged_Conflicts ?? []).length ? "All flags reviewed." : ""}</span></div>
  </section>`;
}

function gcAddBox(d, state) {
  const r = d.rfi;
  const q = [...d.thread].reverse().find((m) => m.kind === "question");
  const notes = d.thread.filter((m) => m.kind === "note" && q && m.at > q.at);
  return `<section class="card stack" aria-labelledby="add-h">
    <div class="row"><h2 id="add-h">Waiting on ${esc(r.Subcontractor)}'s response</h2>${tip("Adding to a response", `${d.asker.company} asked ${r.Subcontractor} a question. ${r.Subcontractor} answers it. You can add information to their response, or answer for them if they can't.`)}</div>
    ${q ? `<div class="quote"><div class="by">Question from ${esc(q.from_name)} · ${esc(q.from_company)} to ${esc(r.Subcontractor)} · ${esc(fmtTime(q.at))}</div>${esc(q.text)}</div>` : ""}
    ${notes.map((n) => `<div class="msg note"><div class="by">You added · ${esc(fmtTime(n.at))}</div>${esc(n.text)}</div>`).join("")}
    <label class="field">Add to ${esc(r.Subcontractor)}'s response <span class="hint">${esc(d.asker.company)} and ${esc(r.Subcontractor)} see your note with their reply. ${esc(r.Subcontractor)} still needs to answer.</span><textarea id="add-text" rows="3"></textarea></label>
    <div class="row"><button class="btn" id="add-note">Add to response</button><button class="btn secondary" id="answer-for">Send as ${esc(r.Subcontractor)}'s response</button></div>
    <p class="small muted" style="margin:0">Sending as ${esc(r.Subcontractor)}'s response answers the question for them and returns the RFI to ${esc(d.asker.company)}.</p></section>`;
}

function delaySection(d, state) {
  const r = d.rfi;
  const est = r.Triage?.Delay_Assessment;
  const conf = { H: "High", M: "Medium", L: "Low" };
  const summary = r.Delay_Start_Confirmed ? `${r.Delay_Days} delay day${r.Delay_Days === 1 ? "" : "s"} · total ${money(r.Total_Delay_Cost)}` : est && !est.accepted && (est.suggested_delay_start_date || est.suggested_direct_fix_cost != null) ? `Not set · AI estimate waiting${est.suggested_delay_start_date ? ` (start ${fmtDate(est.suggested_delay_start_date)}` : " ("}${est.suggested_direct_fix_cost != null ? `${est.suggested_delay_start_date ? ", " : ""}fix ${money(est.suggested_direct_fix_cost)}` : ""})` : "Not set";
  const cal = d.delay_calendar ?? [];
  return `<details class="sec" id="delay-sec" ${state.ui.delayOpen ? "open" : ""}><summary><span class="title">Delay and cost</span>${tip("How delay days are counted", "From the delay start to today (or the day it's answered), a day counts only if a daily log shows work that day, there was no weather delay, and the RFI was still open. Delay cost = counted days × the daily rate, plus any direct fix cost.")}<span class="sum">${esc(summary)}</span></summary>
    <div class="sec-body">
      ${est ? `<div class="estimate"><div><strong>AI estimate</strong> <span class="muted small">${est.accepted ? "Accepted · now in the official fields" : "Accept it to include it in project totals"}</span></div>
        <div>Work held up: ${esc(est.work_held_up)}${est.suggested_delay_start_date ? ` · start ${fmtDate(est.suggested_delay_start_date, true)}` : ""}${est.suggested_direct_fix_cost != null ? ` · direct fix ${money(est.suggested_direct_fix_cost)}` : ""} · confidence: ${conf[est.confidence] ?? est.confidence}</div>
        <div class="muted small">Basis: ${esc(est.basis)}</div>
        ${!est.accepted && (est.suggested_delay_start_date || est.suggested_direct_fix_cost != null) ? '<div class="row"><button class="btn small" id="accept-est">Accept estimate</button><button class="btn small secondary" id="edit-est">Edit before accepting</button></div>' : ""}</div>` : ""}
      <div class="grid2">
        <label class="field">Delay start<input type="date" id="d-start" value="${esc(r.Delay_Start_Date ?? "")}"></label>
        <label class="field">Delay end <span class="hint">Leave empty to use the answer date, or today while it's open</span><input type="date" id="d-end" value="${esc(r.Delay_End_Date ?? "")}"></label>
        <label class="field">Daily overhead <span class="hint">${d.rate != null ? `${esc(r.Subcontractor)}'s rate is ${money(d.rate)}` : `No rate set for ${esc(r.Subcontractor)} in Settings`}</span><input type="text" id="d-over" inputmode="decimal" value="${r.Daily_Overhead_Cost ?? ""}"></label>
        <label class="field">Direct fix cost<input type="text" id="d-fix" inputmode="decimal" value="${r.Direct_Fix_Cost ?? ""}"></label>
      </div>
      <div><button class="btn small secondary" id="save-delay">Save delay and cost</button></div>
      ${cal.length ? (() => { const shown = cal.filter((x) => x.why !== "no log"); const noLog = cal.length - shown.length; const why = { counted: "counted", weather: "weather delay", answered: "answered" }; return `<div><div class="small muted" style="margin-bottom:6px">${d.delay_calendar_total > cal.length ? `Last ${cal.length} of ${d.delay_calendar_total} days in the delay period` : `${cal.length} day${cal.length === 1 ? "" : "s"} in the delay period`}${noLog ? ` · ${noLog} without a daily log showing work (not counted)` : ""}</div>${shown.length ? `<div class="days">${shown.map((x) => `<span class="day ${x.why === "counted" ? "on" : "off"}">${fmtDate(x.date)}<span>${why[x.why]}</span></span>`).join("")}</div>` : ""}</div>`; })() : ""}
      <div class="totals">Delay days <strong>${r.Delay_Days}</strong> · Delay cost <strong>${money(r.Delay_Cost)}</strong> · Total <strong>${money(r.Total_Delay_Cost)}</strong>${r.Delay_Start_Confirmed ? "" : ' <span class="muted small">· Not in project totals until a delay start is set</span>'}</div>
    </div></details>`;
}

function bindGc(el, state, draw) {
  const $ = (s) => el.querySelector(s);
  const r = state.d.rfi;
  const ui = state.ui;
  const rerun = () => act(state, draw, "triage", {}, { text: "Running the AI review…", done: "AI review updated." });
  if ($("#rerun")) $("#rerun").onclick = rerun;
  if ($("#rerun2")) $("#rerun2").onclick = rerun;
  if ($("#severity")) $("#severity").onchange = () => act(state, draw, "edit", { Severity: $("#severity").value }, { done: "Severity changed." });
  el.querySelectorAll("[data-flag]").forEach((b) => { b.onclick = (e) => { e.preventDefault(); act(state, draw, `flags/${b.dataset.flag}`, { decision: b.dataset.dec || null }); }; });
  const keep = () => {
    if ($("#msg")) ui.msgs[ui.action] = $("#msg").value;
    if ($("#note")) ui.note = $("#note").value;
    if ($("#due")) ui.due = $("#due").value;
    if ($("#override")) ui.override = $("#override").value;
    if ($("#assignee")) ui.assignee = $("#assignee").value;
  };
  el.querySelectorAll("[data-action]").forEach((b) => { b.onclick = () => { keep(); ui.action = b.dataset.action; draw(); }; });
  if ($("#assignee")) $("#assignee").onchange = () => { keep(); draw(); };
  if ($("#go")) $("#go").onclick = async () => {
    keep();
    const body = { action: ui.action, message: ui.msgs[ui.action], assignee: ui.assignee, override_reason: ui.override, internal_note: ui.note, due_date: ui.due !== r.Due_Date ? ui.due : undefined };
    if (await act(state, draw, "decide", body)) { ui.init = false; ui.note = ""; draw(); }
  };
  if ($("#add-note")) $("#add-note").onclick = () => act(state, draw, "add-response", { text: $("#add-text").value, send_as_response: false });
  if ($("#answer-for")) $("#answer-for").onclick = () => act(state, draw, "add-response", { text: $("#add-text").value, send_as_response: true });
  const delay = $("#delay-sec");
  if (delay) delay.ontoggle = () => { ui.delayOpen = delay.open; };
  const ai = $("#ai-sec");
  if (ai) ai.addEventListener("click", (e) => { if (e.target.closest(".tip-btn")) e.preventDefault(); });
  if ($("#accept-est")) $("#accept-est").onclick = () => { ui.delayOpen = true; act(state, draw, "estimate", {}, { done: "Estimate accepted." }); };
  if ($("#edit-est")) $("#edit-est").onclick = () => {
    const est = r.Triage.Delay_Assessment;
    if (est.suggested_delay_start_date) $("#d-start").value = est.suggested_delay_start_date;
    if (est.suggested_direct_fix_cost != null) $("#d-fix").value = est.suggested_direct_fix_cost;
    $("#d-start").focus();
    toast("Edit the values, then save.");
  };
  if ($("#save-delay")) $("#save-delay").onclick = async () => {
    ui.delayOpen = true;
    const est = r.Triage?.Delay_Assessment;
    const body = { Delay_Start_Date: $("#d-start").value, Delay_End_Date: $("#d-end").value, Daily_Overhead_Cost: $("#d-over").value, Direct_Fix_Cost: $("#d-fix").value };
    if (est && !est.accepted && body.Delay_Start_Date) await act(state, draw, "estimate", { Delay_Start_Date: body.Delay_Start_Date, Direct_Fix_Cost: body.Direct_Fix_Cost || null });
    await act(state, draw, "edit", body, { done: "Delay and cost saved." });
  };
}

function subBody(d) {
  const r = d.rfi;
  const parts = [];
  const closed = ["Complete", "Rejected"].includes(r.Status);
  parts.push(undoBanner(d));
  if (closed) parts.push(closedBox(r));
  else if (r.Status === "Answered" && r.Simple_Answer) parts.push(`<section class="card"><div class="card-head"><h2>Answer from design</h2></div><p style="margin:0;white-space:pre-wrap">${esc(r.Simple_Answer)}</p><p class="muted small" style="margin:10px 0 0">The GC reviews this answer and closes the RFI.</p></section>`);
  if (d.my_action) {
    const q = [...d.thread].reverse().find((m) => m.kind === "question");
    const notes = q ? d.thread.filter((m) => m.kind === "note" && m.at > q.at) : [];
    parts.push(`<section class="card decision stack"><h2>Question for your team</h2>
      ${q ? `<div class="quote"><div class="by">${esc(q.from_name)} · ${esc(q.from_company)} · ${esc(fmtTime(q.at))}</div>${esc(q.text)}</div>` : ""}
      ${notes.map((n) => `<div class="msg note"><div class="by">Added by ${esc(n.from_name)} (GC) · ${esc(fmtTime(n.at))}</div>${esc(n.text)}</div>`).join("")}
      <label class="field">Your reply <span class="hint">Anyone at ${esc(r.Subcontractor)} can reply. ${q ? `${esc(q.from_company)}${q.from_role === "design" ? " and the GC" : ""} will see it.` : ""}</span><textarea id="reply" rows="5"></textarea></label>
      <div class="row"><button class="btn orange" id="send-reply">Send reply</button></div></section>`);
  } else if (!closed && r.Status !== "Answered") {
    parts.push(`<div class="alert blue"><div class="grow"><strong>With ${esc(d.next_by)}.</strong> You'll get a notification when your team needs to act.</div></div>`);
  }
  parts.push(refsSection(d));
  parts.push(threadSection(d));
  parts.push(auditSection(d));
  return parts.join("");
}

function bindSub(el, state, draw) {
  const b = el.querySelector("#send-reply");
  if (b) b.onclick = () => act(state, draw, "reply", { text: el.querySelector("#reply").value });
}

const DESIGN_OPTIONS = {
  answer: ["Answer", "Answer the question. The GC reviews it and closes the RFI.", "Your answer", "Send answer", "green"],
  clarify: ["Request clarification", "Ask the subcontractor a question. The GC can add to their response.", "Question to", "Send question", "orange"],
  revision: ["Request revision", "Send it back to the GC to fix or add something.", "What needs to change", "Send to the GC", ""],
  reject: ["Request rejection", "Ask the GC to reject it. The GC decides.", "Reason", "Request rejection", "red"]
};

function designBody(d, state) {
  const r = d.rfi;
  const ui = state.ui;
  ui.option ??= "answer";
  ui.texts ??= { answer: "", clarify: "", revision: "", reject: "" };
  const parts = [];
  const closed = ["Complete", "Rejected"].includes(r.Status);
  parts.push(undoBanner(d));
  const routing = [...d.thread].reverse().find((m) => m.kind === "routing");
  if (d.my_action) {
    const cur = DESIGN_OPTIONS[ui.option];
    const lastReply = [...d.thread].reverse().find((m) => m.kind === "reply" || m.kind === "note");
    parts.push(`<section class="card decision stack"><h2>Your response</h2>
      ${routing ? `<div class="quote"><div class="by">From ${esc(routing.from_name)} (GC) · ${esc(fmtTime(routing.at))}</div>${esc(routing.text)}</div>` : ""}
      ${lastReply && routing && lastReply.at > routing.at ? `<div class="quote"><div class="by">Latest reply · ${esc(lastReply.from_name)} · ${esc(lastReply.from_company)} · ${esc(fmtTime(lastReply.at))}</div>${esc(lastReply.text)}</div>` : ""}
      <div class="choices" role="group" aria-label="Response">${Object.entries(DESIGN_OPTIONS).map(([k, o]) => `<button class="choice ${ui.option === k ? "on" : ""}" aria-pressed="${ui.option === k}" data-opt="${k}"><strong>${o[0]}</strong><span>${o[1]}</span></button>`).join("")}</div>
      ${Object.keys(DESIGN_OPTIONS).map((k) => `<label class="field ${ui.option === k ? "" : "hidden"}">${k === "clarify" ? `Question to ${esc(r.Subcontractor)}` : DESIGN_OPTIONS[k][2]}<textarea data-text="${k}" rows="5">${esc(ui.texts[k])}</textarea></label>`).join("")}
      <div class="row"><button class="btn ${cur[4]}" id="send-design">${cur[3]}</button></div></section>`);
  } else if (!closed) {
    const waitingOnSub = r.Next?.type === "company";
    parts.push(`<div class="alert blue"><div class="grow"><strong>${waitingOnSub ? `Waiting on ${esc(r.Subcontractor)}'s reply.` : `With ${esc(d.next_by)}.`}</strong> ${waitingOnSub ? "It comes back to you when they answer." : r.Status === "Answered" ? "The GC reviews your answer and closes the RFI." : "You'll get a notification if it comes back to you."}</div></div>`);
  }
  if (closed) parts.push(closedBox(r));
  parts.push(refsSection(d));
  parts.push(threadSection(d));
  parts.push(auditSection(d));
  return parts.join("");
}

function bindDesign(el, state, draw) {
  const ui = state.ui;
  const keep = () => el.querySelectorAll("[data-text]").forEach((t) => { ui.texts[t.dataset.text] = t.value; });
  el.querySelectorAll("[data-opt]").forEach((b) => { b.onclick = () => { keep(); ui.option = b.dataset.opt; draw(); }; });
  const send = el.querySelector("#send-design");
  if (send) send.onclick = async () => {
    keep();
    if (await act(state, draw, "design", { action: ui.option, message: ui.texts[ui.option] })) { ui.texts[ui.option] = ""; draw(); }
  };
}
