"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { AccountLimits, EngineAccount, GeminiQuotaHit, UsageLimitWindow } from "@/types";
import { cliLabel } from "@/lib/agentOptions";
import { locale, tx } from "@/lib/i18n";

// Alt şeridin sağ ucu (2026-11-02, kullanıcı seçimi): bağlı her hesap için
// 5 saatlik ve haftalık limit. Veri sadece ajanlar çalıştıkça tazelenir
// (main/limits.js) — boştayken son bilinen değer gösterilir, sıfırlanma anı
// geçmiş pencere 0 sayılır. Üzerine gelince sıfırlanma zamanları açılır.
// 2026-11-23: Codex açılışta da okunur (main/accounts.js).
// 2026-12-02: Gemini = Antigravity CLI; kota `agy -p "/usage"`tan açılışta ve
// her tur sonunda (main/limits.js applyGeminiUsage). Gemini modelleri alt
// şeritte, Antigravity'nin diğer kota grupları (Claude/GPT) ayrıntıda.
// Henüz okunmadıysa "veri yok"; eski Gemini CLI'dan kalma "limit doldu" kaydı
// gerçek veri gelince kalkar.

// Kullanıcı seçimi: %80'de vurgu (sarı), %95'te tehlike (kırmızı).
const WARN_PERCENT = 80;
const DANGER_PERCENT = 95;
// "N dk önce" ve sıfırlanma geri sayımı için.
const TICK_MS = 30_000;
// Google süre vermediyse "limit doldu" bu kadar sonra kalkar (Gemini
// kotaları günlük). Aynı modelden cevap gelirse main daha önce kaldırır.
const GEMINI_HIT_TTL_MS = 24 * 60 * 60 * 1000;

function activeGeminiHit(limits: AccountLimits[], now: number): GeminiQuotaHit | undefined {
  const hit = limits.find((l) => l.provider === "gemini")?.exhausted;
  if (!hit) return undefined;
  return now < (hit.resetsAt ?? hit.at + GEMINI_HIT_TTL_MS) ? hit : undefined;
}

function geminiHitText(hit: GeminiQuotaHit, now: number): string {
  const parts = [hit.model ? tx("{model} için limit doldu.", { model: hit.model }) : tx("Limit doldu.")];
  if (hit.fallbackModel) parts.push(tx("Gemini {model} ile devam ediyor.", { model: hit.fallbackModel }));
  parts.push(hit.resetsAt ? `${formatResetIn({ usedPercent: 100, resetsAt: hit.resetsAt }, now, true)}.` : tx("Açılma zamanını Google bildirmedi; Gemini kotaları genelde günlük sıfırlanır."));
  return parts.join(" ");
}

function levelColor(percent: number): string | undefined {
  if (percent >= DANGER_PERCENT) return "var(--color-danger)";
  if (percent >= WARN_PERCENT) return "var(--color-accent)";
  return undefined;
}

// Sıfırlanma anı geçtiyse pencere yeniden başlamıştır; yeni değer ilk ajan
// cevabıyla gelir.
function effectivePercent(w: UsageLimitWindow, now: number): number {
  return now >= w.resetsAt ? 0 : Math.round(w.usedPercent);
}

// `opens`: Gemini kotası için "sıfırlanır" yerine "açılır".
function formatResetIn(w: UsageLimitWindow, now: number, opens = false): string {
  // Antigravity hiç kullanılmamış pencerede sıfırlanma anı vermiyor (1970 → 0).
  if (w.resetsAt <= 0) return tx("henüz kullanılmadı");
  const ms = w.resetsAt - now;
  if (ms <= 0) return tx("sıfırlandı");
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return opens ? tx("{m} dk sonra açılır", { m: min }) : tx("{m} dk sonra sıfırlanır", { m: min });
  if (min < 24 * 60) {
    const vars = { h: Math.floor(min / 60), m: min % 60 };
    return opens ? tx("{h} sa {m} dk sonra açılır", vars) : tx("{h} sa {m} dk sonra sıfırlanır", vars);
  }
  // Haftalık pencere aynı haftanın gününe denk gelebiliyor — tarih de yazılır.
  const at = new Date(w.resetsAt).toLocaleString(locale(), { day: "numeric", month: "short", weekday: "short", hour: "2-digit", minute: "2-digit" });
  return opens ? tx("{at}'de açılır", { at }) : tx("{at}'de sıfırlanır", { at });
}

