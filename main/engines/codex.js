const fs = require("fs");
const os = require("os");
const path = require("path");
const { engineHookCommand, PERMISSION_HOOK_TIMEOUT_S } = require("../hooks");
const { buildMcpConfig } = require("../boardmcp");
const { patchFiles, fileList, planSteps, jsonLine } = require("./common");

// Codex CLI adaptörü. Kaynaklar: `codex --help` (0.146.0),
// developers.openai.com/codex/hooks ve /config-reference (2026-11-16),
// 2026-11-07 spike'ının gerçek rollout dosyası. Gerçek Codex oturumunda
// uçtan uca DENENMEDİ.
//
// Claude'dan farkları:
// - Oturum id'sini biz veremiyoruz: hook URL'si bizim id'mizi taşıyor
//   (main/hooks.js /hook/codex/<id>), board MCP de zaten URL'den tanıyor.
// - Hook'lar sadece `command`: curl ile aynı sunucuya. Oturuma özel hook'lar
//   güven onayı istiyor; kullanıcı kararı (2026-11-07) her oturumda
//   --dangerously-bypass-hook-trust (sadece hook güvenini atlar, sandbox'ı ve
//   onayları değil).
// - Sandbox `workspace-write`; sandbox dışına çıkan her şey onay sorar
//   (-a on-request) ve onay board'dan da verilebilir.
// - Plan modu, AskUserQuestion ve canlı /model geçişi yok.

const capabilities = {
  boardApproval: true,
  planApproval: false,
  liveModelSwitch: false,
  costUsd: false,
};

const HOOK_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "Stop"];
const HOOK_TIMEOUT_S = 10;
const MCP_SERVER = "agentboard";

// `-c key=value`: değer TOML olarak okunur. JSON string'i geçerli bir TOML
// temel string'i (aynı kaçış kuralları).
const toml = (value) => JSON.stringify(String(value));

function hookTable(engineId, sessionId, event) {
  const timeout = event === "PermissionRequest" ? PERMISSION_HOOK_TIMEOUT_S : HOOK_TIMEOUT_S;
  const command = engineHookCommand(engineId, sessionId, timeout);
  return `[{hooks=[{type="command",command=${toml(command)},timeout=${timeout}}]}]`;
}

function buildSpawn({ sessionId, agent, prompt }) {
  const mcpUrl = buildMcpConfig(sessionId).mcpServers[MCP_SERVER].url;

  const args = ["--dangerously-bypass-hook-trust"];
  // Varsayılanlara güvenilmez (Claude'daki kural): sandbox ve onay açıkça.
  args.push("-s", "workspace-write", "-a", "on-request");
  if (agent.model) args.push("-m", agent.model);
  if (agent.effort) args.push("-c", `model_reasoning_effort=${toml(agent.effort)}`);
  // Açılıştaki "Update available" ekranında varsayılan seçenek "Update now":
  // bu sırada terminale yazılan bir Enter (kontrol sonucu, AI denetimi)
  // Codex'i güncellemeye başlatırdı (2026-11-16 denemesinde görüldü). Sadece
  // bizim oturumlarımızda kapalı; kullanıcının kendi codex'i kontrol etmeye
  // devam eder.
  args.push("-c", "check_for_update_on_startup=false");
  // Codex AGENTS.md okur; projenin kuralları CLAUDE.md'de olabilir.
  args.push("-c", 'project_doc_fallback_filenames=["CLAUDE.md"]');
  // Board MCP. "approve": araç çağrısı onay sormaz (spike 2026-11-07: exec'te
  // onaysız çağrı "user cancelled" oluyordu, bununla geçti).
  args.push("-c", `mcp_servers.${MCP_SERVER}.url=${toml(mcpUrl)}`);
  args.push("-c", `mcp_servers.${MCP_SERVER}.default_tools_approval_mode="approve"`);
  for (const event of HOOK_EVENTS) args.push("-c", `hooks.${event}=${hookTable("codex", sessionId, event)}`);
  // İlk mesaj en sonda: "-" ile başlarsa bayrak sanılmasın.
  if (prompt) args.push(prompt.startsWith("-") ? ` ${prompt}` : prompt);

  return { cmd: "codex", args, env: process.env };
}

function shellCommand(input) {
  const c = input?.command;
  return Array.isArray(c) ? c.join(" ") : String(c ?? "");
}

// Codex araç adları → activity.js'in tanıdığı Claude adları. PreToolUse ve
// PermissionRequest aynı çeviriden geçtiği için onay isteği doğru çağrıyla
// eşleşir (main/hooks.js claimToolUseId).
function normalizeTool(name, input = {}) {
  if (name === "Bash") return { tool_name: "Bash", tool_input: { command: shellCommand(input) } };
  if (name === "apply_patch") {
    const { files, onlyAdds } = patchFiles(input.command);
    return { tool_name: onlyAdds ? "Write" : "Edit", tool_input: { file_path: fileList(files) ?? "dosya" } };
  }
  if (name === "update_plan") return planSteps(input.plan, "step");
  return { tool_name: name, tool_input: input };
}

