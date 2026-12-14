const path = require("path");
const { getTask } = require("./tasks");
const { getAgent } = require("./agents");
const { readNewNarration, forgetNarration, readChat, forgetChat, transcriptFormatFor } = require("./narration");

// Ajanların canlı durumu — board'un "şu an ne yapıyor / ne bekliyor" katmanı.
//
// Kısıt #1/#2: tamamen Claude Code'un yapılandırılmış hook olaylarından türer
// (main/hooks.js), PTY çıktısına hiç bakılmaz. Her olayın payload şekli gerçek
// claude v2.1.308 ile spike'ta yakalandı.
//
// Kalıcı değil (Kısıt #8'in "geçici state" tarafı): main process belleğinde
// tutulur, renderer'a "activity:changed" ile tam liste olarak gider. Kalıcı
// iz zaten .agents/runs/<sessionId>.jsonl'da (main/runlog.js).

const activities = new Map(); // agentId -> AgentActivity
// Oturumun şu anki konuşması: CLI'ın kendi konuşma id'si (Claude
// cli_session_id, Codex/Gemini engine_session_id) ve dosyası (hook'un
// transcript_path'i). /clear, /resume, Codex /new aynı oturumda yeni bir
// konuşma açar; biri değişince Takip durumu sıfırlanır (2026-12-04).
// Renderer'a gitmez.
const conversations = new Map(); // sessionId -> { id?, path? }
// Esc ile kesilen tur (onUserInterrupt): kullanıcı yeni bir şey yazana ya da
// CLI turu kendisi bitirene kadar iş "durdu" sayılmaz — kesilen aracın geç
// gelen olayı yarım işi otomatik birleştirme sayacına sokmasın.
const interrupted = new Set(); // sessionId

function now() {
  return new Date().toISOString();
}

function shorten(text, max = 90) {
  const oneLine = String(text ?? "").replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

// Araç çağrısının insan-okur tek satırlık özeti. Dosya yolları worktree'ye
// göre göreli gösterilir — mutlak userData yolu hiçbir şey anlatmıyor.
// Worktree dışındaki yol olduğu gibi kalır. path.relative Windows'ta sürücü
// harfini ve / \ farkını kendisi eşitliyor; eski startsWith, CLI `c:\…` ya
// da `C:/…` yazınca tam yolu gösteriyordu.
function describeTool(session, toolName, input = {}) {
  const rel = (p) => {
    if (!p || !session.worktree_path) return p;
    const r = path.relative(session.worktree_path, p);
    return r && r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r) ? r : p;
  };
  switch (toolName) {
    case "Write":
      return `Yazıyor: ${rel(input.file_path)}`;
    case "Edit":
      return `Düzenliyor: ${rel(input.file_path)}`;
    case "Read":
      return `Okuyor: ${rel(input.file_path)}`;
    case "Bash":
      return `Komut: ${shorten(input.command, 70)}`;
    case "Glob":
    case "Grep":
      return `Arıyor: ${shorten(input.pattern, 60)}`;
    default:
      if (toolName?.startsWith("mcp__agentboard__")) return `Board: ${toolName.slice("mcp__agentboard__".length)}`;
      return toolName;
  }
}

function freshActivity(session, { idle = false } = {}) {
  return {
    agentId: session.agent_id,
    sessionId: session.id,
    taskId: session.task_id ?? undefined,
    live: true,
    current: idle ? undefined : "Başlıyor…",
    steps: [],
    notes: [],
    attention: undefined,
    updatedAt: now(),
  };
}

// Olay başka (eski) bir oturuma aitse yok sayılır — agent'ın yeni oturumu
// açıldıysa eskinin geç gelen hook'u canlı durumu ezmemeli.
function activityFor(session) {
  const current = activities.get(session.agent_id);
  if (current && current.sessionId === session.id) return current;
  if (current && current.sessionId !== session.id && current.live) return undefined;
  const fresh = freshActivity(session);
  activities.set(session.agent_id, fresh);
  return fresh;
}

// idle: motor SessionStart'ı ilk mesaja kadar göndermiyor (Gemini/agy,
// capabilities.startsIdle) — "Başlıyor…" hiç temizlenmez, oturum boşta başlar.
function onSessionStart(session, { idle = false } = {}) {
  const previous = activities.get(session.agent_id);
  if (previous && previous.sessionId !== session.id) forgetChat(previous.sessionId);
  const fresh = freshActivity(session, { idle });
  if (idle) fresh.idleSince = now();
  activities.set(session.agent_id, fresh);
}

