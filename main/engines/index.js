// Motor adaptörleri. Her adaptör:
// - id: ajanın `cli` değeri (types.ts CliEngine)
// - transcriptFormat: main/narration.js'in hangi okuyucuyu kullanacağı
// - capabilities: board onayı, plan onayı, canlı model geçişi, $ maliyet
// - buildSpawn(ctx) → { cmd, args, env } (ctx: sessionId, agent, worktree,
//   prompt, permissionMode)
// - normalizeHook(payload, sessionId) → { payload, reply? } | null (Claude'da
//   yok: native http hook'u zaten bizim biçimimizde gelir)
// - cleanup(sessionId), listModels() (isteğe bağlı)
// - liveModelCommand(model), liveEffortCommand(effort): açık oturuma yazılacak
//   komut ya da null (liveModelSwitch olan motorlarda; main.js)
// - buildReviewCommand(ctx) → { cmd, args, onStdoutLine?(line, emit),
//   readResult(run), cleanup?(run) }: AI kod denetiminin salt okunur tek
//   seferlik çağrısı (main/aireview.js; istem stdin'den, bayraklar Faz 0
//   spike'ıyla doğrulandı). onStdoutLine varsa stdout satır satır ona gider,
//   araç adımları emit({ kind, target }) ile canlı ize, sonucu adaptör saklar.
//
// Motordan bağımsız kalanlar: worktree, git İncele/Onayla, board MCP, SQLite.
const ENGINES = {
  "claude-code": require("./claude"),
  codex: require("./codex"),
  gemini: require("./gemini"),
};

function engineFor(cli) {
  return ENGINES[cli];
}

module.exports = { engineFor };
