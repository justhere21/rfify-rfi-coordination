import { api, esc, toast, tip } from "./ui.js";
import { ctx, refreshSession, rerender } from "./app.js";

export async function settingsPage(el) {
  const s = await api("/settings");
  const me = ctx.me;
  const gc = me.role === "gc";
  const subs = gc ? s.companies.filter((c) => c.company_type === "Sub") : [];
  el.innerHTML = `<div class="page narrow">
    <div class="page-head"><div><h1>Settings</h1><div class="sub">${gc ? "Your account and the project" : "Your account"}</div></div></div>
    <section class="card stack"><h2>Your account</h2>
      <form id="acct" class="stack">
        <div class="grid2"><label class="field">Full name<input type="text" name="name" value="${esc(s.me.name)}" required></label>
        <label class="field">Email<input type="email" name="email" value="${esc(s.me.email)}" required></label></div>
        <label class="field">Company<input type="text" value="${esc(s.me.company)}" readonly></label>
        <p class="err" role="alert"></p><div><button class="btn" type="submit">Save account</button></div></form>
      <hr style="border:0;border-top:1px solid var(--line);width:100%">
      <h3>Change password</h3>
      <form id="pw" class="stack">
        <div class="grid2"><label class="field">Current password<input type="password" name="current" autocomplete="current-password" required></label>
        <label class="field">New password <span class="hint">At least 8 characters</span><input type="password" name="next" autocomplete="new-password" minlength="8" required></label></div>
        <p class="err" role="alert"></p><div><button class="btn secondary" type="submit">Change password</button></div></form>
    </section>
    ${gc ? `<section class="card stack"><h2>Project</h2>
      <form id="proj" class="stack">
        <label class="field">Project name<input type="text" name="project_name" value="${esc(s.project.project_name)}"></label>
        <label class="field"><span>Response period (days) ${tip("Response period", "New RFIs are due this many calendar days after they're submitted. You can change the due date on any RFI.")}</span><input type="number" name="response_days" min="1" max="60" value="${s.project.response_days}" style="max-width:140px"></label>
        <fieldset style="border:0;padding:0;margin:0" class="stack"><legend style="font-weight:600;font-size:14px;margin-bottom:6px">Count delay days ${tip("Delay counting", "Work days only counts a day when a daily log shows work and there was no weather delay. Calendar days counts every day except weather delays.")}</legend>
          <label class="check"><input type="radio" name="delay_counting" value="work_days" ${s.project.delay_counting !== "calendar" ? "checked" : ""}> Work days in the daily logs</label>
          <label class="check"><input type="radio" name="delay_counting" value="calendar" ${s.project.delay_counting === "calendar" ? "checked" : ""}> Every calendar day</label></fieldset>
        <p class="err" role="alert"></p><div><button class="btn" type="submit">Save project</button></div></form></section>
    <section class="card stack"><div class="row"><h2>Daily overhead rates</h2>${tip("Daily overhead rates", "Used for delay cost: counted delay days × the subcontractor's daily rate. Set on each new RFI when it's submitted; you can change it on the RFI.")}</div>
      <form id="rates" class="stack"><table class="list"><thead><tr><th>Subcontractor</th><th>Daily rate</th></tr></thead><tbody>
      ${subs.map((c) => `<tr><td>${esc(c.company_name)}</td><td><input type="text" inputmode="decimal" name="${esc(c.company_name)}" value="${s.rates[c.company_name] ?? ""}" placeholder="Not set" style="max-width:160px"></td></tr>`).join("")}</tbody></table>
      <p class="err" role="alert"></p><div><button class="btn" type="submit">Save rates</button></div></form></section>
    <section class="card stack"><h2>Companies</h2>
      <p class="muted" style="margin:0">People choose their company when they create an account. The company type sets their role.</p>
      <table class="list"><thead><tr><th>Company</th><th>Type</th><th>Also known as</th></tr></thead><tbody>
      ${s.companies.map((c) => `<tr><td>${esc(c.company_name)}</td><td>${esc(c.company_type)}</td><td class="muted">${esc(c.aliases.join(", ") || "—")}</td></tr>`).join("")}</tbody></table>
      <form id="addco" class="stack"><h3>Add a company</h3><div class="grid2">
        <label class="field">Company name<input type="text" name="company_name" required></label>
        <label class="field">Type<select name="company_type" required><option value="Sub">Subcontractor</option><option value="Design">Design</option><option value="GC">General contractor</option><option value="Owner">Owner</option></select></label></div>
        <label class="field">Also known as <span class="hint">Other names in the daily logs, separated by commas</span><input type="text" name="aliases"></label>
        <p class="err" role="alert"></p><div><button class="btn secondary" type="submit">Add company</button></div></form></section>` : ""}
  </div>`;
  const bind = (id, fn) => {
    const f = el.querySelector(id);
    if (!f) return;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = f.querySelector(".err");
      err.textContent = "";
      try { await fn(Object.fromEntries(new FormData(f)), f); } catch (error) { err.textContent = error.message; }
    };
  };
  bind("#acct", async (v) => { await api("/settings/account", { method: "POST", body: v }); await refreshSession(); toast("Account saved."); rerender(); });
  bind("#pw", async (v, f) => { await api("/settings/password", { method: "POST", body: v }); f.reset(); toast("Password changed."); });
  bind("#proj", async (v) => { await api("/settings/project", { method: "POST", body: v }); await refreshSession(); toast("Project saved."); });
  bind("#rates", async (v) => { await api("/settings/project", { method: "POST", body: { rates: v } }); toast("Rates saved."); rerender(); });
  bind("#addco", async (v) => { await api("/companies", { method: "POST", body: v }); toast(`${v.company_name} added.`); rerender(); });
}
