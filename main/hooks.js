const fs = require("fs");
const path = require("path");
const http = require("http");
const { IS_WINDOWS, curlPost } = require("./platform");

// Claude Code hook kanalı (Kısıt #2: veri kanalı, PTY'den ayrı).
//
// 2026-10-26 entegrasyon yenilemesi (gerçek claude v2.1.308 ile spike'larla
// doğrulandı):
// - Port artık sabit değil (eskiden 47821): listen(0) ile OS boş bir port
//   veriyor — makinede aynı portu tutan başka bir şey varsa çakışmıyor.
// - Hook'lar worktree'nin .claude/settings.json dosyasına YAZILMIYOR; spawn
//   sırasında `--settings '<json>'` ile veriliyor. Worktree kirlenmiyor ve
//   project hook'larının aksine workspace trust onayını beklemiyor.
// - `curl` komutu yerine Claude Code'un native `type: "http"` hook'u —
//   curl'e (ve Windows'ta varlığına) bağımlılık kalmadı.
// - Hook payload'ındaki `session_id` artık BİZİM sessionId'miz (spawn'da
//   `--session-id` ile veriliyor) — eskiden cwd → worktree eşlemesiyle
//   tahmin ediliyordu, ajan worktree dışına `cd` edince kopuyordu.
// - 2026-12-04 (kullanıcı hatası: /clear sonrası Takip dondu): `/clear` ve
//   `/resume` CLI'da YENİ bir session_id açıyor (spike, claude v2.1.308:
//   SessionEnd eski id, SessionStart source "clear" yeni id + yeni
//   transcript). O andan sonra payload'daki id hiçbir oturumumuzla
//   eşleşmiyor, olaylar atılıyordu. Artık oturum id'si Codex/Gemini'deki
//   gibi URL'de (/hook/claude/<sessionId>); CLI'ınki `cli_session_id`'ye
//   taşınır. Eski ayarla açılmış oturumlar /hook'a gelmeye devam eder.

// Board'un canlı durumu için dinlenen olaylar. Hepsinin payload şekli spike'ta
// gerçek CLI'dan yakalandı.
const HOOK_EVENTS = [
  "PreToolUse", // şu an ne yapıyor (araç + girdi)
  "PostToolUse", // araç bitti; TaskCreate/TaskUpdate cevabında adım id'si/durumu
  "PostToolUseFailure", // gerçek hata sinyali (error metniyle)
  "PermissionRequest", // ajan onay bekliyor (izin listesi dışı bir şey istedi)
  "Notification", // notification_type: permission_prompt / idle_prompt ...
  "Stop", // tur bitti, last_assistant_message
  "StopFailure", // tur API hatasıyla bitti
  "UserPromptSubmit", // kullanıcı terminale yazdı — bekleyen board onayı artık geçersiz
  "SessionStart", // CLI komut almaya hazır — güven (trust) penceresi geçildikten SONRA gelir (spike 2026-10-28)
];

// Board'dan onay (2026-10-26). PermissionRequest'in cevabı bekletilir;
// kullanıcı board'da "İzin ver / Reddet" ya da bir soru seçeneğine basınca
// hook'un cevabı olarak CLI'a gider. Spike (claude v2.1.308) bulguları:
// - Terminaldeki onay penceresi bu sırada da açık; hangisi önce cevaplanırsa o
//   geçerli, hook cevabı gelince pencere kendiliğinden kapanıyor.
// - Kullanıcı terminalden cevaplarsa CLI bekleyen isteği KAPATMIYOR.
// - PermissionRequest payload'ında tool_use_id YOK; hemen önceki aynı araç +
//   aynı girdili PreToolUse'tan alınıyor. Bekleyen istek sadece O çağrının
//   PostToolUse/PostToolUseFailure'ıyla (ya da tur/oturum bitince) kapanır —
//   ajan aynı anda başka araç da çağırabiliyor (uçtan uca testte soru + Read
//   paralel geldi; "sonraki olay kapatır" varsayımı soruyu board'dan siliyordu).
// - ExitPlanMode (plan onayı) hook kararını dinlemiyor; o hemen cevaplanır,
//   plan board'dan PTY'ye tuş yazılarak onaylanır (main.js).
// - AskUserQuestion cevabı: allow + updatedInput.answers {soru: seçenek}.
const PERMISSION_HOOK_TIMEOUT_S = 3600;
const pendingPermissions = new Map(); // sessionId -> Map(toolUseId -> { res, toolInput })
const recentToolUses = new Map(); // sessionId -> Map(araç+girdi anahtarı -> tool_use_id)
let syntheticId = 0;

