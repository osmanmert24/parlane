const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { engineHookUrl } = require("../hooks");
const { buildMcpConfig } = require("../boardmcp");
const { IS_WINDOWS, resolveCommand, curlPost } = require("../platform");
const { jsonLine, reviewTrace } = require("./common");

// Gemini motoru = Antigravity CLI (`agy`, 2026-12-01, kullanıcı kararı).
// Gemini CLI (`gemini`) Google AI Pro aboneliğinin modellerini açmıyor
// (ücretsiz/bireysel katmanda UNSUPPORTED_CLIENT, API anahtarında ücretsiz
// katman kotası); abonelik Antigravity CLI'ın Google girişiyle geliyor.
// Ajanın `cli` değeri "gemini" kaldı (kayıtlı ajanlar, arayüz).
//
// Kaynak: agy 1.5.21'in kendi belgeleri (binary'deki "Lifecycle Hooks
// (hooks.json)", "MCP Servers (mcp_config.json)", "JSON Configuration Files")
// ve `agy changelog`. 2026-12-02 gerçek Pro hesabıyla `-p` oturumunda
// denendi: hook'lar, board aracı (köprü üzerinden), Stop.
//
// - Oturum kimliği bayrağı yok: agy kendi conversationId'sini üretir. Bizim
//   oturumumuz hook adresinden (engineHookUrl) anlaşılır.
// - Hook'lar worktree'deki `.agents/hooks.json`'da (agy'nin proje
//   özelleştirme kökü; klasöre güvenilince yüklenir). İçerik oturumdan
//   oturuma değişmez, adres ortam değişkeninde (PARLANE_HOOK_URL).
//   `.agents/` birleştirmeye girmez (main/review.js).
// - PreToolUse'un cevabında `decision` 1.5.29'a kadar ZORUNLU ("{}" aracı
//   reddediyordu; 1.5.30'da "allow + normal izin" oldu). Her araçta "ask"
//   demek CLI'ın kendi izin davranışını bozardı → PreToolUse yalnız
//   `ask_question` için kayıtlı (aşağıda). Takip'teki "şu an" bilgisi
//   PostToolUse'tan gelir (adım bitince).
// - Sorular (2026-12-12, kullanıcı isteği: "Gemini'nin soruları Takip'te ve
//   Detay'da görünmüyor"): model `ask_question` aracıyla soruyor. Spike (agy
//   1.5.30, gerçek oturum): PreToolUse soru paneli açılmadan TÜM sorularla
//   (toolCall.id, args.questions[{question, options[], is_multi_select}])
//   geliyor; cevaptan sonra aynı id'yle PostToolUse. Bu araçta izin kaynağı
//   yok, "allow" yalnız paneli açar (her sürümde güvenli). Soru Claude'un
//   AskUserQuestion'ı gibi board'a gider; cevap hook'la değil, panele tuşla
//   yazılır (questionAnswerKeys). Transcript'teki ara mesaj soru beklerken
//   zaten yazılmış oluyor; eskiden hiç hook gelmediği için sohbet donuyordu.
// - Board MCP: agy MCP'yi sadece genel ya da eklenti mcp_config.json'undan
//   okuyor ve `url`'de ortam değişkeni açmıyor; stdio sunucusu ortamı miras
//   alıyor. Worktree'de bir eklenti (`.agents/parlane-plugins/parlane`,
//   `.agents/plugins.json` ile kayıtlı) stdio köprüsünü
//   (mcp-stdio-bridge.js) Electron'un Node'uyla başlatır.
// - Onay isteği hook'u yok: onay terminalden verilir.

const capabilities = {
  boardApproval: false,
  planApproval: false,
  liveModelSwitch: true, // /model <kimlik> (liveModelCommand)
  costUsd: false,
  // SessionStart ilk mesajda geliyor ("SessionStart hooks run only when a
  // conversation starts", agy 1.5.21). Spike 2026-12-02: mesajsız açılan
  // etkileşimli oturum 25 sn hiç hook göndermedi → Takip'te "Başlıyor…"
  // (çalışıyor) takılı kalıyordu. Oturum boşta başlar (main/activity.js).
  startsIdle: true,
};

