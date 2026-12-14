const crypto = require("crypto");
const { getDb } = require("./db");

function rowToTask(row) {
  return {
    id: row.id,
    title: row.title,
    agentId: row.agent_id,
    column: row.column,
    elapsed: row.elapsed,
    tokens: row.tokens,
    // Kısıt #6: satırda NULL ise undefined kalır, UI "fiyatsız" der.
    costUsd: row.cost_usd === null ? undefined : row.cost_usd,
    lastStep: row.last_step,
    files: JSON.parse(row.files),
    feedback: row.feedback ?? undefined,
    description: row.description ?? undefined,
    acceptance: row.acceptance ?? undefined,
    report: row.report ? JSON.parse(row.report) : undefined,
    planFirst: row.plan_first === 1,
    mergeCommit: row.merge_commit ?? undefined,
    autoMerged: row.auto_merged === 1,
    aiReview: row.ai_review === 1,
  };
}

function listTasks() {
  return getDb().prepare("SELECT * FROM tasks ORDER BY column, order_index ASC").all().map(rowToTask);
}

function getTask(id) {
  const row = getDb().prepare("SELECT * FROM tasks WHERE id = ?").get(id);
  return row ? rowToTask(row) : undefined;
}

function nextOrderIndex(column) {
  const row = getDb().prepare("SELECT MAX(order_index) as m FROM tasks WHERE column = ?").get(column);
  return (row.m ?? -1) + 1;
}

// id verilirse (seed için) onu kullanır — tek yaratım yolu bu fonksiyon.
// description/acceptance: 2026-12-08'e kadar yalnız Liderin alt görevlerinde
// dolardı (eski kayıtlarda duruyor, main/orchestrator.js buildPrompt okur);
// ⌘K ile açılan task'ta boş.
// planFirst: ⌘K'daki "Önce plan" — oturum plan modunda açılır.
// aiReview: ⌘K'daki "Bitince denetle" — iş bitince AI denetimi (main/aireview.js).
function createTask({ id, title, agentId, column = "queued", description, acceptance, planFirst = false, aiReview = false }) {
  const taskId = id ?? `t-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const orderIndex = nextOrderIndex(column);
  getDb()
    .prepare(
      `INSERT INTO tasks (id, title, agent_id, column, order_index, description, acceptance, plan_first, ai_review, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(taskId, title, agentId, column, orderIndex, description ?? null, acceptance ?? null, planFirst ? 1 : 0, aiReview ? 1 : 0, now, now);
  return getTask(taskId);
}

// Onayla → merge commit'i (birleştirilecek bir şey yoksa null). Geri al
// (revertTask) bu commit'i geri çevirir.
function setTaskMerge(taskId, { mergeCommit, autoMerged }) {
  getDb()
    .prepare("UPDATE tasks SET merge_commit = ?, auto_merged = ?, updated_at = ? WHERE id = ?")
    .run(mergeCommit ?? null, autoMerged ? 1 : 0, new Date().toISOString(), taskId);
  return getTask(taskId);
}

// Ajanın gorevi_tamamla ile verdiği kapanış raporu. Kısıt #6: bu bir ÖLÇÜM
// değil ajanın beyanı — UI bunu "ajanın raporu" olarak etiketler, kanıt
// alanı da ajanın yapıştırdığı gerçek komut çıktısıdır.
function setTaskReport(taskId, report) {
  getDb().prepare("UPDATE tasks SET report = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(report), new Date().toISOString(), taskId);
  return getTask(taskId);
}

// Sürükle-bırak: task hedef kolonun sonuna eklenir. Kolon içi ince sıralama
// (belirli iki task arasına bırakma) şimdilik kapsam dışı — mevcut UI zaten
// sadece kolonlar arası taşımayı destekliyor.
//
// Ajan başına sıralı kuyruk: aynı agent'ın aynı anda birden fazla "working"
// task'ı olamaz — geçiş reddedilir (UI da bunu önden griler, bkz.
// TaskEditModal `agentBusy`, ama backend tek gerçek kaynak olarak burada da
// zorluyor).
function moveTask(taskId, column) {
  if (column === "working") {
    const task = getTask(taskId);
    if (task) {
      const busy = getDb()
        .prepare("SELECT id FROM tasks WHERE agent_id = ? AND column = 'working' AND id != ?")
        .get(task.agentId, taskId);
      if (busy) throw new Error(`agent ${task.agentId} zaten "working" bir task'a sahip (${busy.id})`);
    }
  }
  const orderIndex = nextOrderIndex(column);
  getDb()
    .prepare("UPDATE tasks SET column = ?, order_index = ?, updated_at = ? WHERE id = ?")
    .run(column, orderIndex, new Date().toISOString(), taskId);
  return getTask(taskId);
}

function assignTask(taskId, agentId) {
  getDb().prepare("UPDATE tasks SET agent_id = ?, updated_at = ? WHERE id = ?").run(agentId, new Date().toISOString(), taskId);
  return getTask(taskId);
}

// "review" kolonunda orijinal başlığa dokunmadan bırakılan not — düzenleme
// kuralı: title hiçbir zaman bu
// yoldan değişmez, sadece bu ayrı alan güncellenir.
function setTaskFeedback(taskId, feedback) {
  getDb().prepare("UPDATE tasks SET feedback = ?, updated_at = ? WHERE id = ?").run(feedback, new Date().toISOString(), taskId);
  return getTask(taskId);
}

// Hook/OTel dinleyicisi tarafından çağrılır — task
// ilerlemesini gerçek veriyle günceller. Şimdiden burada çünkü şema/CRUD
// katmanı tek yerde toplu kalsın.
function updateTaskProgress(taskId, { elapsed, tokens, costUsd, lastStep, files } = {}) {
  const current = getTask(taskId);
  if (!current) return undefined;
  getDb()
    .prepare(
      `UPDATE tasks SET elapsed = ?, tokens = ?, cost_usd = ?, last_step = ?, files = ?, updated_at = ? WHERE id = ?`
    )
    .run(
      elapsed ?? current.elapsed,
      tokens ?? current.tokens,
      costUsd === undefined ? (current.costUsd ?? null) : costUsd,
      lastStep ?? current.lastStep,
      files ? JSON.stringify(files) : JSON.stringify(current.files),
      new Date().toISOString(),
      taskId
    );
  return getTask(taskId);
}

// sessions.task_id'de FK/cascade yok (main/db.js) — silmeden önce elle
// null'lanır ki findLatestSessionByTask gibi sorgular artık var olmayan bir
// task'a bakan yetim bir satırla karşılaşmasın.
function deleteTask(taskId) {
  getDb().prepare("UPDATE sessions SET task_id = NULL WHERE task_id = ?").run(taskId);
  getDb().prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
}

module.exports = {
  listTasks,
  getTask,
  createTask,
  setTaskReport,
  moveTask,
  assignTask,
  setTaskFeedback,
  updateTaskProgress,
  deleteTask,
  setTaskMerge,
};
