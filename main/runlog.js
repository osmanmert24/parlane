const fs = require("fs");
const path = require("path");

// Her run (bir PTY oturumu, sessionId = runId) kendi worktree'sinin yanına
// append-only bir JSONL yazar — SQLite'ın aksine üzerine yazılmaz, sadece
// eklenir. diff/review ile aynı worktree'nin yanında durup o run'ın
// tam olay geçmişini (session_start → stop_hook'lar → usage_update'ler →
// session_end) taşır. Generic shell fallback'ta (worktreePath yok) yazacak
// anlamlı bir proje dizini olmadığı için hiç loglanmaz.
//
// Ürün bu dosyaları okumuyor, tanılama izi. 2026-12-11 ölçümü: oturum başına
// 1–15 MB, %93'ü PostToolUse'taki araç çıktısı (okunan dosyanın tamamı) —
// silinmeden birikiyordu (bir worktree'de 34 oturum, 53 MB) ve her hook'ta
// main'de senkron yazılıyordu. Artık uzun metinler kırpılır (tam hali CLI'ın
// kendi transcript'inde) ve worktree başına son KEEP_RUNS oturum tutulur.
const MAX_STRING = 1000;
const KEEP_RUNS = 20;

function runLogPath(worktreePath, runId) {
  return path.join(worktreePath, ".agents", "runs", `${runId}.jsonl`);
}

function compact(value, depth = 0) {
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…(+${value.length - MAX_STRING})` : value;
  if (!value || typeof value !== "object" || depth > 8) return value;
  if (Array.isArray(value)) return value.map((v) => compact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = compact(v, depth + 1);
  return out;
}

function appendRunEvent(worktreePath, runId, event) {
  if (!worktreePath) return;
  const filePath = runLogPath(worktreePath, runId);
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, JSON.stringify({ ts: new Date().toISOString(), ...compact(event) }) + "\n");
  } catch {
    // Run log tanılama amaçlı — diske yazılamıyorsa akışı bloklamaya değmez.
  }
}

// Yeni oturum açılırken çağrılır: en yeni KEEP_RUNS dosya kalır.
function pruneRunLogs(worktreePath) {
  if (!worktreePath) return;
  const dir = path.join(worktreePath, ".agents", "runs");
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => ({ file: path.join(dir, f), at: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at);
    for (const { file } of files.slice(KEEP_RUNS)) fs.rmSync(file, { force: true });
  } catch {
    // klasör yok ya da okunamadı: temizlenecek bir şey yok
  }
}

module.exports = { appendRunEvent, runLogPath, pruneRunLogs };
