"use client";

import type { AgentStatus } from "@/types";
import { tx } from "@/lib/i18n";

interface StatusMarkProps {
  status: AgentStatus;
  /** Ajanın açık oturumu var mı — boştaki açık oturum "iş bitti" görünür. */
  live: boolean;
  size?: number;
}

// Durum renkle değil şekille de ayrışır.
// 2026-12-02 (kullanıcı isteği): renkler rol renginden değil, proje ışığıyla
// (WorkspaceLight) aynı dilden — "Genel" rolün gri nabzı çalıştığını
// söylemiyordu:
//   koşuyor             → dolu daire, sarı, yanıp sönen
//   iş bitti (oturum açık) → dolu daire, yeşil
//   onay bekliyor       → kare, yeşil, yanıp sönen (seni bekliyor)
//   hata                → üçgen, kırmızı
//   oturum yok          → içi boş halka
export function StatusMark({ status, live, size = 8 }: StatusMarkProps) {
  if (status === "working") return <Dot size={size} color="var(--color-accent)" pulse title={tx("çalışıyor")} />;
  if (status === "awaiting_approval") return <Dot size={size} color="var(--color-ok)" pulse square title={tx("seni bekliyor")} />;
  if (status === "error") {
    return (
      <span
        title={tx("hata")}
        className="block flex-none"
        style={{
          width: 0,
          height: 0,
          borderLeft: `${size / 2}px solid transparent`,
          borderRight: `${size / 2}px solid transparent`,
          borderBottom: `${size}px solid var(--color-danger)`,
        }}
      />
    );
  }
  if (live) return <Dot size={size} color="var(--color-ok)" title={tx("iş bitti")} />;
  return <span title={tx("oturum yok")} className="block flex-none rounded-full" style={{ width: size, height: size, boxShadow: "inset 0 0 0 1.5px var(--color-fg-ghost)" }} />;
}

function Dot({ size, color, pulse = false, square = false, title }: { size: number; color: string; pulse?: boolean; square?: boolean; title: string }) {
  return (
    <span
      title={title}
      className={`block flex-none ${square ? "rounded-[1.5px]" : "rounded-full"} ${pulse ? "animate-pulse motion-reduce:animate-none" : ""}`}
      style={{ width: size, height: size, background: color, boxShadow: `0 0 6px ${color}` }}
    />
  );
}
