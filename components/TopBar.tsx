"use client";

import { useEffect, useState } from "react";
import { PanelLeft, PanelRight, Plus } from "lucide-react";
import type { AppNotification } from "@/types";
import { tx } from "@/lib/i18n";
import { isMac, shortcutLabel } from "@/lib/platform";
import { BrandMark } from "./BrandMark";
import { NotificationBell } from "./NotificationBell";

// Tek üst bar (2026-10-28, kullanıcı isteği): eskiden ayrı bir başlık çubuğu
// (proje adı, branch, onay, zil) + altında sekme şeridi vardı. Proje adı zaten
// soldaki WORKSPACES listesinde, iki satır yer kaplıyordu — hepsi bu satırda:
// solda marka, sağda durum ve bildirimler.
//
// 2026-11-02 (kullanıcı seçimi, "kenar ikonları"): Takip, kontrol ettiği
// kenarda küçük bir panel ikonu (soldaki kenar çubuğu düğmesinin aynası);
// Önizleme üst bardan kalktı, sekme şeridinde.
// 2026-11-18: ortadaki Chat/Code geçişi kalktı — Chat sekmesi kaldırıldı
// (kullanıcı kararı), tek görünüm kaldı.
// 2026-11-20 (kullanıcı seçimi): Önizleme ve Belgeler sekme şeridinden geri
// geldi, dal çipinin solunda (`tools`, ProjectTools).
// 2026-11-20: bar pencerenin başlık çubuğu da (globals.css .app-topbar,
// main.js titleBarOverlay): boş yerinden sürüklenir, Windows'ta sağda pencere
// düğmelerine yer bırakır.
// 2026-12-04: kart değil, pencerenin
// en üstünde kenardan kenara şerit; macOS'ta trafik ışıkları solunda. Ortada
// ⌘K çubuğu (kısayol ekranda görünmüyordu), "N onay bekliyor" tıklanır,
// "N çalışan" sayacı gitti (alttaki durum şeridinde zaten var).
// 2026-12-05 (kullanıcı kararı): dal çipi ("main") kalktı — hemen hep aynı
// dalı gösteriyordu, tıklanmıyordu, yeşil noktası hiç değişmiyordu.

const BRAND_NAME = "Parlane";

// macOS trafik ışıklarının (main.js trafficLightPosition x:14) kapladığı yer + nefes payı.
const TRAFFIC_LIGHTS_PAD = 78;

/** Ortadaki ⌘K çubuğunun o anki işi: ajan varsa iş ver, yoksa önce ajan, proje de yoksa proje. */
export type CommandBarMode = "task" | "agent" | "workspace";

interface TopBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** Kapalıyken düğmenin üstüne gelince kenar çubuğu süzülerek açılır, çekilince kapanır. */
  onPeekSidebar: (open: boolean) => void;
  boardOpen: boolean;
  onToggleBoard: () => void;
  /** Sağdaki "N onay bekliyor" — ana koda girmemiş değişikliği olan ajan sayısı. */
  reviewCount: number;
  /** "N onay bekliyor"a tıklama: incelemeyi açar (AgentWorkspace hangisini seçeceğine karar verir). */
  onOpenReview: () => void;
  /** Takip düğmesinin rozeti — onay/soru/plan bekleyen ajan sayısı. */
  attentionCount: number;
  commandMode: CommandBarMode;
  /** ⌘K ile aynı iş (useAgentWorkspace runCommandBar). */
  onCommand: () => void;
  notifications: AppNotification[];
  workspaceNameOf: (path: string | undefined) => string | undefined;
  onOpenNotification: (n: AppNotification) => void;
  onMarkAllNotificationsRead: () => void;
  /** Proje araçları (Önizleme, Belgeler) — "N onay bekliyor"un solunda. */
  tools?: React.ReactNode;
}

const COMMAND_LABEL: Record<CommandBarMode, () => string> = {
  task: () => tx("Yeni iş ver…"),
  agent: () => tx("Önce bir agent ekle…"),
  workspace: () => tx("Önce bir proje aç…"),
};