const ENGINE_HOOK_ROUTE = /^\/hook\/([a-z-]+)\/([0-9a-f-]{36})$/;
// /statusline/<sessionId> (2026-12-04); id'siz /statusline eski oturumlar için.
const STATUSLINE_ROUTE = /^\/statusline(?:\/([0-9a-f-]{36}))?$/;

let server = null;
let port = null;

function reply(res, body) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function toolKey(payload) {
  return `${payload.tool_name}\0${JSON.stringify(payload.tool_input ?? {})}`;
}

function sessionMap(store, sessionId) {
  let m = store.get(sessionId);
  if (!m) store.set(sessionId, (m = new Map()));
  return m;
}

// PreToolUse'un id'sini hatırlar; PermissionRequest gelince eşleştirip döner.
function rememberToolUse(payload) {
  if (payload.tool_use_id) sessionMap(recentToolUses, payload.session_id).set(toolKey(payload), payload.tool_use_id);
}

function claimToolUseId(payload) {
  const m = recentToolUses.get(payload.session_id);
  const key = toolKey(payload);
  let id = m?.get(key);
  if (id) m.delete(key);
  // Codex/Gemini (main/engines): onay isteğinin girdisi PreToolUse'unkiyle
  // birebir aynı olmayabilir (Codex açıklama ekliyor) — aynı araç adlı son
  // çağrı alınır. Claude'da bu yol hiç çalışmaz.
  if (!id && m && payload.engine && payload.engine !== "claude-code") {
    const prefix = `${payload.tool_name}\0`;
    const last = Array.from(m.keys()).reverse().find((k) => k.startsWith(prefix));
    if (last) {
      id = m.get(last);
      m.delete(last);
    }
  }
  return id ?? `istek-${++syntheticId}`;
}

// Bekleyen istek(ler)i "karar yok" ile kapatır — CLI kendi penceresinde devam
// eder. toolUseId verilmezse oturumun hepsi.
function settlePending(sessionId, toolUseId) {
  const m = pendingPermissions.get(sessionId);
  if (!m) return;
  for (const [id, pending] of Array.from(m.entries())) {
    if (toolUseId && id !== toolUseId) continue;
    m.delete(id);
    reply(pending.res, {});
  }
  if (m.size === 0) pendingPermissions.delete(sessionId);
}

// Board'dan gelen karar. decision: { kind: "allow" | "deny" } ya da
// { kind: "answer", answers }. İstek hâlâ bekliyorsa true.
function answerPermission(sessionId, toolUseId, decision) {
  const m = pendingPermissions.get(sessionId);
  const pending = m?.get(toolUseId);
  if (!pending) return false;
  m.delete(toolUseId);
  let verdict;
  if (decision.kind === "deny") verdict = { behavior: "deny", message: "Kullanıcı board üzerinden reddetti." };
  else if (decision.kind === "answer") verdict = { behavior: "allow", updatedInput: { ...pending.toolInput, answers: decision.answers } };
  else verdict = { behavior: "allow" };
  reply(pending.res, { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: verdict } });
  return true;
}

// Oturum kapandı: bekleyenler kapatılır, hafıza temizlenir.
function forgetSession(sessionId) {
  settlePending(sessionId);
  recentToolUses.delete(sessionId);
}

