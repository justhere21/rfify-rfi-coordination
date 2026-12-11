import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function findEnv(suffixes) {
  for (const suffix of suffixes) {
    if (process.env[suffix]) return process.env[suffix];
    const key = Object.keys(process.env).find((k) => k.endsWith(`_${suffix}`) && process.env[k]);
    if (key) return process.env[key];
  }
  return null;
}

function fromRedisUrl() {
  const raw = findEnv(["KV_URL", "REDIS_URL", "UPSTASH_REDIS_URL"]);
  if (!raw) return {};
  try {
    const u = new URL(raw);
    if (!/upstash\.io$/.test(u.hostname) || !u.password) return {};
    return { url: `https://${u.hostname}`, token: decodeURIComponent(u.password) };
  } catch {
    return {};
  }
}

const derived = fromRedisUrl();
const REDIS_URL = findEnv(["KV_REST_API_URL", "UPSTASH_REDIS_REST_URL"]) || derived.url;
const REDIS_TOKEN = findEnv(["KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN"]) || derived.token;
export const usingRedis = Boolean(REDIS_URL && REDIS_TOKEN);
const HASH = process.env.STATE_KEY || "rfify:state";
const LOCAL_FILE = process.env.LOCAL_STATE_FILE || path.join(process.cwd(), ".data", "state.json");

async function redis(commands) {
  const res = await fetch(`${REDIS_URL}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands)
  });
  if (!res.ok) throw new Error(`Storage request failed (${res.status})`);
  const out = await res.json();
  return out.map((r, i) => {
    if (r.error) throw new Error(`Storage ${commands[i][0]} failed: ${r.error}`);
    return r.result;
  });
}

function readLocal() {
  try { return JSON.parse(fs.readFileSync(LOCAL_FILE, "utf8")); } catch { return {}; }
}

function writeLocal(fields) {
  const current = readLocal();
  Object.assign(current, fields);
  fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
  const tmp = `${LOCAL_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(current));
  fs.renameSync(tmp, LOCAL_FILE);
}

export class State {
  constructor() {
    this.raw = new Map();
    this.cache = new Map();
    this.dirty = new Set();
  }

  async load() {
    if (process.env.VERCEL && !usingRedis) {
      const seen = Object.keys(process.env).filter((k) => /KV|REDIS|UPSTASH/i.test(k));
      throw new Error(`Storage isn't connected. Connect Upstash Redis to this Vercel project, then redeploy.${seen.length ? ` Found ${seen.join(", ")}, but no Upstash REST URL and token.` : " No Redis settings were found."}`);
    }
    if (usingRedis) {
      const [flat] = await redis([["HGETALL", HASH]]);
      for (let i = 0; i + 1 < (flat ?? []).length; i += 2) this.raw.set(flat[i], flat[i + 1]);
    } else {
      for (const [k, v] of Object.entries(readLocal())) this.raw.set(k, v);
    }
    return this;
  }

  has(key) { return this.raw.has(key) || this.cache.has(key); }

  get(key, fallback) {
    if (this.cache.has(key)) return this.cache.get(key);
    const s = this.raw.get(key);
    if (s === undefined) return typeof fallback === "function" ? fallback() : structuredClone(fallback);
    const v = JSON.parse(s);
    this.cache.set(key, v);
    return v;
  }

  set(key, value) {
    this.cache.set(key, value);
    this.dirty.add(key);
    return value;
  }

  touch(key) { this.dirty.add(key); }

  // Deletes everything this app has stored (all accounts, RFIs, logs and notifications).
  async reset() {
    if (usingRedis) await redis([["DEL", HASH]]);
    else { fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true }); fs.writeFileSync(LOCAL_FILE, "{}"); }
    this.raw.clear();
    this.cache.clear();
    this.dirty.clear();
  }

  keys(prefix) {
    const all = new Set([...this.raw.keys(), ...this.cache.keys()]);
    return [...all].filter((k) => k.startsWith(prefix));
  }

  async flush() {
    if (!this.dirty.size) return;
    const fields = {};
    for (const k of this.dirty) fields[k] = JSON.stringify(this.cache.get(k));
    if (usingRedis) await redis([["HSET", HASH, ...Object.entries(fields).flat()]]);
    else writeLocal(fields);
    for (const [k, v] of Object.entries(fields)) this.raw.set(k, v);
    this.dirty.clear();
  }

  async lock(name, ms = 60000) {
    if (!usingRedis) return "local";
    const token = crypto.randomBytes(8).toString("hex");
    const [ok] = await redis([["SET", `${HASH}:lock:${name}`, token, "NX", "PX", String(ms)]]);
    return ok === "OK" ? token : null;
  }

  async unlock(name, token) {
    if (!usingRedis || !token) return;
    const key = `${HASH}:lock:${name}`;
    const [current] = await redis([["GET", key]]);
    if (current === token) await redis([["DEL", key]]);
  }
}