function formatAgo(ts: number, now: number): string {
  const sec = Math.max(0, (now - ts) / 1000);
  if (sec < 60) return tx("şimdi");
  if (sec < 3600) return tx("{n} dk önce", { n: Math.floor(sec / 60) });
  if (sec < 86400) return tx("{n} sa önce", { n: Math.floor(sec / 3600) });
  return tx("{n} g önce", { n: Math.floor(sec / 86400) });
}

function Meter({ label, window: w, now }: { label: string; window: UsageLimitWindow; now: number }) {
  const percent = effectivePercent(w, now);
  const color = levelColor(percent);
  return (
    <span className="flex items-center gap-[7px]" style={color ? { color } : undefined}>
      {label}
      <span className="relative h-[5px] w-[46px] overflow-hidden rounded-full bg-line">
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${Math.min(100, percent)}%`, background: color ?? "var(--color-fg-subtle)" }}
        />
      </span>
      {/* Sabit genişlik: yüzde değişince yanındaki ölçer kaymasın (mono yazı). */}
      <span className={`min-w-[4ch] ${color ? "" : "text-fg-muted"}`}>{percent}%</span>
    </span>
  );
}

function DetailRow({ label, window: w, now }: { label: string; window: UsageLimitWindow; now: number }) {
  const percent = effectivePercent(w, now);
  return (
    <div className="flex items-baseline gap-[10px]">
      <span className="w-[64px] flex-none text-fg-muted">{label}</span>
      <span className="w-[34px] flex-none text-right" style={{ color: levelColor(percent) ?? "var(--color-fg-soft)" }}>
        {percent}%
      </span>
      <span className="text-fg-faint">{formatResetIn(w, now)}</span>
    </div>
  );
}

// Gösterilecek pencereler: Claude'da sabit iki pencere, Codex'te süresi
// plana göre değişen liste (ücretsiz hesapta tek, 30 günlük).
function windowsOf(l: AccountLimits): { short: string; long: string; window: UsageLimitWindow }[] {
  const out: { short: string; long: string; window: UsageLimitWindow }[] = [];
  if (l.fiveHour) out.push({ short: tx("{n} sa", { n: 5 }), long: tx("{n} saatlik", { n: 5 }), window: l.fiveHour });
  if (l.sevenDay) out.push({ short: tx("hafta"), long: tx("Haftalık"), window: l.sevenDay });
  for (const w of l.windows ?? []) out.push({ ...windowLabel(w.minutes), window: w });
  return out;
}

function windowLabel(minutes: number | undefined): { short: string; long: string } {
  if (!minutes) return { short: tx("limit"), long: tx("Limit") };
  if (minutes === 10080) return { short: tx("hafta"), long: tx("Haftalık") };
  if (minutes < 1440) {
    const h = Math.round(minutes / 60);
    return { short: tx("{n} sa", { n: h }), long: tx("{n} saatlik", { n: h }) };
  }
  const d = Math.round(minutes / 1440);
  return d === 1 ? { short: tx("gün"), long: tx("Günlük") } : { short: tx("{n} g", { n: d }), long: tx("{n} günlük", { n: d }) };
}

export function UsageLimits({ limits, accounts }: { limits: AccountLimits[]; accounts: EngineAccount[] }) {
  const [now, setNow] = useState(() => Date.now());
  // Alt şerit (panel-card) taşanı kırpıyor — ayrıntı kutusu fixed açılır
  // (NotificationBell'deki gibi), konum açılırken ölçülür.
  const [anchor, setAnchor] = useState<{ bottom: number; right: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const shown = limits.map((l) => ({ ...l, list: windowsOf(l) })).filter((l) => l.list.length > 0);
  const geminiHit = activeGeminiHit(limits, now);
  const geminiNoData = !geminiHit && !shown.some((l) => l.provider === "gemini") && accounts.some((a) => a.cli === "gemini" && a.loggedIn);
  if (shown.length === 0 && !geminiHit && !geminiNoData) return null;

  function open() {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ bottom: window.innerHeight - rect.top + 8, right: window.innerWidth - rect.right });
  }

  return (
    // Tıklanmaz; klavyeyle de ayrıntı açılabilsin diye odaklanabilir.
    <div
      ref={wrapRef}
      tabIndex={0}
      onMouseEnter={open}
      onMouseLeave={() => setAnchor(null)}
      onFocus={open}
      onBlur={() => setAnchor(null)}
      className="ml-auto flex items-center outline-none"
      aria-label={tx("Abonelik limitleri")}
    >
      {/* Hesaplar ince bir çizgiyle ayrılır; ölçerler arasında nokta yerine
          boşluk — sıkışık görünüyordu (2026-11-30). */}
      {shown.map((l, i) => (
        <Fragment key={l.provider}>
          {i > 0 && <span className="mx-[16px] h-[12px] w-px flex-none bg-line" aria-hidden />}
          <span className="flex items-center gap-[14px]">
            <span className="font-sans font-medium text-fg-subtle">{cliLabel(l.provider)}</span>
            {l.list.map((w) => (
              <Meter key={w.short} label={w.short} window={w.window} now={now} />
            ))}
          </span>
        </Fragment>
      ))}
      {(geminiHit || geminiNoData) && (
        <>
          {shown.length > 0 && <span className="mx-[16px] h-[12px] w-px flex-none bg-line" aria-hidden />}
          <span className="flex items-center gap-[14px]">
            <span className="font-sans font-medium text-fg-subtle">{cliLabel("gemini")}</span>
            {geminiHit ? <span className="text-danger">{tx("limit doldu")}</span> : <span className="text-fg-ghost">{tx("veri yok")}</span>}
          </span>
        </>
      )}

      {anchor && (
        <div className="popover-card fixed z-50 flex w-max min-w-[300px] flex-col gap-[10px] px-[12px] py-[10px]" style={{ bottom: anchor.bottom, right: anchor.right }}>
          {shown.map((l) => (
            <div key={l.provider} className="flex flex-col gap-[5px]">
              <span className="font-display text-[12px] font-semibold text-fg-strong">
                {cliLabel(l.provider)}
                {l.plan && <span className="ml-[6px] font-sans text-[10.5px] font-normal text-fg-faint">{l.plan}</span>}
              </span>
              {l.list.map((w) => (
                <DetailRow key={w.long} label={w.long} window={w.window} now={now} />
              ))}
              {l.groups?.map((g) => (
                <div key={g.name} className="mt-[3px] flex flex-col gap-[5px]">
                  <span className="text-[10.5px] text-fg-subtle">{g.name}</span>
                  {g.fiveHour && <DetailRow label={tx("{n} saatlik", { n: 5 })} window={g.fiveHour} now={now} />}
                  {g.sevenDay && <DetailRow label={tx("Haftalık")} window={g.sevenDay} now={now} />}
                </div>
              ))}
              <span className="text-[10.5px] text-fg-ghost">
                {tx("son güncelleme: {ago} · {when} tazelenir", {
                  ago: formatAgo(l.updatedAt, now),
                  when: l.provider === "codex" || l.provider === "gemini" ? tx("açılışta ve ajanlar çalıştıkça") : tx("ajanlar çalıştıkça"),
                })}
              </span>
            </div>
          ))}
          {(geminiHit || geminiNoData) && (
            <div className="flex max-w-[300px] flex-col gap-[5px]">
              <span className="font-display text-[12px] font-semibold text-fg-strong">{cliLabel("gemini")}</span>
              {geminiHit ? (
                <>
                  <span className="text-[11px] leading-[1.45] text-danger">{geminiHitText(geminiHit, now)}</span>
                  <span className="text-[10.5px] text-fg-ghost">{tx("{ago} doldu · yüzde bilgisi yok", { ago: formatAgo(geminiHit.at, now) })}</span>
                </>
              ) : (
                <span className="text-[11px] leading-[1.45] text-fg-faint">
                  {tx("Kota henüz okunmadı. Antigravity CLI'dan açılışta ve her tur sonunda okunur.")}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
