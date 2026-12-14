const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { getAgent, listAgents } = require("./agents");
const { getAgentDiff } = require("./review");
const { findLatestSessionByAgent } = require("./sessions");
const { lastAccounts } = require("./accounts");
const { getAllSettings } = require("./settings");
const { engineFor } = require("./engines");
const { resolveCommand, killTree } = require("./platform");

// AI kod denetimi (2026-12-05):
// ajanın değişikliği, projedeki başka bir ajanın profiliyle (aynı ya da farklı
// motor — o ajanın cli/model/efor'u) ya da doğrudan bir motorla denetlenir.
// İnceleyici ajanın açık oturumuna ve worktree'sine dokunulmaz: yazan ajanın
// worktree'sinde, salt okunur, tek seferlik bir CLI süreci açılır (bayraklar
// motor adaptörlerinde, buildReviewCommand).
// Kısıt #1: PTY çıktısı okunmaz — sonuç CLI'ın kendi yapılandırılmış JSON'u.
// Kısıt #8: sonuç main belleğinde (check.js gibi), SQLite'a yazılmaz.
// Canlı iz (2026-12-13): motorlar stream-json /
// --json verir, stdout satır satır okunur; okuma/arama/listeleme adımları
// kayda `currentTrace`/`trace`/`inspectedFiles` olarak düşer (seyreltilmiş).

// Takılan inceleme durdurulur, hata sayılır.
const REVIEW_TIMEOUT_MS = 3 * 60 * 1000;
// İstemdeki patch'lerin toplam sınırı; aşan dosyaların yalnız adı verilir,
// inceleyici gerekirse kendi okuma aracıyla açar.
const MAX_PROMPT_DIFF_CHARS = 80_000;
// Düz JSON modunda stdout'un, akış modunda tek satırın sınırı (büyük
// tool_result satırı atlanır, sondaki sonuç satırı kaybolmaz).
const STDOUT_MAX_CHARS = 4 * 1024 * 1024;
// Canlı iz: en fazla bu kadar adım tutulur; renderer'a en sık bu aralıkla yayın.
const TRACE_MAX = 60;
const TRACE_THROTTLE_MS = 200;
const TRACE_TARGET_MAX = 160;
const TRACE_KINDS = new Set(["read", "search", "list", "thinking", "other"]);
// Ajana tek satırda gidecek bulgu listesinin sınırı; uzunsa dosyaya işaret edilir.
const INLINE_MESSAGE_MAX = 1500;
const FIX_FILE = ".agents/ai-review-latest.md";

const REVIEW_ENGINES = ["claude-code", "codex", "gemini"];
const CLI_NAMES = { "claude-code": "Claude Code", codex: "Codex", gemini: "Gemini", opencode: "OpenCode" };
const SEVERITIES = new Set(["critical", "warning", "nit"]);
const SEVERITY_TR = { critical: "Kritik", warning: "Uyarı", nit: "Not" };
// Argümandaki kısa talimat; asıl istem stdin'den (motor adaptörleri).
const INSTRUCTION = "Follow the code review instructions given on standard input.";

// Üç CLI'ın da kabul ettiği sıkı şema (Codex'in --output-schema'sı her alanın
// required olmasını ve additionalProperties: false istiyor; spike'ta üçü de bununla).
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "summary", "findings"],
  properties: {
    verdict: { type: "string", enum: ["approve", "comment", "request_changes"] },
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["severity", "file", "line", "title", "detail", "suggestion"],
        properties: {
          severity: { type: "string", enum: ["critical", "warning", "nit"] },
          file: { type: "string" },
          line: { type: ["integer", "null"] },
          title: { type: "string" },
          detail: { type: "string" },
          suggestion: { type: ["string", "null"] },
        },
      },
    },
  },
};

// --- Ayarlar (Kısıt #8: SQLite settings) ---------------------------------

const aiReviewMode = () => (getAllSettings().aiReviewMode === "auto" ? "auto" : "manual");
const autoFixEnabled = () => getAllSettings().aiReviewAutoFix === "true";