export function TopBar({
  sidebarOpen,
  onToggleSidebar,
  onPeekSidebar,
  boardOpen,
  onToggleBoard,
  reviewCount,
  onOpenReview,
  attentionCount,
  commandMode,
  onCommand,
  notifications,
  workspaceNameOf,
  onOpenNotification,
  onMarkAllNotificationsRead,
  tools,
}: TopBarProps) {
  // Üst bar ancak veriler yüklenince çizilir (AgentWorkspace), statik
  // export'ta yok — platformu render'da okumak hydration farkı doğurmaz.
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => window.api.on("window:fullscreen", setFullscreen), []);
  const padLeft = isMac() && !fullscreen ? TRAFFIC_LIGHTS_PAD : 12;
  const commandLabel = COMMAND_LABEL[commandMode]();

  return (
    <div
      className="app-topbar flex h-[40px] flex-none items-center gap-[12px] border-b border-edge bg-surface"
      style={{ paddingLeft: padLeft }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-[10px]">
        <button
          onClick={onToggleSidebar}
          onMouseEnter={() => !sidebarOpen && onPeekSidebar(true)}
          onMouseLeave={() => onPeekSidebar(false)}
          aria-pressed={sidebarOpen}
          aria-label={tx("Kenar çubuğunu aç/kapat")}
          className="flex h-[26px] w-[26px] flex-none items-center justify-center rounded-[5px] transition-colors hover:bg-hover"
        >
          <PanelLeft size={15} strokeWidth={1.8} className="text-fg-subtle" />
        </button>
        <div className="flex min-w-0 items-center gap-[8px]">
          <BrandMark size={18} />
          <span className="truncate font-display text-[14px] font-bold tracking-[-0.02em] text-fg-strong">{BRAND_NAME}</span>
        </div>
      </div>

      {/* Ortada: pencereye göre ortalı (iki yan eşit pay alır); sağ taraf
          sığmazsa sol daralır, çubuk kayar ama üstüne binilmez. */}
      <button
        onClick={onCommand}
        title={`${commandLabel} (${shortcutLabel("K")})`}
        className="command-bar flex h-[26px] w-[260px] flex-none items-center gap-[8px] rounded-[5px] border border-line bg-field pr-[4px] pl-[9px] text-[12px] text-fg-faint transition-colors hover:border-line-strong hover:bg-hover hover:text-fg-subtle"
      >
        <Plus size={13} strokeWidth={1.9} className="flex-none" />
        <span className="command-label min-w-0 flex-1 truncate text-left">{commandLabel}</span>
        <kbd className="flex h-[18px] flex-none items-center rounded-[4px] border border-line-soft bg-raised px-[5px] font-mono text-[10px] text-fg-subtle">
          {shortcutLabel("K")}
        </kbd>
      </button>

      <div className="flex flex-1 items-center justify-end gap-[12px]">
        {tools}

        {reviewCount > 0 && (
          <button
            onClick={onOpenReview}
            title={tx("Değişiklikleri incele")}
            className="flex flex-none items-center gap-[7px] rounded-[5px] bg-accent px-[11px] py-[5px] text-[11.5px] font-semibold whitespace-nowrap text-accent-text transition-colors hover:bg-accent-hover"
          >
            <span className="h-[5px] w-[5px] rounded-full bg-accent-text" />
            {tx("{n} onay bekliyor", { n: reviewCount })}
          </button>
        )}

        <div className="h-[18px] w-px flex-none bg-line" />
        <NotificationBell
          notifications={notifications}
          workspaceNameOf={workspaceNameOf}
          onOpen={onOpenNotification}
          onMarkAllRead={onMarkAllNotificationsRead}
        />

        {/* Takip: sağ kenar paneli — soldaki kenar çubuğu düğmesinin aynası.
            Rozet, onay/soru/plan bekleyen ajan sayısı (kapalıyken de görünür). */}
        <button
          onClick={onToggleBoard}
          aria-pressed={boardOpen}
          aria-label={tx("Takip panelini aç/kapat")}
          title={attentionCount > 0 ? tx("Takip — {n} ajan seni bekliyor", { n: attentionCount }) : tx("Takip panelini aç/kapat")}
          className="relative flex h-[26px] w-[26px] flex-none items-center justify-center rounded-[5px] transition-colors hover:bg-hover"
          style={boardOpen ? { background: "var(--color-accent-tint)" } : undefined}
        >
          <PanelRight size={15} strokeWidth={1.8} style={{ color: boardOpen ? "var(--color-accent)" : "var(--color-fg-subtle)" }} />
          {attentionCount > 0 && (
            <span className="absolute -top-[3px] -right-[4px] flex h-[14px] min-w-[14px] items-center justify-center rounded-[4px] bg-accent px-[3px] font-mono text-[9px] font-bold text-accent-text">
              {attentionCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
