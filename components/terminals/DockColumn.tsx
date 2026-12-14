"use client";

import { useCallback } from "react";
import { createPortal } from "react-dom";
import { GripVertical, Maximize2, Minimize2, Minus, Square, X } from "lucide-react";
import type { DockControls, DockPanelId, DockSide } from "@/types";
import { dragResize } from "@/lib/dragResize";
import { usePresence } from "@/lib/motion";
import { tx } from "@/lib/i18n";

// Başlık yüksekliği; küçültülen panel tam bu kadar kalır.
const HEAD_HEIGHT = 36;
// flex-grow toplamı: oranlar arası geçişte toplam hep buna eşit, boşluk açılmaz.
const GROW_TOTAL = 1000;
const MIN_COLUMN_WIDTH = 260;
const MIN_CENTER_WIDTH = 340;
const MIN_SPLIT_SHARE = 0.15;
// globals.css --panel-gap: sütun genişliğine ayırıcı dahil.
const PANEL_GAP = 6;

export interface DockPanelEntry {
  id: DockPanelId;
  visible: boolean;
  render: (controls: DockControls) => React.ReactNode;
  onClose: () => void;
  onDragStart: (e: React.MouseEvent) => void;
}

interface DockColumnProps {
  side: DockSide;
  /** Üstten alta, gizli olanlar dahil (geçiş boyunca yerleri sabit kalsın). İçerik DockContent'te. */
  panels: DockPanelEntry[];
  width: number;
  split: number;
  collapsed: Record<DockPanelId, boolean>;
  maximized: DockPanelId | null;
  /**
   * Büyütülen panelin üst kenarı (CSS uzunluğu): sekme şeridinin altı —
   * panel orta alanı ezmek yerine şeridin altından katman olarak açılır, şerit
   * görünür kalır (2026-11-18, kullanıcı isteği — tam ekran önizlemeyle aynı).
   */
  maximizedTop: string;
  /** Şu an sürüklenen panel; soluk çizilir. */
  draggingId: DockPanelId | null;
  onResizeWidth: (width: number) => void;
  onResizeSplit: (share: number) => void;
}

// Panel içeriğinin kendi kutusu; sütunlar arasında taşınan bu (bkz. PtyTerminal
// CachedTerminal). Sütun değişince React ağacı sökülmez: açık kart, yazılan
// yanıt olduğu gibi kalır.
const hosts = new Map<DockPanelId, HTMLDivElement>();

function dockHost(id: DockPanelId): HTMLDivElement {
  let host = hosts.get(id);
  if (!host) {
    host = document.createElement("div");
    host.className = "flex min-h-0 min-w-0 flex-1 flex-col";
    hosts.set(id, host);
  }
  return host;
}

// İçerik panelin bulunduğu sütundan bağımsız, sabit bir yerde render edilir.
// Kapanırken geçiş bitene kadar takılı kalır.
export function DockContent({ panel, controls }: { panel: DockPanelEntry; controls: DockControls }) {
  const { mounted } = usePresence(panel.visible);
  return mounted ? createPortal(panel.render(controls), dockHost(panel.id)) : null;
}