function defaultTarget() {
  try {
    const t = JSON.parse(getAllSettings().aiReviewDefaultTarget || "null");
    if (t && (t.kind === "auto" || (t.kind === "agent" && typeof t.agentId === "string") || (t.kind === "engine" && typeof t.cli === "string"))) return t;
  } catch {
    // bozuk kayıt: otomatik
  }
  return { kind: "auto" };
}

// --- İnceleyici seçimi ------------------------------------------------------

// Hesaplar main/accounts.js'in son okumasından; henüz okunmadıysa bilinmiyor
// sayılır ve denenir (motor yoksa süreç anlaşılır hatayla düşer).
function engineState(cli) {
  const account = lastAccounts()?.accounts.find((a) => a.cli === cli);
  if (!account) return "unknown";
  return account.installed && account.loggedIn ? "ready" : "missing";
}

const usableEngine = (cli) => REVIEW_ENGINES.includes(cli) && engineState(cli) !== "missing";

function checked(reviewer) {
  const name = CLI_NAMES[reviewer.cli] ?? reviewer.cli;
  if (!REVIEW_ENGINES.includes(reviewer.cli)) throw new Error(`${name} ile denetim henüz yok — başka bir inceleyici seç.`);
  if (engineState(reviewer.cli) === "missing") throw new Error(`${name} bağlı değil — Ayarlar → Hesaplar'dan kontrol et ya da başka bir inceleyici seç.`);
  return reviewer;
}

const fromAgent = (agent) => ({ cli: agent.cli, model: agent.model, effort: agent.effort, agentId: agent.id, label: agent.name });
const fromEngine = (cli, model, effort) => ({ cli, model, effort, label: CLI_NAMES[cli] ?? cli });

// Farklı motor şart değil (kullanıcı kararı 2026-12-05). Otomatik seçim sırası:
// 1. projede farklı motorlu başka bir ajan, 2. projede başka bir ajan (aynı
// motor), 3. bağlı farklı bir motor (taze oturum), 4. yazanın motoru (taze,
// bağlamsız oturum). Yazanın kendisi seçildiyse aynı profille taze oturum.
function resolveReviewer(author, target = { kind: "auto" }) {
  if (target.kind === "agent") {
    const agent = getAgent(target.agentId);
    if (!agent) throw new Error("İnceleyici ajan bulunamadı.");
    if (agent.id !== author.id) return checked(fromAgent(agent));
    return checked(fromEngine(author.cli, author.model, author.effort));
  }
  if (target.kind === "engine") return checked(fromEngine(target.cli, target.model, target.effort));
  const others = listAgents().filter((a) => a.id !== author.id && a.workspacePath === author.workspacePath && usableEngine(a.cli));
  const pick = others.find((a) => a.cli !== author.cli) ?? others[0];
  if (pick) return checked(fromAgent(pick));
  const otherEngine = REVIEW_ENGINES.find((cli) => cli !== author.cli && engineState(cli) === "ready");
  if (otherEngine) return checked(fromEngine(otherEngine));
  return checked(fromEngine(author.cli, author.model, author.effort));
}

// --- Diff ve istem ---------------------------------------------------------

function diffHashOf(diffs) {
  const hash = crypto.createHash("sha256");
  for (const d of diffs) hash.update(`${d.path}\0${d.status}\0${d.patch}\0`);
  return hash.digest("hex");
}

const STATUS_LETTER = { added: "A", modified: "M", deleted: "D", renamed: "R" };

