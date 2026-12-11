import { api, esc, toast, tip, fmtDate } from "./ui.js";
import { ctx, rerender } from "./app.js";

export async function directoryPage(el) {
  if (ctx.me.role !== "gc") { el.innerHTML = '<div class="page"><div class="alert blue">Only the GC manages the team directory.</div></div>'; return; }
  const d = await api("/directory");
  el.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>Team &amp; directory</h1><div class="sub">Approve new accounts and manage who can be assigned RFIs</div></div>
      <div class="actions"><a class="btn secondary" href="/api/directory.csv">Download directory CSV</a></div></div>
    <section class="card"><div class="card-head"><h2>Waiting for approval</h2>${tip("Approving accounts", "People can sign in once you approve them. They must verify their email first. Their role comes from their company.")}</div>
      ${d.pending.length ? `<table class="list"><thead><tr><th>Name</th><th>Company</th><th>Role</th><th>Email</th><th>Requested</th><th></th></tr></thead><tbody>
      ${d.pending.map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td>${esc(p.company)}</td><td>${esc(p.role)}</td>
        <td>${esc(p.email)}<br>${p.email_verified ? '<span class="ok small">Verified</span>' : '<span class="muted small">Not verified yet</span>'}</td><td>${fmtDate(p.created_at)}</td>
        <td><div class="row"><button class="btn small" data-approve="${esc(p.email)}" ${p.email_verified ? "" : 'disabled title="They need to verify their email first"'}>Approve</button><button class="btn small secondary" data-decline="${esc(p.email)}">Decline</button></div></td></tr>`).join("")}</tbody></table>` : '<div class="empty">No account requests right now.</div>'}
    </section>
    <section class="card"><div class="card-head"><h2>People</h2>${tip("Deactivating", "Deactivated people can't sign in and aren't suggested by the AI. They stay in the directory so past RFIs still show their names.")}</div>
      <table class="list"><thead><tr><th>Name</th><th>Company</th><th>Role</th><th>Email</th><th>Status</th><th></th></tr></thead><tbody>
      ${d.people.map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td>${esc(p.company)}</td><td>${esc(p.role)}</td><td>${esc(p.email)}</td>
        <td>${p.active ? '<span class="badge st-Complete">Active</span>' : '<span class="badge st-Draft">Deactivated</span>'}</td>
        <td>${p.email === ctx.me.email ? '<span class="muted small">You</span>' : `<button class="btn small secondary" data-active="${esc(p.email)}" data-to="${p.active ? "0" : "1"}">${p.active ? "Deactivate" : "Reactivate"}</button>`}</td></tr>`).join("")}</tbody></table>
    </section></div>`;
  const run = async (fn, msg) => { try { await fn(); toast(msg); rerender(); } catch (error) { toast(error.message); } };
  el.querySelectorAll("[data-approve]").forEach((b) => { b.onclick = () => run(() => api("/directory/approve", { method: "POST", body: { email: b.dataset.approve, approve: true } }), "Account approved."); });
  el.querySelectorAll("[data-decline]").forEach((b) => { b.onclick = () => { if (confirm("Decline this account request?")) run(() => api("/directory/approve", { method: "POST", body: { email: b.dataset.decline, approve: false } }), "Request declined."); }; });
  el.querySelectorAll("[data-active]").forEach((b) => { b.onclick = () => run(() => api("/directory/active", { method: "POST", body: { email: b.dataset.active, active: b.dataset.to === "1" } }), b.dataset.to === "1" ? "Reactivated." : "Deactivated."); });
}
