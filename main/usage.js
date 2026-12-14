const { getDb } = require("./db");

// OTel metrikleri DELTA geliyor (aggregationTemporality=1, gerçek CLI ile
// doğrulandı) — her export bir önceki export'tan bu yana artışı taşıyor,
// kümülatif toplamı biz burada tutuyoruz.
function accumulateUsage(sessionId, { inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheCreationTokens = 0, costUsd = 0 }) {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM usage WHERE session_id = ?").get(sessionId);
  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      `UPDATE usage SET input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_creation_tokens = ?, cost_usd = ?, updated_at = ?
       WHERE session_id = ?`
    ).run(
      existing.input_tokens + inputTokens,
      existing.output_tokens + outputTokens,
      existing.cache_read_tokens + cacheReadTokens,
      existing.cache_creation_tokens + cacheCreationTokens,
      existing.cost_usd + costUsd,
      now,
      sessionId
    );
  } else {
    db.prepare(
      `INSERT INTO usage (session_id, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, updated_at)
       VALUES (?,?,?,?,?,?,?)`
    ).run(sessionId, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, costUsd, now);
  }
  return getUsage(sessionId);
}

// Codex/Gemini (main/narration.js takeTranscriptStats): CLI'ın dosyasından
// okunan değer oturumun TOPLAMI — üzerine yazılır, biriktirilmez. Maliyet
// ($) bu motorlarda yok, 0 kalır; görevde de yazılmaz (main.js).
function setUsageTotals(sessionId, { inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheCreationTokens = 0 }) {
  getDb()
    .prepare(
      `INSERT INTO usage (session_id, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, updated_at)
       VALUES (?,?,?,?,?,0,?)
       ON CONFLICT(session_id) DO UPDATE SET input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens,
         cache_read_tokens = excluded.cache_read_tokens, cache_creation_tokens = excluded.cache_creation_tokens, updated_at = excluded.updated_at`
    )
    .run(sessionId, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, new Date().toISOString());
  return getUsage(sessionId);
}

function getUsage(sessionId) {
  return getDb().prepare("SELECT * FROM usage WHERE session_id = ?").get(sessionId);
}

module.exports = { accumulateUsage, setUsageTotals, getUsage };
