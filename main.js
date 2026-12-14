const { app, BrowserWindow, ipcMain, shell, session, protocol, net } = require("electron");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

// Veri klasörü (ajanlar, ayarlar, worktree'ler). Ürün AgentOrch → Kovan
// (2026-11-20) → Parlane (2026-12-04) adlarını aldı; o kurulumların verisi
// "AgentOrch" klasöründe — klasör varsa aynen kullanılır (değişirse ajanlar,
// ayarlar ve worktree'ler kaybolmuş görünür), yeni kurulum "Parlane"
// klasörünü açar. Geliştirme sürümü ayrı klasörde kalır ("electrontest",
// 2026-12-11'e kadarki paket adı; Electron'un varsayılanıydı) — kurulu
// sürümle karışmasın, ikisi aynı anda açılabilsin. Paket adı "parlane"
// olunca varsayılan, harf duyarsız diskte kurulu sürümün "Parlane"
// klasörüyle çakışırdı. Aşağıdaki require'lardan ÖNCE olmalı: bazı modüller
// userData yolunu yüklenirken okuyor.
function dataDir() {
  const appData = app.getPath("appData");
  if (!app.isPackaged) return path.join(appData, "electrontest");
  const legacy = path.join(appData, "AgentOrch");
  return fs.existsSync(legacy) ? legacy : path.join(appData, "Parlane");
}
app.setPath("userData", dataDir());
if (app.isPackaged) {
  require("./main/shellPath").loadShellPath();
  // Arayüz `next build` çıktısından (out/) app:// ile yüklenir. file://
  // olmaz: Next'in /_next/... mutlak yolları diskin köküne gider.
  protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

// Uygulama tek kopya. macOS ikinci tıklamada açık
// olanı öne getiriyor; Windows'ta her tıklama yeni süreç açar — yeni süreç
// açılıştaki cleanupOrphans'la ilk pencerenin ÇALIŞAN ajanlarını öldürür,
// aynı veritabanına ve worktree'lere ikinci kez yazardı. Kilit userData'ya
// bağlı (yukarıda ayarlanıyor): geliştirme sürümü ile kurulu sürüm yine aynı
// anda açılabilir. Kilidi alamayan süreç hiçbir modülü yüklemeden çıkar; açık
// olan pencere "second-instance" ile öne gelir.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

// Windows: git'in uzun yol desteği bu sürecin ortamına (ajanlar miras alır).
require("./main/platform").enableGitLongPaths();
// Windows: kurulumun Başlat/masaüstü kısayolları package.json build.appId
// ile işaretleniyor (electron-builder NSIS); süreç aynı kimliği taşımazsa
// görev çubuğunda sabitlenmiş simge ile açık pencere ayrı görünür. İkisi aynı
// kalmalı.
if (app.isPackaged && process.platform === "win32") app.setAppUserModelId("com.parlane.app");

const { SessionManager, cleanupOrphans } = require("./main/session-manager");
const { gitAvailable, selectWorkspace, initGit, reopenWorkspace, readWorkspacePaths, listWorkspaces } = require("./main/workspace");
const { listWorktrees, createWorktree, removeWorktree, worktreesRoot } = require("./main/worktree");
const { worktreesBase } = require("./main/platform");
const { initDb } = require("./main/db");
const { listAgents, getAgent, createAgent, updateAgent, claimOrphanAgents, deleteAgent, updateAgentStatus, resetAgentStatuses } = require("./main/agents");
const { listTasks, createTask, getTask, moveTask, assignTask, setTaskFeedback, updateTaskProgress, deleteTask } = require("./main/tasks");
const { startHookServer, stopHookServer, answerPermission, forgetSession, settlePending } = require("./main/hooks");
const { applyClaudeStatusline, applyCodexRateLimits, applyCodexAppServerLimits, applyGeminiQuota, applyGeminiUsage, listLimits } = require("./main/limits");
const { readAccounts, lastAccounts, readGeminiUsage } = require("./main/accounts");
const { setUsageTotals } = require("./main/usage");
const { takeTranscriptStats } = require("./main/narration");
const { engineFor } = require("./main/engines");
const { startOtelServer, stopOtelServer } = require("./main/otel");
const { getSession, workspaceStatuses, markStaleSessionsExited } = require("./main/sessions");
const { getTaskDiff, approveTask, rejectTask, revertTask, getAgentDiff, getAgentChanges, getAgentsChanges, syncAgentWithBase, approveAgent, revertAgentMerge, discardAgent, checkFailureMessage, conflictMessage, removeAbandonedWorktree } = require("./main/review");
const check = require("./main/check");
const aireview = require("./main/aireview");
const { appendRunEvent } = require("./main/runlog");
const { getAllSettings, setSetting } = require("./main/settings");
const { runTask } = require("./main/orchestrator");
const activity = require("./main/activity");
const { startBoardServer, stopBoardServer } = require("./main/boardmcp");
const preview = require("./main/preview");
const { listDocs, readDoc } = require("./main/docs");
const {
  setNotificationListener,
  notify,
  resolveAttention,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} = require("./main/notifications");

const DEV_URL = "http://localhost:3000";
const pidFilePath = path.join(app.getPath("userData"), "active-sessions.json");
let mainWindow = null;

function broadcast(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload);
  }
}

// Canlı durum değiştiğinde: tam listeyi renderer'a gönder, ajanların
// status alanını (rozet/nokta rengi) durumdan türetip SQLite'a yaz.
function onActivityChanged() {
  broadcast("activity:changed", { activities: activity.listActivities() });
  notifyAttentionChanges();
  flushPendingModels();
  let statusChanged = false;
  for (const agent of listAgents()) {
    const next = activity.agentStatusFor(agent.id);
    if (agent.status !== next) {
      updateAgentStatus(agent.id, next);
      statusChanged = true;
    }
  }
  if (statusChanged) broadcast("agents:changed", undefined);
}

// Bildirim merkezi: ajanın "Dikkat" durumu değişince (yeni onay/soru/plan,
// "seni bekliyor", API hatası) zile düşer. Her durumun kendi `at` zamanı var —
// değişmediyse aynı durumdur, tekrar bildirilmez. Durum kalkınca ya da başka
// bir duruma dönünce eski bildirim okundu sayılır. "error" (başarısız araç
// çağrısı) bildirilmez: geliştirmede normal, bir sonraki adımda kendiliğinden
// kalkıyor (main/activity.js).
const ATTENTION_LABELS = {
  permission: "onay bekliyor",
  question: "soru soruyor",
  plan: "planını onaylamanı bekliyor",
  waiting: "seni bekliyor",
  api_error: "API hatası aldı",
};
const lastAttentionAt = new Map(); // agentId -> attention.at