// Yanlış alarm (false positive) yorgunluğu özelliği öldürür: kurallar katı,
// karar (verdict) modelden değil bulgulardan türetilir (normalizeResult).
function buildPrompt({ diffs, goal, report, language }) {
  const out = [
    "You are a senior code reviewer. Another coding agent made the change below in this git worktree (your current directory).",
    "Review it READ-ONLY: never modify files and never run commands that change anything.",
    "",
  ];
  if (goal) out.push("What the agent was asked to do:", goal, "");
  if (report) out.push("The agent's own summary (a claim, not evidence):", report, "");
  out.push(
    "Rules:",
    "- Report only problems introduced or touched by this change; do not review unchanged code.",
    '- "critical" only for real bugs: runtime crash, wrong result, data loss, security hole, race condition, broken type or import, or a clearly missing or wrong part of the requested work.',
    '- "warning": edge cases, missing error handling, performance traps.',
    '- "nit": small improvements and readability.',
    "- Never report style, formatting, naming preferences or out-of-scope refactors.",
    '- If you are not sure something is a bug, use "warning", not "critical". Do not invent problems: an empty findings list is the right answer for a correct change.',
    '- "file" must be exactly one of the paths listed below. "line" is the line number in the NEW version of the file, or null.',
    '- verdict: "request_changes" if there is any critical finding, "comment" if there are only warnings or nits, otherwise "approve".',
    `- Write "summary", "title", "detail" and "suggestion" in ${language === "tr" ? "Turkish" : "English"}. Keep the summary to 1-3 sentences.`,
    "- Answer with a single JSON object that matches the provided schema and nothing else.",
    "",
    "Changed files:"
  );
  for (const d of diffs) {
    const from = d.oldPath ? ` (from ${d.oldPath})` : "";
    out.push(`- ${STATUS_LETTER[d.status] ?? "M"} ${d.path}${from} (+${d.additions} -${d.deletions})`);
  }
  out.push("", "Diff:");
  let used = 0;
  const omitted = [];
  for (const d of diffs) {
    const patch = d.patch || `(no textual diff: binary file or mode change, status ${d.status})`;
    if (used + patch.length > MAX_PROMPT_DIFF_CHARS) {
      omitted.push(d.path);
      continue;
    }
    used += patch.length;
    out.push(`### ${d.path}`, patch.trimEnd(), "");
  }
  if (omitted.length) {
    out.push("", "These files' diffs were left out to keep this prompt short; read them with your read-only tools if you need to:", ...omitted.map((p) => `- ${p}`));
  }
  return out.join("\n");
}

// --- Yanıtın okunması ------------------------------------------------------

function matchBrace(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

// Sırasıyla: düz JSON → son ```json bloğu → metindeki son dengeli { … }.
function extractJson(text) {
  const t = String(text ?? "").trim();
  if (!t) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    // sıradaki
  }
  let block;
  for (const m of t.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) block = m[1];
  if (block) {
    try {
      return JSON.parse(block);
    } catch {
      // sıradaki
    }
  }
  let found;
  for (let start = t.indexOf("{"); start >= 0; start = t.indexOf("{", start + 1)) {
    const end = matchBrace(t, start);
    if (end < 0) continue;
    try {
      found = JSON.parse(t.slice(start, end + 1));
      start = end;
    } catch {
      // bu açılış değil
    }
  }
  return found;
}

const text = (v) => (typeof v === "string" ? v.trim() : "");

// Model bazen "b/src/x.ts", "./src/x.ts" ya da mutlak yol yazıyor: diff'teki yola eşlenir.
function matchPath(file, diffPaths) {
  const p = text(file).replace(/\\/g, "/").replace(/^\.\//, "");
  if (diffPaths.has(p)) return p;
  const stripped = p.replace(/^[ab]\//, "");
  if (diffPaths.has(stripped)) return stripped;
  return [...diffPaths].find((d) => p.endsWith(`/${d}`)) ?? p;
}

// Alanlar normalize edilir; geçersiz şiddet "warning"e düşer, her bulguya id
// verilir. Karar bulgulardan türetilir — stil notu için "request_changes"
// birleştirmeyi durduramaz. Tanınmayan yapı: null.
function normalizeResult(data, diffPaths = new Set()) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (!Array.isArray(data.findings) && typeof data.verdict !== "string" && typeof data.summary !== "string") return null;
  const findings = (Array.isArray(data.findings) ? data.findings : [])
    .filter((f) => f && typeof f === "object")
    .map((f, i) => {
      const line = Number(f.line);
      const detail = text(f.detail);
      return {
        id: `f${i + 1}`,
        severity: SEVERITIES.has(f.severity) ? f.severity : "warning",
        file: matchPath(f.file, diffPaths),
        line: Number.isInteger(line) && line > 0 ? line : undefined,
        title: text(f.title) || detail.slice(0, 90),
        detail,
        suggestion: text(f.suggestion) || undefined,
      };
    })
    .filter((f) => f.title || f.detail);
  const verdict = findings.some((f) => f.severity === "critical") ? "request_changes" : findings.length ? "comment" : "approve";
  return { verdict, summary: text(data.summary) || undefined, findings };
}

function parseReviewResponse(raw, diffPaths) {
  return normalizeResult(typeof raw === "string" ? extractJson(raw) : raw, diffPaths);
}

// --- Süreç -----------------------------------------------------------------

// Electron bir Claude Code oturumu içinden açıldıysa CLAUDE_CODE_*/OTEL_*
// sızar (claude.js claudeEnv dersi); AGENTORCH_* verilmez: agy worktree'deki
// hook'ları -p'de de çalıştırıyor, adres yoksa yazan ajanın durumu kirlenmez.
function reviewEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("CLAUDE_CODE_") || key.startsWith("OTEL_") || key.startsWith("AGENTORCH_") || key === "CLAUDECODE") delete env[key];
  }
  return env;
}

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function killProcess(proc) {
  if (proc?.pid) killTree(proc.pid, "SIGKILL");
}

