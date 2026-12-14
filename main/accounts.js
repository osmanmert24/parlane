const { execFile, spawn } = require("child_process");
const { resolveCommand } = require("./platform");

// Bağlı hesaplar (2026-11-23, kullanıcı isteği): Claude Code, Codex ve Gemini
// CLI'larının bu bilgisayarda kurulu ve giriş yapılmış olup olmadığı. Kural
// (kullanıcı): bilgi her seferinde PC'den, CLI'ın kendisinden okunur; ürün
// hiçbir şey SAKLAMAZ (SQLite'a, ayarlara, loga yazılmaz) ve token/anahtar
// içeriği hiç okunmaz. Sonuç sadece bu süreçte bellekte durur.
//
// Kaynaklar (spike, 2026-11-23):
// - Claude: `claude auth status --json` (v2.1.308) → loggedIn, authMethod,
//   email, subscriptionType.
// - Codex: `codex app-server` (0.146, [experimental]) JSON-RPC: account/read
//   → { type: "chatgpt", email, planType } | { type: "apiKey" } | null;
//   account/rateLimits/read → limit penceresi. Token harcamaz.
// - Gemini motoru = Antigravity CLI (`agy`, 2026-12-01): `agy --version` ve
//   `agy models` (girişsizken "Please sign in"), geminiAccount'ta.
const TIMEOUT_MS = 15_000;

function run(cmd, args) {
  return new Promise((resolve) => {
    const r = resolveCommand(cmd, args);
    execFile(r.cmd, r.args, { timeout: TIMEOUT_MS, env: process.env, windowsHide: true }, (err, stdout) => {
      resolve({ ok: !err, notFound: err?.code === "ENOENT", stdout: String(stdout ?? "") });
    });
  });
}

function firstLine(s) {
  return s.split(/\r?\n/).find((l) => l.trim())?.trim();
}

async function claudeAccount() {
  const version = await run("claude", ["--version"]);
  if (!version.ok) return { cli: "claude-code", installed: false, loggedIn: false };
  const base = { cli: "claude-code", installed: true, version: firstLine(version.stdout)?.split(" ")[0] };
  const status = await run("claude", ["auth", "status", "--json"]);
  try {
    const s = JSON.parse(status.stdout);
    const method = s.authMethod === "claude.ai" ? "Claude hesabı" : s.authMethod ? "API anahtarı" : undefined;
    return { ...base, loggedIn: !!s.loggedIn, method, email: s.email || undefined, plan: s.subscriptionType || undefined };
  } catch {
    // `auth status` olmayan eski sürüm ya da bozuk çıktı: bilinmiyor.
    return { ...base, loggedIn: false, note: "Giriş durumu okunamadı." };
  }
}

// app-server'a üç istek: initialize → account/read + account/rateLimits/read.
// Cevaplar gelince süreç kapatılır.
function codexAppServer() {
  return new Promise((resolve) => {
    const r = resolveCommand("codex", ["app-server"]);
    let child;
    try {
      child = spawn(r.cmd, r.args, { env: process.env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    } catch {
      resolve(null);
      return;
    }
    const out = {};
    let buf = "";
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      resolve(value);
    };
    const timer = setTimeout(() => finish(out.account ? out : null), TIMEOUT_MS);
    const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
    child.on("error", () => finish(null));
    child.on("exit", () => finish(out.account ? out : null));
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          send({ method: "initialized" });
          send({ id: 2, method: "account/read", params: { refreshToken: false } });
          send({ id: 3, method: "account/rateLimits/read" });
        } else if (msg.id === 2) {
          out.account = msg.result ?? { account: null };
        } else if (msg.id === 3) {
          out.rateLimits = msg.result?.rateLimits;
        }
        if (out.account && "rateLimits" in out) finish(out);
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "parlane", title: "Parlane", version: "0" }, capabilities: null } });
  });
}

async function codexAccount() {
  const version = await run("codex", ["--version"]);
  if (!version.ok) return { account: { cli: "codex", installed: false, loggedIn: false } };
  const base = { cli: "codex", installed: true, version: firstLine(version.stdout)?.split(" ").pop() };
  const res = await codexAppServer();
  if (!res) return { account: { ...base, loggedIn: false, note: "Giriş durumu okunamadı." } };
  const a = res.account.account;
  if (!a) return { account: { ...base, loggedIn: false } };
  if (a.type === "chatgpt") return { account: { ...base, loggedIn: true, method: "ChatGPT hesabı", email: a.email || undefined, plan: a.planType || undefined }, rateLimits: res.rateLimits };
  if (a.type === "apiKey") return { account: { ...base, loggedIn: true, method: "API anahtarı" } };
  return { account: { ...base, loggedIn: true, method: a.type } };
}

// Gemini motoru 2026-12-01'den beri Antigravity CLI (`agy`, main/engines/
// gemini.js). Durum komutu yok; `agy models` girişsizken "Please sign in"
// yazıyor (token harcamaz).
async function geminiAccount() {
  const version = await run("agy", ["--version"]);
  if (!version.ok) return { account: { cli: "gemini", installed: false, loggedIn: false } };
  const base = { cli: "gemini", installed: true, version: `Antigravity CLI ${firstLine(version.stdout) ?? ""}`.trim() };
  const models = await run("agy", ["models"]);
  const loggedIn = models.ok && !/sign in/i.test(models.stdout);
  const account = { ...base, loggedIn, method: loggedIn ? "Google hesabı (Antigravity)" : undefined };
  // Girişsizken `-p` tarayıcı girişini bekleyip asılı kalıyor: sadece girişliyse.
  return { account, usage: loggedIn ? await readGeminiUsage() : undefined };
}

// Antigravity kotası (2026-12-02, gerçek Pro hesabıyla): `agy -p "/usage"
// --output-format json` model çağırmadan, token harcamadan ~2 sn'de
// command.data.groups verir: [{ name: "Gemini Models", description,
// buckets: [{ id: "gemini-weekly"|"gemini-5h", window: "weekly"|"5h",
// remaining_fraction: 0–1, reset_time: ISO }] }, { name: "Claude and GPT
// models", buckets: [3p-weekly, 3p-5h] }]. Hiç kullanılmamış pencerede
// reset_time 1970.
function readGeminiUsage() {
  return run("agy", ["-p", "/usage", "--output-format", "json"]).then((r) => {
    if (!r.ok) return undefined;
    try {
      const groups = JSON.parse(r.stdout)?.command?.data?.groups;
      return Array.isArray(groups) ? groups : undefined;
    } catch {
      return undefined;
    }
  });
}

// Aynı anda tek okuma; sonuç bu süreçte bellekte (diske yazılmaz).
let current = null;
let pending = null;

// onCodexLimits: app-server'ın verdiği limit penceresi; onGeminiUsage:
// Antigravity'nin /usage grupları (ikisi de main/limits.js'e).
function readAccounts({ onCodexLimits, onGeminiUsage } = {}) {
  if (!pending) {
    pending = Promise.all([claudeAccount(), codexAccount(), geminiAccount()])
      .then(([claude, codex, gemini]) => {
        if (codex.rateLimits) onCodexLimits?.(codex.rateLimits);
        if (gemini.usage) onGeminiUsage?.(gemini.usage);
        current = { checkedAt: Date.now(), accounts: [claude, codex.account, gemini.account] };
        return current;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

function lastAccounts() {
  return current;
}

module.exports = { readAccounts, lastAccounts, readGeminiUsage };