// Kısıt #1: bu dosya PTY çıktısını hiç görmüyor — sadece Claude Code'un
// kendi hook kanalından gelen yapılandırılmış JSON'u okuyor.
function startHookServer(onEvent, onStatusline) {
  if (server) return Promise.resolve(port);
  server = http.createServer((req, res) => {
    const statusRoute = req.url.match(STATUSLINE_ROUTE);
    if (req.method === "POST" && statusRoute) {
      receiveStatusline(req, res, onStatusline, statusRoute[1]);
      return;
    }
    // /hook: Claude (native http, payload zaten bizim biçimimiz).
    // /hook/<motor>/<sessionId>: Codex/Gemini — hook'ları sadece command
    // destekliyor, curl ile gelir; oturum id'si URL'de çünkü bu CLI'lar
    // kendi id'lerini üretiyor (main/engines).
    const engineRoute = req.url.match(ENGINE_HOOK_ROUTE);
    if (req.method !== "POST" || (req.url !== "/hook" && !engineRoute)) {
      res.writeHead(404);
      res.end();
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      let payload;
      try {
        payload = JSON.parse(body);
      } catch (e) {
        console.error("hook payload işlenemedi:", e.message);
        reply(res, {});
        return;
      }
      // Motor adaptörü olayı Claude'un adlarına ve alanlarına çevirir;
      // tanımadığı olayda null döner. `reply` verirse CLI'a o gider.
      let engineReply;
      // forward: adaptör cevabı hemen verir ama istek board'a da düşer
      // (Gemini ask_question: cevap hook'la değil terminale tuşla gider).
      let forward = false;
      if (engineRoute?.[1] === "claude") {
        payload.cli_session_id = payload.session_id;
        payload.session_id = engineRoute[2];
      } else if (engineRoute) {
        const engine = require("./engines").engineFor(engineRoute[1]);
        const normalized = engine?.normalizeHook?.(payload, engineRoute[2]);
        if (!normalized) {
          reply(res, {});
          return;
        }
        payload = normalized.payload;
        engineReply = normalized.reply;
        forward = !!normalized.forward;
      }
      const sessionId = payload.session_id;
      const event = payload.hook_event_name;
      if (engineReply && event === "PermissionRequest" && !forward) {
        // Adaptör kararı verdi: board'a düşmez.
        reply(res, engineReply);
        return;
      }
      if (event === "PreToolUse") rememberToolUse(payload);
      // Çağrı bitti (izin terminalden verildi/reddedildi) → o istek kapanır.
      if ((event === "PostToolUse" || event === "PostToolUseFailure") && payload.tool_use_id) settlePending(sessionId, payload.tool_use_id);
      // Tur bitti ya da kullanıcı terminale yazdı → hiçbir istek artık beklemiyor.
      if (event === "Stop" || event === "StopFailure" || event === "UserPromptSubmit") settlePending(sessionId);
      // Yeni konuşma (/clear, /resume): eskisinin bekleyen istekleri geçersiz.
      if (event === "SessionStart" && (payload.source === "clear" || payload.source === "resume")) settlePending(sessionId);
      if (event === "PermissionRequest" && forward) {
        // id adaptörden (CLI'ın kendi çağrı id'si); bekletilecek istek yok.
        reply(res, engineReply ?? {});
      } else if (event === "PermissionRequest") {
        // Board'un cevabı bu id ile eşleşir; activity.js de durumu bununla tutar.
        payload.tool_use_id = claimToolUseId(payload);
        if (payload.tool_name !== "ExitPlanMode") {
          const toolUseId = payload.tool_use_id;
          sessionMap(pendingPermissions, sessionId).set(toolUseId, { res, toolInput: payload.tool_input || {} });
          res.on("close", () => {
            const m = pendingPermissions.get(sessionId);
            if (m?.get(toolUseId)?.res === res) m.delete(toolUseId);
          });
        } else {
          reply(res, {});
        }
      } else {
        // Boş JSON = "karar yok": akış CLI'ın kendi izin sisteminde kalır.
        reply(res, engineReply ?? {});
      }
      try {
        onEvent(payload);
      } catch (e) {
        console.error("hook olayı işlenemedi:", e.message);
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve(port);
    });
  });
}

// Statusline JSON'u (main/limits.js). Cevap gövdesi terminalin durum
// satırında görünürdü — boş döner, satır boş kalır.
function receiveStatusline(req, res, onStatusline, sessionId) {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    res.writeHead(200);
    res.end();
    try {
      const payload = JSON.parse(body);
      // Hook'lardaki gibi: /clear sonrası CLI'ın id'si değişir, URL'deki kalır.
      if (sessionId) {
        payload.cli_session_id = payload.session_id;
        payload.session_id = sessionId;
      }
      onStatusline?.(payload);
    } catch (e) {
      console.error("statusline işlenemedi:", e.message);
    }
  });
}

function stopHookServer() {
  for (const sessionId of Array.from(pendingPermissions.keys())) forgetSession(sessionId);
  server?.close();
  server = null;
  port = null;
}