// stdout parçaları → tam satırlar. Parça satırın ortasında bitebilir; sınırı
// aşan satır (inceleyicinin okuduğu büyük dosyanın tool_result'u) atlanır.
function lineSplitter(onLine, maxLine = STDOUT_MAX_CHARS) {
  let pending = "";
  let skipping = false;
  return {
    push(chunk) {
      let start = 0;
      for (let nl = chunk.indexOf("\n"); nl >= 0; nl = chunk.indexOf("\n", start)) {
        const piece = chunk.slice(start, nl);
        start = nl + 1;
        if (!skipping) onLine(pending + piece);
        skipping = false;
        pending = "";
      }
      if (skipping) return;
      pending += chunk.slice(start);
      if (pending.length > maxLine) {
        pending = "";
        skipping = true;
      }
    },
    end() {
      if (!skipping && pending) onLine(pending);
      pending = "";
    },
  };
}

function runProcess(entry, spec, cwd, input, emit) {
  return new Promise((resolve) => {
    const { cmd, args } = resolveCommand(spec.cmd, spec.args);
    let proc;
    try {
      proc = spawn(cmd, args, { cwd, env: reviewEnv(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      resolve({ code: null, stdout: "", stderr: e.message, notFound: e.code === "ENOENT" });
      return;
    }
    entry.proc = proc;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    // Akış modu: satırlar motor adaptörüne, sonucu o saklar (stdout biriktirilmez).
    const lines = spec.onStdoutLine
      ? lineSplitter((line) => {
          try {
            spec.onStdoutLine(line, emit);
          } catch {
            // bozuk satır denetimi bozmaz
          }
        })
      : null;
    proc.stdout.on("data", (chunk) => {
      if (lines) lines.push(chunk);
      else if (stdout.length < STDOUT_MAX_CHARS) stdout += chunk;
    });
    proc.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-16_000);
    });
    // Süreç erken düşerse stdin yazımı EPIPE verir; sonucu close bildirir.
    proc.stdin.on("error", () => {});
    proc.stdin.end(input);
    const timer = setTimeout(() => {
      timedOut = true;
      killProcess(proc);
    }, REVIEW_TIMEOUT_MS);
    const finish = (code, notFound = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      entry.proc = null;
      resolve({ code, stdout, stderr: stderr.replace(ANSI_RE, ""), timedOut, notFound });
    };
    proc.on("error", (e) => finish(null, e.code === "ENOENT"));
    proc.on("close", (code) => {
      lines?.end();
      finish(code);
    });
  });
}

function cliErrorText(reviewer, run) {
  const name = CLI_NAMES[reviewer.cli] ?? reviewer.cli;
  if (run.notFound) return `${name} bulunamadı — kurulu mu?`;
  const last = run.stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  return `${name} hata verdi${run.code !== null ? ` (çıkış kodu ${run.code})` : ""}${last ? `: ${last.slice(0, 300)}` : "."}`;
}

