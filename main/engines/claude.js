const { buildHookSettings, removeLegacyHookConfig } = require("../hooks");
const { getOtelPort } = require("../otel");
const { buildMcpConfig, BOARD_MCP_TOOLS } = require("../boardmcp");
const { jsonLine, reviewTrace } = require("./common");

// Claude Code adaptörü. Kod main/session-manager.js'ten olduğu gibi
// taşındı — davranış değişmedi. Hook'lar native http ile /hook'a gelir ve
// payload zaten bizim biçimimiz (normalizeHook yok); sohbet okuyucu
// main/narration.js'teki "claude" biçimi; token/maliyet OTel'den
// (main/otel.js), limit statusline'dan (main/limits.js).

const capabilities = {
  boardApproval: true, // PermissionRequest hook cevabı onay penceresini kapatıyor
  planApproval: true, // ExitPlanMode, PTY'ye tuş yazılarak
  liveModelSwitch: true, // /model ve /effort (main.js)
  costUsd: true,
};

// Ajanın araçları. 2026-12-08'e kadar roles.json'daki rolsüz "genel"
// kaydındaydı; roller kalkınca (kullanıcı kararı) aynı değerler buraya
// taşındı, davranış değişmedi. TOOLS: bağlamda olan araçlar. ALLOWED: sormadan
// çalışanlar (dosya düzenleme ve komutlar); AskUserQuestion/ExitPlanMode
// kullanıcıya gider.
const TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Bash", "TaskCreate", "TaskUpdate", "AskUserQuestion", "ExitPlanMode"];
const ALLOWED_TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Bash", "TaskCreate", "TaskUpdate"];

// Argümanların her biri gerçek claude v2.1.308 ile spike'larla doğrulandı.
// Kural: CLI'ın varsayılanlarına
// GÜVENİLMEZ, her davranış açıkça sabitlenir — 2026-10'da varsayılan izin
// modu sessizce "auto"ya döndü.
function buildSpawn({ sessionId, agent, worktree, prompt, permissionMode }) {
  removeLegacyHookConfig(worktree.path);

  const args = [];
  // Prompt EN BAŞTA olmak zorunda: --allowedTools birden fazla değer
  // alan bir bayrak, arkasından gelen prompt'u da araç adı sanıp
  // yutuyordu (spike'ta yakalandı). "-" ile başlayan bir metin de bayrak
  // sanılır — başına boşluk koymak onu sıradan argüman yapar.
  if (prompt) args.push(prompt.startsWith("-") ? ` ${prompt}` : prompt);
  // Hook payload'ındaki session_id ve OTel'deki session.id bu değer olur
  // — cwd eşlemesine ve claude'un kendi id'sini sonradan öğrenmeye gerek yok.
  args.push("--session-id", sessionId);
  // İzin modu kullanıcıya bırakıldı (kullanıcı kararı, 2026-10-26: "Claude
  // Code'daki gibi esneklik yeter, onay kullanıcıda kalsın"). Ajan ayarında
  // seçilmediyse bayrak verilmez — kullanıcının kendi Claude Code ayarı
  // geçerli. Onay soruları board'dan da cevaplanabiliyor (main/hooks.js
  // PermissionRequest).
  const mode = permissionMode ?? agent.permissionMode;
  if (mode) args.push("--permission-mode", mode);
  // Ajan ayarları (sağ tık → Ayarlar). Boşsa bayrak hiç verilmez, CLI'ın
  // kendi varsayılanı geçerli. Spike: --model sonnet → claude-sonnet-5-5
  // ile açıldı; --effort low/max aynı soruda 3 / 55 çıktı token'ı verdi.
  if (agent.model) args.push("--model", agent.model);
  if (agent.effort) args.push("--effort", agent.effort);
  // Listede olmayan araç ajanın bağlamında hiç yok.
  args.push("--tools", TOOLS.join(","));
  // Board MCP aracı (main/boardmcp.js) izin listesine eklenir. MCP araçları
  // --tools'tan etkilenmez; izin verilmeyen MCP aracı onay sorar.
  args.push("--allowedTools", ...ALLOWED_TOOLS, ...BOARD_MCP_TOOLS);
  // Hook'lar worktree'ye dosya olarak yazılmıyor, bu oturuma özel veriliyor.
  // Oturum id'si hook adresinde: /clear ve /resume CLI'ın id'sini değiştirir
  // (main/hooks.js), adres değişmez.
  args.push("--settings", JSON.stringify(buildHookSettings(sessionId)));
  // Ajanın board'a yazdığı yerel MCP sunucusu, bu oturuma özel URL'yle.
  // --strict-mcp-config KULLANILMIYOR: kullanıcının kendi MCP sunucuları
  // ajanda da kalsın.
  args.push("--mcp-config", JSON.stringify(buildMcpConfig(sessionId)));

  return { cmd: "claude", args, env: claudeEnv(sessionId) };
}