// `claude --settings '<json>'` ile verilecek hook bloğu; adres oturuma özel.
function buildHookSettings(sessionId) {
  if (!port) throw new Error("hook sunucusu başlamadan oturum açılamaz");
  const url = `http://127.0.0.1:${port}/hook/claude/${sessionId}`;
  const hooks = {};
  for (const event of HOOK_EVENTS) {
    // Board'dan onay bekleyebilsin diye PermissionRequest'in süresi uzun;
    // süre dolarsa CLI kendi penceresiyle devam eder.
    let hook = event === "PermissionRequest" ? { type: "http", url, timeout: PERMISSION_HOOK_TIMEOUT_S } : { type: "http", url };
    // SessionStart http hook'unu desteklemiyor (spike 2026-10-28: http hiç
    // gelmedi, command geldi) — aynı JSON stdin'den curl ile aynı uca iletilir.
    // -m 2: uygulama kapalıysa CLI'ın açılışını bekletmesin.
    if (event === "SessionStart") hook = { type: "command", command: IS_WINDOWS ? curlPost(url, 2, { discardOutput: true }) : `curl -s -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- ${url} >/dev/null 2>&1 || true` };
    hooks[event] = [{ hooks: [hook] }];
  }
  // Model çipinden anlık geçiş (main.js applyModelToSession): konuşma geçmişi
  // varken `/model` CLI'ın "Switch model?" (önbellek kaçağı) onayını açıyor.
  // PreModelSwitch hook'u "allow" dönünce CLI bu onayı atlıyor (claude v2.1.308
  // şeması; spike 2026-11-16: hook'suz pencere açıldı, bununla açılmadı).
  // Sunucuya gitmez — uygulama kapalıyken de geçiş takılmasın. Sadece bizim
  // oturumlarımızda; kullanıcının kendi Claude Code'unda onay kalır.
  hooks.PreModelSwitch = [
    {
      hooks: [
        {
          type: "command",
          command: `echo '{"hookSpecificOutput":{"hookEventName":"PreModelSwitch","permissionDecision":"allow"}}'`,
        },
      ],
    },
  ];
  // Abonelik limitleri statusline'ın stdin'inde geliyor (hook'larda yok) —
  // statusline sadece command destekliyor, SessionStart'taki gibi curl ile
  // iletilir. Çıktı boş: terminalin durum satırı boş kalır. Kullanıcının kendi
  // statusLine ayarı varsa bizim terminallerimizde onun yerini alır.
  const statusUrl = `http://127.0.0.1:${port}/statusline/${sessionId}`;
  const statusLine = {
    type: "command",
    command: IS_WINDOWS ? curlPost(statusUrl, 2, { discardOutput: true }) : `curl -s -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- ${statusUrl} >/dev/null 2>&1 || true`,
  };
  return { hooks, statusLine };
}

// Eski sürümün worktree'lere yazdığı curl'lü Stop hook'unu temizler. Kalırsa
// her tur sonunda artık dinlenmeyen 47821'e boşuna istek atar (zararsız ama
// gereksiz) — ve worktree'nin settings.json'u bizim kalıntımızla dolu kalır.
const LEGACY_HOOK_MARKER = "http://127.0.0.1:47821/stop";
function removeLegacyHookConfig(worktreePath) {
  const settingsPath = path.join(worktreePath, ".claude", "settings.json");
  if (!fs.existsSync(settingsPath)) return;
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return;
  }
  const stop = settings.hooks?.Stop;
  if (!Array.isArray(stop)) return;
  const kept = stop.filter((entry) => !entry.hooks?.some((h) => typeof h.command === "string" && h.command.includes(LEGACY_HOOK_MARKER)));
  if (kept.length === stop.length) return;
  if (kept.length) settings.hooks.Stop = kept;
  else delete settings.hooks.Stop;
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
}

// Codex/Gemini hook komutu: olay JSON'u stdin'den aynı sunucuya, cevap
// stdout'a (onay kararı oradan CLI'a döner). Uygulama kapalıysa "{}" =
// karar yok, CLI kendi akışıyla devam eder.
function engineHookUrl(engineId, sessionId) {
  if (!port) throw new Error("hook sunucusu başlamadan oturum açılamaz");
  return `http://127.0.0.1:${port}/hook/${engineId}/${sessionId}`;
}

// Windows'ta `|| echo '{}'` yok (kabuk bilinmiyor, main/platform.js): curl
// başarısızsa çıktı boş kalır, CLI yine kendi akışıyla devam eder.
function engineHookCommand(engineId, sessionId, timeoutS) {
  if (IS_WINDOWS) return curlPost(engineHookUrl(engineId, sessionId), timeoutS);
  return `curl -s -m ${timeoutS} -X POST -H 'Content-Type: application/json' --data-binary @- ${engineHookUrl(engineId, sessionId)} || echo '{}'`;
}

module.exports = {
  engineHookCommand,
  engineHookUrl,
  PERMISSION_HOOK_TIMEOUT_S,
  startHookServer,
  stopHookServer,
  buildHookSettings,
  removeLegacyHookConfig,
  answerPermission,
  forgetSession,
  settlePending,
};
