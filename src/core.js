import crypto from "node:crypto";
import { readCsv, toCsv } from "./csv.js";
import { hashPassword, verifyPassword, passwordProblem, randomToken } from "./auth.js";
import { emptyLogs } from "./logs.js";
import { matchEvidence } from "./match.js";
import { computeDelay, daysOpen, today, addDays, addBusinessDays, toMoney, projectRollup, round2 } from "./delay.js";
import { buildTriageInput, runTriage, aiConfigured } from "./triage.js";

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (message, status = 400) => { throw new AppError(message, status); };

export const STATUSES = ["Draft", "Submitted", "Under Review", "Answered", "Complete", "Rejected"];
const CLOSED = new Set(["Complete", "Rejected"]);
const SEV_RANK = { H: 3, M: 2, L: 1 };
const AUDITED = new Set(["Status", "Due_Date", "Severity", "Assigned_Reviewer", "Delay_Start_Date", "Delay_Start_Confirmed", "Delay_End_Date", "Daily_Overhead_Cost", "Direct_Fix_Cost"]);
const LABELS = { Status: "Status", Due_Date: "Due date", Severity: "Severity", Assigned_Reviewer: "Assigned reviewer", Delay_Start_Date: "Delay start", Delay_Start_Confirmed: "Delay start confirmed", Delay_End_Date: "Delay end", Daily_Overhead_Cost: "Daily overhead", Direct_Fix_Cost: "Direct fix cost" };
const ATTACH_KINDS = ["Drawing_Page", "Daily_Log_File", "Linked_Log_Refs", "Submittal_File", "Inspection_File", "Additional"];
const UNDO_SECONDS = 30;
const ROLE_OF = { GC: "gc", Sub: "sub", Design: "design", Owner: "design" };

