// main process'in ürettiği metinler (ajan durumu, bildirimler, hesaplar)
// Türkçe kalıplarla gelir: main/activity.js describeTool, main.js notify,
// main/accounts.js. Main dili bilmez ve kayıtlı bildirim metni sonradan
// değişmez; çeviri gösterilirken yapılır, dil değişince anında uyar. Kalıp
// tanınmazsa metin olduğu gibi kalır (ajanın kendi sorusu, araç adı…).
// Main'deki bir metin değişirse buradaki kalıp da güncellenmeli.

import type { AccountsResult, AgentActivity, AppNotification, LanguageId } from "@/types";
import { getLanguage } from "@/lib/i18n";

// Birebir metinler.
const EXACT: Record<string, string> = {
  "Başlıyor…": "Starting…",
  "Onay bekliyor": "Waiting for approval",
  "Plan hazır, onayını bekliyor": "Plan ready, waiting for your approval",
  "Senden yanıt bekliyor": "Waiting for your reply",
  "Oturum kapandı, görev tamamlanmadı": "Session closed, task not finished",
  "Ajan bir soru soruyor": "The agent has a question",
  "Geri almak için Takip'teki kartında “Geri al”.": "To undo, use “Undo” on its card in Activity.",
  "Claude hesabı": "Claude account",
  "ChatGPT hesabı": "ChatGPT account",
  "Google hesabı (Antigravity)": "Google account (Antigravity)",
  "API anahtarı": "API key",
  "Giriş durumu okunamadı.": "Couldn't read the sign-in status.",
  // main/workspace.js GIT_MISSING
  "Git bulunamadı — ajanlar kendi git çalışma kopyasında çalışır, git olmadan başlatılamaz. Git'i kurup Parlane'i yeniden aç.":
    "Git not found — each agent works in its own git working copy, so it can't start without git. Install Git and reopen Parlane.",
};

// main.js ATTENTION_LABELS ("<ajan> onay bekliyor").
const ATTENTION_LABELS: Record<string, string> = {
  "onay bekliyor": "is waiting for approval",
  "soru soruyor": "has a question",
  "planını onaylamanı bekliyor": "is waiting for you to approve its plan",
  "seni bekliyor": "is waiting for you",
  "API hatası aldı": "got an API error",
};

// Değişkenli kalıplar; $1, $2 yakalanan parçalar. "Onay bekliyor — <araç>" içteki aracı da çevirir.
const PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Düzenliyor: ([\s\S]*)$/, (m) => `Editing: ${m[1]}`],
  [/^Yazıyor: ([\s\S]*)$/, (m) => `Writing: ${m[1]}`],
  [/^Okuyor: ([\s\S]*)$/, (m) => `Reading: ${m[1]}`],
  [/^Komut: ([\s\S]*)$/, (m) => `Running: ${m[1]}`],
  [/^Arıyor: ([\s\S]*)$/, (m) => `Searching: ${m[1]}`],
  [/^Onay bekliyor — ([\s\S]*)$/, (m) => `Waiting for approval — ${mainText(m[1], "en")}`],
  [/^([\s\S]+) görevi bitirdi, incelemende$/, (m) => `${m[1]} finished its task, ready for your review`],
  [/^([\s\S]+) görevi bitirdi, otomatik birleştirildi$/, (m) => `${m[1]} finished its task, auto-merged`],
  [/^([\s\S]+) işini bitirdi, otomatik birleştirildi$/, (m) => `${m[1]} finished its work, auto-merged`],
  [/^([\s\S]+) görevi otomatik birleştirilemedi, incelemende$/, (m) => `${m[1]}'s task couldn't be auto-merged, ready for your review`],
  [/^([\s\S]+): AI denetimi başlatılamadı, iş incelemende$/, (m) => `${m[1]}: AI review couldn't start, work is ready for your review`],
  [/^"([^"]+)" komutu bulunamadı — bu motorun CLI'ı bilgisayarda kurulu mu\? Kurduysan Parlane'i yeniden aç\.$/, (m) => `"${m[1]}" command not found — is this engine's CLI installed on this computer? If you just installed it, reopen Parlane.`],
  [/^([\s\S]+): AI denetimi yapılamadı$/, (m) => `${m[1]}: AI review failed`],
  [/^([\s\S]+): AI denetimi (\d+) kritik sorun buldu, ajana düzeltmeye gönderildi$/, (m) => `${m[1]}: AI review found ${m[2]} critical issue(s), sent to the agent to fix`],
  [/^([\s\S]+): AI denetimi (\d+) kritik sorun buldu$/, (m) => `${m[1]}: AI review found ${m[2]} critical issue(s)`],
];

export function mainText(text: string, lang?: LanguageId): string;
export function mainText(text: string | undefined, lang?: LanguageId): string | undefined;
export function mainText(text: string | undefined, lang: LanguageId = getLanguage()): string | undefined {
  if (!text || lang !== "en") return text;
  if (text in EXACT) return EXACT[text];
  for (const [re, fn] of PATTERNS) {
    const m = text.match(re);
    if (m) return fn(m);
  }
  // "<ajan> <etiket>" — ajan adı boşluk içerebilir, etiket sondan aranır.
  for (const [tr, en] of Object.entries(ATTENTION_LABELS)) {
    if (text.endsWith(` ${tr}`)) return `${text.slice(0, -tr.length - 1)} ${en}`;
  }
  return text;
}

export function localizeActivity(a: AgentActivity, lang: LanguageId): AgentActivity {
  if (lang !== "en") return a;
  return { ...a, current: mainText(a.current, lang), attention: a.attention && { ...a.attention, message: mainText(a.attention.message, lang) } };
}

export function localizeNotification(n: AppNotification, lang: LanguageId): AppNotification {
  if (lang !== "en") return n;
  return { ...n, title: mainText(n.title, lang), body: mainText(n.body, lang) };
}

export function localizeAccounts(r: AccountsResult | null, lang: LanguageId): AccountsResult | null {
  if (!r || lang !== "en") return r;
  return { ...r, accounts: r.accounts.map((a) => ({ ...a, method: mainText(a.method, lang), note: mainText(a.note, lang) })) };
}