function notifyAttentionChanges() {
  for (const a of activity.listActivities()) {
    const at = a.attention?.at;
    if (lastAttentionAt.get(a.agentId) === at) continue;
    if (at) lastAttentionAt.set(a.agentId, at);
    else lastAttentionAt.delete(a.agentId);
    resolveAttention(a.agentId);
    const label = a.attention && ATTENTION_LABELS[a.attention.kind];
    if (!label) continue;
    notify({
      kind: a.attention.kind,
      severity: "critical",
      title: `${getAgent(a.agentId)?.name ?? "Ajan"} ${label}`,
      // Başlık zaten "onay bekliyor" diyor; gövdede sadece neyin onayı kalsın.
      body: a.attention.message.replace(/^Onay bekliyor( — )?/, "") || undefined,
      agentId: a.agentId,
      taskId: a.taskId,
    });
  }
}

// Görev ajan tarafından kanıtla kapatıldı.
function notifyTaskClosed(task) {
  const agentName = getAgent(task.agentId)?.name ?? "Ajan";
  notify({
    kind: "task_review",
    severity: "info",
    title: `${agentName} görevi bitirdi, incelemende`,
    body: task.title,
    agentId: task.agentId,
    taskId: task.id,
  });
}

// Model çipinden anlık geçiş (2026-10-28, kullanıcı kararı). Açık oturuma
// CLI'ın kendi `/model` ve `/effort` komutları yazılır — PTY'ye GİRDİ, çıktı
// okunmaz (Kısıt #1). Bilinen ve kabul edilen yan etki: CLI bu seçimi
// kullanıcının genel Claude Code varsayılanı olarak da kaydediyor (kullanıcı:
// "modeli yönetmek kullanıcının sorumluluğu"). Spike bulguları:
// - Tur ortasında ya da onay penceresi açıkken yazılırsa CLI'ın "Switch model?"
//   penceresi ajanı bekletiyor / Enter o pencereyi cevaplıyor → sadece ajan
//   boştayken gönderilir (activity.isIdle, hook'lardan); değilse bekletilir ve
//   ajan boşalınca uygulanır.
// - Konuşma geçmişi varsa /model "Switch model?" onayı açıyordu; 2026-11-16'dan
//   beri oturumlara verilen PreModelSwitch hook'u (main/hooks.js) onu atlatıyor.
//   Eskiden ikinci bir Enter "Yes"i seçiyordu — terminalde yarım mesaj varsa
//   onu gönderebildiği için kaldırıldı. /effort pencere açmıyor.
// - Varsayılana dönüş: `/model default`, `/effort auto`.
// 2026-12-04: Gemini (agy) de aynı yoldan, sadece `/model <kimlik>` (efor
// kimlikte). Komutları motor verir (liveModelCommand/liveEffortCommand); null
// = o seçim açık oturuma yazılamaz, yeni oturumda geçerli (Gemini "Varsayılan").
const liveModels = new Map(); // sessionId -> { model, effort } — açık oturumun şu an kullandığı
const pendingModelAgents = new Set(); // ajan boşalınca uygulanacaklar
const applyingAgents = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function typeCommand(sessionId, command) {
  sessionManager.writeInput(sessionId, command);
  // Metin ile Enter ayrı yazılıyor (writeToAgent'taki sebep).
  await sleep(500);
  sessionManager.writeInput(sessionId, "\r");
}

async function applyModelToSession(agentId, sessionId) {
  const agent = getAgent(agentId);
  const running = liveModels.get(sessionId);
  if (!agent || !running) return;
  const engine = engineFor(agent.cli);
  applyingAgents.add(agentId);
  try {
    const model = agent.model ?? "";
    const effort = agent.effort ?? "";
    const modelCommand = model !== running.model && engine.liveModelCommand(model);
    if (modelCommand) {
      await typeCommand(sessionId, modelCommand);
      running.model = model;
      // Geçiş hook'u ve CLI'ın model kontrolü bitmeden /effort yazılmasın.
      await sleep(1500);
    }
    const effortCommand = effort !== running.effort && engine.liveEffortCommand(effort);
    if (effortCommand) {
      await typeCommand(sessionId, effortCommand);
      running.effort = effort;
    }
  } finally {
    applyingAgents.delete(agentId);
  }
  // Uygulanırken yeni bir seçim geldiyse sıradaki farkı uygula.
  flushPendingModels();
}

function flushPendingModels() {
  for (const agentId of pendingModelAgents) {
    const session = sessionManager.findSessionByAgent(agentId);
    if (!session || !liveModels.has(session.id)) {
      pendingModelAgents.delete(agentId);
      continue;
    }
    if (applyingAgents.has(agentId) || !activity.isIdle(agentId, session.id)) continue;
    pendingModelAgents.delete(agentId);
    applyModelToSession(agentId, session.id);
  }
}

// Hook olayı → oturum. payload.session_id doğrudan bizim sessionId'miz (spawn'da
// --session-id ile verildi). Kısıt #1: buradaki her alan Claude Code'un kendi
// yapılandırılmış hook JSON'undan — PTY çıktısından parse edilmiyor.
function onHookEvent(payload) {
  const session = getSession(payload.session_id);
  if (!session) return;
  appendRunEvent(session.worktree_path, session.id, { type: "hook", event: payload.hook_event_name, payload });
  if (payload.hook_event_name === "Stop") onStop(session, payload);
  if (payload.hook_event_name === "Stop" && payload.engine === "gemini") refreshGeminiUsage();
  if (activity.applyHookEvent(session, payload)) onActivityChanged();
  // Tur bitti: ajan çalışırken kaçırdığı onaylar kopyasına alınır (ileri sarma).
  if (payload.hook_event_name === "Stop" && activity.isQuiet(session.agent_id)) syncQuietAgents([session.agent_id]);
  applyTranscriptStats(session);
  scheduleNarrationPoll(session);
}

// Codex/Gemini: token ve limit OTel/statusline'dan değil, okuyucunun
// (main/narration.js) CLI dosyasında bulduğu son değerlerden. Claude'da hiç
// gelmez. Maliyet ($) bu motorlarda yok — görevde yazılmaz, "fiyatsız" kalır.
function applyTranscriptStats(session) {
  const stats = takeTranscriptStats(session.id);
  if (!stats) return;
  if (stats.usage) {
    const usage = setUsageTotals(session.id, stats.usage);
    const totalTokens = usage.input_tokens + usage.output_tokens + usage.cache_read_tokens + usage.cache_creation_tokens;
    appendRunEvent(session.worktree_path, session.id, {
      type: "usage_update",
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_tokens,
      cacheCreationTokens: usage.cache_creation_tokens,
      totalTokens,
    });
    if (session.task_id && getTask(session.task_id)) {
      updateTaskProgress(session.task_id, { tokens: totalTokens >= 1000 ? `${(totalTokens / 1000).toFixed(1)}k` : String(totalTokens) });
      broadcast("tasks:changed", undefined);
    }
  }
  if (stats.limits && applyCodexRateLimits(stats.limits)) broadcast("limits:changed", listLimits());
  if ((stats.geminiQuota || stats.geminiQuotaOk) && applyGeminiQuota(stats.geminiQuota, stats.geminiQuotaOk)) broadcast("limits:changed", listLimits());
}

