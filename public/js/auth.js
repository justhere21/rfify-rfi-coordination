import { api, esc, tip, query } from "./ui.js";

const field = (label, input, hint = "") => `<label class="field">${label}${hint ? ` <span class="hint">${hint}</span>` : ""}${input}</label>`;

function bindForm(el, handler) {
  const form = el.querySelector("form");
  const err = el.querySelector(".err");
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.textContent = "";
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try { await handler(Object.fromEntries(new FormData(form))); } catch (error) { err.textContent = error.message; } finally { btn.disabled = false; }
  };
}

export async function authPage(page, el) {
  const q = query();
  if (page === "signin") {
    el.innerHTML = `<div class="auth"><h1>Sign in to RFIfy</h1>
      <form class="stack">
        ${field("Email", '<input type="email" name="email" autocomplete="email" required>')}
        ${field("Password", '<input type="password" name="password" autocomplete="current-password" required>')}
        <p class="err" role="alert"></p>
        <button class="btn" type="submit">Sign in</button>
      </form>
      <div class="row small"><a href="#/forgot">Forgot your password?</a><span class="muted" style="margin-left:auto">New here? <a href="#/signup">Create an account</a></span></div></div>`;
    bindForm(el, async (v) => { await api("/login", { method: "POST", body: v }); location.hash = "#/dashboard"; });
    return;
  }
  if (page === "signup") {
    const companies = await api("/companies");
    const groups = ["GC", "Sub", "Design"].map((t) => {
      const list = companies.filter((c) => c.type === t);
      return list.length ? `<optgroup label="${{ GC: "General contractor", Sub: "Subcontractors", Design: "Design" }[t]}">${list.map((c) => `<option>${esc(c.name)}</option>`).join("")}</optgroup>` : "";
    }).join("");
    el.innerHTML = `<div class="auth"><h1>Create an account</h1><p class="muted" style="margin:0">The GC approves new accounts before you can sign in.</p>
      <form class="stack">
        ${field("Full name", '<input type="text" name="name" autocomplete="name" required>')}
        <label class="field"><span>Company ${tip("Company", "Your role in RFIfy comes from your company: subcontractors submit RFIs, design answers them, and the GC manages them. If your company isn't listed, ask the GC to add it.")}</span><select name="company" required><option value="">Choose your company</option>${groups}</select></label>
        ${field("Work email", '<input type="email" name="email" autocomplete="email" required>')}
        ${field("Password", '<input type="password" name="password" autocomplete="new-password" minlength="8" required>', "At least 8 characters")}
        <p class="err" role="alert"></p>
        <button class="btn" type="submit">Create account</button>
      </form>
      <p class="small muted" style="margin:0">Already have an account? <a href="#/signin">Sign in</a></p></div>`;
    bindForm(el, async (v) => {
      const r = await api("/signup", { method: "POST", body: v });
      el.innerHTML = `<div class="auth"><h1>Verify your email</h1>
        <p style="margin:0">You'll sign in with <strong>${esc(r.email)}</strong>. Verify your email, then the GC approves your account.</p>
        <a class="btn" href="${esc(r.verify_link)}">Verify my email</a></div>`;
    });
    return;
  }
  if (page === "verify") {
    el.innerHTML = '<div class="auth"><h1>Verifying…</h1></div>';
    try {
      const r = await api("/verify", { method: "POST", body: { token: q.token } });
      el.innerHTML = `<div class="auth"><h1>Email verified</h1>
        ${r.status === "active" ? '<p style="margin:0">You can sign in now.</p><a class="btn" href="#/signin">Sign in</a>' : '<p style="margin:0"><strong>Waiting for GC approval.</strong> You can sign in once the GC approves your account.</p><a class="btn secondary" href="#/signin">Back to sign in</a>'}</div>`;
    } catch (error) {
      el.innerHTML = `<div class="auth"><h1>This link didn't work</h1><p class="err">${esc(error.message)}</p><a class="btn secondary" href="#/signin">Back to sign in</a></div>`;
    }
    return;
  }
  if (page === "forgot") {
    el.innerHTML = `<div class="auth"><h1>Reset your password</h1><p class="muted" style="margin:0">Enter the email on your account. The reset link works for one hour.</p>
      <form class="stack">${field("Email", '<input type="email" name="email" required>')}<p class="err" role="alert"></p><button class="btn" type="submit">Get a reset link</button></form>
      <a class="small" href="#/signin">Back to sign in</a></div>`;
    bindForm(el, async (v) => {
      const r = await api("/reset/request", { method: "POST", body: v });
      el.innerHTML = r.reset_link
        ? `<div class="auth"><h1>Reset link ready</h1><p style="margin:0">This link works for one hour.</p><a class="btn" href="${esc(r.reset_link)}">Set a new password</a></div>`
        : '<div class="auth"><h1>Check the email address</h1><p style="margin:0">No account uses that email. Check it, or create an account.</p><a class="btn secondary" href="#/forgot">Try again</a></div>';
    });
    return;
  }
  if (page === "reset") {
    el.innerHTML = `<div class="auth"><h1>Set a new password</h1>
      <form class="stack">${field("New password", '<input type="password" name="password" autocomplete="new-password" minlength="8" required>', "At least 8 characters")}
      ${field("Confirm new password", '<input type="password" name="confirm" autocomplete="new-password" required>')}
      <p class="err" role="alert"></p><button class="btn" type="submit">Save new password</button></form></div>`;
    bindForm(el, async (v) => {
      if (v.password !== v.confirm) throw new Error("The passwords don't match.");
      await api("/reset", { method: "POST", body: { token: q.token, password: v.password } });
      el.innerHTML = '<div class="auth"><h1>Password changed</h1><p style="margin:0">Sign in with your new password.</p><a class="btn" href="#/signin">Sign in</a></div>';
    });
    return;
  }
  location.hash = "#/signin";
}