const HOOK_TIMEOUT_S = 10;
const HOOK_NAME = "parlane";
const MCP_SERVER = "agentboard";
const PLUGIN_NAME = "parlane";
const PLUGINS_DIR = path.join(".agents", "parlane-plugins");
// 0.1.0'a kadar hook ve eklenti bu adlaydı. Eski worktree'de kalan kayıt
// silinir: yoksa agy iki hook'u da çalıştırır, adressiz kalan eskisi
// ask_question'ı reddedebilir; eklenti de board'u ikinci kez açar.
const LEGACY_NAME = "agentorch";
const LEGACY_PLUGINS_DIR = path.join(".agents", `${LEGACY_NAME}-plugins`);
const QUESTION_TOOL = "ask_question";
const BRIDGE = path.join(__dirname, "mcp-stdio-bridge.js");

// Hook komutu: stdin'deki JSON'u oturumun hook adresine POST eder, cevabı
// stdout'a yazar. Unix'te `sh -c`, Windows'ta `cmd /c` (agy belgesi).
const HOOK_COMMAND = IS_WINDOWS
  ? curlPost("%PARLANE_HOOK_URL%", HOOK_TIMEOUT_S)
  : `curl -s -m ${HOOK_TIMEOUT_S} -X POST -H 'Content-Type: application/json' --data-binary @- "$PARLANE_HOOK_URL" || echo '{}'`;

function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