// --- Canlı iz --------------------------------------------------------------

// İnceleyicinin verdiği yol → worktree'ye göreli, `/` ayraçlı yol. macOS'ta
// /var ↔ /private/var farkı realpath'le kapanır (kök zaten realpath).
// Worktree dışı yol tam yazılmaz (ev dizini dökülmesin), yalnız dosya adı.
// p: testte path.win32 verilir.
function normalizeTracePath(raw, root, p = path) {
  const t = text(raw);
  if (!t) return { path: undefined, inside: false };
  const slash = (s) => s.split(p.sep).join("/");
  const outside = (rel) => rel === ".." || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel);
  if (!p.isAbsolute(t)) {
    const rel = p.normalize(t);
    return outside(rel) ? { path: p.basename(t), inside: false } : { path: slash(rel), inside: true };
  }
  let abs = p.resolve(t);
  if (p === path) {
    try {
      abs = fs.realpathSync(abs);
    } catch {
      // dosya yok (silinmiş, yanlış yol): verilen hâliyle
    }
  }
  const rel = p.relative(root, abs);
  if (outside(rel)) return { path: p.basename(abs), inside: false };
  return { path: rel ? slash(rel) : ".", inside: true };
}

const shortTarget = (v) => {
  const t = text(v).replace(/\s+/g, " ");
  return t.length > TRACE_TARGET_MAX ? `${t.slice(0, TRACE_TARGET_MAX - 1)}…` : t || undefined;
};

// Motor adaptörünün emit({ kind, target }) çağrıları → iz. Uydurma adım yok
// (Kısıt #6): yalnız CLI'ın bildirdiği araç çağrıları. "thinking" yalnız
// currentTrace'e (izi doldurmasın). onChange her gerçek değişiklikte.
function traceRecorder(root, onChange) {
  const trace = [];
  const inspected = new Set();
  let current;
  return {
    emit(step) {
      const kind = TRACE_KINDS.has(step?.kind) ? step.kind : "other";
      let target = shortTarget(step?.target);
      if (kind === "read" || kind === "list") {
        const norm = normalizeTracePath(step?.target, root);
        target = shortTarget(norm.path);
        if (kind === "read" && norm.inside && target && target !== ".") inspected.add(target);
      }
      if (kind === "read" && !target) return;
      const item = { kind, target, at: new Date().toISOString() };
      if (!target) delete item.target;
      current = item;
      const last = trace[trace.length - 1];
      if (kind !== "thinking" && !(last && last.kind === kind && last.target === target)) {
        trace.push(item);
        if (trace.length > TRACE_MAX) trace.shift();
      }
      onChange();
    },
    snapshot() {
      return { currentTrace: current, trace: [...trace], inspectedFiles: [...inspected] };
    },
  };
}

// --- Kayıtlar --------------------------------------------------------------

// Ajan başına son denetim (AgentAiReview, types.ts). Uygulama kapanınca düşer.
const reviews = new Map();
// Süren denetim: { proc, cancelled, done }
const running = new Map();
let listener = () => {};

function setAiReviewListener(fn) {
  listener = fn;
}

function listAiReviews() {
  return Object.fromEntries(reviews);
}

function getAiReview(agentId) {
  return reviews.get(agentId);
}

function setReview(review) {
  reviews.set(review.agentId, review);
  listener(listAiReviews());
}

// Birleştirme ya da Değişiklikleri at sonrası, ajan silinince, kullanıcı kapatınca.
function clearAiReview(agentId) {
  cancelAiReview(agentId);
  if (reviews.delete(agentId)) listener(listAiReviews());
}

function cancelAiReview(agentId) {
  const entry = running.get(agentId);
  if (!entry) return;
  entry.cancelled = true;
  killProcess(entry.proc);
}

function cancelAll() {
  for (const agentId of running.keys()) cancelAiReview(agentId);
}

