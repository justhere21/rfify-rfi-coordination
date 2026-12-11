import fs from "node:fs";
import path from "node:path";
import { State } from "./state.js";
import { Core, AppError } from "./core.js";
import { issueSession, readSession } from "./auth.js";
import { putFile, getFile, MAX_FILE_BYTES, contentTypeOf, extOf } from "./files.js";
import { parseLogFile, ingestLogs, logRange, LogFileError } from "./logs.js";
import { extractText, PREFILL_TYPES } from "./extract.js";
import { runPrefill } from "./triage.js";

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const COMPANIES_CSV = fs.readFileSync(path.join(ROOT, "data", "companies.csv"), "utf8");
const DEMO_DIR = path.join(ROOT, "data", "demo", "chicago");
const COOKIE = "rfify_session";
// Change this to start the demo project over: on the next request, all stored data is deleted and the demo is recreated.
const SEED_VERSION = "chicago-school-1";
const SECURE = process.env.VERCEL ? "; Secure" : "";

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
const fail = (message, status = 400) => { throw new AppError(message, status); };

function cookie(req, name) {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

const sessionCookie = (token) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${14 * 86400}${SECURE}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SECURE}`;

// Optional demo content for the Chicago school project. Each file is skipped if it isn't there.
function demoSeed(core) {
  const file = path.join(DEMO_DIR, "daily_logs.json");
  if (fs.existsSync(file)) {
    const parsed = parseLogFile(path.basename(file), fs.readFileSync(file, "utf8"));
    const logs = core.logs();
    ingestLogs(logs, parsed, { uploadId: "demo", fileName: path.basename(file), uploadedBy: "Alex Devin (Devin Construction)", at: new Date().toISOString() });
    core.s.set("logs", logs);
  }
  const rfiFile = path.join(DEMO_DIR, "demo_rfi.json");
  if (fs.existsSync(rfiFile)) {
    const d = JSON.parse(fs.readFileSync(rfiFile, "utf8"));
    const me = core.me("rmartin");
    if (me) core.createDraft(me, d);
  }
}

async function body(req) {
  const type = req.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) return {};
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { fail("The request couldn't be read."); }
}

async function fileFrom(req, field = "file") {
  let form;
  try { form = await req.formData(); } catch { fail("Choose a file to upload."); }
  const files = form.getAll(field).filter((f) => f && typeof f === "object" && "arrayBuffer" in f);
  if (!files.length) fail("Choose a file to upload.");
  const out = [];
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) fail(`${f.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    out.push({ name: f.name, buffer: Buffer.from(await f.arrayBuffer()) });
  }
  return { files: out, fields: Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")) };
}

const ATTACH_TYPES = ["pdf", "docx", "xlsx", "png", "jpg", "jpeg", "csv", "txt", "json"];

