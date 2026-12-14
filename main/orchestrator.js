const { getTask } = require("./tasks");
const { getAgent } = require("./agents");

// Task board → agent yürütme köprüsü.
//
// types.ts'teki `mode: "task"` alanı burada gerçek bir iş yapıyor. Bundan önce task board tamamen
// SQLite CRUD'du: bir task "working"e taşınsa bile hiçbir süreç başlamıyor,
// agent'a hiçbir talimat gitmiyordu — kullanıcı her görevi canlı terminale
// elle yazmak zorundaydı.
//
// Kısıt #1: burada PTY çıktısı okunmuyor. Görevin bittiğini yine Stop hook
// (main/hooks.js), maliyeti yine OTel (main/otel.js) söylüyor.
//
// 2026-10-26: print modu (-p) bırakıldı. -p'de terminalde hiçbir şey
// görünmüyor, süreç saniyeler içinde kapanıp pano kayboluyordu ve kimse araya
// giremiyordu. Artık task metni interaktif oturumun ilk mesajı — ajan hemen
// başlar, terminal canlı kalır.

// Agent'a gidecek talimat metni. Sadece gerçek alanlardan kuruluyor:
// task.title (orijinal görev) + varsa açıklama ve kabul kriteri (2026-12-08'e
// kadar Liderin alt görevlerinde dolardı; eski kayıtlarda duruyor) + varsa
// task.feedback ("review"da bırakılan not, "Değişiklik iste" sonrası yeniden
// koşarken taşınmalı). Uydurma bağlam, şablon nezaket cümlesi veya sahte
// bilgi eklenmiyor (Kısıt #6, #7).
function buildPrompt(task) {
  const parts = [task.title];
  if (task.description) parts.push(task.description);
  if (task.acceptance) parts.push(`Kabul kriteri: ${task.acceptance}`);
  if (task.feedback) parts.push(`Önceki denemeye bırakılan geri bildirim:\n${task.feedback}`);
  return parts.join("\n\n");
}

// Bir task'ı otomatik başlatır. Başlatabildiyse sessionId, başlatamadıysa
// undefined döner — çağıran (main.js) buna göre renderer'a haber verir.
//
// Agent'ın zaten açık bir oturumu varsa önce o kapatılıyor: bir oturum = bir
// task. Eski davranış (sessizce atlamak) task'ı "working"de sonsuza dek
// bekletiyordu — kullanıcı hiçbir şeyin olmadığını görüyordu (dünkü testte
// bulundu). "working"e taşıma kullanıcının açık isteği, terminalde eski
// oturum "kapandı" satırıyla görünür kalıyor.
//
// Sessizce atlanma sebepleri bilinçli: hiçbiri bir hata değil, hepsi
// "otomatik koşturmanın ön koşulu yok" durumu. Kullanıcı her zaman agent
// sekmesindeki "Canlı" düğmesiyle elle interaktif oturum açabilir.
async function runTask(sessionManager, taskId) {
  const task = getTask(taskId);
  if (!task) return undefined;

  const agent = getAgent(task.agentId);
  if (!agent) return undefined;

  // Görev ajanın KENDİ workspace'inde koşar, o an aktif olanda değil
  // (2026-10-26 hatası: A'da verilen iş, kullanıcı B'ye geçtiyse B'de başlıyordu).
  if (!agent.workspacePath) return undefined;

  const existing = sessionManager.findSessionByAgent(agent.id);
  if (existing) await sessionManager.killSession(existing.id);

  return sessionManager.startSession({
    agentId: agent.id,
    mode: "task",
    taskId: task.id,
    prompt: buildPrompt(task),
    // "Önce plan": ajan sadece okur ve plan yazar, onaydan sonra uygular.
    permissionMode: task.planFirst ? "plan" : undefined,
  });
}

module.exports = { runTask, buildPrompt };