function normalizeHook(raw, sessionId) {
  const event = raw?.hook_event_name;
  if (!HOOK_EVENTS.includes(event)) return null;
  const payload = { ...raw, engine: "codex", engine_session_id: raw.session_id, session_id: sessionId };
  if (raw.tool_name) Object.assign(payload, normalizeTool(raw.tool_name, raw.tool_input));
  return { payload };
}

// AI kod denetimi (main/aireview.js; Faz 0 spike'ı, codex 0.146.0,
// 2026-12-05): `codex exec`, ajanın worktree'sinde tek seferlik.
// - `-s read-only`: model yazmayı denedi (apply_patch, touch) — sandbox üçünü
//   de reddetti ("writing is blocked by read-only sandbox"), repo değişmedi.
//   Onay `never` (exec'in varsayılanı, açıkça sabitlendi): sorulacak kimse yok.
// - --ignore-user-config: kullanıcının config.toml'undaki MCP sunucuları
//   sandbox'a tabi değil, yazabilen biri kilidi delerdi. Giriş yine CODEX_HOME'dan.
// - --ephemeral: oturum dosyası yazılmaz. --output-schema + -o: son mesaj
//   şemaya uyan temiz JSON olarak dosyaya.
// - İstem stdin'den ("-"; Windows komut satırı sınırı).
// - --json (canlı iz, 2026-12-13 spike'ı): stdout JSONL olaylar; sonuç yine
//   -o dosyasından. Codex okuma aracı kullanmıyor, sandbox'ta kabuk komutu
//   çalıştırıyor (`item.started` → command_execution, ör.
//   `/bin/zsh -lc "sed -n '1,240p' src/a.js && rg -n 'x' ."`): komut parçalara
//   ayrılıp bilinen okuma/arama/listeleme komutları iz adımına çevrilir.
function buildReviewCommand({ worktreePath, schemaFile, outputFile, model, effort }) {
  const args = ["exec", "--json", "-s", "read-only", "-c", 'approval_policy="never"', "-C", worktreePath];
  args.push("--ephemeral", "--ignore-user-config", "--color", "never", "-c", "check_for_update_on_startup=false");
  args.push("--output-schema", schemaFile, "-o", outputFile);
  if (model) args.push("-m", model);
  if (effort) args.push("-c", `model_reasoning_effort=${toml(effort)}`);
  args.push("-");
  return {
    cmd: "codex",
    args,
    onStdoutLine: (line, emit) => {
      const ev = jsonLine(line);
      if (ev?.type !== "item.started" || !ev.item) return;
      if (ev.item.type === "reasoning") emit({ kind: "thinking" });
      else if (ev.item.type === "command_execution") for (const step of shellTraces(ev.item.command)) emit(step);
    },
    readResult: () => fs.readFileSync(outputFile, "utf8"),
  };
}

// Kabuk metni → sözcükler; `&&`, `||`, `;`, `|`, parantez ve yönlendirme ayrı sözcük. Tırnak ve kaçış
// kabaca (iz için yeterli; çalıştırılmaz).
function shellWords(text) {
  const words = [];
  let word = null;
  let quote = null;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else word += c;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      // Çift tırnakta \ yalnız $ ` " \ önünde kaçış ('\bdiv\b' deseni bozulmasın).
      else if (c === "\\" && i + 1 < s.length && '$`"\\'.includes(s[i + 1])) word += s[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "\\" && i + 1 < s.length) {
      word = (word ?? "") + s[++i];
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else if (c === "<" || c === ">") {
      // Yönlendirme: `2>/dev/null`, `< list.txt`, `>&2`. Önündeki fd numarası düşer;
      // ardından gelen dosya adı shellTraces'te atlanır (">&" hedefsiz).
      if (word !== null && !/^\d+$/.test(word)) words.push(word);
      word = null;
      let op = c;
      if (s[i + 1] === c) op += s[++i];
      if (s[i + 1] === "&") {
        i++;
        while (/\d/.test(s[i + 1] ?? "")) i++;
        op = ">&";
      }
      words.push(op);
    } else if (c === "(" || c === ")") {
      // Alt kabuk ve $( … ): parantez ayrı sözcük, içindeki komut ayrı parça.
      if (word !== null) words.push(word);
      word = null;
      words.push(c);
    } else if (c === ";" || c === "|" || c === "&") {
      if (word !== null) words.push(word);
      word = null;
      const two = s.slice(i, i + 2);
      if (two === "&&" || two === "||") i++;
      words.push(two === "&&" || two === "||" ? two : c);
    } else word = (word ?? "") + c;
  }
  if (word !== null) words.push(word);
  return words;
}

