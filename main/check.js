const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const { IS_WINDOWS, killTree } = require("./platform");
const { getAllSettings, setSetting } = require("./settings");
const { scriptCommand } = require("./preview");

// Onaydan önce kontrol (2026-11-06): iş ana koda birleşince
// projenin kendi kontrol komutu (typecheck/test) ana workspace'te çalışır;
// kırılırsa birleştirme geri alınır (main/review.js). Komut yerel — token
// harcamaz. Kısıt #1 ajan CLI'larının çıktısı içindir; burada okunan
// kullanıcının kendi kontrol komutunun çıktısı.

// Kullanıcı kararı: takılan komut 5 dakikada durdurulur, başarısız sayılır.
const CHECK_TIMEOUT_MS = 5 * 60 * 1000;
// Ajana gönderilen dosya için tutulan çıktı (sonu — hata genelde sondadır).
const OUTPUT_MAX_CHARS = 64 * 1024;
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

const enabled = () => getAllSettings().checkBeforeApprove === "true";

const customKey = (workspacePath) => `checkCommand:${workspacePath}`;

// typecheck (script yoksa tsconfig varsa `tsc --noEmit`) + test, ikisi de
// varsa `&&` ile; hiçbiri yoksa lint. npm'in `npm init` ile koyduğu sahte
// test script'i ("no test specified", hep exit 1) sayılmaz. Bulunamazsa
// undefined — uydurulmaz, Ayarlar'da kullanıcıdan istenir.
function detectCommand(workspacePath) {
  let scripts;
  try {
    scripts = JSON.parse(fs.readFileSync(path.join(workspacePath, "package.json"), "utf8")).scripts ?? {};
  } catch {
    return undefined;
  }
  const has = (s) => typeof scripts[s] === "string" && !/no test specified/.test(scripts[s]);
  const parts = [];
  if (has("typecheck")) parts.push(scriptCommand(workspacePath, "typecheck"));
  else if (fs.existsSync(path.join(workspacePath, "tsconfig.json"))) parts.push("npx tsc --noEmit");
  if (has("test")) parts.push(scriptCommand(workspacePath, "test"));
  if (!parts.length && has("lint")) parts.push(scriptCommand(workspacePath, "lint"));
  return parts.length ? parts.join(" && ") : undefined;
}

function commandInfo(workspacePath) {
  const custom = getAllSettings()[customKey(workspacePath)] || undefined;
  const detected = detectCommand(workspacePath);
  return { command: custom ?? detected, detectedCommand: detected, customCommand: custom };
}

// Kullanıcının düzelttiği komut; boş string otomatik bulunana döner.
function setCommand(workspacePath, command) {
  const value = command.trim();
  setSetting(customKey(workspacePath), value === detectCommand(workspacePath) ? "" : value);
}

// Komutu workspace'te çalıştırır; hiçbir zaman reddetmez.
// { ok, exitCode, timedOut, output } döner.
function runCheck(workspacePath, command) {
  // Login shell: nvm/volta PATH'i terminaldeki gibi (preview.js ile aynı).
  // CI=1: jest/vitest izleme moduna girip hiç bitmemesin.
  const env = { ...process.env, CI: "1", FORCE_COLOR: "0" };
  const proc =
    IS_WINDOWS
      ? spawn(command, { cwd: workspacePath, env, shell: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
      : spawn(process.env.SHELL || "/bin/sh", ["-lc", command], { cwd: workspacePath, env, stdio: ["ignore", "pipe", "pipe"] });

  let output = "";
  const onData = (chunk) => {
    output += chunk.toString().replace(ANSI_RE, "");
    if (output.length > OUTPUT_MAX_CHARS) output = output.slice(-OUTPUT_MAX_CHARS);
  };
  proc.stdout.on("data", onData);
  proc.stderr.on("data", onData);

  return new Promise((resolve) => {
    let timedOut = false;
    let settled = false;
    const finish = (exitCode, extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (extra) output += (output.endsWith("\n") || !output ? "" : "\n") + extra;
      resolve({ ok: !timedOut && exitCode === 0, exitCode, timedOut, output: output.trimEnd() });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      if (proc.pid) killTree(proc.pid, "SIGKILL");
    }, CHECK_TIMEOUT_MS);
    proc.on("error", (e) => finish(null, e.message));
    proc.on("close", (code) => finish(code, timedOut ? `Kontrol ${CHECK_TIMEOUT_MS / 60000} dakikada bitmedi, durduruldu.` : undefined));
  });
}

// Ajan başına son kontrolün durumu (AgentCheck, types.ts). SQLite'a yazılmaz:
// uygulama kapanınca kart düşer, iş zaten incelemede bekliyor.
const checks = new Map();
let listener = () => {};

function setCheckListener(fn) {
  listener = fn;
}

function listChecks() {
  return Object.fromEntries(checks);
}

function getCheck(agentId) {
  return checks.get(agentId);
}

function setCheck(agentId, check) {
  checks.set(agentId, check);
  listener(listChecks());
}

function clearCheck(agentId) {
  if (checks.delete(agentId)) listener(listChecks());
}

module.exports = { enabled, commandInfo, setCommand, runCheck, setCheckListener, listChecks, getCheck, setCheck, clearCheck };