// Gemini (Antigravity CLI) kotası her tur sonunda `agy -p "/usage"` ile
// yeniden okunur (token harcamaz, ~2 sn). Aynı anda tek okuma.
let geminiUsageReading = null;
function refreshGeminiUsage() {
  if (geminiUsageReading) return;
  geminiUsageReading = readGeminiUsage()
    .then((groups) => {
      if (groups && applyGeminiUsage(groups)) broadcast("limits:changed", listLimits());
    })
    .finally(() => {
      geminiUsageReading = null;
    });
}

// Ara mesajlar transcript'e hook'tan biraz sonra düşüyor — her olaydan kısa
// süre sonra bir kez daha bakılır (oturum başına tek bekleyen zamanlayıcı).
const narrationTimers = new Map();
function scheduleNarrationPoll(session) {
  clearTimeout(narrationTimers.get(session.id));
  narrationTimers.set(
    session.id,
    setTimeout(() => {
      narrationTimers.delete(session.id);
      if (activity.pollNarration(session)) onActivityChanged();
      applyTranscriptStats(session);
    }, 1200)
  );
}

// Stop = ajanın TURU bitti, görevi değil. 2026-10-26'ya kadar task burada
// "review"a taşınıyordu — ajan açıklayıcı bir soru sorup durduğunda bile.
// Artık görev sadece ajan gorevi_tamamla'yı (main/boardmcp.js) kanıtla
// çağırınca incelemeye geçiyor; görev kapanmadan biten tur board'da
// "Dikkat" olarak görünüyor (main/activity.js). Son mesaj yine lastStep'e yazılır.
function onStop(session, payload) {
  if (!session.task_id) return;
  const task = getTask(session.task_id);
  if (!task || task.column !== "working") return;
  updateTaskProgress(session.task_id, { lastStep: (payload.last_assistant_message || "").slice(0, 400) });
  broadcast("tasks:changed", undefined);
}

// Statusline JSON'u → abonelik limitleri (main/limits.js). Sadece bizim
// açtığımız oturumlardan gelen kabul edilir.
function onStatusline(payload) {
  if (!getSession(payload.session_id)) return;
  if (applyClaudeStatusline(payload)) broadcast("limits:changed", listLimits());
}

function onOtelUpdate() {
  broadcast("tasks:changed", undefined);
}

const sessionManager = new SessionManager({
  pidFilePath,
  onData: (payload) => broadcast("session:data", payload),
  onStart: (sessionId) => {
    const session = getSession(sessionId);
    // Sadece gerçek ajan oturumları (worktree'si olan) — generic shell'e
    // ve /model'i bu biçimde almayan motorlara (Codex) yazılmaz.
    // Değerler spawn'da bayrak olarak verilenlerle aynı.
    const agent = session?.worktree_path ? getAgent(session.agent_id) : undefined;
    if (agent && engineFor(agent.cli)?.capabilities.liveModelSwitch) liveModels.set(sessionId, { model: agent.model ?? "", effort: agent.effort ?? "" });
    activity.onSessionStart(session, { idle: !!(agent && engineFor(agent.cli)?.capabilities.startsIdle) });
    onActivityChanged();
  },
  onExit: (payload) => {
    liveModels.delete(payload.sessionId);
    forgetSession(payload.sessionId);
    broadcast("session:exit", payload);
    if (activity.onSessionExit(payload.sessionId)) onActivityChanged();
  },
});

// Windows'ta sistem başlık çubuğu (beyaz şerit + File/Edit menüsü) karanlık
// arayüzün üstünde çok sırıtıyordu (kullanıcı, 2026-11-20). Çubuk gizlenir,
// küçült/büyüt/kapat düğmelerini Windows temanın renkleriyle sağ üstte çizer;
// uygulamanın üst barı başlık çubuğu olur (globals.css .app-topbar). Renkler
// app/globals.css'teki tema değişkenleriyle aynı — orada değişirse burada da
// değişmeli.
// 2026-12-04: üst bar kart değil,
// pencerenin en üstüne kenardan kenara oturuyor. Düğmelerin zemini üst barın
// zemini (--color-surface), simge --color-fg-subtle; pencerenin kendi zemini
// (açılırken görünen) --color-page. Yükseklik 39: üst bar 40, son pikseli alt
// çizgisi — çizgi düğmelerin altında da kesilmeden devam etsin. macOS'ta sistem
// başlık çubuğu ikinci bir şerit olarak üst barın üstünde duruyordu: gizlenir,
// trafik ışıkları üst barın soluna oturur (TopBar o kadar pay bırakıyor).
const TITLE_BAR_COLORS = {
  night: { color: "#0b0b0c", symbolColor: "#8a8a8a", page: "#000000" },
  graphite: { color: "#1c1c21", symbolColor: "#98988f", page: "#141417" },
  cream: { color: "#f6f2e8", symbolColor: "#6c6758", page: "#e3ddcf" },
};
const TITLE_BAR_HEIGHT = 39;

function titleBarOverlayFor(theme) {
  const { color, symbolColor } = TITLE_BAR_COLORS[theme] ?? TITLE_BAR_COLORS.night;
  return { color, symbolColor, height: TITLE_BAR_HEIGHT };
}

function createWindow() {
  const theme = getAllSettings().theme;
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: (TITLE_BAR_COLORS[theme] ?? TITLE_BAR_COLORS.night).page,
    ...(process.platform === "win32" && { titleBarStyle: "hidden", titleBarOverlay: titleBarOverlayFor(theme) }),
    ...(process.platform === "darwin" && { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 13 } }),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Önizlemedeki sayfa (ya da başka bir şey) window.open / target=_blank ile
  // yeni pencere açmak isterse: uygulamanın preload'lu yeni bir penceresi
  // açılmaz, link varsayılan tarayıcıda açılır.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  win.loadURL(app.isPackaged ? "app://bundle/index.html" : DEV_URL);
  mainWindow = win;
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  // Tam ekranda trafik ışıkları gizlenir — üst bar soldaki payını bırakır.
  win.on("enter-full-screen", () => win.webContents.send("window:fullscreen", true));
  win.on("leave-full-screen", () => win.webContents.send("window:fullscreen", false));
  // Yalnız Windows: kapat / yeniden başlat / oturumu kapat. before-quit bu
  // durumda hiç gelmez, PID dosyası dolu kalırdı.
  win.on("session-end", () => sessionManager.releasePidFile());
}