const SHELL_OPS = new Set(["&&", "||", ";", "|", "&", "(", ")"]);
const REDIRECTS = new Set(["<", ">", "<<", ">>"]);
const READ_CMDS = new Set(["cat", "sed", "head", "tail", "nl", "less", "wc"]);
const SEARCH_CMDS = new Set(["rg", "grep", "egrep", "fgrep", "ag"]);
const LIST_CMDS = new Set(["ls", "find", "fd", "tree"]);
// Çıktıyı biçimleyen yardımcılar (sed …; echo ---; sed …): iz adımı değil.
const QUIET_CMDS = new Set(["echo", "printf", "true", "false", "sort", "uniq", "cut", "tr", "column", "cd", "pwd", "test", "[", "read", "set", "export"]);
// Kabuk sözdizimi: baştaki anahtar sözcük atlanır (`do sed …`, `if rg …`);
// for/case başlığı ve kapanışlar (done, fi, }) adım değil.
const SHELL_KEYWORDS = new Set(["do", "then", "else", "elif", "if", "while", "until", "time", "!", "{", "done", "fi", "esac", "}"]);
const SHELL_HEADERS = new Set(["for", "case", "select", "function"]);
// Değer alan bayraklar (değeri dosya/desen sanılmasın). Komuta göre: `-n`
// head/tail'de sayı alır, sed ve rg'de almaz.
const VALUE_FLAGS = {
  read: new Set(["-n", "-c", "-e", "-f", "--lines", "--bytes", "--expression", "--file"]),
  search: new Set(["-e", "-f", "-g", "-t", "-T", "-m", "-A", "-B", "-C", "--glob", "--iglob", "--type", "--type-not", "--max-count", "--context", "--before-context", "--after-context", "--regexp", "--include", "--exclude"]),
  list: new Set(["-maxdepth", "-mindepth", "-name", "-iname", "-path", "-type", "-e", "-t", "-d", "-L", "--max-depth", "--type", "--extension"]),
};

function operands(args, flags) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("-") && a.length > 1) {
      if (flags.has(a)) i++;
      continue;
    }
    if (a) out.push(a);
  }
  return out;
}

// command_execution.command → iz adımları. `zsh -lc "<betik>"` açılır; betik
// parçalarındaki okuma (cat/sed/head…: her dosya), arama (rg/grep: desen) ve
// listeleme (ls/find/rg --files) komutları. Tanınmayan komut "other" (ilk sözcük).
function shellTraces(command) {
  let words = Array.isArray(command) ? command.map(String) : shellWords(command);
  const lc = words.findIndex((w) => w === "-lc" || w === "-c");
  if (lc > 0 && /(^|\/)(ba|z|)sh$/.test(words[0]) && words[lc + 1] !== undefined) words = shellWords(words[lc + 1]);
  const parts = [[]];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (SHELL_OPS.has(w)) parts.push([]);
    else if (REDIRECTS.has(w)) i++;
    else if (w !== ">&") parts[parts.length - 1].push(w);
  }
  const steps = [];
  for (let part of parts) {
    while (part.length && SHELL_KEYWORDS.has(part[0])) part = part.slice(1);
    if (!part.length || SHELL_HEADERS.has(part[0])) continue;
    // Değişkenli hedef ($f) gerçek yol değil: hedefsiz kalır, okuma sayılmaz.
    const [name, ...args] = part.map((w) => (w.includes("$") ? "" : w));
    if (!name) continue;
    const cmd = name.split("/").pop();
    if (QUIET_CMDS.has(cmd)) continue;
    if (READ_CMDS.has(cmd)) {
      // sed'de -n değer almaz; -e/-f varsa betik onda, yoksa ilk operand.
      const flags = cmd === "sed" ? new Set(["-e", "-f", "--expression", "--file"]) : VALUE_FLAGS.read;
      const scriptless = cmd === "sed" && (args.includes("-e") || args.includes("-f"));
      const files = operands(args, flags).slice(cmd === "sed" && !scriptless ? 1 : 0);
      for (const file of files) if (file) steps.push({ kind: "read", target: file });
    } else if (SEARCH_CMDS.has(cmd)) {
      if (args.includes("--files")) steps.push({ kind: "list", target: operands(args, VALUE_FLAGS.search)[0] });
      else {
        const e = args.indexOf("-e");
        steps.push({ kind: "search", target: e >= 0 ? args[e + 1] : operands(args, VALUE_FLAGS.search)[0] });
      }
    } else if (LIST_CMDS.has(cmd)) {
      const name = args.indexOf("-name");
      steps.push({ kind: "list", target: name >= 0 ? args[name + 1] : operands(args, VALUE_FLAGS.list)[0] });
    } else steps.push({ kind: "other", target: cmd });
  }
  return steps;
}

// Ajan ayarlarındaki model listesi: Codex'in hesaba göre indirdiği katalog
// (~/.codex/models_cache.json, 0.146.0'da görüldü). Gizli modeller atlanır.
function listModels() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  try {
    const data = JSON.parse(fs.readFileSync(path.join(home, "models_cache.json"), "utf8"));
    const models = Array.isArray(data) ? data : data.models;
    return (models ?? [])
      .filter((m) => m?.slug && m.visibility !== "hide")
      .map((m) => ({
        value: String(m.slug),
        label: String(m.display_name ?? m.slug),
        efforts: (m.supported_reasoning_levels ?? []).map((l) => l?.effort).filter(Boolean),
      }));
  } catch {
    return [];
  }
}

module.exports = { id: "codex", transcriptFormat: "codex", capabilities, buildSpawn, buildReviewCommand, normalizeHook, listModels, shellTraces };