// Oturumun bağlı task'ı hâlâ "working"de mi — "tur bitti ama görev kapanmadı"
// ayrımı buna dayanıyor.
function taskStillWorking(activity) {
  if (!activity.taskId) return false;
  return getTask(activity.taskId)?.column === "working";
}

// Ajanın son mesajı kullanıcıya bir soruyla bitiyorsa o soru (son "?"
// içeren paragraf). Kod bloklarındaki "?" (ör. a ? b : c) soru sayılmaz.
function questionIn(message) {
  const text = String(message ?? "").replace(/```[\s\S]*?```/g, "");
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const last = paragraphs[paragraphs.length - 1];
  if (!last || !/\?\s*$|\?["')\]]?\s*$/m.test(last)) return undefined;
  return shorten(last.replace(/\*\*|`/g, ""), 260);
}

// Kullanıcıdan karar bekleyen durumlar — ajan yeni bir adıma geçince ya da
// oturum kapanınca anlamını yitirir.
const DECISION_KINDS = new Set(["permission", "question", "plan"]);

// API hatası (StopFailure) turu keser ama oturum açık kalır; ajan yeniden
// çalışmaya başladıysa (yeni mesaj, yeni adım, hatasız biten tur) uyarı
// anlamını yitirir. 2026-11-20'ye kadar sadece görev kapanınca ya da yeni
// oturumda siliniyordu — "devam et" sonrası kart kırmızı kalıyordu.
function clearApiError(a) {
  if (a.attention?.kind === "api_error") a.attention = undefined;
}

// Karar bekleyen durum ancak kendi çağrısı bitince kalkar. toolUseId'si yoksa
// (sadece Notification'dan türemiş genel "onay bekliyor") herhangi bir araç
// sonucu onu kaldırır — eski davranış.
function resolvesDecision(attention, payload) {
  if (!DECISION_KINDS.has(attention?.kind)) return false;
  return !attention.toolUseId || attention.toolUseId === payload.tool_use_id;
}

// AskUserQuestion girdisinden board'da gösterilecek sorular.
function questionsFrom(input) {
  return (input.questions ?? []).map((q) => ({
    question: String(q.question ?? ""),
    header: q.header ? String(q.header) : undefined,
    multiSelect: Boolean(q.multiSelect),
    options: (q.options ?? []).map((o) => ({ label: String(o.label ?? ""), description: o.description ? String(o.description) : undefined })),
  }));
}

// Yeni konuşma mı başladı: Claude'da SessionStart source "clear"/"resume"
// (spike, claude v2.1.308: yeni id + yeni transcript), her motorda CLI'ın
// konuşma id'sinin ya da dosyasının değişmesi. İlk görülen değer sayılmaz;
// alanı taşımayan olay hiçbir şeyi değiştirmez.
function startsNewConversation(session, payload) {
  const known = conversations.get(session.id) ?? {};
  const id = payload.cli_session_id ?? payload.engine_session_id;
  const path = payload.transcript_path;
  const changed = (!!id && !!known.id && known.id !== id) || (!!path && !!known.path && known.path !== path);
  conversations.set(session.id, { id: id || known.id, path: path || known.path });
  if (payload.hook_event_name === "SessionStart" && (payload.source === "clear" || payload.source === "resume")) return true;
  return changed;
}

// Eski konuşmanın adımları, ara mesajları ve bekleyen kararı yeni konuşmada
// geçerli değil (kullanıcı hatası 2026-12-04: /clear sonrası eski geçmiş
// Takip'te asılı kalıyordu). Oturum, görev ve model aynı kalır.
function resetConversation(a) {
  a.steps = [];
  a.notes = [];
  a.attention = undefined;
  a.current = undefined;
  a.ready = true;
}

function applyHookEvent(session, payload) {
  const a = activityFor(session);
  if (!a) return false;
  const event = payload.hook_event_name;
  const input = payload.tool_input || {};
  const newConversation = startsNewConversation(session, payload);
  if (newConversation) resetConversation(a);
  if (newConversation || event === "UserPromptSubmit" || event === "Stop" || event === "StopFailure") interrupted.delete(session.id);

  // Ara mesajlar (Takip panelindeki akış) — transcript'in yeni kısmı her
  // olayda okunur. Yeni bir mesaj = yeni iş: önceki akış silinir.
  const notesChanged = collectNarration(a, session, payload);

  // Oturumun gerçekte kullandığı model (hook'un model alanı; Gemini/agy'de
  // modelName, ör. "gemini-4-neon-high" — 2026-12-02). Ajana model
  // seçilmemişse kenar çubuğu CLI'ın varsayılanı yerine bunu gösterir.
  const liveModel = typeof payload.model === "string" ? payload.model.trim() : "";
  const modelChanged = !!liveModel && a.model !== liveModel;
  if (modelChanged) a.model = liveModel;

  switch (event) {
    case "PreToolUse": {
      // Ajan yeni bir adıma geçtiyse "seni bekliyor" bitmiştir. Karar
      // bekleyen durum burada SİLİNMEZ: ajan aynı anda başka araç da
      // çağırabiliyor (soru + Read paralel geldi) — o, kendi çağrısının
      // PostToolUse'uyla kalkar.
      if (a.attention?.kind === "waiting") a.attention = undefined;
      clearApiError(a);
      if (payload.tool_name !== "TaskCreate" && payload.tool_name !== "TaskUpdate" && payload.tool_name !== "PlanSteps") {
        a.current = describeTool(session, payload.tool_name, input);
      }
      break;
    }
    case "PostToolUse": {
      if (resolvesDecision(a.attention, payload)) a.attention = undefined;
      if (payload.tool_name === "TaskCreate") {
        // id ancak cevapta var: {"task":{"id":"1","subject":"..."}}
        const id = payload.tool_response?.task?.id;
        if (id !== undefined) {
          a.steps.push({
            id: String(id),
            title: input.subject ?? payload.tool_response.task.subject ?? "",
            activeForm: input.activeForm,
            status: "pending",
          });
        }
      } else if (payload.tool_name === "PlanSteps") {
        // Codex update_plan / Gemini write_todos (main/engines): her çağrı
        // listenin tamamını taşıyor, adımlar baştan kurulur.
        a.steps = (input.steps ?? []).map((step, i) => ({ id: String(i + 1), title: step.title, status: step.status }));
      } else if (payload.tool_name === "TaskUpdate") {
        const step = a.steps.find((s) => s.id === String(input.taskId));
        if (step) {
          if (input.status === "pending" || input.status === "in_progress" || input.status === "completed") step.status = input.status;
          if (input.subject) step.title = input.subject;
          if (input.activeForm) step.activeForm = input.activeForm;
        }
      }
      break;
    }
    case "PostToolUseFailure":
      // Başarısız araç çağrısı (kırmızı test, yanlış yol…) geliştirmenin
      // normal parçası — 2026-10-28'e kadar "Hata" olarak Dikkat'e düşüyordu;
      // ajan toparlanıp turu metinle bitirince etiket asılı kalıyor, terminalde
      // her şey yolundayken panelde "bash hatası" görünüyordu (kullanıcı
      // şikâyeti). Artık gösterilmiyor; sadece reddedilen/biten bir karar
      // isteği kapanır.
      if (resolvesDecision(a.attention, payload)) a.attention = undefined;
      break;
    case "PermissionRequest":
      if (payload.tool_name === "AskUserQuestion") {
        const questions = questionsFrom(input);
        a.attention = {
          kind: "question",
          message: shorten(questions[0]?.question || "Ajan bir soru soruyor", 160),
          questions,
          toolUseId: payload.tool_use_id,
          // Gemini (agy): cevap terminalin soru paneline tuşla yazılır (main.js).
          answerByKeys: payload.answer_by_keys ? true : undefined,
          at: now(),
        };
      } else if (payload.tool_name === "ExitPlanMode") {
        a.attention = { kind: "plan", message: "Plan hazır, onayını bekliyor", plan: String(input.plan ?? ""), toolUseId: payload.tool_use_id, at: now() };
      } else {
        a.attention = {
          kind: "permission",
          message: `Onay bekliyor — ${describeTool(session, payload.tool_name, input)}`,
          toolUseId: payload.tool_use_id,
          at: now(),
        };
      }
      break;
    case "UserPromptSubmit":
      // Onay commit'inin mesajı (2026-12-05, main/review.js approveAgent):
      // görevi olmayan işte ajanın son isteği. Bizim yazdığımız komut ve
      // talimatlar (/model, [Çakışma] …) iş tarifi değil, atlanır.
      if (typeof payload.prompt === "string" && /^[^/[\s]/.test(payload.prompt.trim())) {
        a.lastPrompt = shorten(payload.prompt.trim().split("\n")[0], 100);
      }
      // Kullanıcı terminale yazdı: reddedilip kesilen bir turdan (Stop gelmez)
      // kalan onay/bekleme durumu artık geçerli değil.
      if (DECISION_KINDS.has(a.attention?.kind) || a.attention?.kind === "waiting") a.attention = undefined;
      clearApiError(a);
      // Yeni iş: önceki işin adımları hepsi bittiyse Takip panelinden kalkar
      // (oturum boyunca birikip yeni işin adımlarıyla karışıyordu). Yarım
      // kalan adım varsa liste durur — ajan aynı işe devam ediyor olabilir.
      if (a.steps.length && a.steps.every((s) => s.status === "completed")) a.steps = [];
      a.current = "Düşünüyor…";
      break;
    case "Notification":
      if (payload.notification_type === "permission_prompt" && !a.attention) {
        a.attention = { kind: "permission", message: "Onay bekliyor", at: now() };
      } else if (payload.notification_type === "idle_prompt" && !a.attention && taskStillWorking(a)) {
        a.attention = { kind: "waiting", message: "Senden yanıt bekliyor", at: now() };
      } else {
        return notesChanged;
      }
      break;
    case "Stop":
      a.current = undefined;
      // Tur bitti: bekleyen hiçbir onay/soru kalmadı (main/hooks.js da kapatıyor).
      if (DECISION_KINDS.has(a.attention?.kind)) a.attention = undefined;
      clearApiError(a);
      // Görev kapanmadan tur bittiyse ajan büyük ihtimalle bir soru sordu ya
      // da takıldı — kullanıcı bakmalı. Görev gorevi_tamamla ile kapandıysa
      // (main/boardmcp.js) task zaten "review"dadır, dikkat gerekmez.
      //
      // Terminalden verilen işin görevi yok — orada sadece ajan turu bir
      // SORUYLA bitirdiyse Dikkat'e düşer (2026-10-28, kullanıcı isteği:
      // "terminalden gelen soru karar için takipte görünsün"). Soru, hook'un
      // yapılandırılmış last_assistant_message alanından; terminal okunmuyor.
      if (!a.attention) {
        const question = questionIn(payload.last_assistant_message);
        if (taskStillWorking(a)) {
          a.attention = {
            kind: "waiting",
            message: question ?? (shorten(payload.last_assistant_message, 160) || "Tur bitti, görev kapanmadı"),
            at: now(),
          };
        } else if (question) {
          a.attention = { kind: "waiting", message: question, at: now() };
        }
      }
      break;
    case "StopFailure":
      a.current = undefined;
      a.attention = { kind: "api_error", message: shorten(payload.error || payload.message || "API hatası", 160), at: now() };
      break;
    case "SessionStart":
      // CLI hazır (trust penceresi geçildi). İlk mesajla açılan görev
      // oturumunda hemen ardından UserPromptSubmit gelir.
      a.ready = true;
      if (a.current === "Başlıyor…") a.current = undefined;
      break;
    default:
      if (!notesChanged && !modelChanged && !newConversation) return false;
  }
  // Turun bittiği an (Takip'in otomatik birleştirme geri sayımı bundan
  // sayar); ajan yeniden çalışınca düşer. Ara mesaj yoklaması değiştirmez.
  a.idleSince = a.current === undefined && !interrupted.has(session.id) ? (a.idleSince ?? now()) : undefined;
  a.updatedAt = now();
  return true;
}

// CLI transcript'e hook'tan biraz SONRA yazıyor (gerçek testte her ara
// mesaj bir adım geç görünüyordu) — main.js her olaydan kısa süre sonra bunu
// bir kez daha çağırır. Değiştiyse true.
function pollNarration(session) {
  const a = activities.get(session.agent_id);
  if (!a || a.sessionId !== session.id) return false;
  const changed = collectNarration(a, session, { hook_event_name: "Poll" });
  if (changed) a.updatedAt = now();
  return changed;
}

// En fazla bu kadar ara mesaj tutulur — panel kısa bir akış gösteriyor.
const MAX_NOTES = 6;

function collectNarration(a, session, payload) {
  const texts = readNewNarration(session.id, payload.transcript_path, transcriptFormatFor(getAgent(session.agent_id)?.cli));
  if (payload.hook_event_name === "UserPromptSubmit") {
    const had = a.notes.length > 0;
    a.notes = [];
    return had;
  }
  let changed = false;
  for (const text of texts) {
    if (a.notes[a.notes.length - 1]?.text === text) continue;
    a.notes.push({ text, at: now() });
    changed = true;
  }
  if (a.notes.length > MAX_NOTES) a.notes = a.notes.slice(-MAX_NOTES);
  return changed;
}

function onSessionExit(sessionId) {
  forgetNarration(sessionId);
  conversations.delete(sessionId);
  interrupted.delete(sessionId);
  for (const a of activities.values()) {
    if (a.sessionId !== sessionId) continue;
    a.live = false;
    a.current = undefined;
    if (DECISION_KINDS.has(a.attention?.kind)) a.attention = undefined;
    if (taskStillWorking(a)) a.attention = { kind: "waiting", message: "Oturum kapandı, görev tamamlanmadı", at: now() };
    a.updatedAt = now();
    return true;
  }
  return false;
}

// Kullanıcı terminalde Esc ile turu kesti (2026-12-04). CLI kesmede Stop
// göndermiyor; Takip "Çalışıyor"da takılı kalıyor, Onayla hiç çıkmıyordu.
// Sadece kullanıcının girdisi (main.js session:input), çıktı okunmuyor
// (Kısıt #1). Esc bir menüyü kapattıysa ve ajan sürüyorsa sonraki araç
// olayı durumu geri getirir. idleSince bilerek boş: yarıda kesilen iş
// otomatik birleşmez, Onayla elle kalır.
function onUserInterrupt(sessionId) {
  for (const a of activities.values()) {
    if (a.sessionId !== sessionId || !a.live) continue;
    const busy = a.current !== undefined || DECISION_KINDS.has(a.attention?.kind);
    if (!busy) return false;
    a.current = undefined;
    if (DECISION_KINDS.has(a.attention?.kind)) a.attention = undefined;
    a.idleSince = undefined;
    interrupted.add(sessionId);
    a.updatedAt = now();
    return true;
  }
  return false;
}

// Görev gorevi_tamamla ile kapandı — bekleyen dikkat durumu anlamını yitirdi.
function onTaskClosed(agentId) {
  const a = activities.get(agentId);
  if (!a) return false;
  a.attention = undefined;
  a.updatedAt = now();
  return true;
}

function forgetAgent(agentId) {
  const previous = activities.get(agentId);
  if (previous) forgetChat(previous.sessionId);
  return activities.delete(agentId);
}

// Detay panelindeki sohbet: ajanın son oturumunun mesajları (oturum kapanmış
// olsa bile, ajan yeni oturum açana kadar). Oturum hiç açılmadıysa boş.
function chatFor(agentId) {
  const a = activities.get(agentId);
  return a ? readChat(a.sessionId) : [];
}

function listActivities() {
  return Array.from(activities.values());
}

// Oturumun terminaline güvenle komut yazılabilir mi: CLI hazır, tur bitmiş
// (Stop current'ı temizler), ekranda onay/soru/plan penceresi yok. Tur
// ortasında ya da bir pencere açıkken yazılan Enter o pencereyi cevaplardı
// (spike 2026-10-28: tur ortasındaki /model onay penceresi ajanı bekletti).
function isIdle(agentId, sessionId) {
  const a = activities.get(agentId);
  if (!a || !a.live || a.sessionId !== sessionId || !a.ready) return false;
  if (DECISION_KINDS.has(a.attention?.kind)) return false;
  return a.current === undefined;
}

// Ajanın son isteği (onay commit'inin mesajı için); bilinmiyorsa undefined.
function lastPromptFor(agentId) {
  return activities.get(agentId)?.lastPrompt;
}

// İleri sarma için: ajanın dosyaları şu an değişmiyor mu — oturumu yok ya da
// turu bitmiş ve bir şey sormuyor (main.js syncQuietAgents).
function isQuiet(agentId) {
  const a = activities.get(agentId);
  return !a || !a.live || (a.current === undefined && !a.attention);
}

// agents.status (AgentStatus) canlı durumdan türer. Eskiden hiçbir yerden
// güncellenmiyordu, rozet her zaman "Idle" görünüyordu.
function agentStatusFor(agentId) {
  const a = activities.get(agentId);
  if (!a) return "idle";
  if (a.attention?.kind === "api_error") return "error";
  if (a.attention) return "awaiting_approval";
  if (a.live && a.current) return "working";
  return "idle";
}

module.exports = { onSessionStart, applyHookEvent, pollNarration, onUserInterrupt, onSessionExit, onTaskClosed, forgetAgent, chatFor, listActivities, isIdle, isQuiet, lastPromptFor, agentStatusFor };