// Bir task "working"e taşındığında agent'ı otomatik başlatır (interaktif,
// task metni ilk mesaj — main/orchestrator.js). Ön koşul yoksa sessizce
// atlanır — o zaman task yine "working"de kalır, kullanıcı panodan elle
// oturum açabilir.
//
// Renderer'ın oturumu kendi başlatmadığı yol bu, bu yüzden başlayan oturumu
// ayrıca broadcast etmek zorundayız: aksi halde agentSessions haritası boş
// kalır ve terminal paneli canlı PTY'ye hiç bağlanmaz.
async function autoRunTask(taskId) {
  const sessionId = await runTask(sessionManager, taskId);
  if (!sessionId) return undefined;
  const task = getTask(taskId);
  broadcast("session:started", { sessionId, agentId: task.agentId, mode: "task", taskId });
  return sessionId;
}

// Board MCP (main/boardmcp.js) bir görevi kapattığında.
async function onTaskClosedByAgent(task) {
  if (activity.onTaskClosed(task.agentId)) onActivityChanged();
  broadcast("tasks:changed", undefined);
  // AI denetimi (Otomatik mod ya da görevde "Bitince denetle"): önce denetim;
  // kritik bulgu ya da hata varsa iş incelemede kalır, sonucu kendisi bildirir.
  if (aiReviewWanted(task) && !(await aiReviewGate(task))) return;
  // Otomatik birleştirme denendiyse sonucunu kendisi bildiriyor.
  if (!(await autoMerge(task))) notifyTaskClosed(task);
}

// AI kod denetimi (main/aireview.js).
function aiReviewWanted(task) {
  return aireview.aiReviewMode() === "auto" || !!getTask(task.id)?.aiReview;
}

// İnceleyiciye verilen bağlam: istenen iş (görev başlığı ya da terminale
// yazılan son istek), ajanın raporu ve kullanıcının arayüz dili.
function aiReviewContext(agentId) {
  const own = listTasks().filter((t) => t.agentId === agentId);
  const task = own.find((t) => t.column === "review") ?? own.find((t) => t.column === "working");
  return {
    goal: task ? [task.title, task.description].filter(Boolean).join("\n\n") : activity.lastPromptFor(agentId),
    report: task?.report?.summary,
    language: getAllSettings().language === "tr" ? "tr" : "en",
  };
}

// Görev birleştirilebilir mi: geçen denetim true. Geçmezse (kritik bulgu,
// hata, iptal) bildirim ya da tek tur oto-düzeltme, false.
async function aiReviewGate(task) {
  let review;
  try {
    review = await aireview.reviewForMerge(task.agentId, aiReviewContext(task.agentId));
  } catch (e) {
    notify({
      kind: "ai_review_failed",
      severity: "critical",
      title: `${getAgent(task.agentId)?.name ?? "Ajan"}: AI denetimi başlatılamadı, iş incelemende`,
      body: e.message,
      agentId: task.agentId,
      taskId: task.id,
    });
    return false;
  }
  if (aireview.passed(review)) return true;
  afterAiReview(review, { auto: true, taskId: task.id });
  return false;
}

// Denetim bitti: hata ya da kritik bulgu bildirilir. Otomatik modda ve
// "Oto-düzeltme" açıksa kritik bulgular bir kez yazan ajana gider (ikinci
// turda yine kritik çıkarsa kullanıcı bekler — sonsuz döngü yok).
function afterAiReview(review, { auto = false, taskId } = {}) {
  if (!review || review.status === "cancelled" || review.status === "running") return;
  const agentId = review.agentId;
  const name = getAgent(agentId)?.name ?? "Ajan";
  if (review.status === "error") {
    notify({ kind: "ai_review_failed", severity: auto ? "critical" : "info", title: `${name}: AI denetimi yapılamadı`, body: review.error, agentId, taskId });
    return;
  }
  if (review.verdict !== "request_changes") return;
  const critical = review.findings.filter((f) => f.severity === "critical").length;
  if (auto && aireview.autoFixEnabled() && review.autoFixRound < 1 && sessionManager.findSessionByAgent(agentId)) {
    try {
      writeToAgent(agentId, aireview.buildFixMessage(agentId));
      aireview.markSent(agentId, { auto: true });
      notify({ kind: "ai_review_issues", severity: "info", title: `${name}: AI denetimi ${critical} kritik sorun buldu, ajana düzeltmeye gönderildi`, body: review.summary, agentId, taskId });
      return;
    } catch (e) {
      console.warn("AI denetim bulguları ajana gönderilemedi:", e.message);
    }
  }
  notify({ kind: "ai_review_issues", severity: auto ? "critical" : "info", title: `${name}: AI denetimi ${critical} kritik sorun buldu`, body: review.summary, agentId, taskId });
}

// "Otomatik birleştir" (Ayarlar; 2026-10-26 varsayılan kapalıydı, 2026-11-29
// kullanıcı kararıyla varsayılan açık): ajan görevi kanıtla kapattıysa ve
// çakışma yoksa iş kendiliğinden ana koda girer; board'daki kartında "Geri al"
// çıkar. Çakışmada iş incelemede kalır, ana koda dokunulmaz (approveTask
// geri sarar). Denediyse (başarılı ya da değil) sonucu bildirip true döner.
async function autoMerge(task) {
  if (getAllSettings().autoMerge === "false") return false;
  const current = getTask(task.id);
  if (!current || current.column !== "review") return false;
  // Süren, hatalı ya da kritik bulgulu güncel AI denetimi (elle başlatılmış da olsa).
  if (aireview.blocksMerge(current.agentId)) return false;
  const agentName = getAgent(current.agentId)?.name ?? "Ajan";
  try {
    const { checkFailed } = await approveTask(current.id, { autoMerged: true });
    if (checkFailed) {
      notifyCheckFailed(current.agentId, current.id);
      broadcast("tasks:changed", undefined);
      return true;
    }
  } catch (e) {
    console.warn("otomatik birleştirme yapılamadı, görev incelemede:", e.message);
    if (e.conflictFiles?.length) {
      await handleConflict(current.agentId, e.conflictFiles, current.id);
      return true;
    }
    notify({
      kind: "auto_merge_failed",
      severity: "critical",
      title: `${agentName} görevi otomatik birleştirilemedi, incelemende`,
      body: `${current.title} — ${e.message}`,
      agentId: current.agentId,
      taskId: current.id,
    });
    return true;
  }
  aireview.clearAiReview(current.agentId);
  syncQuietAgents(othersInWorkspace(current.agentId));
  notify({
    kind: "auto_merged",
    severity: "info",
    title: `${agentName} görevi bitirdi, otomatik birleştirildi`,
    body: current.title,
    agentId: current.agentId,
    taskId: current.id,
  });
  broadcast("tasks:changed", undefined);
  return true;
}