// Denetimi başlatır. Ön koşul hatası (ajan/worktree yok, değişiklik yok, motor
// bağlı değil) fırlatılır; sürecin hatası kayda "error" olarak yazılır.
// Aynı ajanda süren denetim varsa yenisi açılmaz, ona katılınır (joined).
// context: { goal, report, language, auto }. Döner: { review, done, joined }.
async function startAiReview(agentId, target, context = {}) {
  const existing = running.get(agentId);
  if (existing) return { review: reviews.get(agentId), done: existing.done, joined: true };
  const author = getAgent(agentId);
  if (!author) throw new Error("Ajan bulunamadı.");
  const session = findLatestSessionByAgent(agentId);
  const worktreePath = session?.worktree_path;
  if (!worktreePath || !fs.existsSync(worktreePath)) throw new Error("Bu ajanın denetlenecek bir çalışma kopyası yok.");
  const reviewer = resolveReviewer(author, target ?? defaultTarget());
  const diffs = await getAgentDiff(agentId);
  if (!diffs.length) throw new Error("Denetlenecek değişiklik yok.");
  const racing = running.get(agentId);
  if (racing) return { review: reviews.get(agentId), done: racing.done, joined: true };

  const review = {
    agentId,
    workspacePath: author.workspacePath ?? session.workspace_path,
    status: "running",
    reviewerLabel: reviewer.label,
    reviewerCli: reviewer.cli,
    reviewerAgentId: reviewer.agentId,
    reviewerModel: reviewer.model || undefined,
    reviewerEffort: reviewer.effort || undefined,
    crossEngine: reviewer.cli !== author.cli,
    auto: !!context.auto,
    diffHash: diffHashOf(diffs),
    findings: [],
    diffFiles: diffs.map((d) => d.path),
    // Oto-düzeltme turu yeniden denetimde de sayılır (en fazla 1 — sonsuz döngü yok).
    autoFixRound: reviews.get(agentId)?.autoFixRound ?? 0,
    startedAt: new Date().toISOString(),
  };
  setReview(review);
  const entry = { proc: null, cancelled: false, done: null };
  running.set(agentId, entry);
  entry.done = execute(entry, review, reviewer, worktreePath, diffs, context);
  return { review, done: entry.done, joined: false };
}

async function execute(entry, review, reviewer, worktreePath, diffs, context) {
  let result;
  let tmp;
  // Kayıt canlı iz yüzünden yeni nesneyle yazılıyor: "bu koşu mu" başlangıçla
  // ve durumla anlaşılır (nesne kimliğiyle değil — final sonuç çöpe giderdi).
  // Arada Kapat/birleştirme/atma olduysa kayıt yok ya da başka bir koşunun.
  const owns = () => {
    const current = reviews.get(review.agentId);
    return current && current.startedAt === review.startedAt && current.status === "running" ? current : null;
  };
  let flushTimer = null;
  const flush = () => {
    flushTimer = null;
    const current = owns();
    if (current) setReview({ ...current, ...recorder.snapshot() });
  };
  const recorder = traceRecorder(safeRealpath(worktreePath), () => {
    flushTimer ??= setTimeout(flush, TRACE_THROTTLE_MS);
  });
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "parlane-review-"));
    const schemaJson = JSON.stringify(SCHEMA);
    const schemaFile = path.join(tmp, "schema.json");
    fs.writeFileSync(schemaFile, schemaJson);
    const spec = engineFor(reviewer.cli).buildReviewCommand({
      worktreePath: fs.realpathSync(worktreePath),
      instruction: INSTRUCTION,
      schemaJson,
      schemaFile,
      outputFile: path.join(tmp, "output.json"),
      model: reviewer.model,
      effort: reviewer.effort,
      timeoutMs: REVIEW_TIMEOUT_MS,
    });
    const prompt = buildPrompt({ diffs, goal: context.goal, report: context.report, language: context.language });
    const run = await runProcess(entry, spec, worktreePath, prompt, recorder.emit);
    if (entry.cancelled) result = { status: "cancelled" };
    else if (run.timedOut) result = { status: "error", error: `İnceleme ${REVIEW_TIMEOUT_MS / 60000} dakikada bitmedi, durduruldu.` };
    else {
      let parsed = null;
      let readError;
      try {
        parsed = parseReviewResponse(spec.readResult(run), new Set(diffs.map((d) => d.path)));
      } catch (e) {
        readError = e.message;
      }
      if (parsed) result = { status: "done", ...parsed };
      else if (run.code !== 0 || run.notFound) result = { status: "error", error: cliErrorText(reviewer, run) };
      else result = { status: "error", error: readError ? `İnceleyici geçerli biçimde yanıt vermedi: ${readError.slice(0, 200)}` : "İnceleyici geçerli biçimde yanıt vermedi." };
    }
    try {
      spec.cleanup?.(run);
    } catch {
      // temizlik başarısızsa denetimi bozmaz
    }
  } catch (e) {
    result = { status: "error", error: e.message };
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    running.delete(review.agentId);
    clearTimeout(flushTimer);
  }

  // İz hata durumunda da kalır (nerede takıldığı görünsün); currentTrace yalnız sürerken.
  const trace = recorder.snapshot();
  delete trace.currentTrace;
  const final = { ...review, ...trace, ...result, finishedAt: new Date().toISOString() };
  // Bu arada kapatıldıysa (birleşti, atıldı, Kapat) kayıt geri yazılmaz.
  if (!owns()) return final;
  if (final.status === "cancelled") {
    reviews.delete(review.agentId);
    listener(listAiReviews());
    return final;
  }
  setReview(final);
  // Ajan denetim sürerken yeni bir şey yazdıysa sonuç hemen bayat görünür.
  if (final.status === "done") checkStale([review.agentId]);
  return final;
}

