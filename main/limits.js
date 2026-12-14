const { getAllSettings, setSetting } = require("./settings");

// Abonelik limitleri (2026-11-02): Claude Code statusline'ının stdin JSON'undaki
// `rate_limits` alanından. Spike (claude v2.1.308, gerçek PTY oturumu):
//   { five_hour: { used_percentage: 37, resets_at: 1793653200 },
//     seven_day: { used_percentage: 5,  resets_at: 1794236400 } }
// İlk API cevabından önceki statusline çağrılarında alan null geliyor; API
// anahtarıyla çalışan kullanıcıda hiç gelmiyor. resets_at saniye cinsinden.
// Limit hesap genelinde — hangi oturumdan gelirse gelsin aynı değer, en son
// gelen geçerli. Ek istek atılmıyor: veri sadece ajanlar çalıştıkça tazelenir.
//
// Son değer settings'te tutulur: uygulama yeniden açıldığında, hiç ajan
// çalışmasa da son bilinen değer "N dk önce" bilgisiyle görünür.
const SETTINGS_KEY = "accountLimits";
// Statusline her mesajda çalışıyor; değer değişmedikçe en fazla bu aralıkla
// yazılır/yayınlanır ("son güncelleme" bilgisi tazelensin diye).
const REFRESH_INTERVAL_MS = 60_000;

let limits = null; // provider -> AccountLimits
let lastPublished = 0;

function load() {
  if (limits) return limits;
  limits = {};
  try {
    const saved = JSON.parse(getAllSettings()[SETTINGS_KEY] || "{}");
    for (const [provider, entry] of Object.entries(saved)) {
      if (entry && typeof entry.updatedAt === "number") limits[provider] = entry;
    }
  } catch {
    // Bozuk kayıt: boş başlanır, ilk statusline'da üzerine yazılır.
  }
  return limits;
}

function toWindow(raw) {
  if (!raw || typeof raw.used_percentage !== "number" || typeof raw.resets_at !== "number") return undefined;
  return { usedPercent: raw.used_percentage, resetsAt: raw.resets_at * 1000 };
}

function sameWindow(a, b) {
  return a?.usedPercent === b?.usedPercent && a?.resetsAt === b?.resetsAt;
}

// Değişiklik yayınlanmalıysa true döner.
function applyClaudeStatusline(payload) {
  const raw = payload?.rate_limits;
  if (!raw) return false;
  const fiveHour = toWindow(raw.five_hour);
  const sevenDay = toWindow(raw.seven_day);
  if (!fiveHour && !sevenDay) return false;
  const all = load();
  const prev = all["claude-code"];
  const now = Date.now();
  all["claude-code"] = { provider: "claude-code", fiveHour, sevenDay, updatedAt: now };
  const changed = !prev || !sameWindow(prev.fiveHour, fiveHour) || !sameWindow(prev.sevenDay, sevenDay);
  if (!changed && now - lastPublished < REFRESH_INTERVAL_MS) return false;
  lastPublished = now;
  setSetting(SETTINGS_KEY, JSON.stringify(all));
  return true;
}

// Codex (2026-11-07 spike, ücretsiz hesap): her turun token_count olayında
//   rate_limits: { primary: { used_percent: 4, window_minutes: 43200, resets_at: 1796665793 },
//                  secondary: null, plan_type: "free", … }
// Ücretli planlarda pencereler farklı olabilir (5 saat / hafta) — süreyi
// sabitlemek yerine her pencere kendi dakikasıyla saklanır, arayüz etiketi
// ondan üretir. resets_at saniye.
function toCodexWindow(raw) {
  if (!raw || typeof raw.used_percent !== "number" || typeof raw.resets_at !== "number") return undefined;
  return { usedPercent: raw.used_percent, resetsAt: raw.resets_at * 1000, minutes: typeof raw.window_minutes === "number" ? raw.window_minutes : undefined };
}

function applyCodexRateLimits(raw) {
  const windows = [toCodexWindow(raw?.primary), toCodexWindow(raw?.secondary)].filter(Boolean);
  if (windows.length === 0) return false;
  const all = load();
  const prev = all.codex;
  const now = Date.now();
  all.codex = { provider: "codex", windows, plan: typeof raw.plan_type === "string" ? raw.plan_type : undefined, updatedAt: now };
  const same = prev?.windows?.length === windows.length && windows.every((w, i) => sameWindow(prev.windows[i], w));
  if (same && now - lastPublished < REFRESH_INTERVAL_MS) return false;
  lastPublished = now;
  setSetting(SETTINGS_KEY, JSON.stringify(all));
  return true;
}

