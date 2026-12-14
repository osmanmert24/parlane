const crypto = require("crypto");
const { getDb } = require("./db");

// claude v2.1.308 `--help` ve spike ile doğrulandı (2026-10-26): --model bir
// alias ya da tam model adı alır, --effort bu beş değerden birini (geçersizi
// uyarıyla yok sayıyor — sessizce varsayılana düşmesin diye burada reddediyoruz).
const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];
// --permission-mode seçenekleri (v2.1.308 --help). Kullanıcıya sunulanlar
// Claude Code'un shift+tab ile gezilen modları; "plan" ajan ayarı değil, görev
// başına ("Önce plan"). bypassPermissions/dontAsk bilerek sunulmuyor.
const PERMISSION_MODES = ["manual", "acceptEdits", "auto"];
// Roller 2026-12-08'de tamamen kalktı (kullanıcı kararı); agents.role artık
// okunmuyor. Sütun NOT NULL ve eski sürüm onunla açıyor: kullanıcı bir
// önceki uygulamaya geri dönerse ajanlar açılabilsin diye silinmedi, hep eski
// sürümün rolsüz kaydı yazılır (main/db.js eskileri de buna çevirir).
const LEGACY_ROLE = "Genel";

function rowToAgent(row) {
  return {
    id: row.id,
    name: row.name,
    cli: row.cli,
    status: row.status,
    workspacePath: row.workspace_path ?? undefined,
    model: row.model ?? undefined,
    effort: row.effort ?? undefined,
    permissionMode: row.permission_mode ?? undefined,
  };
}

function listAgents() {
  return getDb().prepare("SELECT * FROM agents").all().map(rowToAgent);
}

function listAgentsInWorkspace(workspacePath) {
  return getDb().prepare("SELECT * FROM agents WHERE workspace_path = ?").all(workspacePath).map(rowToAgent);
}

function getAgent(id) {
  const row = getDb().prepare("SELECT * FROM agents WHERE id = ?").get(id);
  return row ? rowToAgent(row) : undefined;
}

// Ad zorunlu ve aynı workspace'te benzersiz (büyük/küçük harf duyarsız) —
// Takip kartları ve bildirimler ajanı adıyla gösteriyor; iki "Mert" hangisinin
// hangisi olduğunu belirsizleştirir.
function validateName(name, workspacePath, exceptId) {
  const trimmed = (name ?? "").trim();
  if (!trimmed) throw new Error("Ajan adı boş olamaz.");
  const clash = listAgentsInWorkspace(workspacePath).find(
    (a) => a.id !== exceptId && a.name.trim().toLocaleLowerCase("tr") === trimmed.toLocaleLowerCase("tr")
  );
  if (clash) throw new Error(`Bu projede "${clash.name}" adında bir ajan zaten var.`);
  return trimmed;
}

function normalizeModel(model) {
  const trimmed = (model ?? "").trim();
  return trimmed || null;
}

function normalizeEffort(effort) {
  if (!effort) return null;
  if (!EFFORT_LEVELS.includes(effort)) throw new Error(`Geçersiz efor: ${effort}`);
  return effort;
}

function normalizePermissionMode(mode) {
  if (!mode) return null;
  if (!PERMISSION_MODES.includes(mode)) throw new Error(`Geçersiz izin modu: ${mode}`);
  return mode;
}

// id verilirse onu kullanır, yoksa yeni üretir — tek yaratım yolu bu fonksiyon.
function createAgent({ id, name, cli, status = "idle", workspacePath, model, effort, permissionMode }) {
  if (!workspacePath) throw new Error("Ajan bir projeye ait olmalı — önce bir workspace seç.");
  const agentId = id ?? `a-${crypto.randomUUID().slice(0, 8)}`;
  getDb()
    .prepare("INSERT INTO agents (id, name, role, cli, status, workspace_path, model, effort, permission_mode) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(
      agentId,
      validateName(name, workspacePath),
      LEGACY_ROLE,
      cli,
      status,
      workspacePath,
      normalizeModel(model),
      normalizeEffort(effort),
      normalizePermissionMode(permissionMode)
    );
  return getAgent(agentId);
}

// Sağ tık → Ayarlar. CLI ve workspace değişmez: workspace ajanın
// worktree'sini belirliyor.
// Yeni model/efor/izin modu bir sonraki oturumda geçerli olur.
function updateAgent(id, { name, model, effort, permissionMode }) {
  const agent = getAgent(id);
  if (!agent) throw new Error("Ajan bulunamadı.");
  getDb()
    .prepare("UPDATE agents SET name = ?, model = ?, effort = ?, permission_mode = ? WHERE id = ?")
    .run(validateName(name, agent.workspacePath, id), normalizeModel(model), normalizeEffort(effort), normalizePermissionMode(permissionMode), id);
  return getAgent(id);
}

// 2026-10-26 öncesi ajanların workspace'i yok. Bir workspace aktif olduğunda
// sahipsiz ajanlar ona bağlanır — tek seferlik geçiş; workspace'siz bir ajan
// her projede görünüp aynı karışmayı sürdürürdü.
function claimOrphanAgents(workspacePath) {
  if (!workspacePath) return 0;
  return getDb().prepare("UPDATE agents SET workspace_path = ? WHERE workspace_path IS NULL").run(workspacePath).changes;
}

function updateAgentStatus(id, status) {
  getDb().prepare("UPDATE agents SET status = ? WHERE id = ?").run(status, id);
  return getAgent(id);
}

// Açılışta: canlı durum (main/activity.js) bellekte tutuluyor, önceki
// process'ten kalan "working"/"error" rozetleri artık doğru değil.
function resetAgentStatuses() {
  getDb().prepare("UPDATE agents SET status = 'idle'").run();
}

// tasks.agent_id gerçek bir FK (main/db.js, foreign_keys=ON) — agent'ı
// silmeden önce ona ait task'lar da silinmezse constraint hatasıyla patlar.
// sessions.agent_id'de FK yok (main/db.js), o satırlar dokunulmadan kalır —
// deleteTask'ın session geçmişini koruma yaklaşımıyla aynı (bkz. main/tasks.js).
const deleteAgentTx = (db) =>
  db.transaction((id) => {
    db.prepare("DELETE FROM tasks WHERE agent_id = ?").run(id);
    db.prepare("DELETE FROM agents WHERE id = ?").run(id);
  });

function deleteAgent(id) {
  deleteAgentTx(getDb())(id);
}

module.exports = {
  EFFORT_LEVELS,
  PERMISSION_MODES,
  listAgents,
  listAgentsInWorkspace,
  getAgent,
  createAgent,
  updateAgent,
  claimOrphanAgents,
  updateAgentStatus,
  resetAgentStatuses,
  deleteAgent,
};
