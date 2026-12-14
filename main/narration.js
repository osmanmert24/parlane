const fs = require("fs");

// Ajanın ara mesajları ("Şimdi testleri çalıştırıyorum" gibi) — Takip
// panelindeki akış (2026-10-28, kullanıcı isteği). Hook'lar sadece araç
// çağrılarını ve son mesajı taşıyor; aradaki metin yalnızca Claude Code'un
// oturum transcript'inde (hook payload'ındaki `transcript_path`, JSONL) var.
//
// Kısıt #1'e dokunmuyor: terminal çıktısı değil, CLI'ın yazdığı
// yapılandırılmış dosya. AMA bu dosya CLI'ın iç formatı (sürüm değişince
// kırılabilir) — bu yüzden sadece GÖRÜNTÜ için okunuyor, hiçbir
// durum/karar buna dayanmıyor; tanımadığımız her satır sessizce atlanır, en
// kötü ihtimalle akış boş kalır. Format claude v2.1.308 transcript'inden:
// {"type":"assistant","isSidechain"?,"message":{"content":[{"type":"text","text":"…"}, …]}}

const cursors = new Map(); // sessionId -> { path, offset, rest }

function firstLine(text, max = 140) {
  const line = String(text)
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return undefined;
  const plain = line.replace(/\*\*|`/g, "");
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

// Oturumun transcript'ine son okumadan beri eklenen ara mesajlar (ilk
// satırları). Yarım kalan son satır bir sonraki okumaya bırakılır.
// transcriptPath verilmezse oturumun son bilinen dosyası (gecikmeli ikinci okuma).
function readNewNarration(sessionId, transcriptPath = cursors.get(sessionId)?.path, format = cursors.get(sessionId)?.format ?? "claude") {
  if (!transcriptPath) return [];
  let cursor = cursors.get(sessionId);
  if (!cursor || cursor.path !== transcriptPath) {
    cursor = { path: transcriptPath, offset: 0, rest: "", format, seen: new Map() };
    cursors.set(sessionId, cursor);
  }
  let chunk;
  try {
    const size = fs.statSync(transcriptPath).size;
    if (size < cursor.offset) {
      cursor.offset = 0;
      cursor.rest = "";
    }
    if (size === cursor.offset) return [];
    const fd = fs.openSync(transcriptPath, "r");
    try {
      const buf = Buffer.alloc(size - cursor.offset);
      fs.readSync(fd, buf, 0, buf.length, cursor.offset);
      chunk = buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
    cursor.offset = size;
  } catch {
    return [];
  }

  const lines = (cursor.rest + chunk).split("\n");
  cursor.rest = lines.pop() ?? "";
  const texts = [];
  for (const raw of lines) {
    if (!raw.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      continue;
    }
    if (cursor.format === "codex") collectCodexStats(sessionId, entry);
    if (cursor.format === "gemini") collectGeminiStats(sessionId, entry);
    for (const text of NARRATION_PARSERS[cursor.format](entry, cursor)) {
      const line = firstLine(text);
      if (line) texts.push(line);
    }
  }
  return texts;
}

function claudeNarration(entry) {
  if (entry?.type !== "assistant" || entry.isSidechain || !Array.isArray(entry.message?.content)) return [];
  return entry.message.content.filter((block) => block?.type === "text").map((block) => block.text);
}

// --- Codex ve Gemini ---------------------------------------------------------
// Aynı kurallar: sadece görüntü, tanımadığımız satır atlanır.
//
// Codex 0.146 rollout'u (~/.codex/sessions/…/rollout-*.jsonl, 2026-11-07
// spike dosyasında görüldü): {"timestamp","type","payload"}. Okunanlar
// type:"event_msg" altındaki payload.type:
//   user_message  {message}        → kullanıcının yazdığı (sadece bu)
//   agent_message {message, phase} → phase commentary = ara mesaj, final_answer = son
//   token_count   {info.total_token_usage, rate_limits} → token + limit
// type:"response_item" OKUNMAZ: Codex'in kendi eklediği talimatlar da orada
// "user"/"developer" rolüyle duruyor.
function codexEvent(entry) {
  return entry?.type === "event_msg" && entry.payload && typeof entry.payload === "object" ? entry.payload : undefined;
}

function codexNarration(entry) {
  const ev = codexEvent(entry);
  return ev?.type === "agent_message" && typeof ev.message === "string" ? [ev.message] : [];
}

// Gemini = Antigravity CLI (`agy` 1.5.21, 2026-12-02, gerçek Pro oturumunda
// görüldü). Dosya: hook'un transcriptPath'i, ~/.gemini/antigravity-cli/brain/
// <konuşma>/.system_generated/logs/transcript_full.jsonl, satır satır eklenir.
// Kayıt: {step_index, source, type, status, created_at, content?, …}.
//   USER_INPUT        content: "<USER_REQUEST>\n…\n</USER_REQUEST>\n<ADDITIONAL_METADATA>…"
//   PLANNER_RESPONSE  model, input_tokens (önbelleksiz), cache_read_tokens,
//                     output_tokens, tool_calls?, content? (modelin metni)
//   SYSTEM_MESSAGE / GENERIC (araç sonucu) okunmaz.
// step_index konuşmada tekil; aynı adım tekrar yazılırsa son hâli geçerli.
function agyUserText(content) {
  const m = String(content ?? "").match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  return m ? m[1] : undefined;
}

function agyStep(entry) {
  return entry && typeof entry.step_index === "number" ? entry.step_index : undefined;
}

function geminiNarration(entry, cursor) {
  const step = agyStep(entry);
  if (entry?.type !== "PLANNER_RESPONSE" || step === undefined || typeof entry.content !== "string") return [];
  const text = entry.content.trim();
  if (!text || cursor.seen.get(step) === text) return [];
  cursor.seen.set(step, text);
  return [text];
}

const NARRATION_PARSERS = { claude: claudeNarration, codex: codexNarration, gemini: geminiNarration };

// Ajanın motoru → okuyucu biçimi (main/engines `transcriptFormat` ile aynı).
function transcriptFormatFor(cli) {
  return cli === "codex" || cli === "gemini" ? cli : "claude";
}

// Token ve limit: Claude'da OTel/statusline'dan geliyor; Codex ve Gemini'de
// aynı dosyadan. Okunanlar biriktirilir, main.js her hook olayından sonra
// takeTranscriptStats ile alır.
const stats = new Map(); // sessionId -> { usage?, limits?, geminiTokens: Map }

function statsFor(sessionId) {
  let s = stats.get(sessionId);
  if (!s) stats.set(sessionId, (s = { geminiTokens: new Map() }));
  return s;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// Codex: total_token_usage oturumun KÜMÜLATİF toplamı. input_tokens önbellekten
// okunanları da içeriyor, output_tokens akıl yürütmeyi de — Claude'daki
// ayrıma (input / cacheRead) çevrilir.
function collectCodexStats(sessionId, entry) {
  const ev = codexEvent(entry);
  if (ev?.type !== "token_count") return;
  const s = statsFor(sessionId);
  const total = ev.info?.total_token_usage;
  if (total) {
    const cached = num(total.cached_input_tokens);
    s.usage = {
      inputTokens: Math.max(0, num(total.input_tokens) - cached),
      outputTokens: num(total.output_tokens),
      cacheReadTokens: cached,
      cacheCreationTokens: num(total.cache_write_input_tokens),
    };
  }
  if (ev.rate_limits) s.limits = ev.rate_limits;
}

// Gemini (agy): her PLANNER_RESPONSE kendi token'larını taşıyor; toplam
// CLI'ın `-p --output-format json` özetiyle aynı (denendi). Adım başına tutulup
// toplanır. Kota buradan değil, `agy -p "/usage"`tan (main/limits.js).
function collectGeminiStats(sessionId, entry) {
  const step = agyStep(entry);
  if (entry?.type !== "PLANNER_RESPONSE" || step === undefined) return;
  const s = statsFor(sessionId);
  s.geminiTokens.set(step, entry);
  const sum = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
  for (const t of s.geminiTokens.values()) {
    sum.inputTokens += num(t.input_tokens);
    sum.outputTokens += num(t.output_tokens) + num(t.thinking_tokens);
    sum.cacheReadTokens += num(t.cache_read_tokens);
  }
  s.usage = sum;
}

// Son alımdan beri gelen token toplamı, limit ve Gemini limit durumu (yoksa undefined).
function takeTranscriptStats(sessionId) {
  const s = stats.get(sessionId);
  if (!s || (!s.usage && !s.limits && !s.geminiQuota && !s.geminiQuotaOk)) return undefined;
  const out = { usage: s.usage, limits: s.limits, geminiQuota: s.geminiQuota, geminiQuotaOk: s.geminiQuotaOk };
  s.usage = undefined;
  s.limits = undefined;
  s.geminiQuota = undefined;
  s.geminiQuotaOk = undefined;
  return out;
}

// --- Sohbet görünümü (2026-11-06, kullanıcı isteği) --------------------------
// Takip kartındaki akış ilk satırla kısalıyor; sağdaki Detay panelindeki sohbet
// aynı transcript'ten mesajların TAMAMINI (çok satırlı) ve kullanıcının yazdığı
// istemleri de okur. Aynı kurallar: sadece görüntü, tanımadığımız satır
// sessizce atlanır. Canlı hook'a bağlı değil — panel istedikçe (chat:messages)
// artımlı okunur, aktivite yükünü şişirmez. claude v2.1.308 transcript'inden:
//   {"type":"user","timestamp","message":{"content":"…"}}  (insan istemi: string,
//   araç sonucu ise [{type:"tool_result"}] listesi — atlanır)
//   {"type":"assistant","timestamp","message":{"content":[{"type":"text","text":"…"}]}}
const chats = new Map(); // sessionId -> { path, offset, rest, messages }

const MAX_CHAT_MESSAGES = 300;
const MAX_CHAT_TEXT = 20000;

// Sistemin enjekte ettiği sarmalayıcılar (<system-reminder>, <command-name>…)
// insanın yazdığı metin değil.
function humanText(content) {
  const raw = typeof content === "string" ? content : Array.isArray(content) ? content.filter((b) => b?.type === "text").map((b) => b.text).join("\n") : "";
  const text = raw.trim();
  if (!text || text.startsWith("<")) return undefined;
  return text.length > MAX_CHAT_TEXT ? `${text.slice(0, MAX_CHAT_TEXT - 1)}…` : text;
}

function parseChatLine(entry, chat) {
  if (chat.format === "codex") return parseCodexChat(entry, chat);
  if (chat.format === "gemini") return parseGeminiChat(entry);
  return parseClaudeChat(entry);
}

function parseCodexChat(entry, chat) {
  const ev = codexEvent(entry);
  if (!ev || typeof ev.message !== "string") return [];
  const at = typeof entry.timestamp === "string" ? entry.timestamp : new Date().toISOString();
  const role = ev.type === "user_message" ? "user" : ev.type === "agent_message" ? "assistant" : undefined;
  const text = role && humanText(ev.message);
  return text ? [{ id: `codex-${++chat.seq}`, role, text, at }] : [];
}

function parseGeminiChat(entry) {
  const step = agyStep(entry);
  if (step === undefined) return [];
  const at = typeof entry.created_at === "string" ? entry.created_at : new Date().toISOString();
  if (entry.type === "USER_INPUT") {
    const text = humanText(agyUserText(entry.content));
    return text ? [{ id: `agy-${step}`, role: "user", text, at }] : [];
  }
  if (entry.type === "PLANNER_RESPONSE" && typeof entry.content === "string") {
    const text = humanText(entry.content);
    return text ? [{ id: `agy-${step}`, role: "assistant", text, at }] : [];
  }
  return [];
}

function parseClaudeChat(entry) {
  if (!entry || entry.isSidechain || entry.isMeta || !entry.message) return [];
  const at = typeof entry.timestamp === "string" ? entry.timestamp : new Date().toISOString();
  if (entry.type === "user") {
    const text = humanText(entry.message.content);
    return text ? [{ id: entry.uuid ?? `${at}-u`, role: "user", text, at }] : [];
  }
  if (entry.type === "assistant" && Array.isArray(entry.message.content)) {
    const out = [];
    entry.message.content.forEach((block, i) => {
      if (block?.type !== "text") return;
      const text = humanText(block.text);
      if (text) out.push({ id: `${entry.uuid ?? at}-${i}`, role: "assistant", text, at });
    });
    return out;
  }
  return [];
}

// Oturumun şimdiye kadarki sohbeti (eski → yeni). Dosya yolu hook'tan
// (readNewNarration) öğrenilmiş olmalı; henüz yoksa boş döner.
function readChat(sessionId) {
  // Önce oturumun son konuşma dosyası (hook'un transcript_path'i, cursors):
  // /clear ve /resume aynı oturumda yeni dosya açar, sohbet onu izlesin
  // (2026-12-04; eskiden ilk dosyada takılı kalıyordu). Sohbet aşağıda yeni
  // dosyadan baştan kurulur.
  const path = cursors.get(sessionId)?.path ?? chats.get(sessionId)?.path;
  if (!path) return [];
  let chat = chats.get(sessionId);
  if (!chat || chat.path !== path) {
    chat = { path, offset: 0, rest: "", messages: [], format: cursors.get(sessionId)?.format ?? "claude", seq: 0 };
    chats.set(sessionId, chat);
  }
  try {
    const size = fs.statSync(path).size;
    if (size < chat.offset) Object.assign(chat, { offset: 0, rest: "", messages: [], seq: 0 });
    if (size > chat.offset) {
      const fd = fs.openSync(path, "r");
      try {
        const buf = Buffer.alloc(size - chat.offset);
        fs.readSync(fd, buf, 0, buf.length, chat.offset);
        const lines = (chat.rest + buf.toString("utf8")).split("\n");
        chat.rest = lines.pop() ?? "";
        for (const raw of lines) {
          if (!raw.trim()) continue;
          try {
            for (const msg of parseChatLine(JSON.parse(raw), chat)) {
              // Gemini aynı mesajı güncelleyip aynı id ile yeniden yazıyor.
              const i = chat.format === "gemini" ? chat.messages.findIndex((m) => m.id === msg.id) : -1;
              if (i >= 0) chat.messages[i] = msg;
              else chat.messages.push(msg);
            }
          } catch {
            // tanımadığımız satır
          }
        }
        if (chat.messages.length > MAX_CHAT_MESSAGES) chat.messages = chat.messages.slice(-MAX_CHAT_MESSAGES);
      } finally {
        fs.closeSync(fd);
      }
      chat.offset = size;
    }
  } catch {
    // dosya okunamadı: elimizdekini göster
  }
  return chat.messages;
}

// Narration imleci oturum kapanınca silinir; sohbet kapanan oturum için de
// okunabilsin diye ayrı tutulur, ajan yeni oturum açınca/silinince bırakılır.
function forgetChat(sessionId) {
  chats.delete(sessionId);
}

function forgetNarration(sessionId) {
  const cursor = cursors.get(sessionId);
  if (cursor && !chats.has(sessionId)) chats.set(sessionId, { path: cursor.path, offset: 0, rest: "", messages: [], format: cursor.format, seq: 0 });
  cursors.delete(sessionId);
  stats.delete(sessionId);
}

module.exports = { readNewNarration, forgetNarration, readChat, forgetChat, transcriptFormatFor, takeTranscriptStats };