// Yan panel sütunu (2026-11-09, kullanıcı isteği): Takip ve sohbet alt alta,
// terminal alanını ikisi birden tek sütun kadar daraltır. Sütun sol ya da sağda
// olabilir. Her zaman render edilir (kapalıyken genişliği 0): orta alanın React
// ağacındaki yeri değişip terminaller sökülmesin.
export function DockColumn({
  side,
  panels,
  width,
  split,
  collapsed,
  maximized,
  maximizedTop,
  draggingId,
  onResizeWidth,
  onResizeSplit,
}: DockColumnProps) {
  const anyVisible = panels.some((p) => p.visible);
  const ownsMaximized = !!maximized && panels.some((p) => p.id === maximized && p.visible);
  const open = anyVisible && (!maximized || ownsMaximized);
  const { mounted, shown, phase } = usePresence(open);

  const visible = panels.filter((p) => p.visible && (!maximized || p.id === maximized));
  const bothExpanded = visible.length === 2 && visible.every((p) => !collapsed[p.id]);

  const resizeWidth = dragResize(
    (e) => {
      const column = (e.currentTarget as HTMLElement).parentElement as HTMLElement;
      const row = column.parentElement as HTMLElement;
      const others = Array.from(row.children).filter((el) => el !== column && (el as HTMLElement).dataset.dockCol !== undefined);
      const occupied = others.reduce((sum, el) => sum + el.getBoundingClientRect().width, 0);
      return { x: e.clientX, w: column.getBoundingClientRect().width, max: row.getBoundingClientRect().width - occupied - MIN_CENTER_WIDTH };
    },
    (ev, s0) => {
      const delta = side === "right" ? s0.x - ev.clientX : ev.clientX - s0.x;
      onResizeWidth(Math.max(MIN_COLUMN_WIDTH, Math.min(s0.max, s0.w + delta)));
    }
  );

  const resizeSplit = dragResize(
    (e) => ({ y: e.clientY, top: ((e.currentTarget as HTMLElement).previousElementSibling as HTMLElement).getBoundingClientRect().height, total: ((e.currentTarget as HTMLElement).parentElement as HTMLElement).getBoundingClientRect().height }),
    (ev, s0) => onResizeSplit(Math.max(MIN_SPLIT_SHARE, Math.min(1 - MIN_SPLIT_SHARE, (s0.top + ev.clientY - s0.y) / s0.total))),
    "row-resize"
  );

  // Büyütülmüşken sütun akıştan çıkar (katman); "100%" kalır ki küçültünce
  // eskisi gibi yerine kayarak dönsün.
  const basis = !shown ? "0px" : ownsMaximized ? "100%" : `${width}px`;

  return (
    <div
      data-dock-col={side}
      data-maximized={ownsMaximized || undefined}
      className={`dock-col flex min-h-0 overflow-hidden ${ownsMaximized ? "absolute inset-x-0 bottom-0 z-20" : "relative"} ${side === "left" ? "flex-row-reverse" : ""}`}
      style={{ flex: `0 ${ownsMaximized ? 0 : 1} ${basis}`, minWidth: 0, top: ownsMaximized ? maximizedTop : undefined }}
    >
      {mounted && !ownsMaximized && (
        <div onMouseDown={resizeWidth} className="splitter relative z-10 flex-none cursor-col-resize" style={{ width: "var(--panel-gap)" }}>
          <span className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full" />
        </div>
      )}
      {mounted && (
        // Açılıp kapanırken genişlik sabit: içerik her karede yeniden kırılmasın.
        <div className="flex min-h-0 min-w-0 flex-col" style={phase === "open" ? { flex: "1 1 0%" } : { flex: "none", width: width - PANEL_GAP }}>
          {panels.map((panel, i) => {
            const isVisible = visible.includes(panel);
            const isCollapsed = collapsed[panel.id];
            const siblingCollapsed = visible.length === 2 && collapsed[visible.find((p) => p !== panel)!.id];
            const alone = visible.length === 1 || siblingCollapsed;
            const share = i === 0 ? split : 1 - split;
            const showGap = i === 1 && visible.length === 2;
            return (
              <DockSlot
                key={panel.id}
                id={panel.id}
                side={side}
                visible={isVisible && shown}
                collapsed={isCollapsed}
                dragging={draggingId === panel.id}
                grow={alone ? GROW_TOTAL : share * GROW_TOTAL}
                gap={i === 1 ? (showGap ? (bothExpanded ? "drag" : "static") : "none") : null}
                onResizeSplit={resizeSplit}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

// Tek panelin dilimi. Kapanırken içerik geçiş bitene kadar takılı kalır.
function DockSlot({
  id,
  side,
  visible,
  collapsed,
  dragging,
  grow,
  gap,
  onResizeSplit,
}: {
  id: DockPanelId;
  side: DockSide;
  visible: boolean;
  collapsed: boolean;
  dragging: boolean;
  grow: number;
  /** Bu dilimin üstündeki ayraç; null: üstte başka dilim yok. */
  gap: "drag" | "static" | "none" | null;
  onResizeSplit: (e: React.MouseEvent) => void;
}) {
  const { mounted, shown } = usePresence(visible);
  const flex = !shown ? "0 0 0px" : collapsed ? `0 0 ${HEAD_HEIGHT}px` : `${grow} 1 0px`;
  const attachHost = useCallback(
    (frame: HTMLDivElement) => {
      const host = dockHost(id);
      frame.appendChild(host);
      return () => host.remove();
    },
    [id]
  );
  return (
    <>
      {gap !== null && (
        <div
          onMouseDown={gap === "drag" ? onResizeSplit : undefined}
          className={`dock-gap relative z-10 w-full flex-none ${gap === "drag" ? "splitter cursor-row-resize" : ""}`}
          style={{ height: gap === "none" || !shown ? 0 : "var(--panel-gap)" }}
        >
          {gap === "drag" && <span className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full" />}
        </div>
      )}
      <div className="dock-slot flex min-h-0 min-w-0 flex-col overflow-hidden" data-dock-panel={id} data-dock-side={side} data-shown={shown} data-dragging={dragging} style={{ flex }}>
        {mounted && <div ref={attachHost} className="dock-frame flex min-h-0 min-w-0 flex-1 flex-col" />}
      </div>
    </>
  );
}

// Takip ve sohbetin ortak başlığı: sürükleme tutamağı, çift tıkla büyüt, sağda
// pencere düğmeleri (küçült · büyüt · kapat).
export function DockHeader({
  dock,
  leading,
  title,
  extra,
  actions,
}: {
  dock: DockControls;
  leading?: React.ReactNode;
  title: React.ReactNode;
  /** Başlığın yanındaki küçük bilgi (sayaçlar, rol). */
  extra?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div
      onMouseDown={dock.onDragStart}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest("button")) dock.onToggleMaximize();
      }}
      title={tx("Sürükleyerek taşı, çift tıklayarak büyüt")}
      className={`panel-head drag-handle relative flex flex-none items-center gap-[7px] border-edge pr-[6px] pl-[13px] ${dock.collapsed ? "" : "border-b"}`}
      style={{ height: HEAD_HEIGHT }}
    >
      <GripVertical size={12} strokeWidth={2} className="drag-grip absolute left-[1px] text-fg-faint" />
      {leading}
      <span className="min-w-0 truncate text-[12.5px] font-semibold text-fg">{title}</span>
      {extra}
      <span className="flex-1" />
      {actions}
      <div className="flex flex-none items-center gap-[1px]">
        <WindowButton onClick={dock.onToggleCollapse} label={dock.collapsed ? tx("Geri aç") : tx("Başlığa küçült")}>
          {dock.collapsed ? <Square size={10} strokeWidth={2} /> : <Minus size={12} strokeWidth={2} />}
        </WindowButton>
        <WindowButton onClick={dock.onToggleMaximize} label={dock.maximized ? tx("Eski boyutuna dön") : tx("Tüm alana büyüt")}>
          {dock.maximized ? <Minimize2 size={11} strokeWidth={2} /> : <Maximize2 size={11} strokeWidth={2} />}
        </WindowButton>
        <WindowButton onClick={dock.onClose} label={tx("Kapat")}>
          <X size={12} strokeWidth={2.2} />
        </WindowButton>
      </div>
    </div>
  );
}

export function WindowButton({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className="flex h-[24px] w-[24px] flex-none items-center justify-center rounded-[5px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg"
    >
      {children}
    </button>
  );
}