const nowIso = () => new Date().toISOString();
const newId = (p) => `${p}${crypto.randomBytes(5).toString("hex")}`;
const clean = (v, max = 5000) => String(v ?? "").trim().slice(0, max);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export class Core {
  constructor(state) { this.s = state; }

  settings() {
    return this.s.get("settings", { project_name: process.env.PROJECT_NAME || "Chicago Public School Remodel", project_number: process.env.PROJECT_NUMBER || "2026-001", response_days: 7, delay_counting: "work_days", next_number: 1 });
  }
  saveSettings(v) { this.s.set("settings", v); }

  companies() {
    return readCsv(this.s.get("companies_csv", "")).map((r) => ({ company_name: r.company_name, company_type: r.company_type, aliases: (r.aliases || "").split(";").map((a) => a.trim()).filter(Boolean) }));
  }
  saveCompanies(list) {
    this.s.set("companies_csv", toCsv(["company_name", "company_type", "aliases"], list.map((c) => ({ ...c, aliases: c.aliases.join("; ") }))));
  }
  company(name) { return this.companies().find((c) => norm(c.company_name) === norm(name) || c.aliases.some((a) => norm(a) === norm(name))) ?? null; }
  roleOfCompany(name) { return ROLE_OF[this.company(name)?.company_type] ?? null; }

  directory() {
    return readCsv(this.s.get("directory_csv", "")).map((r) => ({ name: r.name, username: r.username, company: r.company, active: String(r.active).toLowerCase() === "true" }));
  }
  saveDirectory(rows) {
    this.s.set("directory_csv", toCsv(["name", "username", "company", "active"], rows.map((r) => ({ ...r, active: r.active ? "true" : "false" }))));
  }
  directoryCsv() { return toCsv(["name", "email", "company", "role", "active"], this.people().map((p) => ({ ...p, active: p.active ? "true" : "false" }))); }

  credentials() { return this.s.get("credentials", {}); }
  saveCredentials(c) { this.s.set("credentials", c); }
  account(username) { return this.credentials()[username] ?? null; }
  // People sign in and are identified by email. The internal account id never leaves the server.
  idForEmail(email) {
    const e = clean(email, 200).toLowerCase();
    return e ? Object.values(this.credentials()).find((a) => a.email === e)?.username ?? null : null;
  }

  person(username) {
    const a = this.account(username);
    if (!a) return null;
    const row = this.directory().find((r) => r.username === username);
    const c = this.company(a.company);
    return { username, email: a.email, name: a.name, company: a.company, company_type: c?.company_type ?? null, role: ROLE_OF[c?.company_type] ?? null, active: row ? row.active : false, status: a.status };
  }

  me(username) {
    const p = this.person(username);
    if (!p) return null;
    const a = this.account(username);
    return { ...p, email: a.email, initials: p.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() };
  }

  rates() { return this.s.get("rates", {}); }

  seed({ gcPassword, gcEmail, demoPassword, demoLogs, companiesCsv }) {
    if (this.s.get("seeded", false)) return false;
    this.s.set("companies_csv", companiesCsv);
    this.saveSettings(this.settings());
    const creds = {};
    const rows = [];
    const add = (username, name, company, email, password) => {
      creds[username] = { username, name, company, email, password: hashPassword(password), status: "active", email_verified: true, created_at: nowIso() };
      rows.push({ name, username, company, active: true });
    };
    if (!gcPassword) fail("Set INITIAL_GC_PASSWORD in the project settings before the first sign-in.", 500);
    const missing = ["Devin Construction", "Chicago City Plumbing", "Chicago Structure", "Parrot Architect"].filter((c) => !this.company(c));
    if (missing.length) fail(`data/companies.csv is out of date: it's missing ${missing.join(", ")}. Replace it with the new companies file and redeploy.`, 500);
    add("adevin", "Alex Devin", "Devin Construction", gcEmail || "adevin@example.com", gcPassword);
    if (demoPassword) {
      add("rmartin", "Robert Martin", "Chicago City Plumbing", "rmartin@example.com", demoPassword);
      add("sjones", "Sarah Jones", "Chicago City Plumbing", "sjones@example.com", demoPassword);
      add("jdon", "John Don", "Chicago City Plumbing", "jdon@example.com", demoPassword);
      add("fgray", "Fred Gray", "Chicago Structure", "fgray@example.com", demoPassword);
      add("smae", "Sally Mae", "Parrot Architect", "smae@example.com", demoPassword);
      this.s.set("rates", { "Chicago City Plumbing": 1200 });
    }
    this.saveCredentials(creds);
    this.saveDirectory(rows);
    this.s.set("logs", emptyLogs());
    if (demoPassword && demoLogs) demoLogs(this);
    this.s.set("seeded", true);
    return true;
  }

  makeUsername(name) {
    const parts = clean(name, 80).toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).filter(Boolean);
    const base = ((parts[0]?.[0] ?? "u") + (parts.at(-1) ?? "user")).slice(0, 16) || "user";
    const taken = new Set([...Object.keys(this.credentials()), ...this.directory().map((r) => r.username)]);
    let u = base, n = 2;
    while (taken.has(u)) u = `${base}${n++}`;
    return u;
  }

  signup({ name, company, email, password }) {
    name = clean(name, 80); email = clean(email, 200).toLowerCase();
    if (!name) fail("Enter your full name.");
    const c = this.company(company);
    if (!c) fail("Choose your company from the list.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Enter a valid email address.");
    const problem = passwordProblem(password);
    if (problem) fail(problem);
    const creds = this.credentials();
    if (Object.values(creds).some((a) => a.email === email)) fail("An account with this email already exists. Sign in or reset your password.");
    const username = this.makeUsername(name);
    creds[username] = { username, name, company: c.company_name, email, password: hashPassword(password), status: "pending", email_verified: false, created_at: nowIso() };
    this.saveCredentials(creds);
    const token = this.issueToken("verify", username, 7 * 864e5);
    for (const gc of this.usersWithRole("gc")) this.notify(gc.username, { text: `${name} (${c.company_name}) asked to join the project.`, action: true, link: "#/directory" });
    return { email, verify_token: token };
  }

  issueToken(type, username, ttl) {
    const tokens = this.s.get("tokens", {});
    const now = Date.now();
    for (const [k, t] of Object.entries(tokens)) if (t.expires < now) delete tokens[k];
    const token = randomToken();
    tokens[token] = { type, username, expires: now + ttl };
    this.s.set("tokens", tokens);
    return token;
  }

  useToken(type, token) {
    const tokens = this.s.get("tokens", {});
    const t = tokens[token];
    if (!t || t.type !== type) fail("This link isn't valid. Ask for a new one.");
    delete tokens[token];
    this.s.set("tokens", tokens);
    if (t.expires < Date.now()) fail("This link has expired. Ask for a new one.");
    return t.username;
  }

  verifyEmail(token) {
    const username = this.useToken("verify", token);
    const creds = this.credentials();
    if (!creds[username]) fail("This account no longer exists.");
    creds[username].email_verified = true;
    this.saveCredentials(creds);
    return { username, status: creds[username].status };
  }

  login(identity, password) {
    const id = clean(identity, 200).toLowerCase();
    const a = Object.values(this.credentials()).find((x) => x.email === id);
    if (!a || !verifyPassword(password, a.password)) fail("That email or password isn't right.", 401);
    if (!a.email_verified) fail("Verify your email first. Use the link from when you created your account.", 403);
    if (a.status === "pending") fail("Your account is waiting for the GC's approval.", 403);
    if (a.status === "declined") fail("The GC declined this account. Contact the GC if this is a mistake.", 403);
    if (!this.person(a.username)?.active) fail("This account has been deactivated. Contact the GC.", 403);
    return a;
  }

  requestReset(email) {
    const a = Object.values(this.credentials()).find((x) => x.email === clean(email, 200).toLowerCase());
    if (!a) return { token: null };
    return { token: this.issueToken("reset", a.username, 60 * 60 * 1000) };
  }

  resetPassword(token, password) {
    const problem = passwordProblem(password);
    if (problem) fail(problem);
    const username = this.useToken("reset", token);
    const creds = this.credentials();
    creds[username].password = hashPassword(password, (creds[username].password?.v ?? 1) + 1);
    this.saveCredentials(creds);
    return username;
  }

  changePassword(username, current, next) {
    const creds = this.credentials();
    if (!verifyPassword(current, creds[username]?.password)) fail("Your current password isn't right.");
    const problem = passwordProblem(next);
    if (problem) fail(problem);
    creds[username].password = hashPassword(next, (creds[username].password?.v ?? 1) + 1);
    this.saveCredentials(creds);
    return creds[username];
  }

  updateAccount(username, { name, email }) {
    const creds = this.credentials();
    const a = creds[username];
    if (name !== undefined) { a.name = clean(name, 80) || a.name; }
    if (email !== undefined) {
      const e = clean(email, 200).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail("Enter a valid email address.");
      if (Object.values(creds).some((x) => x.email === e && x.username !== username)) fail("Another account uses that email.");
      a.email = e;
    }
    this.saveCredentials(creds);
    const rows = this.directory();
    const row = rows.find((r) => r.username === username);
    if (row && row.name !== a.name) { row.name = a.name; this.saveDirectory(rows); }
  }

  usersWithRole(role) {
    return this.directory().filter((r) => r.active && this.roleOfCompany(r.company) === role).map((r) => this.person(r.username)).filter(Boolean);
  }
  usersAt(company) { return this.directory().filter((r) => r.active && r.company === company).map((r) => r.username); }

  pendingAccounts() {
    return Object.values(this.credentials()).filter((a) => a.status === "pending").map((a) => ({ username: a.username, name: a.name, company: a.company, email: a.email, email_verified: a.email_verified, role: this.company(a.company)?.company_type ?? "", created_at: a.created_at }));
  }

  people() {
    return this.directory().map((r) => ({ ...r, email: this.account(r.username)?.email ?? "", role: this.company(r.company)?.company_type ?? "" }));
  }

  approveAccount(username, approve) {
    const creds = this.credentials();
    const a = creds[username];
    if (!a || a.status !== "pending") fail("This request has already been handled.");
    if (approve && !a.email_verified) fail("They need to verify their email before you can approve the account.");
    a.status = approve ? "active" : "declined";
    this.saveCredentials(creds);
    if (approve) {
      const rows = this.directory();
      if (!rows.some((r) => r.username === username)) rows.push({ name: a.name, username, company: a.company, active: true });
      this.saveDirectory(rows);
      this.notify(username, { text: "Your RFIfy account was approved. Welcome to the project.", link: "#/dashboard" });
    }
  }

  setActive(username, active, actor) {
    if (username === actor) fail("You can't deactivate your own account.");
    const rows = this.directory();
    const row = rows.find((r) => r.username === username);
    if (!row) fail("Person not found.", 404);
    row.active = Boolean(active);
    this.saveDirectory(rows);
  }

  addCompany({ company_name, company_type, aliases }) {
    const name = clean(company_name, 100);
    if (!name) fail("Enter the company name.");
    if (!ROLE_OF[company_type]) fail("Choose the company type.");
    if (this.company(name)) fail("That company is already listed.");
    const list = this.companies();
    list.push({ company_name: name, company_type, aliases: String(aliases ?? "").split(/[;,]/).map((x) => x.trim()).filter(Boolean) });
    this.saveCompanies(list);
  }

  saveProjectSettings({ project_name, response_days, delay_counting, rates }) {
    const st = this.settings();
    if (project_name !== undefined) st.project_name = clean(project_name, 120) || st.project_name;
    if (response_days !== undefined) {
      const n = Number(response_days);
      if (!Number.isInteger(n) || n < 1 || n > 60) fail("The response period must be 1 to 60 days.");
      st.response_days = n;
    }
    if (delay_counting !== undefined) st.delay_counting = delay_counting === "calendar" ? "calendar" : "work_days";
    this.saveSettings(st);
    if (rates) {
      const out = {};
      for (const [k, v] of Object.entries(rates)) { const m = toMoney(v); if (m !== null && this.company(k)) out[this.company(k).company_name] = m; }
      this.s.set("rates", out);
    }
  }

  notify(username, { text, rfi_id = null, action = false, link = null }) {
    if (!username) return null;
    const key = `notes:${username}`;
    const list = this.s.get(key, []);
    const id = newId("n");
    list.unshift({ id, at: nowIso(), text, rfi_id, action, link, read: false });
    this.s.set(key, list.slice(0, 200));
    this.lastNotes?.push({ username, id });
    return id;
  }
  notifyCompany(company, payload, except) { for (const u of this.usersAt(company)) if (u !== except) this.notify(u, payload); }
  notifyGc(payload, except) { for (const g of this.usersWithRole("gc")) if (g.username !== except) this.notify(g.username, payload); }

  inbox(username) {
    const list = this.s.get(`notes:${username}`, []);
    const me = this.me(username);
    return list.map((n) => {
      let needs = false;
      if (n.action && n.rfi_id) { const r = this.s.get(`rfi:${n.rfi_id}`, null); needs = Boolean(r && this.isMyAction(r, me)); }
      else if (n.action && n.link === "#/directory") needs = me.role === "gc" && this.pendingAccounts().length > 0;
      return { ...n, needs_action: needs };
    });
  }
  markRead(username, id) {
    const key = `notes:${username}`;
    const list = this.s.get(key, []);
    for (const n of list) if (!id || n.id === id) n.read = true;
    this.s.set(key, list);
  }

  contactMessage({ name, company, email, topic, message }) {
    name = clean(name, 80); email = clean(email, 200); message = clean(message, 3000);
    if (!name) fail("Enter your name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Enter a valid work email.");
    if (!message) fail("Write a message.");
    const list = this.s.get("contact_messages", []);
    if (list.filter((m) => m.email === email && Date.now() - Date.parse(m.at) < 60000).length >= 3) fail("Please wait a minute before sending another message.", 429);
    const m = { id: newId("c"), at: nowIso(), name, company: clean(company, 120), email, topic: clean(topic, 80), message };
    list.unshift(m);
    this.s.set("contact_messages", list.slice(0, 500));
    this.notifyGc({ text: `Website message from ${name}${m.company ? ` (${m.company})` : ""}, ${email}. ${m.topic ? `${m.topic}: ` : ""}${message.slice(0, 400)}` });
  }

  logs() { return this.s.get("logs", emptyLogs); }

  rfiIds() { return this.s.keys("rfi:").map((k) => k.slice(4)); }
  allRfis() { return this.rfiIds().map((id) => this.s.get(`rfi:${id}`)).filter(Boolean); }
  rfi(id) { return this.s.get(`rfi:${id}`, null) ?? fail("RFI not found.", 404); }
  saveRfi(r) { this.s.set(`rfi:${r.RFI_ID}`, r); }

  canSee(r, me) {
    if (me.role === "gc") return r.Status !== "Draft";
    if (me.role === "sub") return r.Subcontractor === me.company;
    return (r.Visible_To ?? []).includes(me.company);
  }
  rfiFor(id, me) {
    const r = this.rfi(id);
    if (!this.canSee(r, me)) fail("RFI not found.", 404);
    return r;
  }

  isMyAction(r, me) {
    if (CLOSED.has(r.Status) || r.Status === "Draft" || !r.Next) return false;
    if (r.Next.type === "gc") return me.role === "gc";
    if (r.Next.type === "company") return r.Next.company === me.company;
    if (r.Next.type === "user") return this.person(r.Next.username)?.company === me.company;
    return false;
  }

  nextLabel(r) {
    if (r.Status === "Draft") return `${r.Subcontractor} team (draft)`;
    if (CLOSED.has(r.Status) || !r.Next) return "— (closed)";
    if (r.Next.type === "gc") { const gc = this.usersWithRole("gc")[0]; return gc ? `${gc.name} · GC` : "GC"; }
    if (r.Next.type === "company") return `${r.Next.company} team`;
    const p = this.person(r.Next.username);
    return p ? `${p.name} · ${p.company}` : r.Next.username;
  }

  audit(r, by, text) { (r.Audit ??= []).unshift({ at: nowIso(), by, text }); }

  setField(r, field, value, by, note) {
    const before = r[field];
    if (JSON.stringify(before ?? null) === JSON.stringify(value ?? null)) return false;
    r[field] = value;
    if (AUDITED.has(field)) {
      const fmt = (v) => (v === null || v === undefined || v === "" ? "—" : field === "Severity" ? { H: "HIGH", M: "MEDIUM", L: "LOW" }[v] ?? v : field === "Assigned_Reviewer" ? (this.person(v)?.name ?? v) : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));
      this.audit(r, by, `${LABELS[field]}: ${fmt(before)} → ${fmt(value)}${note ? ` (${note})` : ""}`);
    }
    return true;
  }

  createDraft(me, fields) {
    if (me.role !== "sub") fail("Only subcontractors create RFIs.", 403);
    const st = this.settings();
    const id = `RFI-${String(st.next_number).padStart(3, "0")}`;
    st.next_number += 1;
    this.saveSettings(st);
    const r = {
      RFI_ID: id, Title: "", Simple_Problem: "", Subcontractor: me.company, Submitted_By: me.username, Created_By: me.username, Created_At: nowIso(),
      Assigned_Reviewer: null, Status: "Draft", Severity: "L", Severity_Overridden: false, Date_Sent: null, Due_Date: null, Date_Closed: null, Days_To_Answer: null, Simple_Answer: null,
      Rejection_Requested: false, Rejection_Requested_By: null, Rejection_Reason: null, Rejected_Date: null,
      Drawing_Page: "", Daily_Log_File: "", Linked_Log_Refs: [], Submittal_File: "", Inspection_File: "", Attachments: [],
      Delay_Start_Date: null, Delay_Start_Confirmed: false, Delay_End_Date: null, Daily_Overhead_Cost: null, Direct_Fix_Cost: null,
      Counted_Delay_Dates: [], Delay_Days: 0, Delay_Cost: 0, Total_Delay_Cost: 0,
      Triage: { Triage_Status: "Not Triaged" }, Thread: [], Materials: [], Internal_Notes: [], Visible_To: [], Next: null, Asker: null, Audit: []
    };
    this.audit(r, me.username, "Draft created");
    this.applyDraftFields(r, fields);
    this.saveRfi(r);
    return r;
  }

  applyDraftFields(r, f = {}) {
    if (f.Title !== undefined) r.Title = clean(f.Title, 160);
    if (f.Simple_Problem !== undefined) r.Simple_Problem = clean(f.Simple_Problem, 5000);
    for (const k of ["Drawing_Page", "Submittal_File", "Inspection_File"]) if (f[k] !== undefined) r[k] = clean(f[k], 200);
    if (f.Daily_Log_File !== undefined) r.Daily_Log_File = isDate(f.Daily_Log_File) ? f.Daily_Log_File : "";
    if (f.Linked_Log_Refs !== undefined) r.Linked_Log_Refs = [...new Set((Array.isArray(f.Linked_Log_Refs) ? f.Linked_Log_Refs : String(f.Linked_Log_Refs).split(/[\s,;]+/)).map((x) => clean(x, 80)).filter(Boolean))].slice(0, 50);
  }

  updateDraft(me, id, fields) {
    const r = this.rfiFor(id, me);
    if (r.Status !== "Draft" || me.role !== "sub") fail("Only drafts can be edited.");
    this.applyDraftFields(r, fields);
    this.saveRfi(r);
    return r;
  }

  deleteDraft(me, id) {
    const r = this.rfiFor(id, me);
    if (r.Status !== "Draft") fail("Only drafts can be deleted.");
    this.s.set(`rfi:${id}`, null);
  }

  addAttachment(me, id, kind, meta, description) {
    const r = this.rfiFor(id, me);
    if (!ATTACH_KINDS.includes(kind)) fail("Choose what you're attaching.");
    (r.Attachments ??= []).push({ ...meta, kind, description: clean(description, 300), by: me.username, at: nowIso() });
    if (kind !== "Additional" && kind !== "Linked_Log_Refs" && kind !== "Daily_Log_File" && !r[kind]) r[kind] = meta.name;
    if (r.Status !== "Draft") {
      if (me.role === "gc") r.Materials.push(`${meta.name}${description ? `: ${clean(description, 300)}` : ""}`);
      this.markStale(r, "A file was added");
    }
    this.saveRfi(r);
    return r;
  }

  removeAttachment(me, id, fileId) {
    const r = this.rfiFor(id, me);
    if (r.Status !== "Draft") fail("Files can only be removed from drafts.");
    r.Attachments = r.Attachments.filter((a) => a.id !== fileId);
    this.saveRfi(r);
  }

  startUndo(r, me, label, before) {
    r.Undo = { by: me.username, label, until: Date.now() + UNDO_SECONDS * 1000, snapshot: before, notes: this.lastNotes ?? [] };
  }

  beginAction() { this.lastNotes = []; }

  undo(me, id) {
    const r = this.rfiFor(id, me);
    const u = r.Undo;
    if (!u || u.by !== me.username || u.until < Date.now()) fail("It's too late to undo this.");
    for (const n of u.notes ?? []) {
      const key = `notes:${n.username}`;
      this.s.set(key, this.s.get(key, []).filter((x) => x.id !== n.id));
    }
    const restored = u.snapshot;
    this.audit(restored, me.username, `Undid: ${u.label}`);
    restored.Undo = null;
    this.saveRfi(restored);
    return restored;
  }

  async submit(me, id) {
    const r = this.rfiFor(id, me);
    if (me.role !== "sub" || r.Status !== "Draft") fail("Only drafts can be submitted.");
    if (!r.Title || !r.Simple_Problem) fail("Add a title and describe the problem before submitting.");
    const st = this.settings();
    const t = today();
    r.Submitted_By = me.username;
    r.Date_Sent = t;
    this.setField(r, "Due_Date", addDays(t, st.response_days), me.username, `${st.response_days}-day response period`);
    this.setField(r, "Status", "Submitted", me.username);
    r.Next = { type: "gc" };
    r.Daily_Overhead_Cost = this.rates()[r.Subcontractor] ?? null;
    this.saveRfi(r);
    this.notifyGc({ text: `${r.RFI_ID} was submitted by ${me.name} (${me.company}): ${r.Title}`, rfi_id: r.RFI_ID, action: true });
    await this.triage(r.RFI_ID, "System");
    return this.rfi(id);
  }

  triageDirectory() {
    return this.directory().filter((r) => r.active).map((r) => {
      const c = this.company(r.company);
      return c ? { username: r.username, full_name: r.name, company: r.company, role: c.company_type, email: this.account(r.username)?.email || "Not supplied" } : null;
    }).filter(Boolean);
  }

  evidenceFor(r) {
    const logs = this.logs();
    return matchEvidence(r, logs, this.company(r.Subcontractor)?.aliases ?? []);
  }

  async triage(id, by) {
    const r = this.rfi(id);
    if (r.Status === "Draft") fail("Drafts aren't reviewed by the AI.");
    const evidence = this.evidenceFor(r);
    const logs = this.logs();
    const uploaders = [...new Set(evidence.entries.map((e) => e.uploaded_by).filter(Boolean))];
    const clarifications = r.Thread.filter((m) => m.kind === "reply").map((m) => ({ date: m.at.slice(0, 10), from: `${m.from_name} (${m.from_company})`, text: m.text }));
    const materials = [...(r.Materials ?? []), ...r.Thread.filter((m) => m.kind === "note" || (m.kind === "question" && m.from_role === "design")).map((m) => `${m.from_name} (${m.from_company}): ${m.text}`)];
    const prior = r.Triage ?? {};
    const t = { ...prior, Running: false };
    try {
      if (!aiConfigured()) fail("The AI isn't connected. Add GEMINI_API_KEY in the project settings.", 503);
      const input = buildTriageInput(r, { evidence, uploadedBy: uploaders.join(", ") || (Object.keys(logs.entries).length ? "GC" : "Not supplied"), clarifications, materials, directory: this.triageDirectory() });
      const { output, model } = await runTriage(input);
      const previous = prior.Flagged_Conflicts ?? [];
      t.Triage_Status = output.approval_status;
      t.Triaged_At = nowIso();
      t.Suggested_Assignee = output.current_assignee;
      t.Recommended_Action = output.recommended_action;
      t.Flagged_Conflicts = output.flagged_conflicts.map((f) => {
        const same = previous.find((p) => p.review && p.conflict_type === f.conflict_type);
        return { id: newId("f"), ...f, review: same ? { ...same.review, carried: true } : null };
      });
      t.Delay_Assessment = { ...output.delay_assessment, accepted: false };
      t.Model = model;
      t.Error = null;
      t.Stale = null;
      t.Evidence_Signature = evidence.signature;
      t.Reviewed_By = null;
      t.Review_Decision = null;
      r.Triage = t;
      this.audit(r, by, `AI review: ${output.approval_status}${output.flagged_conflicts.length ? `, ${output.flagged_conflicts.length} flag${output.flagged_conflicts.length === 1 ? "" : "s"}` : ""}`);
      if (!r.Severity_Overridden) {
        const top = output.flagged_conflicts.reduce((m, f) => (SEV_RANK[f.severity] > SEV_RANK[m] ? f.severity : m), "L");
        this.setField(r, "Severity", top, "System", "highest AI flag");
      }
      if (r.Status === "Submitted") this.setField(r, "Status", "Under Review", "System");
    } catch (error) {
      t.Error = { message: error.message, at: nowIso() };
      if (!prior.Triaged_At) t.Triage_Status = "Not Triaged";
      r.Triage = t;
      this.audit(r, by, `AI review failed: ${error.message}`);
      this.notifyGc({ text: `The AI review of ${r.RFI_ID} failed. Open it to try again.`, rfi_id: r.RFI_ID, action: true });
    }
    this.saveRfi(r);
    return r;
  }

  markStale(r, why) {
    if (r.Triage?.Triaged_At && !CLOSED.has(r.Status)) r.Triage.Stale = { why, at: nowIso() };
  }

  afterLogUpload(touchedDates, by) {
    const set = new Set(touchedDates);
    for (const r of this.allRfis()) {
      if (r.Status === "Draft" || CLOSED.has(r.Status)) continue;
      const ev = this.evidenceFor(r);
      if (r.Triage?.Triaged_At && ev.signature !== (r.Triage.Evidence_Signature ?? "")) {
        this.markStale(r, "New daily log entries match this RFI");
        this.saveRfi(r);
        this.notifyGc({ text: `New daily logs relate to ${r.RFI_ID}. Run the AI review again before deciding.`, rfi_id: r.RFI_ID, action: true });
      } else if (r.Delay_Start_Date && [...set].some((d) => d >= r.Delay_Start_Date)) this.saveRfi(r);
    }
  }

  openFlags(r) { return (r.Triage?.Flagged_Conflicts ?? []).filter((f) => !f.review).length; }

  reviewFlag(me, id, flagId, decision) {
    if (me.role !== "gc") fail("Only the GC reviews AI flags.", 403);
    const r = this.rfiFor(id, me);
    const f = (r.Triage?.Flagged_Conflicts ?? []).find((x) => x.id === flagId) ?? fail("Flag not found.", 404);
    f.review = decision ? { decision: decision === "confirm" ? "Confirmed" : "Dismissed", by: me.username, at: nowIso() } : null;
    this.audit(r, me.username, `AI flag ${f.conflict_type}: ${decision ? f.review.decision.toLowerCase() : "reopened"}`);
    this.saveRfi(r);
    return r;
  }

  gcEdit(me, id, f) {
    if (me.role !== "gc") fail("Only the GC can change this.", 403);
    const r = this.rfiFor(id, me);
    if (f.Severity !== undefined) {
      if (!SEV_RANK[f.Severity]) fail("Choose HIGH, MEDIUM or LOW.");
      if (this.setField(r, "Severity", f.Severity, me.username, "GC override")) r.Severity_Overridden = true;
    }
    if (f.Due_Date !== undefined) {
      if (!isDate(f.Due_Date)) fail("Enter a valid due date.");
      if (r.Date_Sent && f.Due_Date < r.Date_Sent) fail("The due date can't be before the date sent.");
      this.setField(r, "Due_Date", f.Due_Date, me.username);
    }
    if (f.Delay_Start_Date !== undefined) {
      if (f.Delay_Start_Date && !isDate(f.Delay_Start_Date)) fail("Enter a valid delay start date.");
      this.setField(r, "Delay_Start_Date", f.Delay_Start_Date || null, me.username);
      this.setField(r, "Delay_Start_Confirmed", Boolean(f.Delay_Start_Date), me.username);
    }
    if (f.Delay_End_Date !== undefined) {
      if (f.Delay_End_Date && !isDate(f.Delay_End_Date)) fail("Enter a valid delay end date.");
      this.setField(r, "Delay_End_Date", f.Delay_End_Date || null, me.username);
    }
    for (const k of ["Daily_Overhead_Cost", "Direct_Fix_Cost"]) {
      if (f[k] === undefined) continue;
      const m = f[k] === "" || f[k] === null ? null : toMoney(f[k]);
      if (f[k] !== "" && f[k] !== null && m === null) fail(`Enter ${k === "Direct_Fix_Cost" ? "the direct fix cost" : "the daily overhead"} as a dollar amount.`);
      this.setField(r, k, m, me.username);
    }
    if (f.Internal_Note) r.Internal_Notes.unshift({ at: nowIso(), by: me.username, text: clean(f.Internal_Note, 2000) });
    if (f.Material) { r.Materials.push(clean(f.Material, 500)); this.markStale(r, "Reviewer material was added"); }
    this.saveRfi(r);
    return r;
  }

  acceptEstimate(me, id, edits = {}) {
    if (me.role !== "gc") fail("Only the GC accepts estimates.", 403);
    const r = this.rfiFor(id, me);
    const d = r.Triage?.Delay_Assessment ?? fail("There's no AI estimate for this RFI.");
    const start = edits.Delay_Start_Date ?? d.suggested_delay_start_date ?? null;
    const fix = edits.Direct_Fix_Cost ?? d.suggested_direct_fix_cost ?? null;
    if (start && !isDate(start)) fail("Enter a valid delay start date.");
    this.setField(r, "Delay_Start_Date", start, me.username, "AI estimate accepted");
    this.setField(r, "Delay_Start_Confirmed", Boolean(start), me.username);
    if (fix !== null && fix !== "") this.setField(r, "Direct_Fix_Cost", toMoney(fix), me.username, "AI estimate accepted");
    if (r.Daily_Overhead_Cost == null) r.Daily_Overhead_Cost = this.rates()[r.Subcontractor] ?? null;
    d.accepted = true;
    d.accepted_by = me.username;
    this.saveRfi(r);
    return r;
  }

  threadAdd(r, me, kind, text, extra = {}) {
    const m = { id: newId("m"), kind, text: clean(text, 5000), at: nowIso(), from: me.username, from_name: me.name, from_company: me.company, from_role: me.role, ...extra };
    r.Thread.push(m);
    return m;
  }

  gcDecide(me, id, { action, message, assignee, override_reason, internal_note, due_date }) {
    if (me.role !== "gc") fail("Only the GC makes this decision.", 403);
    const r = this.rfiFor(id, me);
    if (!this.isMyAction(r, me)) fail("This RFI isn't waiting on you right now.");
    this.beginAction();
    const before = structuredClone(r);
    const text = clean(message, 5000);
    if (due_date) this.gcEdit(me, id, { Due_Date: due_date });
    if (internal_note) r.Internal_Notes.unshift({ at: nowIso(), by: me.username, text: clean(internal_note, 2000) });
    const needsFlags = action === "route" || action === "approve";
    if (needsFlags && this.openFlags(r)) fail("Confirm or dismiss every AI flag first.");
    let label;
    if (action === "clarify") {
      if (!text) fail("Write your question to the subcontractor.");
      this.threadAdd(r, me, "question", text, { to_company: r.Subcontractor });
      this.setField(r, "Status", "Under Review", me.username);
      r.Next = { type: "company", company: r.Subcontractor };
      r.Asker = { username: me.username, role: "gc", company: me.company };
      this.notifyCompany(r.Subcontractor, { text: `${me.name} (GC) asked a question about ${r.RFI_ID}.`, rfi_id: r.RFI_ID, action: true });
      label = `Sent to ${r.Subcontractor}. Next action by ${r.Subcontractor}.`;
    } else if (action === "route") {
      assignee = this.idForEmail(assignee) ?? assignee;
      const p = this.person(assignee);
      if (!p || !p.active) fail("Choose who to route it to.");
      if (p.company === r.Subcontractor) fail("To send it back to the subcontractor, use Request clarification.");
      const suggested = r.Triage?.Suggested_Assignee;
      const accepted = suggested && suggested === assignee;
      if (suggested && !accepted && !clean(override_reason)) fail("Say why you're not following the AI's suggestion.");
      this.setField(r, "Assigned_Reviewer", assignee, me.username, accepted ? "AI suggestion accepted" : "AI suggestion overridden");
      if (r.Triage?.Triaged_At) { r.Triage.Reviewed_By = me.username; r.Triage.Review_Decision = accepted ? "Accepted" : "Overridden"; r.Triage.Override_Reason = accepted ? null : clean(override_reason, 500); }
      this.threadAdd(r, me, "routing", text || "Please review and answer this RFI.", { to_user: assignee });
      this.setField(r, "Status", "Under Review", me.username);
      r.Next = { type: "user", username: assignee };
      r.Asker = null;
      if (!r.Visible_To.includes(p.company)) r.Visible_To.push(p.company);
      this.notify(assignee, { text: `${me.name} (GC) sent you ${r.RFI_ID}: ${r.Title}`, rfi_id: r.RFI_ID, action: true });
      this.notifyCompany(r.Subcontractor, { text: `${r.RFI_ID} was sent to ${p.name} (${p.company}).`, rfi_id: r.RFI_ID });
      label = `Routed to ${p.name} (${p.company}).${accepted ? "" : " Override recorded."}`;
    } else if (action === "approve") {
      if (!text) fail("Write the answer before closing.");
      const t = today();
      r.Simple_Answer = text;
      if (!r.Date_Closed) { r.Date_Closed = t; r.Days_To_Answer = daysOpen(r, t); }
      this.threadAdd(r, me, "answer", text);
      this.setField(r, "Status", "Complete", me.username);
      r.Next = null;
      this.notifyCompany(r.Subcontractor, { text: `${r.RFI_ID} was answered and closed.`, rfi_id: r.RFI_ID });
      for (const c of r.Visible_To) this.notifyCompany(c, { text: `${r.RFI_ID} was closed by the GC.`, rfi_id: r.RFI_ID });
      label = "Approved and closed as Complete.";
    } else if (action === "reject") {
      if (!text) fail("Give the reason for rejecting.");
      r.Rejection_Reason = text;
      r.Rejected_Date = today();
      this.threadAdd(r, me, "rejection", text);
      this.setField(r, "Status", "Rejected", me.username);
      r.Next = null;
      this.notifyCompany(r.Subcontractor, { text: `${r.RFI_ID} was rejected. Open it to see why.`, rfi_id: r.RFI_ID });
      label = `Rejected. ${r.Subcontractor} sees your reason.`;
    } else fail("Choose an action.");
    this.audit(r, me.username, label);
    this.startUndo(r, me, label, before);
    this.saveRfi(r);
    return r;
  }

  gcAddToResponse(me, id, { text, send_as_response }) {
    if (me.role !== "gc") fail("Only the GC can do this.", 403);
    const r = this.rfiFor(id, me);
    if (r.Next?.type !== "company" || r.Asker?.role !== "design") fail("There's no question from design waiting on the subcontractor.");
    if (!clean(text)) fail("Write what you want to add.");
    this.beginAction();
    const before = structuredClone(r);
    const asker = this.person(r.Asker.username);
    if (send_as_response) {
      this.threadAdd(r, me, "reply", text, { on_behalf_of: r.Subcontractor });
      r.Next = { type: "user", username: r.Asker.username };
      r.Asker = null;
      this.markStale(r, "A reply was added");
      this.notify(asker.username, { text: `${me.name} (GC) answered your question on ${r.RFI_ID} for ${r.Subcontractor}.`, rfi_id: r.RFI_ID, action: true });
      this.notifyCompany(r.Subcontractor, { text: `The GC answered the design question on ${r.RFI_ID} for your team.`, rfi_id: r.RFI_ID });
      const label = `Sent as ${r.Subcontractor}'s response. The RFI is back with ${asker.company}.`;
      this.audit(r, me.username, label);
      this.startUndo(r, me, label, before);
    } else {
      this.threadAdd(r, me, "note", text);
      this.notifyCompany(r.Subcontractor, { text: `The GC added information to the open question on ${r.RFI_ID}.`, rfi_id: r.RFI_ID });
      this.notify(asker.username, { text: `The GC added information to your question on ${r.RFI_ID}.`, rfi_id: r.RFI_ID });
      const label = `Your note was added. ${r.Subcontractor} and ${asker.company} can see it.`;
      this.startUndo(r, me, label, before);
    }
    this.saveRfi(r);
    return r;
  }

  subReply(me, id, { text }) {
    if (me.role !== "sub") fail("Only the subcontractor answers this.", 403);
    const r = this.rfiFor(id, me);
    if (!this.isMyAction(r, me)) fail("There's no question waiting on your team.");
    if (!clean(text)) fail("Write your reply.");
    this.beginAction();
    const before = structuredClone(r);
    this.threadAdd(r, me, "reply", text);
    const asker = r.Asker;
    if (asker?.role === "design") {
      r.Next = { type: "user", username: asker.username };
      this.notify(asker.username, { text: `${me.name} (${me.company}) replied on ${r.RFI_ID}.`, rfi_id: r.RFI_ID, action: true });
      this.notifyGc({ text: `${me.company} replied to design's question on ${r.RFI_ID}.`, rfi_id: r.RFI_ID });
    } else {
      r.Next = { type: "gc" };
      this.notifyGc({ text: `${me.name} (${me.company}) replied on ${r.RFI_ID}. Run the AI review again before deciding.`, rfi_id: r.RFI_ID, action: true });
    }
    r.Asker = null;
    this.markStale(r, "The subcontractor replied");
    const label = `Reply sent. Next action by ${this.nextLabel(r)}.`;
    this.audit(r, me.username, "Subcontractor replied");
    this.startUndo(r, me, label, before);
    this.saveRfi(r);
    return r;
  }

  designDecide(me, id, { action, message }) {
    if (me.role !== "design") fail("Only design reviewers can do this.", 403);
    const r = this.rfiFor(id, me);
    if (!this.isMyAction(r, me)) fail("This RFI isn't waiting on your team right now.");
    const text = clean(message, 5000);
    if (!text) fail(action === "answer" ? "Write your answer." : action === "reject" ? "Give the reason." : "Write your message.");
    this.beginAction();
    const before = structuredClone(r);
    let label;
    if (action === "answer") {
      const t = today();
      r.Simple_Answer = text;
      r.Date_Closed = t;
      r.Days_To_Answer = daysOpen(r, t);
      this.threadAdd(r, me, "answer", text);
      this.setField(r, "Status", "Answered", me.username);
      r.Next = { type: "gc" };
      this.notifyGc({ text: `${me.name} (${me.company}) answered ${r.RFI_ID}. Review the answer and close it.`, rfi_id: r.RFI_ID, action: true });
      this.notifyCompany(r.Subcontractor, { text: `${r.RFI_ID} has an answer from ${me.company}.`, rfi_id: r.RFI_ID });
      label = "Answer sent. The GC reviews it and closes the RFI.";
    } else if (action === "clarify") {
      this.threadAdd(r, me, "question", text, { to_company: r.Subcontractor });
      this.setField(r, "Status", "Under Review", me.username);
      r.Next = { type: "company", company: r.Subcontractor };
      r.Asker = { username: me.username, role: "design", company: me.company };
      this.notifyCompany(r.Subcontractor, { text: `${me.name} (${me.company}) asked your team a question on ${r.RFI_ID}.`, rfi_id: r.RFI_ID, action: true });
      this.notifyGc({ text: `${me.company} asked ${r.Subcontractor} a question on ${r.RFI_ID}. You can add to their response.`, rfi_id: r.RFI_ID });
      label = `Question sent to ${r.Subcontractor}. The GC can add to their response.`;
    } else if (action === "revision") {
      this.threadAdd(r, me, "revision", text);
      this.setField(r, "Status", "Under Review", me.username);
      r.Next = { type: "gc" };
      this.notifyGc({ text: `${me.company} requested a revision on ${r.RFI_ID}.`, rfi_id: r.RFI_ID, action: true });
      label = "Revision requested. Next action by the GC.";
    } else if (action === "reject") {
      r.Rejection_Requested = true;
      r.Rejection_Requested_By = me.username;
      r.Rejection_Reason = text;
      this.threadAdd(r, me, "rejection_request", text);
      r.Next = { type: "gc" };
      this.audit(r, me.username, "Rejection requested");
      this.notifyGc({ text: `${me.name} (${me.company}) asked you to reject ${r.RFI_ID}.`, rfi_id: r.RFI_ID, action: true });
      label = "Rejection requested. The GC decides.";
    } else fail("Choose an option.");
    if (action !== "reject") this.audit(r, me.username, label);
    this.startUndo(r, me, label, before);
    this.saveRfi(r);
    return r;
  }

  refresh(r, logs, settings, t) {
    const d = computeDelay(r, logs, settings, t);
    r.Counted_Delay_Dates = d.Counted_Delay_Dates;
    r.Delay_Days = d.Delay_Days;
    r.Delay_Cost = d.Delay_Cost;
    r.Total_Delay_Cost = d.Total_Delay_Cost;
    return d;
  }

  impactTags(r) {
    const tags = new Set();
    const map = { "Labor Discrepancy": "Labor", "Schedule Mismatch": "Schedule", "Scope Variance": "Scope", "Cost Impact": "Cost" };
    for (const f of r.Triage?.Flagged_Conflicts ?? []) if (f.review?.decision !== "Dismissed") tags.add(map[f.conflict_type]);
    if (r.Delay_Start_Confirmed && r.Total_Delay_Cost > 0) tags.add("Cost");
    if (r.Delay_Days > 0) tags.add("Schedule");
    return [...tags];
  }

  summaryRow(r, me, t, dueSoonLimit) {
    const open = !CLOSED.has(r.Status) && r.Status !== "Draft";
    const overdue = open && r.Due_Date && r.Due_Date < t;
    const reviewer = r.Assigned_Reviewer ? this.person(r.Assigned_Reviewer) : null;
    return {
      RFI_ID: r.RFI_ID, Title: r.Title || "(untitled draft)", Status: r.Status, Severity: r.Severity, Subcontractor: r.Subcontractor,
      Date_Sent: r.Date_Sent, Due_Date: r.Due_Date, Date_Closed: r.Date_Closed, days_open: daysOpen(r, t),
      next_by: this.nextLabel(r), my_action: this.isMyAction(r, me), open, overdue: Boolean(overdue),
      due_soon: Boolean(open && !overdue && r.Due_Date && r.Due_Date <= dueSoonLimit),
      impact: this.impactTags(r), triage_status: r.Triage?.Triage_Status ?? "Not Triaged", triage_failed: Boolean(r.Triage?.Error && !r.Triage?.Triaged_At),
      rejection_requested: Boolean(r.Rejection_Requested && open), reviewer: reviewer ? `${reviewer.name} · ${reviewer.company}` : "",
      ready: r.Status === "Draft" && Boolean(r.Title && r.Simple_Problem), updated: r.Audit?.[0]?.at ?? r.Created_At
    };
  }

  visibleRfis(me) {
    const t = today();
    const logs = this.logs();
    const st = this.settings();
    return this.allRfis().filter((r) => this.canSee(r, me)).map((r) => { this.refresh(r, logs, st, t); return r; });
  }

  list(me) {
    const t = today();
    const soon = addBusinessDays(t, 3);
    const rows = this.visibleRfis(me).map((r) => this.summaryRow(r, me, t, soon));
    return { today: t, rows, companies: [...new Set(rows.map((r) => r.Subcontractor))].sort() };
  }

  dashboard(me) {
    const rfis = this.visibleRfis(me);
    const t = today();
    const soon = addBusinessDays(t, 3);
    const rows = rfis.map((r) => this.summaryRow(r, me, t, soon));
    const nonDraft = rows.filter((r) => r.Status !== "Draft");
    const open = nonDraft.filter((r) => r.open);
    const mine = rows.filter((r) => r.my_action);
    const count = (list) => list.length;
    let cards, metrics;
    if (me.role === "gc") {
      cards = [["Open RFIs", count(open), "open"], ["Project overdue", count(open.filter((r) => r.overdue)), "overdue"], ["My overdue actions", count(mine.filter((r) => r.overdue)), "mine-overdue"], ["Due soon", count(open.filter((r) => r.due_soon)), "due-soon"], ["My action required", count(mine), "mine"]];
      metrics = [["Total", count(nonDraft)], ["Open", count(open)], ["Overdue", count(open.filter((r) => r.overdue))], ["Complete", count(nonDraft.filter((r) => r.Status === "Complete"))]];
    } else if (me.role === "sub") {
      cards = [["My team's submissions", count(nonDraft), "all"], ["My overdue actions", count(mine.filter((r) => r.overdue)), "mine-overdue"], ["Due soon", count(open.filter((r) => r.due_soon)), "due-soon"], ["My action required", count(mine), "mine"]];
      metrics = [["Total team submissions", count(nonDraft)], ["Open", count(open)], ["Overdue", count(open.filter((r) => r.overdue))], ["Complete", count(nonDraft.filter((r) => r.Status === "Complete"))]];
    } else {
      cards = [["Open RFIs received", count(open), "open"], ["My overdue actions", count(mine.filter((r) => r.overdue)), "mine-overdue"], ["Due soon", count(open.filter((r) => r.due_soon)), "due-soon"], ["My action required", count(mine), "mine"]];
      metrics = [["Total received", count(nonDraft)], ["Open", count(open)], ["Overdue", count(open.filter((r) => r.overdue))], ["Answered", count(nonDraft.filter((r) => r.Status === "Answered"))], ["Complete", count(nonDraft.filter((r) => r.Status === "Complete"))]];
    }
    const sev = { H: 0, M: 1, L: 2 };
    const preview = mine.sort((a, b) => sev[a.Severity] - sev[b.Severity] || String(a.Due_Date).localeCompare(String(b.Due_Date))).slice(0, 5);
    const out = { today: t, project: this.settings(), cards: cards.map(([label, value, filter]) => ({ label, value, filter })), metrics: metrics.map(([label, value]) => ({ label, value })), preview, my_action_total: mine.length };
    if (me.role === "gc") {
      out.rollup = projectRollup(rfis);
      out.failed = rows.filter((r) => r.triage_failed).map((r) => r.RFI_ID);
      out.pending_accounts = this.pendingAccounts().length;
    }
    if (me.role === "sub") out.drafts_ready = rows.filter((r) => r.ready).length;
    return out;
  }

  detail(me, id) {
    const r = structuredClone(this.rfiFor(id, me));
    const t = today();
    const logs = this.logs();
    const st = this.settings();
    const delay = this.refresh(r, logs, st, t);
    const person = (u) => { const p = this.person(u); return p ? { username: u, email: p.email, name: p.name, company: p.company, role: p.company_type } : { username: u, email: "", name: u, company: "", role: "" }; };
    const out = {
      rfi: r, today: t, my_action: this.isMyAction(r, me), next_by: this.nextLabel(r), days_open: daysOpen(r, t),
      submitter: r.Submitted_By ? person(r.Submitted_By) : null, reviewer: r.Assigned_Reviewer ? person(r.Assigned_Reviewer) : null,
      next_person: r.Next?.type === "user" ? person(r.Next.username) : null, asker: r.Asker ? person(r.Asker.username) : null,
      evidence: this.evidenceFor(r).entries.map((e) => ({ reference_number: e.reference_number, date: e.date, kind: e.kind, company_or_crew: e.company_or_crew, workers: e.workers, total_hours: e.total_hours, text: e.text })),
      undo: r.Undo && r.Undo.by === me.username && r.Undo.until > Date.now() ? { label: r.Undo.label, seconds: Math.ceil((r.Undo.until - Date.now()) / 1000) } : null,
      impact: this.impactTags(r), open_flags: this.openFlags(r), ai_ready: aiConfigured()
    };
    delete r.Undo;
    if (me.role === "gc") {
      out.delay_calendar = delay.calendar.slice(-90);
      out.delay_calendar_total = delay.calendar.length;
      out.rate = this.rates()[r.Subcontractor] ?? null;
      out.suggested = r.Triage?.Suggested_Assignee ? person(r.Triage.Suggested_Assignee) : null;
      out.route_options = this.triageDirectory().filter((p) => p.company !== r.Subcontractor).map((p) => ({ username: p.username, email: this.account(p.username)?.email ?? "", name: p.full_name, company: p.company, role: p.role }));
      out.rejection_by = r.Rejection_Requested_By ? person(r.Rejection_Requested_By) : null;
      out.audit = (r.Audit ?? []).map((a) => ({ ...a, by_name: a.by === "System" ? "System" : this.person(a.by)?.name ?? a.by }));
    } else {
      delete r.Internal_Notes;
      delete r.Materials;
      if (me.role === "sub") { delete r.Triage; delete r.Rejection_Requested; delete r.Rejection_Requested_By; if (r.Status !== "Rejected") delete r.Rejection_Reason; }
      else { delete r.Triage; }
      for (const k of ["Delay_Start_Date", "Delay_Start_Confirmed", "Delay_End_Date", "Daily_Overhead_Cost", "Direct_Fix_Cost", "Counted_Delay_Dates", "Delay_Days", "Delay_Cost", "Total_Delay_Cost"]) delete r[k];
      out.audit = (r.Audit ?? []).filter((a) => /^Status|^Due date|Draft created|Undid|replied|Answer|Routed|Sent to|Rejected|Revision|Question|Rejection requested|Approved/.test(a.text)).map((a) => ({ ...a, by_name: a.by === "System" ? "System" : this.person(a.by)?.name ?? a.by }));
      delete r.Audit;
    }
    out.thread = r.Thread.map((m) => ({ ...m, mine: m.from === me.username }));
    out.attachments = (r.Attachments ?? []).map((a) => ({ id: a.id, name: a.name, size: a.size, kind: a.kind, description: a.description, at: a.at, by: person(a.by).name }));
    return out;
  }

  attachmentMeta(me, id, fileId) {
    const r = this.rfiFor(id, me);
    return (r.Attachments ?? []).find((a) => a.id === fileId) ?? fail("File not found.", 404);
  }
}

export { round2 };