// --- Bayatlama -------------------------------------------------------------

// Denetimden sonra ajanın diff'i değiştiyse sonuç "stale": eski "Temiz"
// rozeti yeni (belki bozuk) kodu gizlemesin. Takip'in değişiklik ölçümüyle
// (review:agentChanges) birlikte çağrılır; yalnız güncel sonucu olan ajanlar
// için diff okunur, bayatlayınca bir daha okunmaz. Diff boşaldıysa kayıt düşer.
// Kontrol sürerken yeni istek gelirse atlanmaz, biteni bir kez daha çalışır
// (uçtan uca testte yakalandı: araya giren istek değişikliği kaçırıyordu).
const staleChecking = new Map(); // agentId -> sürerken yeni istek geldi mi

async function checkStale(agentIds) {
  for (const agentId of agentIds) {
    if (staleChecking.has(agentId)) {
      staleChecking.set(agentId, true);
      continue;
    }
    const review = reviews.get(agentId);
    if (!review || review.status === "running" || review.stale) continue;
    staleChecking.set(agentId, false);
    try {
      const diffs = await getAgentDiff(agentId);
      // Bu arada "Gönderildi" gibi bir alan değişmiş olabilir: aynı denetim mi diye başlangıcına bakılır.
      const current = reviews.get(agentId);
      if (!current || current.startedAt !== review.startedAt || current.status === "running" || current.stale) continue;
      if (!diffs.length) clearAiReview(agentId);
      else if (diffHashOf(diffs) !== current.diffHash) setReview({ ...current, stale: true });
    } catch {
      // diff okunamadı: bir sonraki ölçümde
    } finally {
      const again = staleChecking.get(agentId);
      staleChecking.delete(agentId);
      if (again) checkStale([agentId]);
    }
  }
}

// --- Birleştirme kapısı ----------------------------------------------------

const passed = (review) => review?.status === "done" && review.verdict !== "request_changes";

// Otomatik birleştirmeden önce: güncel diff için sonuç varsa o, yoksa yeni
// denetim (sürüyorsa ona katılır). Ön koşul hatası fırlatılır.
async function reviewForMerge(agentId, context = {}) {
  const entry = running.get(agentId);
  if (entry) return entry.done;
  const current = reviews.get(agentId);
  if (current && !current.stale && (current.status === "done" || current.status === "error")) {
    const diffs = await getAgentDiff(agentId);
    if (diffs.length && diffHashOf(diffs) === current.diffHash) return current;
  }
  const { done } = await startAiReview(agentId, undefined, { ...context, auto: true });
  return done;
}

