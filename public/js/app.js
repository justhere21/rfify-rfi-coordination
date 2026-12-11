import { api, esc, ICON, roleShort } from "./ui.js";
import { authPage } from "./auth.js";
import { dashboardPage } from "./dashboard.js";
import { rfisPage } from "./rfis.js";
import { newRfiPage } from "./questionnaire.js";
import { detailPage } from "./detail.js";
import { settingsPage } from "./settings.js";
import { directoryPage } from "./directory.js";
import { uploadPage } from "./upload.js";
import { inboxPage } from "./inbox.js";

// Brand theme: matches the RFIfy website (navy #323F8F, orange #FF8A3D, yellow #FFC83D, Archivo headings).
const THEME_CSS = `
body .topbar{background:#323F8F !important;border-bottom:4px solid #FF8A3D !important}
body .wordmark{font-family:Archivo,Inter,system-ui,sans-serif;font-weight:900;letter-spacing:-.03em;color:#FFFFFF}
body .wordmark span{color:#FFC83D}
body h1,body h2{font-family:Archivo,Inter,system-ui,sans-serif;color:#1F2650;letter-spacing:-.02em}
body .btn:not(.secondary):not(.green):not(.red):not(.orange){background:#323F8F;border-color:#323F8F;color:#FFFFFF}
body .btn.orange{background:#FF8A3D;border-color:#FF8A3D;color:#1F2650}
body .btn{transition:transform .16s ease,box-shadow .16s ease,filter .16s ease}
body .btn:not(:disabled):hover{transform:translateY(-1px);box-shadow:0 8px 18px rgba(31,38,80,.2);filter:brightness(1.06)}
body .btn:not(:disabled):active{transform:translateY(0);box-shadow:0 2px 6px rgba(31,38,80,.2)}
body .auth a:not(.btn),body main a:not(.btn):not(.stat){color:#3A54A8}
body a:focus-visible,body button:focus-visible{outline:3px solid #FFC83D;outline-offset:2px}
body .topbar .top-right > a{border-radius:8px;padding:8px 10px;transition:background-color .16s ease}
body .topbar .top-right > a:hover{background:rgba(255,255,255,.12)}
@media (prefers-reduced-motion:reduce){body .btn{transition:none}body .btn:hover{transform:none}}
`;
if (!document.getElementById("rfify-theme")) {
  const fonts = document.createElement("link");
  fonts.rel = "stylesheet";
  fonts.href = "https://fonts.googleapis.com/css2?family=Archivo:wght@800;900&display=swap";
  const style = document.createElement("style");
  style.id = "rfify-theme";
  style.textContent = THEME_CSS;
  document.head.append(fonts, style);
}

export const ctx = { me: null, project: null, unread: 0 };
const root = document.getElementById("app");
const PUBLIC = new Set(["signin", "signup", "verify", "reset", "forgot", "waiting"]);

