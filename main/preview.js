const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const { IS_WINDOWS, killTree } = require("./platform");
const { getAllSettings, setSetting } = require("./settings");

// Canlı önizleme (2026-10-29): aktif projenin dev sunucusunu
// çalıştırır, adresini çıktısından yakalar; renderer paneli o adresi gösterir.
// Aynı anda TEK sunucu: panel başka bir projede açılırsa eskisi durdurulur
// (birden fazla dev sunucusu makineyi yorar). Kısıt #1 ajan CLI'larının
// çıktısı içindir — burada okunan, kullanıcının kendi dev komutunun çıktısı
// ve sadece adresi bulmak + panelde son satırları göstermek için.

const LOG_LINES = 40;
// "Local: http://localhost:5173/", "- Local: http://localhost:3001",
// "ready on http://0.0.0.0:3000" — Vite, Next, CRA, Astro, Nuxt hep böyle.
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d+[^\s'"]*/;
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

let current = null; // { workspacePath, proc, state }
let listener = () => {};

const idle = (workspacePath) => ({ workspacePath, status: "idle", log: [] });

function setPreviewListener(fn) {
  listener = fn;
}

function emit() {
  listener(getPreviewState());
}

function getPreviewState() {
  return current ? { ...current.state, log: [...current.state.log] } : idle(null);
}

const customKey = (workspacePath) => `previewCommand:${workspacePath}`;

// package.json'daki `dev` (yoksa `start`) script'i, kilit dosyasına göre
// doğru paket yöneticisiyle. Bulunamazsa undefined — uydurulmaz, panel
// kullanıcıdan komut ister.
function detectCommand(workspacePath) {
  let scripts;
  try {
    scripts = JSON.parse(fs.readFileSync(path.join(workspacePath, "package.json"), "utf8")).scripts ?? {};
  } catch {
    return undefined;
  }
  const script = ["dev", "start"].find((s) => typeof scripts[s] === "string");
  return script && scriptCommand(workspacePath, script);
}

// package.json script'ini kilit dosyasına göre doğru paket yöneticisiyle
// çalıştıran komut (onay öncesi kontrol de kullanıyor, main/check.js).
function scriptCommand(workspacePath, script) {
  const has = (f) => fs.existsSync(path.join(workspacePath, f));
  if (has("pnpm-lock.yaml")) return `pnpm ${script}`;
  if (has("yarn.lock")) return `yarn ${script}`;
  if (has("bun.lockb") || has("bun.lock")) return `bun run ${script}`;
  return `npm run ${script}`;
}

function commandInfo(workspacePath) {
  const custom = getAllSettings()[customKey(workspacePath)] || undefined;
  const detected = detectCommand(workspacePath);
  return { command: custom ?? detected, detectedCommand: detected, customCommand: custom };
}

// Kullanıcının düzelttiği komut; boş string otomatik bulunana döner.
function setPreviewCommand(workspacePath, command) {
  const value = command.trim();
  setSetting(customKey(workspacePath), value === detectCommand(workspacePath) ? "" : value);
}

function pushLog(state, chunk) {
  const lines = chunk.toString().replace(ANSI_RE, "").split(/\r?\n|\r/).map((l) => l.trimEnd()).filter(Boolean);
  if (!lines.length) return false;
  state.log.push(...lines);
  if (state.log.length > LOG_LINES) state.log.splice(0, state.log.length - LOG_LINES);
  if (!state.url) {
    const found = lines.map((l) => l.match(URL_RE)?.[0]).find(Boolean);
    if (found) {
      // 0.0.0.0 dinleme adresi, tarayıcıda açılacak adres değil.
      state.url = found.replace("0.0.0.0", "localhost").replace(/[.,)]+$/, "");
      state.status = "running";
    }
  }
  return true;
}

// Başlat/durdur sıraya alınır: üst üste gelen çağrılar (proje değişimi,
// StrictMode'un efekti iki kez koşması) iki sunucu açmasın.
let queue = Promise.resolve();
const enqueue = (fn) => (queue = queue.then(fn, fn));

const startPreview = (workspacePath) => enqueue(() => doStart(workspacePath));
const stopPreview = () => enqueue(doStop);

async function doStart(workspacePath) {
  if (current?.workspacePath === workspacePath && current.proc) return getPreviewState();
  await doStop();
  const info = commandInfo(workspacePath);
  const state = { ...idle(workspacePath), ...info };
  current = { workspacePath, proc: null, state };
  if (!info.command) {
    emit();
    return getPreviewState();
  }

  // Login shell: nvm/volta gibi PATH ayarları kullanıcının terminalindeki gibi
  // gelsin. BROWSER=none: CRA/Vite kendi tarayıcı sekmesini açmasın.
  const env = { ...process.env, BROWSER: "none", FORCE_COLOR: "0" };
  const proc =
    IS_WINDOWS
      ? spawn(info.command, { cwd: workspacePath, env, shell: true, windowsHide: true })
      : spawn(process.env.SHELL || "/bin/sh", ["-lc", info.command], { cwd: workspacePath, env });
  current.proc = proc;
  state.status = "starting";
  state.log.push(`$ ${info.command}`);

  const owner = current;
  const onData = (chunk) => {
    if (current === owner && pushLog(state, chunk)) emit();
  };
  proc.stdout.on("data", onData);
  proc.stderr.on("data", onData);
  proc.on("error", (e) => {
    if (current !== owner) return;
    state.log.push(e.message);
    state.status = "exited";
    owner.proc = null;
    emit();
  });
  proc.on("exit", (code) => {
    if (current !== owner) return;
    state.status = "exited";
    state.exitCode = code;
    owner.proc = null;
    emit();
  });
  emit();
  return getPreviewState();
}

// Panel kapanınca, başka projeye geçilince ya da uygulama kapanırken. Süreç
// gerçekten kapanınca çözülür: yeniden başlatmada eski sunucu portu (ya da
// Next'in proje kilidini) hâlâ tutuyorsa yenisi başka porta kaçar / açılmaz.
function doStop() {
  const prev = current;
  current = null;
  const proc = prev?.proc;
  if (!proc?.pid || proc.exitCode !== null) {
    if (prev) emit();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const force = setTimeout(() => killTree(proc.pid, "SIGKILL"), 3000); // kapanmayı reddeden sunucu
    const giveUp = setTimeout(done, 5000);
    function done() {
      clearTimeout(force);
      clearTimeout(giveUp);
      resolve();
    }
    proc.once("exit", done);
    killTree(proc.pid, "SIGTERM");
  }).finally(emit);
}

module.exports = { scriptCommand, setPreviewListener, getPreviewState, commandInfo, setPreviewCommand, startPreview, stopPreview };
