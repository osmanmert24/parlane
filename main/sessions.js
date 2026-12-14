const { getDb } = require("./db");

// Bir oturumun kalıcı kaydı. Hook ve OTel verisi buna `id` üzerinden bağlanıyor:
// claude spawn'da `--session-id <id>` ile başlatıldığı için CLI'ın hook
// payload'ındaki session_id ve OTel'deki session.id doğrudan bu değer
// (2026-10-26'ya kadar cwd → worktree eşlemesiyle tahmin ediliyordu).
// `branch`: worktree'nin dalı — merge/reddetme bunu kullanıyor, isimden
// yeniden üretilmiyor.
function recordSessionStart({ id, agentId, taskId, workspacePath, worktreePath, branch, pid }) {
  getDb()
    .prepare(
      `INSERT INTO sessions (id, agent_id, task_id, workspace_path, worktree_path, branch, pid, status, started_at)
       VALUES (?,?,?,?,?,?,?, 'running', ?)`
    )
    .run(
      id,
      agentId,
      taskId ?? null,
      workspacePath ?? null,
      worktreePath ?? null,
      branch ?? null,
      pid ?? null,
      new Date().toISOString()
    );
}

function getSession(id) {
  return getDb().prepare(`SELECT * FROM sessions WHERE id = ?`).get(id);
}

function endSession(id, { exitCode, signal } = {}) {
  getDb()
    .prepare(`UPDATE sessions SET status = 'exited', ended_at = ?, exit_code = ?, signal = ? WHERE id = ?`)
    .run(new Date().toISOString(), exitCode ?? null, signal ?? null, id);
}

// Review/diff: bir task'ın değişikliklerinin nerede olduğunu bulmak için
// (worktree_path) — task'a bağlı en son session'ı döner, running/exited farketmez.
function findLatestSessionByTask(taskId) {
  return getDb().prepare(`SELECT * FROM sessions WHERE task_id = ? ORDER BY started_at DESC LIMIT 1`).get(taskId);
}

// Ajan başına inceleme/onay (Takip paneli): ajanın en son worktree'si —
// belirli bir task'a değil, ajanın kendisine bağlı.
function findLatestSessionByAgent(agentId) {
  return getDb()
    .prepare(`SELECT * FROM sessions WHERE agent_id = ? AND worktree_path IS NOT NULL ORDER BY started_at DESC LIMIT 1`)
    .get(agentId);
}

// Açılışta çağrılır. Bir önceki çalıştırmadan kalan "running" satırlarını
// kapatır: uygulama zorla öldürüldüğünde (kill -9, çökme) proc.onExit hiç
// ateşlenmiyor, dolayısıyla endSession çağrılmıyor ve satır sonsuza dek
// "running" kalıyordu. session-manager.js'teki cleanupOrphans() yetim
// SÜREÇLERİ temizliyor ama veritabanı satırlarına dokunmuyordu — dogfooding'de
// yakalandı: workspace durum ışığı, o workspace'te hiçbir şey koşmadığı hâlde
// kalıcı olarak "çalışıyor" (sarı) yanıyordu.
//
// Yeni bir process başlarken hiçbir PTY oturumu devralınmıyor (hepsi main
// process'in çocuğuydu, o ölünce onlar da öldü), bu yüzden "hepsini kapat"
// güvenli ve doğru.
function markStaleSessionsExited() {
  const info = getDb()
    .prepare(`UPDATE sessions SET status = 'exited', ended_at = ? WHERE status = 'running'`)
    .run(new Date().toISOString());
  return info.changes;
}

// Workspace başına durum ışığı (kullanıcı isteği: birden fazla proje açıkken
// menü kapalıyken bile ne durumda olduklarını görmek). Tamamen GERÇEK veriden
// türüyor, hiçbir şey uydurulmuyor (Kısıt #6):
//   - runningCount : o workspace'te şu an koşan PTY oturumu sayısı
//   - reviewCount  : o workspace'in ajanlarına ait, "review" kolonunda
//                    bekleyen task sayısı ("işi bitti, onay bekliyor")
// 2026-10-26'dan beri ajan bir workspace'e ait (agents.workspace_path), task
// sayısı doğrudan oradan; eskiden ajan ortak olduğu için oturum üzerinden
// dolaylı kuruluyordu.
function workspaceStatuses() {
  const running = getDb()
    .prepare(`SELECT workspace_path AS path, COUNT(*) AS n FROM sessions
              WHERE status = 'running' AND workspace_path IS NOT NULL GROUP BY workspace_path`)
    .all();

  const review = getDb()
    .prepare(`SELECT a.workspace_path AS path, COUNT(*) AS n
              FROM tasks t JOIN agents a ON a.id = t.agent_id
              WHERE a.workspace_path IS NOT NULL AND t.column = 'review' GROUP BY a.workspace_path`)
    .all();

  const byPath = new Map();
  for (const r of running) byPath.set(r.path, { path: r.path, runningCount: r.n, reviewCount: 0 });
  for (const r of review) {
    const entry = byPath.get(r.path) ?? { path: r.path, runningCount: 0, reviewCount: 0 };
    entry.reviewCount = r.n;
    byPath.set(r.path, entry);
  }
  return Array.from(byPath.values());
}

module.exports = {
  recordSessionStart,
  workspaceStatuses,
  markStaleSessionsExited,
  endSession,
  getSession,
  findLatestSessionByTask,
  findLatestSessionByAgent,
};
