"use client";

import type { WorkspaceLightInfo, WorkspaceLightState } from "@/types";
import { tx } from "@/lib/i18n";

interface WorkspaceLightProps {
  light?: WorkspaceLightInfo;
  size?: number;
}

// Çoklu workspace durum ışığı (kullanıcı isteği, 2026-09-09; renkler
// 2026-11-06'da, sonra 2026-11-30'da yeniden düzenlendi): birden fazla proje açıkken, o
// workspace'in menüsü kapalı olsa bile ne durumda olduğunu görebilmek için.
// Renkler STATUS_DOT (lib/status.ts) ile aynı anlamda:
//
//   sarı, yanıp sönen    → bir agent şu an çalışıyor
//   yeşil, yanıp sönen   → iş bitti, kullanıcıyı bekliyor (onay/inceleme/boşta oturum)
//   kırmızı, yanıp sönen → bir agent hata verdi (api_error)
//   sönük gri            → boşta
//
// Renk tek başına anlam taşımasın diye her durumun `title`'ı da var
// (erişilebilirlik).
const LOOK: Record<Exclude<WorkspaceLightState, "idle">, { color: string; title: (n: number) => string }> = {
  working: { color: "var(--color-accent)", title: (n) => tx("{n} agent çalışıyor", { n }) },
  waiting: { color: "var(--color-ok)", title: (n) => tx("{n} agent/iş seni bekliyor", { n }) },
  error: { color: "var(--color-danger)", title: (n) => tx("{n} agent hata verdi", { n }) },
};

export function WorkspaceLight({ light, size = 7 }: WorkspaceLightProps) {
  if (!light || light.state === "idle") {
    return (
      <span
        title={tx("boşta")}
        className="block flex-none rounded-full"
        style={{ width: size, height: size, boxShadow: "inset 0 0 0 1.5px var(--color-line-strong)" }}
      />
    );
  }

  const look = LOOK[light.state];
  return (
    <span
      title={look.title(light.count)}
      className="block flex-none animate-pulse rounded-full motion-reduce:animate-none"
      style={{ width: size, height: size, background: look.color, boxShadow: `0 0 6px ${look.color}` }}
    />
  );
}