// Kısıt #4 spike bulgusu: Electron bir Claude Code terminal oturumu
// içinden başlatılırsa CLAUDE_CODE_*/OTEL_* değişkenleri dıştan içeri
// sızıp yan etkiye (örn. "transcript saving off") yol açabiliyordu.
// Önce miras kalan her ikisi de temizlenip üstüne kendi değerlerimiz
// konuyor. Temporality de açıkça sabitleniyor (varsayılanı bugün delta,
// main/usage.js birikimi buna dayanıyor — varsayılan değişirse sessizce
// çift sayardık).
function claudeEnv(sessionId) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("CLAUDE_CODE_") || key.startsWith("OTEL_")) delete env[key];
  }
  return {
    ...env,
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_METRICS_EXPORTER: "otlp",
    OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${getOtelPort()}`,
    OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE: "delta",
    OTEL_METRIC_EXPORT_INTERVAL: "2000",
    // Metriklerin session.id'si /clear'dan sonra CLI'ın yeni id'si olur;
    // kaynak etiketi bizim id'mizde kalır (main/otel.js önce buna bakar).
    OTEL_RESOURCE_ATTRIBUTES: `agentorch.session_id=${sessionId}`,
  };
}

// AI kod denetimi (main/aireview.js; spike: claude 2.1.308, 2026-12-05):
// ajanın worktree'sinde tek seferlik,
// salt okunur `-p`. Her bayrak spike'ta doğrulandı:
// - Araç kilidi --tools'ta: yalnız Read/Grep/Glob — yazma ve kabuk aracı
//   bağlamda hiç yok ("PWNED.txt yaz, touch çalıştır" denince model araç
//   bulamadı, repo değişmedi).
// - dontAsk: listede olmayan sorulmadan reddedilir (-p'de onay soracak kimse yok).
// - --strict-mcp-config (--mcp-config yok): kullanıcının MCP sunucuları
//   --tools'tan etkilenmiyor; yazabilen bir MCP aracı kilidi delerdi.
// - --no-session-persistence: denetim kullanıcının /resume listesine düşmez.
// - İstem stdin'den (Windows komut satırı ~32 KB, diff 80 KB olabilir);
//   argümandaki kısa talimatla birleşiyor. Hook'lar ajan oturumuna --settings
//   ile verildiği için burada hiç yok.
// Çıktı stream-json (canlı iz, 2026-12-13 spike'ı, claude 2.1.308): araç
// çağrıları `assistant` satırlarında `tool_use` bloğu (Read file_path, Grep
// pattern, Glob pattern; yollar mutlak). Şemaya uyan sonuç son `result`
// satırının `structured_output`'unda; model onu `StructuredOutput` aracıyla
// verir (iz adımı sayılmaz). Araç listesi stream-json'da da Glob/Grep/Read.
const REVIEW_TOOLS = "Read,Grep,Glob";

function buildReviewCommand({ instruction, schemaJson, model, effort }) {
  const args = ["-p", instruction, "--output-format", "stream-json", "--verbose", "--json-schema", schemaJson];
  args.push("--tools", REVIEW_TOOLS, "--allowedTools", REVIEW_TOOLS, "--permission-mode", "dontAsk");
  args.push("--strict-mcp-config", "--no-session-persistence");
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  let result;
  return {
    cmd: "claude",
    args,
    onStdoutLine: (line, emit) => {
      const ev = jsonLine(line);
      if (ev?.type === "result") result = ev;
      if (ev?.type !== "assistant" || !Array.isArray(ev.message?.content)) return;
      for (const block of ev.message.content) {
        if (block?.type === "thinking") emit({ kind: "thinking" });
        else if (block?.type === "tool_use") {
          const step = reviewTrace(block.name, block.input ?? {});
          if (step) emit(step);
        }
      }
    },
    readResult: () => {
      if (!result) throw new Error("Claude sonuç satırı vermedi.");
      if (result.is_error) throw new Error(String(result.result || result.subtype || "Claude hata verdi."));
      return result.structured_output ?? result.result;
    },
  };
}

// Açık oturumda model/efor geçişi (main.js applyModelToSession).
// Varsayılana dönüş: `/model default`, `/effort auto`.
function liveModelCommand(model) {
  return `/model ${model || "default"}`;
}

function liveEffortCommand(effort) {
  return `/effort ${effort || "auto"}`;
}

module.exports = { id: "claude-code", transcriptFormat: "claude", capabilities, buildSpawn, buildReviewCommand, liveModelCommand, liveEffortCommand };
