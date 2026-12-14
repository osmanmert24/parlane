const crypto = require("crypto");
const { getDb } = require("./db");
const { getAgent } = require("./agents");

// Bildirim merkezi (2026-10-28). Tek kanal: her kaynak
// (canlı durum, board MCP, otomatik birleştirme) sadece notify() çağırır,
// nereye gittiğini bilmez. Kalıcı (SQLite, Kısıt #8), global — her bildirim
// ajanın projesini taşır, üst bardaki zil tüm projeleri gösterir. Kullanıcı
// kararıyla macOS sistem bildirimi YOK, sadece üst bar.

// "Dikkat" türleri: ajanın canlı durumundan (main/activity.js) gelir, durum
// kalkınca (cevaplandı, ajan devam etti, oturum yeniden açıldı) bildirim de
// kendiliğinden okundu sayılır — çözülmüş bir onay zilde asılı kalmasın.
const ATTENTION_KINDS = ["permission", "question", "plan", "waiting", "api_error"];

// Tabloyu sınırsız büyütmemek için en yeni bu kadarı tutulur.
const KEEP_LAST = 200;

let onChange = () => {};

function setNotificationListener(listener) {
  onChange = listener;
}

function rowToNotification(row) {
  return {
    id: row.id,
    kind: row.kind,
    severity: row.severity,
    title: row.title,
    body: row.body ?? undefined,
    agentId: row.agent_id ?? undefined,
    taskId: row.task_id ?? undefined,
    workspacePath: row.workspace_path ?? undefined,
    read: row.read === 1,
    createdAt: row.created_at,
  };
}

// Aynı ajanın aynı türde (aynı görev için) okunmamış bildirimi varsa yenisi
// açılmaz, o güncellenip en üste çıkar — onay bekleyen bir ajan zili doldurmasın.
function notify({ kind, severity, title, body, agentId, taskId }) {
  const db = getDb();
  const now = new Date().toISOString();
  const workspacePath = agentId ? (getAgent(agentId)?.workspacePath ?? null) : null;
  const existing = db
    .prepare("SELECT id FROM notifications WHERE read = 0 AND kind = ? AND agent_id IS ? AND task_id IS ?")
    .get(kind, agentId ?? null, taskId ?? null);
  if (existing) {
    db.prepare("UPDATE notifications SET severity = ?, title = ?, body = ?, created_at = ? WHERE id = ?").run(severity, title, body ?? null, now, existing.id);
  } else {
    db.prepare(
      "INSERT INTO notifications (id, kind, severity, title, body, agent_id, task_id, workspace_path, read, created_at) VALUES (?,?,?,?,?,?,?,?,0,?)"
    ).run(`n-${crypto.randomUUID().slice(0, 8)}`, kind, severity, title, body ?? null, agentId ?? null, taskId ?? null, workspacePath, now);
    db.prepare("DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT ?)").run(KEEP_LAST);
  }
  onChange();
}

// Ajanın "Dikkat" bildirimlerini okundu sayar (durum kalktı ya da değişti).
function resolveAttention(agentId) {
  const placeholders = ATTENTION_KINDS.map(() => "?").join(",");
  const { changes } = getDb()
    .prepare(`UPDATE notifications SET read = 1 WHERE read = 0 AND agent_id = ? AND kind IN (${placeholders})`)
    .run(agentId, ...ATTENTION_KINDS);
  if (changes) onChange();
}

function listNotifications() {
  return getDb().prepare("SELECT * FROM notifications ORDER BY created_at DESC").all().map(rowToNotification);
}

function markNotificationRead(id) {
  getDb().prepare("UPDATE notifications SET read = 1 WHERE id = ?").run(id);
  onChange();
}

function markAllNotificationsRead() {
  getDb().prepare("UPDATE notifications SET read = 1 WHERE read = 0").run();
  onChange();
}

module.exports = {
  ATTENTION_KINDS,
  setNotificationListener,
  notify,
  resolveAttention,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};