// Ajanın terminaline kullanıcı yazmış gibi tek satır (PTY'ye GİRDİ, Kısıt
// #1'e dokunmaz). Metin ile Enter ayrı yazılır: aynı yazımda gelirse TUI bunu
// yapıştırma sanıp Enter'ı satır sonu olarak alabiliyor. Ajan meşgulse
// Claude Code mesajı sıraya alır.
function writeToAgent(agentId, text) {
  const session = sessionManager.findSessionByAgent(agentId);
  if (!session) throw new Error("Ajanın açık bir oturumu yok — önce terminalini aç.");
  sessionManager.writeInput(session.id, text);
  setTimeout(() => sessionManager.writeInput(session.id, "\r"), 400);
}

// Birleştirme ana dalla çakıştı (ana koda dokunulmadı): çözüm kendiliğinden
// işi yapan ajana gider — ana dalı kendi dalına alıp çakışmayı o çözer
// (kullanıcı isteği 2026-11-06: "otomatiğe bağlayarak çözelim"). Açık oturumu
// yoksa kartta "Ajana gönder" kalır. Aynı çakışma ikinci kez gönderilmez.
// Gönderildiyse true.
async function handleConflict(agentId, files, taskId) {
  const agentName = getAgent(agentId)?.name ?? "Ajan";
  let sent = (await getAgentChanges(agentId)).conflictSent;
  if (!sent) {
    try {
      writeToAgent(agentId, await conflictMessage(agentId, files));
      sent = true;
    } catch (e) {
      console.warn("çakışma ajana gönderilemedi:", e.message);
    }
  }
  notify({
    kind: "merge_conflict",
    severity: sent ? "info" : "critical",
    title: sent
      ? `${agentName} ana daldaki yeni işleri kendi işiyle birleştiriyor`
      : `${agentName}: ana daldaki yeni işlerle birleştirilmesi gerekiyor (oturumu kapalı)`,
    body: files.join(", "),
    agentId,
    taskId,
  });
  return sent;
}

// İleri sarma (2026-12-05, main/review.js syncAgentWithBase): ana dala bir
// iş girince aynı projenin boştaki ajanlarının kopyası ana dalla eşitlenir
// (çalışan ajan turu bitince, onHookEvent Stop). Arka planda, sırayla;
// Takip'in değişiklik/çakışma satırı tazelensin diye renderer'a bildirilir.
function othersInWorkspace(agentId) {
  const ws = getAgent(agentId)?.workspacePath;
  return ws ? listAgents().filter((a) => a.id !== agentId && a.workspacePath === ws).map((a) => a.id) : [];
}

async function syncQuietAgents(agentIds) {
  const synced = [];
  for (const id of agentIds) {
    if (!activity.isQuiet(id)) continue;
    const result = await syncAgentWithBase(id);
    if (result.synced && result.reason !== "current") synced.push(id);
    else if (!result.synced && result.reason !== "no-session") console.warn(`ileri sarma atlandı (${id}): ${result.reason}`);
  }
  if (synced.length) broadcast("review:synced", { agentIds: synced });
}

// Onaydan önce kontrol (9.2) kırıldı — elle onayda da bildirilir: kontrol
// dakikalar sürebilir, kullanıcı o arada başka yere bakıyor olabilir.
function notifyCheckFailed(agentId, taskId) {
  const failed = check.getCheck(agentId);
  if (!failed) return;
  const agentName = getAgent(agentId)?.name ?? "Ajan";
  notify({
    kind: "check_failed",
    severity: "critical",
    title:
      failed.status === "failed"
        ? `${agentName}: kontrol kırıldı, birleştirme geri alındı`
        : `${agentName}: kontrol kırıldı, birleştirme geri alınamadı`,
    body: failed.undoError ? `${failed.command} — ${failed.undoError}` : failed.command,
    agentId,
    taskId,
  });
}

const boardDeps = {
  onTaskClosed: onTaskClosedByAgent,
};

ipcMain.handle("session:start", (_event, args) => ({
  sessionId: sessionManager.startSession(args),
}));
ipcMain.handle("session:input", (_event, sessionId, data) => {
  // Tek başına Esc (ok tuşları "\x1b[A" gibi gelir): kullanıcı turu kesti.
  // Bekleyen board onayları da geçersiz (main/activity.js onUserInterrupt).
  if (data === "\x1b" && activity.onUserInterrupt(sessionId)) {
    settlePending(sessionId);
    onActivityChanged();
  }
  return sessionManager.writeInput(sessionId, data);
});
ipcMain.handle("session:resize", (_event, sessionId, cols, rows) => sessionManager.resize(sessionId, cols, rows));
ipcMain.handle("session:kill", (_event, sessionId) => sessionManager.killSession(sessionId));
ipcMain.handle("app:version", () => app.getVersion());
ipcMain.handle("settings:list", () => getAllSettings());
ipcMain.handle("settings:set", (_event, key, value) => {
  setSetting(key, value);
  if (key === "theme" && process.platform === "win32" && mainWindow) mainWindow.setTitleBarOverlay(titleBarOverlayFor(value));
});
// Çoklu workspace. Liste settings'te JSON dizi (`workspacePaths`), aktif olan
// ayrıca `workspacePath`'te — sadece UI'ın açılışta hangi projeyi göstereceği;
// oturumlar ajanın kendi workspace'inde açılıyor (agents.workspace_path).
const getSetting = (key) => getAllSettings()[key];
const saveWorkspacePaths = (paths) => setSetting("workspacePaths", JSON.stringify(paths));

ipcMain.handle("workspace:list", () => listWorkspaces(getSetting));

ipcMain.handle("workspace:add", async () => {
  const picked = await selectWorkspace(mainWindow);
  if (!picked) return null;
  const paths = readWorkspacePaths(getSetting);
  if (!paths.includes(picked.path)) saveWorkspacePaths([...paths, picked.path]);
  setSetting("workspacePath", picked.path); // yeni eklenen aktif olur
  claimOrphanAgents(picked.path);
  return picked;
});

