const Database = require("better-sqlite3");

// Kısıt #8: kalıcı veri SQLite'ta, geçici state React'te. Bu modül tek
// bağlantıyı tutar, initDb() bir kez app.whenReady()'de çağrılır.
let db = null;

function initDb(dbPath) {
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      cli TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle'
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      agent_id TEXT NOT NULL REFERENCES agents(id),
      column TEXT NOT NULL DEFAULT 'queued',
      order_index INTEGER NOT NULL,
      elapsed TEXT NOT NULL DEFAULT '—',
      tokens TEXT NOT NULL DEFAULT '—',
      cost_usd REAL,
      last_step TEXT NOT NULL DEFAULT '',
      files TEXT NOT NULL DEFAULT '[]',
      feedback TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      task_id TEXT,
      role_id TEXT,
      workspace_path TEXT,
      worktree_path TEXT,
      pid INTEGER,
      status TEXT NOT NULL DEFAULT 'running',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      exit_code INTEGER,
      signal TEXT,
      -- claude CLI'ın kendi iç session id'si (hook payload'ındaki session_id
      -- ile OTel metriklerindeki session.id attribute'u aynı değer — gerçek
      -- claude CLI ile doğrulandı). İlk Stop hook geldiğinde dolduruluyor.
      claude_session_id TEXT
    );

    -- OTel'den gelen kümülatif kullanım. Kısıt #6: satır yoksa UI "fiyatsız"
    -- der, sahte 0 yazılmaz — bu yüzden costUsd NULL olabilir bir Task
    -- alanında, burada NOT NULL DEFAULT 0 çünkü satır sadece gerçek bir
    -- metrik geldiğinde INSERT ediliyor (bkz. main/usage.js).
    CREATE TABLE IF NOT EXISTS usage (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id),
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_agent ON tasks(agent_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_agent ON sessions(agent_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_task ON sessions(task_id);

    -- Genel tercihler (Ayarlar paneli). Kısıt #8: localStorage değil, SQLite
    -- — bu yüzden kalıcı olmaları gereken küçük UI tercihleri (varsayılan
    -- sidebar durumu, başlangıç sekmesi vb.) burada key-value tutuluyor.
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- Bildirim merkezi (main/notifications.js). agent_id/task_id FK değil:
    -- ajan ya da görev silinse de geçmiş bildirim kalır. workspace_path
    -- yaratılırken ajandan kopyalanır — zil tüm projeleri gösterir.
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT,
      agent_id TEXT,
      task_id TEXT,
      workspace_path TEXT,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
  `);

  migrateAddColumnIfMissing("sessions", "claude_session_id", "TEXT");
  // Worktree'ler 2026-10-26'dan beri agent başına (önceden rol başına) —
  // dal adı oturumda saklanıyor. Eski satırların dalı aşağıda role_id'den
  // dolduruluyor.
  migrateAddColumnIfMissing("sessions", "branch", "TEXT");
  // description/acceptance/parent_task_id: 2026-12-08'e kadar Liderin alt
  // görevleri (parent_task_id artık okunmuyor). report: ajanın gorevi_tamamla
  // ile verdiği kapanış raporu (JSON, bkz. types.ts TaskReport).
  migrateAddColumnIfMissing("tasks", "description", "TEXT");
  migrateAddColumnIfMissing("tasks", "acceptance", "TEXT");
  migrateAddColumnIfMissing("tasks", "parent_task_id", "TEXT");
  migrateAddColumnIfMissing("tasks", "report", "TEXT");
  // Ajan tek bir workspace'e ait (kullanıcı kararı, 2026-10-26 — 09-09'daki
  // "agent'lar ortak" kararı iki proje açıkken ajanları birbirine karıştırdı).
  // Task'ın workspace'i ajanından türer, tasks'ta ayrı sütun yok. model/effort:
  // claude --model / --effort; NULL ise CLI varsayılanı.
  migrateAddColumnIfMissing("agents", "workspace_path", "TEXT");
  migrateAddColumnIfMissing("agents", "model", "TEXT");
  migrateAddColumnIfMissing("agents", "effort", "TEXT");
  // claude --permission-mode; NULL = kullanıcının kendi Claude Code ayarı.
  migrateAddColumnIfMissing("agents", "permission_mode", "TEXT");
  // "Önce plan": görevin oturumu plan modunda açılır, ajan planı onaylatır.
  migrateAddColumnIfMissing("tasks", "plan_first", "INTEGER NOT NULL DEFAULT 0");
  // Onayla → ana repoya atılan merge commit'i; auto_merged: kullanıcı değil
  // "otomatik birleştir" ayarı birleştirdi (board'da "Geri al" gösterilir).
  migrateAddColumnIfMissing("tasks", "merge_commit", "TEXT");
  migrateAddColumnIfMissing("tasks", "auto_merged", "INTEGER NOT NULL DEFAULT 0");
  // ⌘K "Bitince denetle": ajan bitirince AI denetimi (main/aireview.js).
  migrateAddColumnIfMissing("tasks", "ai_review", "INTEGER NOT NULL DEFAULT 0");
  migrateRemovedRoles();

  return db;
}

// CREATE TABLE IF NOT EXISTS zaten var olan bir tabloyu değiştirmez — yeni
// alan eklendiğinde eski (dev) veritabanları için tek seferlik, idempotent
// bir ALTER TABLE gerekiyor.
function migrateAddColumnIfMissing(table, column, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (cols.some((c) => c.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

// Roller ve Lider 2026-12-08'de tamamen kalktı (kullanıcı kararı). Sütunlar
// silinmiyor (agents.role NOT NULL; bir önceki uygulamaya geri dönülürse
// ajanlar açılabilsin), artık okunmuyor. İdempotent, her açılışta:
// - 2026-10-26 öncesi oturumların dalı role_id'den (o zamanki kural
//   `agent/<role_id>`) — main/review.js artık yalnız branch'e bakıyor.
// - Rollü ajanlar eski sürümün rolsüz kaydına: geri dönülse de rol yok.
// - Liderin "hedef kapandı" bildirimleri sıradan görev bildirimi olur.
function migrateRemovedRoles() {
  db.exec(`
    UPDATE sessions SET branch = 'agent/' || role_id WHERE branch IS NULL AND role_id IS NOT NULL;
    UPDATE agents SET role = 'Genel' WHERE role != 'Genel';
    UPDATE notifications SET kind = 'task_review' WHERE kind = 'goal_review';
  `);
}

function getDb() {
  if (!db) throw new Error("db not initialized — initDb() önce çağrılmalı");
  return db;
}

module.exports = { initDb, getDb };