// Aynı veri açılışta `codex app-server`'ın account/rateLimits/read
// cevabından da gelir (main/accounts.js, 2026-11-23 spike: { primary:
// { usedPercent: 5, windowDurationMins: 43200, resetsAt: 1796665793 },
// secondary: null, planType: "free" }) — ajan çalışmadan da dolu olsun diye.
function applyCodexAppServerLimits(snapshot) {
  const toRaw = (w) => w && { used_percent: w.usedPercent, window_minutes: w.windowDurationMins ?? undefined, resets_at: w.resetsAt };
  return applyCodexRateLimits({ primary: toRaw(snapshot?.primary), secondary: toRaw(snapshot?.secondary), plan_type: snapshot?.planType ?? undefined });
}

// Gemini (2026-11-23): yüzde yok, sadece "limit doldu" (main/narration.js
// collectGeminiQuota). Aynı modelden başarılı cevap gelince kalkar; süre
// dolunca arayüz kendisi gizler (components/UsageLimits.tsx).

function applyGeminiQuota(hit, okModel) {
  const all = load();
  const prev = all.gemini?.exhausted;
  let next = prev;
  if (hit) {
    next = { at: hit.at, resetsAt: hit.resetsAt, model: hit.model, fallbackModel: hit.fallbackModel };
  } else if (prev && okModel) {
    // Model bilinmiyorsa yedek model dışındaki her cevap limitin açıldığını gösterir.
    const reopened = prev.model ? okModel === prev.model : okModel !== prev.fallbackModel;
    if (reopened) next = undefined;
  }
  if (next === prev) return false;
  if (next) all.gemini = { provider: "gemini", exhausted: next, updatedAt: Date.now() };
  else delete all.gemini;
  setSetting(SETTINGS_KEY, JSON.stringify(all));
  return true;
}

// Gemini = Antigravity CLI (2026-12-02): `agy -p "/usage"` grupları
// (main/accounts.js readGeminiUsage). Her grupta 5 saatlik ve haftalık pencere,
// kalan oran (0–1). Gemini modelleri grubu alt şeritte (fiveHour/sevenDay),
// diğer gruplar (Antigravity'deki Claude/GPT) ayrıntıda (`groups`).
function toAgyWindow(bucket) {
  if (!bucket || typeof bucket.remaining_fraction !== "number") return undefined;
  const resetsAt = Date.parse(bucket.reset_time);
  const used = Math.round((1 - bucket.remaining_fraction) * 1000) / 10;
  return { usedPercent: Math.max(0, Math.min(100, used)), resetsAt: Number.isFinite(resetsAt) ? resetsAt : 0 };
}

function agyGroup(group) {
  const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
  return {
    name: String(group?.name ?? ""),
    fiveHour: toAgyWindow(buckets.find((b) => b?.window === "5h")),
    sevenDay: toAgyWindow(buckets.find((b) => b?.window === "weekly")),
  };
}

function applyGeminiUsage(rawGroups) {
  const groups = (Array.isArray(rawGroups) ? rawGroups : []).map(agyGroup).filter((g) => g.fiveHour || g.sevenDay);
  if (groups.length === 0) return false;
  const mainIndex = Math.max(0, groups.findIndex((g) => /gemini/i.test(g.name)));
  const [main] = groups.splice(mainIndex, 1);
  const all = load();
  const prev = all.gemini;
  const now = Date.now();
  // "limit doldu" kaydı (eski Gemini CLI okuyucusu) gerçek yüzdeyle değişir.
  all.gemini = { provider: "gemini", fiveHour: main.fiveHour, sevenDay: main.sevenDay, groups: groups.length ? groups : undefined, updatedAt: now };
  const same =
    prev &&
    sameWindow(prev.fiveHour, main.fiveHour) &&
    sameWindow(prev.sevenDay, main.sevenDay) &&
    JSON.stringify(prev.groups ?? []) === JSON.stringify(groups) &&
    !prev.exhausted;
  if (same && now - lastPublished < REFRESH_INTERVAL_MS) return false;
  lastPublished = now;
  setSetting(SETTINGS_KEY, JSON.stringify(all));
  return true;
}

function listLimits() {
  return Object.values(load());
}

module.exports = { applyClaudeStatusline, applyCodexRateLimits, applyCodexAppServerLimits, applyGeminiQuota, applyGeminiUsage, listLimits };