function header(active) {
  const me = ctx.me;
  const nav = [["dashboard", "Dashboard"], ["rfis", "RFIs"], ...(me.role === "gc" ? [["upload", "Upload daily logs"]] : [])];
  return `<header class="topbar"><div class="topbar-in">
    <a class="wordmark" href="#/dashboard" aria-label="RFIfy home">RFI<span>fy</span></a>
    <nav class="nav" aria-label="Main">${nav.map(([k, l]) => `<a href="#/${k}" class="${active === k ? "active" : ""}" ${active === k ? 'aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
    <div class="top-right">
      <a class="bell" href="#/inbox" aria-label="Inbox, ${ctx.unread} unread">${ICON.bell}${ctx.unread ? `<span class="dot">${ctx.unread > 99 ? "99+" : ctx.unread}</span>` : ""}</a>
      <span class="who"><span class="avatar">${esc(me.initials)}</span><span class="who-text"><span class="who-name">${esc(me.name)}</span><br><span class="who-role">${esc(me.role === "gc" ? "GC" : me.company)}</span></span></span>
      <div class="menu-wrap">
        <button class="menu-btn" id="menu-btn" aria-label="Main menu" aria-haspopup="true" aria-expanded="false">${ICON.menu}</button>
        <div class="menu hidden" id="menu" role="menu">
          <a href="#/settings" role="menuitem">Settings</a>
          ${me.role === "gc" ? '<a href="#/directory" role="menuitem">Team &amp; directory</a>' : ""}
          <a href="#/inbox" role="menuitem">Inbox</a>
          <a href="/site/" role="menuitem">RFIfy website</a>
          <hr>
          <button id="logout" role="menuitem">Log out</button>
        </div>
      </div>
    </div>
  </div></header>`;
}

function publicHeader() {
  return `<header class="topbar"><div class="topbar-in"><a class="wordmark" href="#/signin">RFI<span>fy</span></a><div class="top-right"><a href="/site/" style="color:#fff;font-weight:600;text-decoration:none">← Back to home</a></div></div></header>`;
}

function bindShell() {
  const btn = document.getElementById("menu-btn");
  const menu = document.getElementById("menu");
  if (!btn) return;
  btn.onclick = (e) => { e.stopPropagation(); const open = menu.classList.toggle("hidden") === false; btn.setAttribute("aria-expanded", String(open)); };
  document.addEventListener("click", () => { menu.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); }, { once: true });
  document.getElementById("logout").onclick = async () => { await api("/logout", { method: "POST" }).catch(() => {}); ctx.me = null; location.hash = "#/signin"; };
}

export async function refreshSession() {
  const s = await api("/session");
  Object.assign(ctx, s);
  document.title = `RFIfy · ${s.project.project_name}`;
  return s;
}

export function updateBell(unread) {
  ctx.unread = unread;
  const bell = document.querySelector(".bell");
  if (bell) bell.outerHTML = `<a class="bell" href="#/inbox" aria-label="Inbox, ${unread} unread">${ICON.bell}${unread ? `<span class="dot">${unread}</span>` : ""}</a>`;
}

let renderId = 0;
async function render() {
  const id = ++renderId;
  const hash = location.hash.replace(/^#\/?/, "") || "dashboard";
  const [pathPart] = hash.split("?");
  const parts = pathPart.split("/");
  const page = parts[0];
  if (PUBLIC.has(page)) {
    root.innerHTML = `${publicHeader()}<div class="auth-wrap" id="main"></div>`;
    await authPage(page, document.getElementById("main"));
    return;
  }
  if (!ctx.me) {
    try { await refreshSession(); } catch (error) {
      if (id === renderId && location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] !== "signin") {
        root.innerHTML = `${publicHeader()}<div class="auth-wrap"><div class="auth"><h1>RFIfy can't load right now</h1><p class="err" role="alert">${esc(error.message)}</p><a class="btn secondary" href="#/signin">Try again</a></div></div>`;
      }
      return;
    }
  } else refreshSession().then(() => { if (id === renderId) updateBell(ctx.unread); }).catch(() => {});
  if (id !== renderId) return;
  const active = page === "rfi" || page === "new" ? "rfis" : page;
  root.innerHTML = `${header(active)}<main id="main"></main>`;
  bindShell();
  const main = document.getElementById("main");
  main.innerHTML = '<div class="page"><div class="row muted"><span class="spinner dark"></span> Loading…</div></div>';
  const pages = { dashboard: dashboardPage, rfis: rfisPage, new: newRfiPage, rfi: detailPage, settings: settingsPage, directory: directoryPage, upload: uploadPage, inbox: inboxPage };
  const fn = pages[page] ?? dashboardPage;
  try {
    await fn(main, parts.slice(1).map(decodeURIComponent));
  } catch (error) {
    if (id === renderId) main.innerHTML = `<div class="page"><div class="alert red">${esc(error.message)}</div></div>`;
  }
  window.scrollTo(0, 0);
}

export const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
export const rerender = () => render();

window.addEventListener("hashchange", render);
document.addEventListener("click", (e) => { if (e.target.closest(".tip-btn")) e.preventDefault(); });
render();

export { roleShort };