async function route(req, core, url) {
  const p = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  const seg = p.split("/").slice(2);

  if (p === "/api/health") return json({ ok: true });
  if (p === "/api/companies" && m === "GET") return json(core.companies().filter((c) => c.company_type !== "Owner").map((c) => ({ name: c.company_name, type: c.company_type })));
  if (p === "/api/signup" && m === "POST") {
    const b = await body(req);
    const { email, verify_token } = core.signup(b);
    return json({ email, verify_link: `/#/verify?token=${verify_token}` });
  }
  if (p === "/api/verify" && m === "POST") { const { status } = core.verifyEmail((await body(req)).token); return json({ status }); }
  if (p === "/api/login" && m === "POST") {
    const b = await body(req);
    const a = core.login(b.email, b.password);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(issueSession(a)) });
  }
  if (p === "/api/logout" && m === "POST") return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
  if (p === "/api/reset/request" && m === "POST") {
    const { token } = core.requestReset((await body(req)).email);
    return json({ reset_link: token ? `/#/reset?token=${token}` : null });
  }
  if (p === "/api/contact" && m === "POST") { core.contactMessage(await body(req)); return json({ ok: true }); }
  if (p === "/api/reset" && m === "POST") { const b = await body(req); core.resetPassword(b.token, b.password); return json({ ok: true }); }

  const session = readSession(cookie(req, COOKIE));
  const account = session && core.account(session.username);
  if (!account || (account.password?.v ?? 0) !== session.v || account.status !== "active") fail("Please sign in.", 401);
  const me = core.me(account.username);
  if (!me?.active) fail("This account has been deactivated.", 401);
  const gc = () => { if (me.role !== "gc") fail("Only the GC can do this.", 403); };

  if (p === "/api/session") {
    const notes = core.inbox(me.username);
    return json({ me, project: core.settings(), unread: notes.filter((n) => !n.read).length });
  }
  if (p === "/api/dashboard") return json(core.dashboard(me));
  if (p === "/api/inbox" && m === "GET") return json(core.inbox(me.username));
  if (p === "/api/inbox/read" && m === "POST") { core.markRead(me.username, (await body(req)).id); return json({ ok: true }); }

  if (p === "/api/settings" && m === "GET") {
    const out = { me, project: core.settings() };
    if (me.role === "gc") Object.assign(out, { rates: core.rates(), companies: core.companies() });
    return json(out);
  }
  if (p === "/api/settings/account" && m === "POST") { core.updateAccount(me.username, await body(req)); return json({ ok: true }); }
  if (p === "/api/settings/password" && m === "POST") {
    const b = await body(req);
    const a = core.changePassword(me.username, b.current, b.next);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(issueSession(a)) });
  }
  if (p === "/api/settings/project" && m === "POST") { gc(); core.saveProjectSettings(await body(req)); return json({ ok: true }); }
  if (p === "/api/companies" && m === "POST") { gc(); core.addCompany(await body(req)); return json({ ok: true }); }

  if (p === "/api/directory" && m === "GET") { gc(); return json({ pending: core.pendingAccounts(), people: core.people(), companies: core.companies() }); }
  if (p === "/api/directory.csv" && m === "GET") { gc(); return new Response(core.directoryCsv(), { headers: { "Content-Type": "text/csv", "Content-Disposition": "attachment; filename=directory.csv" } }); }
  if (p === "/api/directory/approve" && m === "POST") { gc(); const b = await body(req); core.approveAccount(core.idForEmail(b.email), Boolean(b.approve)); return json({ ok: true }); }
  if (p === "/api/directory/active" && m === "POST") { gc(); const b = await body(req); core.setActive(core.idForEmail(b.email), b.active, me.username); return json({ ok: true }); }

  if (p === "/api/logs" && m === "GET") { gc(); const logs = core.logs(); return json({ uploads: logs.uploads.slice(0, 50), range: logRange(logs) }); }
  if (p === "/api/logs" && m === "POST") {
    gc();
    const { files } = await fileFrom(req, "file");
    const logs = core.logs();
    const results = [];
    const touched = [];
    for (const f of files) {
      if (!["json", "csv"].includes(extOf(f.name))) { results.push({ file: f.name, ok: false, problems: ["Upload daily logs as JSON or CSV."] }); continue; }
      try {
        const parsed = parseLogFile(f.name, f.buffer.toString("utf8"));
        const r = ingestLogs(logs, parsed, { uploadId: `u${Date.now().toString(36)}${results.length}`, fileName: f.name, uploadedBy: `${me.name} (${me.company})`, at: new Date().toISOString() });
        touched.push(...r.touchedDates);
        results.push({ file: f.name, ok: true, counts: r.counts });
      } catch (error) {
        if (error instanceof LogFileError) results.push({ file: f.name, ok: false, problems: error.problems });
        else throw error;
      }
    }
    core.s.set("logs", logs);
    core.afterLogUpload(touched, me.username);
    return json({ results, range: logRange(logs) });
  }

  if (p === "/api/rfis" && m === "GET") return json(core.list(me));
  if (p === "/api/rfis" && m === "POST") return json(core.createDraft(me, await body(req)));

  if (seg[0] === "rfis" && seg[1]) {
    const id = decodeURIComponent(seg[1]);
    const action = seg[2];
    if (!action && m === "GET") return json(core.detail(me, id));
    if (!action && m === "PATCH") return json(core.updateDraft(me, id, await body(req)));
    if (!action && m === "DELETE") { core.deleteDraft(me, id); return json({ ok: true }); }
    if (action === "submit" && m === "POST") { await core.submit(me, id); return json(core.detail(me, id)); }
    if (action === "files" && m === "POST") {
      const { files, fields } = await fileFrom(req, "file");
      for (const f of files) {
        if (!ATTACH_TYPES.includes(extOf(f.name))) fail("Attach a PDF, Word, Excel, image, CSV or text file.");
        const meta = await putFile(`rfis/${id}`, f.name, f.buffer);
        core.addAttachment(me, id, fields.kind || "Additional", meta, fields.description);
      }
      return json(core.detail(me, id));
    }
    if (action === "files" && seg[3] && m === "DELETE") { core.removeAttachment(me, id, seg[3]); return json(core.detail(me, id)); }
    if (action === "files" && seg[3] && m === "GET") {
      const meta = core.attachmentMeta(me, id, seg[3]);
      const buf = await getFile(meta);
      if (!buf) fail("File not found.", 404);
      return new Response(buf, { headers: { "Content-Type": contentTypeOf(meta.name), "Content-Disposition": `inline; filename="${meta.name.replace(/"/g, "")}"` } });
    }
    if (action === "prefill" && m === "POST") {
      const r = core.rfiFor(id, me);
      if (r.Status !== "Draft") fail("Only drafts can be prefilled.");
      const { files } = await fileFrom(req, "file");
      const f = files[0];
      if (!PREFILL_TYPES.includes(extOf(f.name))) fail("Upload a PDF, Word (.docx) or Excel (.xlsx) file.");
      let text = "";
      try { text = extractText(f.name, f.buffer); } catch (error) { if (extOf(f.name) !== "pdf") throw new AppError(error.message); }
      const suggestions = await runPrefill(f.name, text, extOf(f.name) === "pdf" ? f.buffer : null);
      const meta = await putFile(`rfis/${id}`, f.name, f.buffer);
      core.addAttachment(me, id, "Additional", meta, "Source document");
      return json({ suggestions, detail: core.detail(me, id) });
    }
    const b = m === "POST" ? await body(req) : {};
    if (action === "triage" && m === "POST") { gc(); await core.triage(id, me.username); return json(core.detail(me, id)); }
    if (action === "flags" && seg[3] && m === "POST") { core.reviewFlag(me, id, seg[3], b.decision); return json(core.detail(me, id)); }
    if (action === "edit" && m === "POST") { core.gcEdit(me, id, b); return json(core.detail(me, id)); }
    if (action === "estimate" && m === "POST") { core.acceptEstimate(me, id, b); return json(core.detail(me, id)); }
    if (action === "decide" && m === "POST") { core.gcDecide(me, id, b); return json(core.detail(me, id)); }
    if (action === "add-response" && m === "POST") { core.gcAddToResponse(me, id, b); return json(core.detail(me, id)); }
    if (action === "reply" && m === "POST") { core.subReply(me, id, b); return json(core.detail(me, id)); }
    if (action === "design" && m === "POST") { core.designDecide(me, id, b); return json(core.detail(me, id)); }
    if (action === "undo" && m === "POST") { core.undo(me, id); return json(core.detail(me, id)); }
  }
  fail("Not found.", 404);
}

export async function handle(req) {
  const url = new URL(req.url);
  const state = new State();
  try {
    await state.load();
    const core = new Core(state);
    if (state.get("seed_version", null) !== SEED_VERSION) {
      await state.reset();
      core.seed({ gcPassword: process.env.INITIAL_GC_PASSWORD, gcEmail: process.env.INITIAL_GC_EMAIL, demoPassword: process.env.DEMO_PASSWORD, demoLogs: demoSeed, companiesCsv: COMPANIES_CSV });
      state.set("seed_version", SEED_VERSION);
    }
    const res = await route(req, core, url);
    await state.flush();
    return res;
  } catch (error) {
    if (error instanceof AppError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: /isn't connected/.test(error.message) ? error.message : "Something went wrong. Try again." }, 500);
  }
}