ipcMain.handle("workspace:remove", (_event, dirPath) => {
  // Sadece listeden çıkarır — worktree'ler ve diskteki hiçbir şey silinmez.
  saveWorkspacePaths(readWorkspacePaths(getSetting).filter((p) => p !== dirPath));
  if (getSetting("workspacePath") === dirPath) setSetting("workspacePath", "");
  return listWorkspaces(getSetting);
});

ipcMain.handle("workspace:setActive", (_event, dirPath) => {
  setSetting("workspacePath", dirPath);
  claimOrphanAgents(dirPath);
});
ipcMain.handle("workspace:statuses", () => workspaceStatuses());
ipcMain.handle("workspace:select", () => selectWorkspace(mainWindow));
ipcMain.handle("git:installed", () => gitAvailable());
ipcMain.handle("workspace:initGit", (_event, dirPath) => initGit(dirPath));
ipcMain.handle("workspace:reopen", (_event, dirPath) => reopenWorkspace(dirPath));
ipcMain.handle("worktree:list", (_event, repoPath) => listWorktrees(repoPath));
ipcMain.handle("worktree:create", (_event, repoPath, agentId) => createWorktree(repoPath, agentId));
ipcMain.handle("worktree:remove", (_event, repoPath, agentId) => removeWorktree(repoPath, agentId));
ipcMain.handle("agents:list", () => listAgents());
ipcMain.handle("agents:create", (_event, input) => createAgent(input));
ipcMain.handle("agents:update", (_event, agentId, input) => updateAgent(agentId, input));
// Model çipi: ajanın kayıtlı model/eforunu açık oturumuna da uygular.
ipcMain.handle("agents:applyModelLive", (_event, agentId) => {
  const session = sessionManager.findSessionByAgent(agentId);
  if (!session || !liveModels.has(session.id)) return "no-session";
  // Motor bu modeli açık oturuma yazamıyor (Gemini'de "Varsayılan").
  const agent = getAgent(agentId);
  const model = agent?.model ?? "";
  if (agent && model !== liveModels.get(session.id).model && !engineFor(agent.cli).liveModelCommand(model)) return "next-session";
  if (!applyingAgents.has(agentId) && activity.isIdle(agentId, session.id)) {
    applyModelToSession(agentId, session.id);
    return "applied";
  }
  pendingModelAgents.add(agentId);
  return "pending";
});
ipcMain.handle("agents:delete", (_event, agentId) => {
  const agent = getAgent(agentId);
  aireview.clearAiReview(agentId);
  deleteAgent(agentId);
  resolveAttention(agentId);
  if (activity.forgetAgent(agentId)) onActivityChanged();
  // Onaylanmamış iş yoksa worktree + dal da gider (main/review.js
  // removeAbandonedWorktree); varsa eskisi gibi diskte kalır. Beklenmez:
  // büyük bir node_modules'un silinmesi pencereyi bekletmesin.
  if (agent?.workspacePath) {
    let worktreePath;
    try {
      worktreePath = path.join(worktreesRoot(agent.workspacePath), agentId);
    } catch {
      return; // proje klasörü artık yok
    }
    removeAbandonedWorktree(worktreePath).catch((e) => console.warn("silinen ajanın worktree'si kaldırılamadı:", e.message));
  }
});

// Açılışta, T7 düzeltmesinden önce silinmiş ajanlardan kalan worktree'ler:
// veritabanında karşılığı olmayan her `<proje>/<ajan>` klasörü aynı güvenli
// kontrolden geçer. Sırayla ve açılıştan biraz sonra — ilk ekranla yarışmasın.
async function sweepAbandonedWorktrees() {
  const base = worktreesBase(app.getPath("userData"));
  const known = new Set(listAgents().map((a) => a.id));
  let projects = [];
  try {
    projects = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return;
  }
  for (const project of projects) {
    let dirs = [];
    try {
      dirs = fs.readdirSync(path.join(base, project.name), { withFileTypes: true }).filter((d) => d.isDirectory() && !known.has(d.name));
    } catch {
      continue;
    }
    for (const dir of dirs) {
      // Tarama sürerken eklenen ajan (yeni id) listede yoktu: son anda bir daha bak.
      if (getAgent(dir.name)) continue;
      try {
        if (await removeAbandonedWorktree(path.join(base, project.name, dir.name))) console.log("yetim worktree kaldırıldı:", dir.name);
      } catch (e) {
        console.warn("yetim worktree kaldırılamadı:", dir.name, e.message);
      }
    }
  }
}
ipcMain.handle("tasks:list", () => listTasks());
ipcMain.handle("tasks:create", (_event, input) => createTask(input));
ipcMain.handle("tasks:move", async (_event, taskId, column) => {
  const updated = moveTask(taskId, column);
  if (column === "working") await autoRunTask(taskId);
  return updated;
});
// Elle tetikleme: task zaten "working"de ama oturumu ölmüş/hiç başlamamışsa
// (ön koşul sonradan sağlandıysa, örn. workspace yeni seçildiyse) kullanıcı
// yeniden koşturabilsin diye.
ipcMain.handle("tasks:run", (_event, taskId) => autoRunTask(taskId));
// Görev sadece aynı projedeki bir ajana devredilebilir — başka projenin
// ajanı işi kendi reposunda koştururdu.
ipcMain.handle("tasks:assign", (_event, taskId, agentId) => {
  const task = getTask(taskId);
  const from = task && getAgent(task.agentId);
  const to = getAgent(agentId);
  if (!task || !to || from?.workspacePath !== to.workspacePath) throw new Error("Görev başka bir projedeki ajana atanamaz.");
  return assignTask(taskId, agentId);
});
ipcMain.handle("tasks:feedback", (_event, taskId, feedback) => setTaskFeedback(taskId, feedback));
ipcMain.handle("tasks:delete", (_event, taskId) => deleteTask(taskId));
ipcMain.handle("review:diff", (_event, taskId) => getTaskDiff(taskId));
// Ret / görev Geri al'ı worktree'yi silmeden önce ajanın terminalini kapatır
// (main/review.js rejectTask).
async function closeAgentSession(agentId) {
  const session = sessionManager.findSessionByAgent(agentId);
  if (session) await sessionManager.killSession(session.id);
}