// Güncel sonuç birleştirmeyi durduruyor mu (süren, hatalı ya da kritik bulgulu).
function blocksMerge(agentId) {
  const review = reviews.get(agentId);
  if (!review || review.stale) return false;
  return review.status === "running" || review.status === "error" || (review.status === "done" && review.verdict === "request_changes");
}

// --- Ajana gönder ----------------------------------------------------------

// Seçili bulgular (yoksa kritik + uyarı) yazan ajana: tamamı worktree'deki
// `.agents/ai-review-latest.md`'ye (`.agents/` diff'e ve birleştirmeye girmez),
// terminaline tek satır (kullanıcı yazmış gibi — PTY'ye GİRDİ, Kısıt #1'e
// dokunmaz). Mesaj metnini döner; yazmayı main.js yapar (oturum orada).
function buildFixMessage(agentId, findingIds) {
  const review = reviews.get(agentId);
  if (!review || review.status !== "done") throw new Error("Bu ajanın gönderilecek bir denetim sonucu yok.");
  const chosen = findingIds?.length ? review.findings.filter((f) => findingIds.includes(f.id)) : review.findings.filter((f) => f.severity !== "nit");
  if (!chosen.length) throw new Error("Gönderilecek bulgu seçilmedi.");
  const session = findLatestSessionByAgent(agentId);
  if (!session?.worktree_path || !fs.existsSync(session.worktree_path)) throw new Error("Ajanın çalışma kopyası bulunamadı.");

  const who = review.reviewerModel ? `${review.reviewerLabel} (${review.reviewerModel})` : review.reviewerLabel;
  const where = (f) => `${f.file}${f.line ? `:${f.line}` : ""}`;
  const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const md = [`# AI denetimi — ${who}`, "", review.summary ?? "", "", "## Bulgular", ""];
  chosen.forEach((f, i) => {
    md.push(`${i + 1}. **[${SEVERITY_TR[f.severity]}] ${where(f)} — ${f.title}**`);
    if (f.detail) md.push(`   ${f.detail}`);
    if (f.suggestion) md.push(`   Öneri: ${f.suggestion}`);
    md.push("");
  });
  fs.mkdirSync(path.join(session.worktree_path, ".agents"), { recursive: true });
  fs.writeFileSync(path.join(session.worktree_path, FIX_FILE), md.join("\n"));

  const items = chosen.map((f, i) => `${i + 1}) [${SEVERITY_TR[f.severity]}] ${where(f)} — ${oneLine(f.title)}${f.suggestion ? ` (Öneri: ${oneLine(f.suggestion)})` : ""}`).join(" ");
  const inline = `[AI denetimi] ${who} işini salt okunur inceledi, ${chosen.length} bulgu: ${items} — Ayrıntı: ${FIX_FILE}. Bunları düzelt; katılmadığın bulgu varsa nedenini yaz.`;
  if (inline.length <= INLINE_MESSAGE_MAX) return inline;
  return `[AI denetimi] ${who} işini salt okunur inceledi, ${chosen.length} bulgu var; liste ve ayrıntılar ${FIX_FILE} dosyasında. Oku, düzelt; katılmadığın bulgu varsa nedenini yaz.`;
}

// Gönderildi işareti; auto: Otomatik moddaki tek düzeltme turu.
function markSent(agentId, { auto = false } = {}) {
  const review = reviews.get(agentId);
  if (!review) return;
  setReview({ ...review, sentAt: new Date().toISOString(), autoFixRound: auto ? review.autoFixRound + 1 : review.autoFixRound });
}

module.exports = {
  aiReviewMode,
  autoFixEnabled,
  setAiReviewListener,
  listAiReviews,
  getAiReview,
  startAiReview,
  reviewForMerge,
  blocksMerge,
  passed,
  cancelAiReview,
  clearAiReview,
  cancelAll,
  checkStale,
  buildFixMessage,
  markSent,
  // Testler (spike) için.
  buildPrompt,
  parseReviewResponse,
  resolveReviewer,
  lineSplitter,
  normalizeTracePath,
  traceRecorder,
};