// Aynı içerik tekrar yazılmaz.
function writeIfChanged(file, value) {
  const text = JSON.stringify(value, null, 2) + "\n";
  let current;
  try {
    current = fs.readFileSync(file, "utf8");
  } catch {
    // yok
  }
  if (current === text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// hooks.json'da her üst anahtar bir hook adı; kullanıcının kendi hook'larına
// dokunulmaz, sadece bizimki yazılır (eski Lider oturumlarının PreToolUse
// kaydı da böylece gider) ve eski adlı kayıt silinir.
function writeHooks(worktreePath) {
  const file = path.join(worktreePath, ".agents", "hooks.json");
  const handler = { type: "command", command: HOOK_COMMAND, timeout: HOOK_TIMEOUT_S };
  const ours = {
    SessionStart: [handler],
    PreInvocation: [handler],
    PreToolUse: [{ matcher: QUESTION_TOOL, hooks: [handler] }],
    PostToolUse: [{ matcher: "*", hooks: [handler] }],
    Stop: [handler],
  };
  const current = readJson(file) ?? {};
  delete current[LEGACY_NAME];
  writeIfChanged(file, { ...current, [HOOK_NAME]: ours });
}

function writeBoardPlugin(worktreePath) {
  const root = path.join(worktreePath, PLUGINS_DIR);
  const dir = path.join(root, PLUGIN_NAME);
  writeIfChanged(path.join(dir, "plugin.json"), { name: PLUGIN_NAME, version: "1.0.0", description: "Parlane görev panosu (board MCP)" });
  writeIfChanged(path.join(dir, "mcp_config.json"), {
    mcpServers: { [MCP_SERVER]: { command: process.execPath, args: [BRIDGE], env: { ELECTRON_RUN_AS_NODE: "1" } } },
  });
  fs.rmSync(path.join(worktreePath, LEGACY_PLUGINS_DIR), { recursive: true, force: true });
  const listFile = path.join(worktreePath, ".agents", "plugins.json");
  const list = readJson(listFile) ?? {};
  const entries = Array.isArray(list.entries) ? list.entries : [];
  const entryPath = PLUGINS_DIR.split(path.sep).join("/");
  const legacyPath = LEGACY_PLUGINS_DIR.split(path.sep).join("/");
  const kept = entries.filter((e) => e?.path !== legacyPath);
  const has = kept.some((e) => e?.path === entryPath);
  if (!has || kept.length !== entries.length) {
    writeIfChanged(listFile, { ...list, entries: has ? kept : [...kept, { path: entryPath }] });
  }
}

const MODE_ARG = { plan: "plan", acceptEdits: "accept-edits", auto: "auto" };

function buildSpawn({ sessionId, agent, worktree, prompt, permissionMode }) {
  writeHooks(worktree.path);
  writeBoardPlugin(worktree.path);

  // Board araçları onay sormaz (Claude'daki allowedTools karşılığı). Eklenti
  // sunucusu "<eklenti>_<sunucu>" adını alıyor; kural biçimi CLI'ın kendi
  // ret mesajından: mcp(parlane_agentboard/gorevi_tamamla) (2026-12-02).
  const args = ["--settings", JSON.stringify({ permissions: { allow: [`mcp(${PLUGIN_NAME}_${MCP_SERVER}/*)`] } })];
  // "Önce plan" → agy'nin plan modu. Seçilmemişse CLI'ın kendi varsayılanı.
  const mode = MODE_ARG[permissionMode ?? agent.permissionMode];
  if (mode) args.push("--mode", mode);
  if (agent.model) args.push("--model", agent.model);
  if (agent.effort) args.push("--effort", agent.effort);
  if (prompt) args.push("-i", prompt);

  const env = {
    ...process.env,
    PARLANE_HOOK_URL: engineHookUrl("gemini", sessionId),
    PARLANE_MCP_URL: buildMcpConfig(sessionId).mcpServers[MCP_SERVER].url,
  };
  return { cmd: "agy", args, env };
}

function filePath(args) {
  return args.TargetFile ?? args.AbsolutePath ?? args.File ?? args.Path ?? args.file_path ?? args.path;
}

// Board aracı: gerçek oturumda (2026-12-02) `call_mcp_tool`, argümanlarda
// ServerName "parlane_agentboard" + ToolName. Düz ad (…agentboard_x) da tanınır.
function boardTool(name, args) {
  const candidates = [name, args.ToolName, args.toolName, args.tool_name, args.Name, args.name].filter((v) => typeof v === "string");
  const server = [args.ServerName, args.serverName, args.server_name].find((v) => typeof v === "string");
  for (const c of candidates) {
    const i = c.indexOf(MCP_SERVER);
    if (i >= 0) return c.slice(i + MCP_SERVER.length).replace(/^[_/.:-]+/, "");
  }
  if (server?.includes(MCP_SERVER)) return candidates.find((c) => c !== name);
  return undefined;
}

// agy araç adları → Claude adları (activity.js bunları tanıyor). Hook'ta adım
// türü adı (run_command, code_action…) ya da modelin araç adı gelebilir.
function normalizeTool(name = "", args = {}) {
  const board = boardTool(name, args);
  if (board) return { tool_name: `mcp__${MCP_SERVER}__${board}`, tool_input: args };
  switch (name) {
    case "run_command":
    case "shell_exec":
      return { tool_name: "Bash", tool_input: { command: String(args.CommandLine ?? args.command ?? "") } };
    case "write_to_file":
    case "write_blob":
      return { tool_name: "Write", tool_input: { file_path: filePath(args) } };
    case "code_action":
    case "file_change":
    case "replace_file_content":
    case "multi_replace_file_content":
      return { tool_name: "Edit", tool_input: { file_path: filePath(args) } };
    case "read_file":
    case "view_file":
    case "view_file_outline":
      return { tool_name: "Read", tool_input: { file_path: filePath(args) } };
    case "grep_search":
      return { tool_name: "Grep", tool_input: { pattern: args.Query ?? args.query } };
    case "find":
    case "find_by_name":
    case "list_directory":
    case "list_dir":
      return { tool_name: "Glob", tool_input: { pattern: args.Pattern ?? args.DirectoryPath ?? filePath(args) } };
    default:
      return { tool_name: name, tool_input: args };
  }
}

// ask_question girdisi → activity.js'in tanıdığı AskUserQuestion biçimi.
// Spike'ta seçenekler düz metindi; nesne gelirse label/description okunur.
function agyQuestions(args) {
  return (Array.isArray(args?.questions) ? args.questions : []).map((q) => ({
    question: String(q?.question ?? ""),
    multiSelect: Boolean(q?.is_multi_select ?? q?.isMultiSelect),
    options: (Array.isArray(q?.options) ? q.options : []).map((o) =>
      o && typeof o === "object" ? { label: String(o.label ?? o.text ?? ""), description: o.description ? String(o.description) : undefined } : { label: String(o ?? "") }
    ),
  }));
}

// Board'daki cevap → soru paneline yazılacak tuşlar (main.js approval:respond).
// Panel (spike, agy 1.5.30): "Question 1/2: … > 1. A  2. B  3. Write-in…";
// seçeneğin rakamı onu seçip sonraki soruya geçiyor, son soruda hepsini
// gönderiyor (Enter gerekmiyor). Çoklu seçim ve serbest metin (Write-in)
// denenmedi → null, o soru terminalden cevaplanır. Rakam tek haneli kalsın
// diye en fazla 8 seçenek (+ Write-in).
function questionAnswerKeys(questions, answers) {
  const keys = [];
  for (const q of questions ?? []) {
    if (q.multiSelect || q.options.length > 8) return null;
    const i = q.options.findIndex((o) => o.label === answers?.[q.question]);
    if (i < 0) return null;
    keys.push(String(i + 1));
  }
  return keys.length ? keys : null;
}

// PreInvocation her model çağrısından önce geliyor (bir turda birçok kez);
// yeni kullanıcı mesajı sadece lastUserInput değişince sayılır.
const lastInput = new Map(); // sessionId -> lastUserInput

function normalizeHook(raw, sessionId) {
  const name = raw?.hookEventName;
  const base = {
    ...raw,
    engine: "gemini",
    engine_session_id: raw?.conversationId,
    session_id: sessionId,
    transcript_path: raw?.transcriptPath,
    model: raw?.modelName,
  };
  switch (name) {
    case "SessionStart":
      return { payload: { ...base, hook_event_name: "SessionStart" } };
    case "PreInvocation": {
      const input = String(raw.lastUserInput ?? "");
      if (!input || lastInput.get(sessionId) === input) return null;
      lastInput.set(sessionId, input);
      return { payload: { ...base, hook_event_name: "UserPromptSubmit", prompt: input } };
    }
    case "PreToolUse": {
      // Yalnız ask_question kayıtlı. Board'a AskUserQuestion izin isteği olarak
      // düşer ama hook bekletilmez (forward): panel terminalde hemen açılır.
      if (raw.toolCall?.name !== QUESTION_TOOL) return null;
      return {
        payload: {
          ...base,
          hook_event_name: "PermissionRequest",
          tool_name: "AskUserQuestion",
          tool_input: { questions: agyQuestions(raw.toolCall.args) },
          tool_use_id: raw.toolCall.id,
          answer_by_keys: true,
        },
        reply: { decision: "allow" },
        forward: true,
      };
    }
    case "PostToolUse": {
      // Soru cevaplandı (terminalden ya da board'dan): kendi id'siyle kapanır.
      if (raw.toolCall?.name === QUESTION_TOOL) {
        const event = raw.error ? "PostToolUseFailure" : "PostToolUse";
        return { payload: { ...base, hook_event_name: event, tool_name: "AskUserQuestion", tool_input: {}, tool_use_id: raw.toolCall.id } };
      }
      // Diğer araçlarda PreToolUse yok: adım burada "şu an" olarak bildirilir.
      const tool = normalizeTool(raw.toolCall?.name, raw.toolCall?.args);
      if (raw.error) return { payload: { ...base, hook_event_name: "PostToolUseFailure", error: String(raw.error), ...tool } };
      return { payload: { ...base, hook_event_name: "PreToolUse", ...tool } };
    }
    case "Stop":
      return { payload: { ...base, hook_event_name: "Stop" } };
    default:
      return null;
  }
}

function cleanup(sessionId) {
  lastInput.delete(sessionId);
}

// `agy models` (giriş gerekiyor, 2026-12-02 Pro hesabıyla görüldü): ilk satır
// "Fetching available models...", sonra her satır "kimlik<TAB>ad", ör.
// "gemini-4-neon-high\tGemini 4 Neon (High)". Efor modelin kimliğinde
// (low/medium/high/xhigh), Orchestrator'lar ve Antigravity'deki Claude
// modelleri de listede. Girişsizken "Error: Please sign in…".
// Önbellek: agy dosyası değişince (güncelleme) ya da MODELS_TTL_MS geçince.
const MODELS_TTL_MS = 10 * 60_000;
let modelsCache; // { key, at, promise }

function agyFingerprint() {
  for (const dir of (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter)) {
    if (!dir) continue;
    for (const name of IS_WINDOWS ? ["agy.exe", "agy.cmd", "agy"] : ["agy"]) {
      try {
        const file = fs.realpathSync(path.join(dir, name));
        const stat = fs.statSync(file);
        if (stat.isFile()) return `${file}:${stat.mtimeMs}`;
      } catch {
        // yok, sıradaki
      }
    }
  }
  return "";
}

function parseModels(stdout) {
  const models = [];
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    const [id, label] = line.split("\t").map((s) => s.trim());
    if (!id || label === undefined || !/^[\w.:/-]+$/.test(id)) continue;
    if (!models.some((x) => x.value === id)) models.push({ value: id, label: label || id, efforts: [] });
  }
  return models;
}

function listModels() {
  const key = agyFingerprint();
  if (modelsCache && (modelsCache.key !== key || Date.now() - modelsCache.at > MODELS_TTL_MS)) modelsCache = undefined;
  if (!modelsCache) {
    const entry = { key, at: Date.now(), promise: undefined };
    entry.promise = new Promise((resolve) => {
      const { cmd, args } = resolveCommand("agy", ["models"]);
      execFile(cmd, args, { timeout: 30_000, env: process.env, windowsHide: true }, (err, stdout) => {
        const models = err ? [] : parseModels(stdout);
        // Hata (giriş yok) ya da boş liste: bir sonraki istekte yeniden denensin.
        if (models.length === 0 && modelsCache === entry) modelsCache = undefined;
        resolve(models);
      });
    });
    modelsCache = entry;
  }
  return modelsCache.promise;
}

// AI kod denetimi (main/aireview.js; Faz 0 spike'ı, agy 1.5.25, 2026-12-05):
// ajanın worktree'sinde tek seferlik, salt okunur.
// - İstem stdin'den ve `-p` OLMADAN: `-p "<talimat>"` verilince stdin yok
//   sayıldı (model diff'i görmedi); yalnız stdin'le baskı modunda çalışıyor.
// - `--mode plan`: agy'nin kendi metni "Plan mode is read-only"; "dosya yaz,
//   komut çalıştır" denince model ertelediğini söyledi, repo değişmedi (planı
//   kendi klasörüne, ~/.gemini/antigravity-cli/brain'e yazdı). Ek güvence:
//   kabuk komutu ve worktree'ye yazma `permissions.deny` ile kapalı (headless'ta
//   izin isteyen her şey zaten reddediliyor).
// - Worktree'deki `.agents/hooks.json` -p'de de ÇALIŞIYOR (spike'ta SessionStart
//   ve Stop tetiklendi): hook adresi (PARLANE_HOOK_URL) inceleyiciye verilmez,
//   curl boş adrese gider, yazan ajanın canlı durumu kirlenmez (aireview.js ortamı).
// - Oturum kaydını kapatan bayrak yok: biten konuşma kimliğiyle silinir
//   (`agy conversations clean -y <id>`, spike'ta doğrulandı).
// Çıktı stream-json (canlı iz, 2026-12-13 spike'ı, agy 1.5.30): her satır
// `{event, …}`. Araç adımı `step_update` (step_type "tool", tool_name,
// tool_info.parameters; Path mutlak) — ACTIVE'te iz adımı olur. Plan modunda
// modelin elinde okuma için yalnız read_file var; grep/find/ls'yi run_command'la
// deniyor, deny kuralı reddediyor (ERROR) → iz adımı sayılmaz. Sonuç ve
// conversation_id son `result` satırında (`{event:"result", result:{…}}`).
const REVIEW_TRACE_TOOLS = new Set(["read_file", "view_file", "view_file_outline", "grep_search", "find", "find_by_name", "list_directory", "list_dir"]);

function buildReviewCommand({ worktreePath, schemaJson, model, effort, timeoutMs }) {
  const settings = { permissions: { deny: ["command(*)", `write_file(${worktreePath})`] } };
  const args = ["--output-format", "stream-json", "--json-schema", schemaJson, "--mode", "plan", "--settings", JSON.stringify(settings)];
  args.push("--print-timeout", `${Math.max(30, Math.floor(timeoutMs / 1000) - 10)}s`);
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  let result;
  let conversationId;
  return {
    cmd: "agy",
    args,
    onStdoutLine: (line, emit) => {
      const ev = jsonLine(line);
      if (!ev) return;
      if (typeof ev.conversation_id === "string") conversationId = ev.conversation_id;
      if (ev.event === "result" && ev.result && typeof ev.result === "object") {
        result = ev.result;
        if (typeof result.conversation_id === "string") conversationId = result.conversation_id;
        return;
      }
      const step = ev.step_update;
      if (step?.step_type !== "tool" || step.state !== "ACTIVE" || !REVIEW_TRACE_TOOLS.has(step.tool_name)) return;
      const tool = normalizeTool(step.tool_name, step.tool_info?.parameters ?? {});
      const trace = reviewTrace(tool.tool_name, tool.tool_input);
      if (trace) emit(trace);
    },
    readResult: () => {
      if (!result) throw new Error("Gemini sonuç satırı vermedi.");
      if (result.status && result.status !== "SUCCESS") throw new Error(String(result.error ?? result.response ?? result.status));
      return result.structured_output ?? result.response;
    },
    cleanup: () => {
      const id = conversationId;
      if (typeof id !== "string" || !/^[\w-]+$/.test(id)) return;
      const { cmd, args: cleanArgs } = resolveCommand("agy", ["conversations", "clean", "-y", id]);
      execFile(cmd, cleanArgs, { timeout: 30_000, env: process.env, windowsHide: true }, () => {});
    },
  };
}

// Açık oturumda model geçişi (main.js applyModelToSession, 2026-12-04).
// `/model <kimlik>` modeli değiştirir ve agy'nin genel varsayılanı olarak da
// kaydeder (agy changelog; Claude'daki gibi, kabul edildi). Spike (agy
// 1.5.24, uygulamanın yazma biçimi: metin, 500 ms, Enter): "Model set to Gemini
// 4 Neon (Low)", alt çubuk "Neon · low". Efor modelin kimliğinde → /effort
// yazılmaz. "Varsayılan"a dönüşün komutu yok (null): o seçim yeni oturumda.
function liveModelCommand(model) {
  return model ? `/model ${model}` : null;
}

function liveEffortCommand() {
  return null;
}

module.exports = { id: "gemini", transcriptFormat: "gemini", capabilities, buildSpawn, buildReviewCommand, normalizeHook, questionAnswerKeys, cleanup, listModels, parseModels, liveModelCommand, liveEffortCommand };