ipcMain.handle("review:approve", async (_event, taskId) => {
  const { task: updated, checkFailed } = await approveTask(taskId);
  if (checkFailed) notifyCheckFailed(updated.agentId, taskId);
  else {
    aireview.clearAiReview(updated.agentId);
    syncQuietAgents(othersInWorkspace(updated.agentId));
  }
  return updated;
});
ipcMain.handle("review:reject", (_event, taskId) => rejectTask(taskId, { closeSession: closeAgentSession }));
ipcMain.handle("activity:list", () => activity.listActivities());
ipcMain.handle("chat:messages", (_event, agentId) => activity.chatFor(agentId));
ipcMain.handle("limits:list", () => listLimits());
// Hesaplar PC'den canlı okunur, saklanmaz (main/accounts.js). refresh yoksa
// açılıştaki okumanın sonucu (bitmediyse onu bekler).
function refreshAccounts() {
  return readAccounts({
    onCodexLimits: (snapshot) => {
      if (applyCodexAppServerLimits(snapshot)) broadcast("limits:changed", listLimits());
    },
    onGeminiUsage: (groups) => {
      if (applyGeminiUsage(groups)) broadcast("limits:changed", listLimits());
    },
  }).then((result) => {
    broadcast("accounts:changed", result);
    return result;
  });
}
ipcMain.handle("accounts:list", (_event, refresh) => (!refresh && lastAccounts()) || refreshAccounts());
// Ajan ayarlarındaki model listesi — Codex/Gemini'de CLI'ın kendisinden
// (main/engines). Claude'un listesi arayüzde sabit (lib/agentOptions.ts).
ipcMain.handle("engines:models", async (_event, cli) => (await engineFor(cli)?.listModels?.()) ?? []);
ipcMain.handle("notifications:list", () => listNotifications());
ipcMain.handle("notifications:markRead", (_event, id) => markNotificationRead(id));
ipcMain.handle("notifications:markAllRead", () => markAllNotificationsRead());
// Board'dan onay/ret, soru cevabı ya da plan onayı. Plan onayı hook ile
// verilemiyor (spike): CLI'ın plan penceresine "2" yazılır — "Evet, düzenlemeleri
// elle onayla" (izinli araçlar yine sormadan çalışır). PTY'ye GİRDİ,
// çıktı okunmuyor (Kısıt #1). İstek artık geçerli değilse false döner.
ipcMain.handle("approval:respond", (_event, sessionId, toolUseId, response) => {
  if (response.kind === "plan") {
    const pending = activity
      .listActivities()
      .find((a) => a.sessionId === sessionId && a.live && a.attention?.kind === "plan" && a.attention.toolUseId === toolUseId);
    if (!pending) return false;
    sessionManager.writeInput(sessionId, "2");
    return true;
  }
  if (response.kind === "answer") {
    const pending = activity
      .listActivities()
      .find((a) => a.sessionId === sessionId && a.live && a.attention?.kind === "question" && a.attention.toolUseId === toolUseId && a.attention.answerByKeys);
    if (pending) return answerQuestionByKeys(pending, response.answers);
  }
  return answerPermission(sessionId, toolUseId, response);
});

// Gemini (agy) sorusu: cevap hook'la verilemiyor, soru paneline seçeneklerin
// rakamı yazılır (main/engines/gemini.js questionAnswerKeys). Tuşlar arası
// bekleme: panel bir sonraki soruyu çizsin. Aynı soruya ikinci cevap yazılmaz
// (iki panelden basılırsa rakamlar istem satırına düşerdi); soru kapanınca
// (PostToolUse) durum zaten kalkar.
const answeredByKeys = new Set(); // toolUseId
function answerQuestionByKeys(pending, answers) {
  const { toolUseId, questions } = pending.attention;
  const keys = engineFor(getAgent(pending.agentId)?.cli)?.questionAnswerKeys?.(questions, answers);
  if (!keys || answeredByKeys.has(toolUseId)) return false;
  answeredByKeys.add(toolUseId);
  setTimeout(() => answeredByKeys.delete(toolUseId), 60_000);
  (async () => {
    for (const [i, key] of keys.entries()) {
      if (i > 0) await sleep(400);
      sessionManager.writeInput(pending.sessionId, key);
    }
  })();
  return true;
}
// Takip paneli: ajan başına inceleme/onay (terminalden verilen işin görevi
// yok).
ipcMain.handle("review:agentDiff", (_event, agentId) => getAgentDiff(agentId));
// Değişiklik ölçümüyle birlikte: AI denetimi sonrası diff değiştiyse sonuç bayatlar.
ipcMain.handle("review:agentChanges", async (_event, agentIds) => {
  const changes = await getAgentsChanges(agentIds);
  aireview.checkStale(agentIds);
  return changes;
});
ipcMain.handle("review:approveAgent", async (_event, agentId, options) => {
  let result;
  try {
    result = await approveAgent(agentId, { ...options, summary: activity.lastPromptFor(agentId) });
  } catch (e) {
    if (!e.conflictFiles?.length) throw e;
    // Çakışma hata değil, sonuç: kart uyarıyı ve gönderildiğini gösterir.
    const sent = await handleConflict(agentId, e.conflictFiles);
    return { mergeCommit: null, checkFailed: false, conflict: { files: e.conflictFiles, sent } };
  }
  broadcast("tasks:changed", undefined);
  if (result.checkFailed) notifyCheckFailed(agentId);
  else {
    if (result.mergeCommit) aireview.clearAiReview(agentId);
    if (result.mergeCommit) syncQuietAgents(othersInWorkspace(agentId));
  }
  // auto: Takip'in geri sayımı birleştirdi (ajan durdu, kimse tıklamadı) —
  // beş ajan birden birleşirken hangisinin girdiği zilde görünsün.
  if (options?.auto && result.mergeCommit && !result.checkFailed) {
    notify({
      kind: "auto_merged",
      severity: "info",
      title: `${getAgent(agentId)?.name ?? "Ajan"} işini bitirdi, otomatik birleştirildi`,
      body: "Geri almak için Takip'teki kartında “Geri al”.",
      agentId,
    });
  }
  return result;
});
ipcMain.handle("review:revertAgentMerge", async (_event, agentId, mergeCommit) => {
  const result = await revertAgentMerge(agentId, mergeCommit);
  broadcast("tasks:changed", undefined);
  return result;
});
// Onaydan önce kontrol (9.2, main/check.js).
ipcMain.handle("check:list", () => check.listChecks());
ipcMain.handle("check:commandInfo", (_event, workspacePath) => check.commandInfo(workspacePath));
ipcMain.handle("check:setCommand", (_event, workspacePath, command) => check.setCommand(workspacePath, command));
ipcMain.handle("check:dismiss", (_event, agentId) => check.clearCheck(agentId));
// "Ajana gönder": kontrol çıktısı ajanın terminaline (main/review.js
// checkFailureMessage). Metin ile Enter ayrı yazılır (writeToAgent).
ipcMain.handle("check:sendToAgent", (_event, agentId) => {
  if (!sessionManager.findSessionByAgent(agentId)) throw new Error("Ajanın açık bir oturumu yok — önce terminalini aç.");
  writeToAgent(agentId, checkFailureMessage(agentId));
});
// Takip kartındaki çakışma uyarısının "Ajana gönder"i (ön kontrol, onaydan önce).
ipcMain.handle("review:sendConflictToAgent", async (_event, agentId) => {
  if (!sessionManager.findSessionByAgent(agentId)) throw new Error("Ajanın açık bir oturumu yok — önce terminalini aç.");
  writeToAgent(agentId, await conflictMessage(agentId));
});
ipcMain.handle("review:discardAgent", async (_event, agentId) => {
  await discardAgent(agentId);
  aireview.clearAiReview(agentId);
  broadcast("tasks:changed", undefined);
});
// AI kod denetimi (main/aireview.js). run hemen "running" kaydını döner, sonuç
// aireview:changed ile gelir; süren denetime katılan çağrı ikinci kez bildirmez.
ipcMain.handle("aireview:list", () => aireview.listAiReviews());
ipcMain.handle("aireview:run", async (_event, agentId, target, options) => {
  const auto = !!options?.auto;
  const { review, done, joined } = await aireview.startAiReview(agentId, target, { ...aiReviewContext(agentId), auto });
  if (!joined) done.then((final) => afterAiReview(final, { auto })).catch((e) => console.warn("AI denetimi:", e.message));
  return review;
});
ipcMain.handle("aireview:cancel", (_event, agentId) => aireview.cancelAiReview(agentId));
ipcMain.handle("aireview:dismiss", (_event, agentId) => aireview.clearAiReview(agentId));
ipcMain.handle("aireview:sendToAgent", (_event, agentId, findingIds) => {
  if (!sessionManager.findSessionByAgent(agentId)) throw new Error("Ajanın açık bir oturumu yok — önce terminalini aç.");
  writeToAgent(agentId, aireview.buildFixMessage(agentId, findingIds));
  aireview.markSent(agentId);
});
// Canlı önizleme paneli (main/preview.js) — aynı anda tek dev sunucusu.
ipcMain.handle("preview:state", () => preview.getPreviewState());
ipcMain.handle("preview:commandInfo", (_event, workspacePath) => preview.commandInfo(workspacePath));
ipcMain.handle("preview:start", (_event, workspacePath) => preview.startPreview(workspacePath));
ipcMain.handle("preview:stop", () => preview.stopPreview());
ipcMain.handle("preview:setCommand", (_event, workspacePath, command) => preview.setPreviewCommand(workspacePath, command));
// Belge sekmesi: salt okunur, sadece açık projelerin ve ajan kopyalarının içinden.
ipcMain.handle("docs:list", (_event, workspacePath) => listDocs(workspacePath, readWorkspacePaths(getSetting)));
ipcMain.handle("docs:read", (_event, ref) => readDoc(ref, readWorkspacePaths(getSetting)));
// Geri al: birleştirmeyi ana repoda geri çevirir, görev sıraya döner.
ipcMain.handle("review:revert", (_event, taskId) => revertTask(taskId, { closeSession: closeAgentSession }));

