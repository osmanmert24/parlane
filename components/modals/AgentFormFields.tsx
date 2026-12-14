"use client";

import { ClipboardList, FilePenLine, Hand, Settings2, Sparkles } from "lucide-react";
import { EFFORT_OPTIONS } from "@/lib/agentOptions";
import type { AgentEffort, LivePermissionMode } from "@/types";
import { tx } from "@/lib/i18n";

// Ajan ayarlarının ortak parçaları (efor ölçeği, izin ikonları). Açılmış
// ajanın model/efor/izin modu terminal panosundaki çipten değişiyor
// (ModelChip), ad kenar çubuğunda sağ tık → Yeniden adlandır — ayrı "Agent
// ayarları" penceresi 2026-10-29'da kaldırıldı. Ekleme penceresinin kendi
// alanları 2026-12-08'den beri AddAgentModal'da (açılır listeler). Köşeler ve
// yüzeyler uygulamanın "Keskin" dilinde (5px, düz yüzey, ince çizgi).

/** Efor seviye listesi: "Varsayılan" dışındakiler sırayla. */
export const EFFORT_LEVELS = EFFORT_OPTIONS.filter((o) => o.value !== "") as { value: AgentEffort; label: string }[];

/** 0 = varsayılan, 1–5 seviye. */
export function effortLevel(effort: AgentEffort | "" | undefined): number {
  return EFFORT_LEVELS.findIndex((l) => l.value === effort) + 1;
}

export const PERMISSION_ICONS: Record<LivePermissionMode | "", typeof Hand> = {
  "": Settings2,
  manual: Hand,
  acceptEdits: FilePenLine,
  auto: Sparkles,
  plan: ClipboardList,
};

/** Seçilebilir kart: seçiliyken sarı çerçeve + koyu sarı zemin. */
function choiceStyle(on: boolean): React.CSSProperties {
  return on
    ? { background: "var(--color-accent-tint)", borderColor: "var(--color-accent)" }
    : { background: "var(--color-field)", borderColor: "var(--color-line-soft)" };
}

const CHOICE = "relative rounded-[5px] border text-left transition-colors";
const CHOICE_IDLE = "hover:border-line-strong hover:bg-raised";

/**
 * Efor ölçeği: yükselen 5 çubuk + "Varsayılan". Model çipinin dar menüsü
 * "Varsayılan"ı bölüm başlığına alır (`inlineDefault={false}` +
 * `EffortDefaultButton`), yoksa "Çok yüksek" sığmıyor.
 */
export function EffortScale({
  value,
  onChange,
  inlineDefault = true,
  allowed,
}: {
  value: AgentEffort | "";
  onChange: (v: AgentEffort | "") => void;
  inlineDefault?: boolean;
  /** Codex: seçili modelin desteklediği seviyeler; Gemini: modelin sürümleri. Diğerleri soluk ve seçilemez. */
  allowed?: string[];
}) {
  const level = effortLevel(value);
  return (
    <div className="flex items-stretch gap-[4px]">
      {inlineDefault && <button
        onClick={() => onChange("")}
        aria-pressed={!level}
        className={`${CHOICE} flex flex-none items-center px-[10px] text-[11px] ${level ? `text-fg-muted ${CHOICE_IDLE}` : "font-medium text-accent-soft"}`}
        style={choiceStyle(!level)}
      >
        {tx("Varsayılan")}
      </button>}
      <div className="grid flex-1 grid-cols-5 gap-[3px]">
        {EFFORT_LEVELS.map((l, i) => {
          const filled = i < level;
          const on = i + 1 === level;
          const unsupported = !!allowed && !allowed.includes(l.value);
          return (
            <button
              key={l.value}
              onClick={() => onChange(l.value)}
              disabled={unsupported}
              aria-pressed={on}
              title={unsupported ? tx("{level} — bu model desteklemiyor", { level: l.label }) : l.label}
              className="group flex min-w-0 flex-col items-stretch justify-end gap-[5px] rounded-[5px] px-[3px] pt-[6px] pb-[4px] transition-colors enabled:hover:bg-raised disabled:cursor-not-allowed disabled:opacity-30"
            >
              <span className="flex h-[14px] items-end">
                <span
                  className="w-full rounded-[2px] transition-colors group-hover:bg-accent-hover"
                  style={{ height: 4 + i * 2.5, background: filled ? "var(--color-accent)" : "var(--color-hover-strong)" }}
                />
              </span>
              <span className={`truncate text-center text-[10px] ${on ? "font-semibold text-accent-soft" : "text-fg-faint group-hover:text-fg-muted"}`}>{l.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function EffortDefaultButton({ value, onChange }: { value: AgentEffort | ""; onChange: (v: AgentEffort | "") => void }) {
  const on = !value;
  return (
    <button
      onClick={() => onChange("")}
      aria-pressed={on}
      className="rounded-[4px] px-[6px] py-[1px] text-[10.5px] transition-colors hover:text-fg-muted"
      style={on ? { background: "var(--color-accent-tint)", color: "var(--color-accent-soft)" } : { color: "var(--color-fg-subtle)" }}
    >
      {tx("Varsayılan")}
    </button>
  );
}

/** Model çipindeki küçük gösterge: 5 çubuk, seviye kadarı dolu. 0 = hepsi boş. */
const BAR_HEIGHTS = [4, 6, 8, 10, 12];

export function EffortBars({ level }: { level: number }) {
  return (
    <span className="flex flex-none items-end gap-[1.5px]" aria-hidden>
      {BAR_HEIGHTS.map((height, i) => (
        <span key={height} className="w-[2.5px] rounded-[1px]" style={{ height, background: i < level ? "var(--color-accent)" : "var(--color-line-strong)" }} />
      ))}
    </span>
  );
}