app.whenReady().then(async () => {
  if (app.isPackaged) {
    const outDir = path.join(__dirname, "out");
    protocol.handle("app", (request) => {
      const { pathname } = new URL(request.url);
      const file = path.normalize(path.join(outDir, decodeURIComponent(pathname)));
      if (!file.startsWith(outDir + path.sep)) return new Response("Not found", { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
  }
  initDb(path.join(app.getPath("userData"), "app.db"));
  cleanupOrphans(pidFilePath);
  // cleanupOrphans yetim SÜREÇLERİ öldürür; bu da onların veritabanındaki
  // "running" satırlarını kapatır. İkisi birlikte olmazsa workspace durum
  // ışıkları ölü oturumları canlı sanıp kalıcı sarı yanıyor.
  markStaleSessionsExited();
  // 2026-10-26 öncesinden kalan workspace'siz ajanlar son aktif projeye bağlanır.
  claimOrphanAgents(getAllSettings().workspacePath);
  // Canlı durum bellekte; yeni process'te hiçbir oturum yok, rozetler sıfırlanır.
  resetAgentStatuses();
  // Aynı sebeple önceki çalışmadan kalan "Dikkat" bildirimleri artık
  // geçersiz (o oturumlar öldü) — okundu sayılır, geçmişte kalır.
  for (const agent of listAgents()) resolveAttention(agent.id);
  setNotificationListener(() => broadcast("notifications:changed", undefined));
  preview.setPreviewListener((state) => broadcast("preview:changed", state));
  check.setCheckListener((checks) => broadcast("check:changed", checks));
  aireview.setAiReviewListener((reviews) => broadcast("aireview:changed", reviews));
  // Önizleme panelindeki iframe: bazı dev sunucuları X-Frame-Options /
  // CSP frame-ancestors gönderip çerçeve içinde açılmayı reddediyor. Sadece
  // yerel adreslerin ÇERÇEVE yanıtlarında bu iki kural kaldırılır; ana
  // pencereye ve dış sitelere dokunulmaz.
  const LOCAL_URL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//;
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ["http://*/*"] },
    (details, callback) => {
      if (details.resourceType !== "subFrame" || !LOCAL_URL.test(details.url)) return callback({});
      const headers = {};
      for (const [key, value] of Object.entries(details.responseHeaders ?? {})) {
        const k = key.toLowerCase();
        if (k === "x-frame-options") continue;
        if (k === "content-security-policy") {
          const kept = value.map((v) => v.split(";").filter((d) => !/^\s*frame-ancestors\b/i.test(d)).join(";"));
          headers[key] = kept;
          continue;
        }
        headers[key] = value;
      }
      callback({ responseHeaders: headers });
    }
  );
  // İkisi de rastgele portta açılıyor; ilk oturum spawn'ından önce portları
  // bilinmeli (--settings ve OTEL_EXPORTER_OTLP_ENDPOINT'e yazılıyor).
  await Promise.all([startHookServer(onHookEvent, onStatusline), startOtelServer(onOtelUpdate), startBoardServer(boardDeps)]);
  createWindow();
  // Açılış kontrolü: hangi CLI kurulu/bağlı + Codex limiti ajan çalışmadan dolsun.
  refreshAccounts();
  setTimeout(() => sweepAbandonedWorktrees().catch((e) => console.warn("yetim worktree taraması:", e.message)), 15000);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

// İkinci açılış kilidi alamayıp çıktı (dosyanın başı, K1): açık pencere öne gelir.
app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

let quitting = false;
app.on("before-quit", (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  stopHookServer();
  stopOtelServer();
  stopBoardServer();
  // Süren AI denetimlerinin CLI süreçleri yetim kalmasın.
  aireview.cancelAll();
  Promise.all([...sessionManager.killAll(), preview.stopPreview()]).then(() => app.quit());
});
