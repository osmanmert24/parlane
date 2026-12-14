"use client";

import { useEffect, useState } from "react";
import { ChevronRight, FolderOpen, Plus } from "lucide-react";
import type { Agent, AgentActivity, DocRef, LiveModelApplyResult, PreviewState, WorkPane, WorkView } from "@/types";
import { docKey } from "@/lib/docs";
import { dragResize } from "@/lib/dragResize";
import { isTerminalView } from "@/lib/workView";
import { swapById } from "@/lib/panelDrag";
import type { AgentModelPatch } from "@/lib/useAgentWorkspace";
import { tx } from "@/lib/i18n";
import { shortcutLabel } from "@/lib/platform";
import { BrandMark } from "@/components/BrandMark";
import { releaseTerminalsExcept } from "./PtyTerminal";
import { DocViewer } from "./DocViewer";
import { TerminalGrid } from "./TerminalGrid";
import { WorkTabs } from "./WorkTabs";

interface CodePaneProps {
  agents: Agent[];
  activeAgentId: string;
  onSelectAgent: (id: string) => void;
  agentSessions: Record<string, string>;
  sessionExits: Record<string, number | null>;
  startErrors: Record<string, string>;
  onStart: (agentId: string) => void;
  onStop: (agentId: string) => void;
  activityFor: (agentId: string) => AgentActivity | undefined;
  paneWidths: Record<string, number>;
  onResizePanes: (weights: Record<string, number>) => void;
  rowHeights: Record<number, number>;
  onResizeRows: (weights: Record<number, number>) => void;
  onSwapPanes: (a: string, b: string) => void;
  /** Pano başlığındaki büyüt/küçült: ajanın sekmesi ↔ Tümü. */
  onToggleZoom: (agentId: string) => void;
  onChangeAgentModel: (agentId: string, patch: AgentModelPatch) => Promise<LiveModelApplyResult>;
  view: WorkView;
  onChangeView: (view: WorkView) => void;
  agentTabs: Agent[];
  onCloseAgentTab: (agentId: string) => void;
  onRevealAgentTab: (agentId: string) => void;
  previewOpen: boolean;
  previewStatus: PreviewState["status"];
  onTogglePreview: () => void;
  onAddAgent: () => void;
  /** Proje seçili mi — hiç ajan yokken boş durumdaki düğme ona göre (ajan ekle / proje aç). */
  hasWorkspace: boolean;
  /** Önizleme sekmesinin içeriği (PreviewPanel) — açıkken hep mount kalır. */
  previewPanel: React.ReactNode;
  docTabs: DocRef[];
  onOpenDoc: (doc: DocRef) => void;
  onCloseDoc: (doc: DocRef) => void;
  chatTabs: Agent[];
  onCloseChatTab: (agentId: string) => void;
  /** Sohbet sekmesinin içeriği (yan paneldeki sohbetin tam alan hâli), bulunduğu yana göre. */
  renderChat: (agentId: string, pane: WorkPane) => React.ReactNode;
  /** Takip sayfası (sekmede ya da bölmenin bir yanında). */
  renderTrack: (pane: WorkPane) => React.ReactNode;
  split: SplitControls;
  trackTab: boolean;
  onCloseTrackTab: () => void;
  onOpenChatBeside: (agentId: string) => void;
}

/** Bölünmüş çalışma alanı (2026-12-04): sol yan `view`, sağ yan `side`. */
export interface SplitControls {
  /** Sağ yandaki görünüm; bölme kapalıysa null. Terminal olamaz (lib/workView.ts). */
  side: WorkView | null;
  /** Sekme tıklamasının açılacağı yan. */
  focused: WorkPane;
  /** Sağ yanın genişlik payı (0-1). */
  share: number;
  onFocus: (pane: WorkPane) => void;
  onResize: (share: number) => void;
  /** Görünümü bir yana taşır (bölme menüsü, sekmenin sağ tık menüsü). */
  onMove: (view: WorkView, pane: WorkPane) => void;
  onClose: () => void;
}

// Bir yanın en dar hâli; çizgi bundan öteye çekilemez.
const MIN_PANE_PX = 320;

// Code sekmesi artık her zaman terminal grid'i (kullanıcı kararı, 2026-10-26):
// eskiden tek-terminal görünümü + ayrı bir "Split" düğmesi vardı. Grid agent
// sayısına göre kendiliğinden düzen değiştirdiği için tek agent'ta zaten tek
// pano görünüyor; ayrıca bir moda gerek kalmadı. Başlat/durdur da üstteki
// global düğmeden her panonun kendi başlığına taşındı.
//
// 2026-11-02: üstteki "Terminaller" başlığı sekme şeridine dönüştü (WorkTabs).
// Izgara ve önizleme sekme değişince sökülmez, sadece gizlenir: terminalin
// geçmişi ve önizlenen sayfanın durumu korunur. "N agent · N çalışıyor"
// sayacı şeritten kalktı (alttaki durum şeridinde zaten var) — sekme adlarına yer.
export function CodePane({
  agents,
  activeAgentId,
  onSelectAgent,
  agentSessions,
  sessionExits,
  startErrors,
  onStart,
  onStop,
  activityFor,
  paneWidths,
  onResizePanes,
  rowHeights,
  onResizeRows,
  onSwapPanes,
  onToggleZoom,
  onChangeAgentModel,
  view,
  onChangeView,
  agentTabs,
  onCloseAgentTab,
  onRevealAgentTab,
  previewOpen,
  previewStatus,
  onTogglePreview,
  onAddAgent,
  hasWorkspace,
  previewPanel,
  docTabs,
  onOpenDoc,
  onCloseDoc,
  chatTabs,
  onCloseChatTab,
  renderChat,
  renderTrack,
  split,
  trackTab,
  onCloseTrackTab,
  onOpenChatBeside,
}: CodePaneProps) {
  const side = split.side;
  const showPreview = view.kind === "preview";
  // Belge sekmesi ızgara ve önizleme gibi gizli tutulmaz: sekmeye her
  // dönüşte dosya yeniden okunur (ajan değiştirmiş olabilir).
  const hideGrid = !isTerminalView(view);
  // Izgara ↔ ajan sekmesi geçişinde ağaç yerinde kalır (xterm sökülmez); kayma
  // animasyonu animasyon adı değiştirilerek (view-in ↔ view-in-b) yeniden başlar.
  const zoomedId = view.kind === "agent" ? view.agentId : null;
  const [seenZoom, setSeenZoom] = useState(zoomedId);
  const [flip, setFlip] = useState(false);
  if (seenZoom !== zoomedId) {
    setSeenZoom(zoomedId);
    setFlip((f) => !f);
  }
  // Pano sürüklenirken ekrandaki takas; sekmeler ve ızgara birlikte izler,
  // kaydedilen sıra bırakınca değişir (TerminalGrid).
  const [panePreview, setPanePreview] = useState<[string, string] | null>(null);

  // Terminaller workspace değişince kapanmıyor (PtyTerminal önbelleği); bir
  // ajan yeniden başlatılınca eski oturumunun terminali burada bırakılır.
  // agentSessions tüm projelerin ajanlarını içerir, arka plandakiler korunur.
  useEffect(() => {
    releaseTerminalsExcept(new Set(Object.values(agentSessions)));
  }, [agentSessions]);

  // Terminal ve önizleme dışındaki görünümler; iki yanda da aynı biçimde çizilir.
  function renderView(v: WorkView, pane: WorkPane): React.ReactNode {
    if (v.kind === "track") return renderTrack(pane);
    if (v.kind === "chat") return renderChat(v.agentId, pane);
    if (v.kind === "doc") {
      return (
        <DocViewer
          key={docKey(v.doc)}
          doc={v.doc}
          agentName={v.doc.agentId ? agents.find((a) => a.id === v.doc.agentId)?.name : undefined}
          onOpenDoc={onOpenDoc}
          onClose={() => onCloseDoc(v.doc)}
        />
      );
    }
    return null;
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ gap: "var(--panel-gap)" }}>
      <WorkTabs
        view={view}
        onChangeView={onChangeView}
        agentTabs={swapById(agentTabs, panePreview)}
        agents={agents}
        chatTabs={chatTabs}
        onCloseChatTab={onCloseChatTab}
        onCloseAgentTab={onCloseAgentTab}
        onRevealAgentTab={onRevealAgentTab}
        agentSessions={agentSessions}
        sessionExits={sessionExits}
        activityFor={activityFor}
        previewOpen={previewOpen}
        previewStatus={previewStatus}
        onTogglePreview={onTogglePreview}
        onAddAgent={onAddAgent}
        docTabs={docTabs}
        onCloseDoc={onCloseDoc}
        side={side}
        focusedPane={split.focused}
        onMoveToPane={split.onMove}
        onCloseSplit={split.onClose}
        trackTab={trackTab}
        onCloseTrackTab={onCloseTrackTab}
      />

      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          onMouseDownCapture={() => split.focused !== "main" && split.onFocus("main")}
          className="flex min-h-0 min-w-0 flex-col"
          style={{ flex: side ? `${1 - split.share} 1 0px` : "1 1 0px", minWidth: side ? MIN_PANE_PX : undefined, gap: "var(--panel-gap)" }}
        >
          {agents.length === 0 ? (
            <div className={hideGrid ? "hidden" : "panel-card dot-grid flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-y-auto"}>
              <EmptyStart hasWorkspace={hasWorkspace} onAddAgent={onAddAgent} />
            </div>
          ) : (
            // min-w-0 + sütun yönü: xterm'in sabit piksel genişliği kutuyu
            // genişletip Takip paneline taşırmasın (2026-11-02 hatası).
            <div className={hideGrid ? "hidden" : `${flip ? "view-in-b" : "view-in"} flex min-h-0 min-w-0 flex-1 flex-col`}>
              <TerminalGrid
                agents={swapById(agents, panePreview)}
                panePreview={panePreview}
                onPreviewPanes={setPanePreview}
                activeAgentId={activeAgentId}
                onSelectAgent={onSelectAgent}
                agentSessions={agentSessions}
                sessionExits={sessionExits}
                startErrors={startErrors}
                onStart={onStart}
                onStop={onStop}
                activityFor={activityFor}
                paneWidths={paneWidths}
                onResizePanes={onResizePanes}
                rowHeights={rowHeights}
                onResizeRows={onResizeRows}
                onSwapPanes={onSwapPanes}
                zoomedAgentId={view.kind === "agent" ? view.agentId : null}
                onToggleZoom={onToggleZoom}
                onChangeAgentModel={onChangeAgentModel}
                onOpenChatBeside={onOpenChatBeside}
              />
            </div>
          )}

          {/* Önizleme sağ yandaysa orada çizilir (yan değiştirince iframe yeniden yüklenir). */}
          {previewOpen && side?.kind !== "preview" && <div className={showPreview ? "flex min-h-0 min-w-0 flex-1 flex-col" : "hidden"}>{previewPanel}</div>}

          {!isTerminalView(view) && view.kind !== "preview" && <div className="view-in flex min-h-0 min-w-0 flex-1 flex-col">{renderView(view, "main")}</div>}
        </div>
        {side && (
          <>
            {/* Aradaki çizgi: sürükle → genişlik, çift tık → bölmeyi kapat. */}
            <div
              onMouseDown={dragResize(
                // Çizginin kutusu iki yanı taşıyan satır.
                (e) => (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect() ?? null,
                (e, rect) => {
                  if (!rect) return;
                  const share = (rect.right - e.clientX) / rect.width;
                  const min = MIN_PANE_PX / rect.width;
                  split.onResize(Math.min(1 - min, Math.max(min, share)));
                }
              )}
              onDoubleClick={split.onClose}
              title={tx("Sürükleyerek boyutlandır, çift tıklayarak bölmeyi kapat")}
              className="splitter relative z-10 flex-none cursor-col-resize self-stretch"
              style={{ width: "var(--panel-gap)" }}
            >
              <span className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full" />
            </div>
            <div
              key={side.kind}
              onMouseDownCapture={() => split.focused !== "side" && split.onFocus("side")}
              className="view-in flex min-h-0 min-w-0 flex-col"
              style={{ flex: `${split.share} 1 0px`, minWidth: MIN_PANE_PX }}
            >
              {side.kind === "preview" ? previewPanel : renderView(side, "side")}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Hiç ajan yokken orta alan (2026-12-04):
// eskiden tek satır soluk yazıydı. Tüm ekranı devralmaz (kenar çubuğu ve
// şeritler görünür kalır, kullanıcı kararı); ürünün ne yaptığını tek cümleyle
// söyler, üç adımı gösterir, tek bir birincil düğme bırakır. Proje yoksa
// düğme proje açar (openAddAgentModal önce klasör seçtirir).
function EmptyStart({ hasWorkspace, onAddAgent }: { hasWorkspace: boolean; onAddAgent: () => void }) {
  const steps = [tx("Ajan ekle"), tx("{key} ile iş ver", { key: shortcutLabel("K") }), tx("İncele ve onayla")];
  return (
    <div className="flex max-w-[460px] flex-col items-center gap-[18px] px-[24px] py-[32px] text-center">
      <BrandMark size={30} />
      <div className="flex flex-col gap-[7px]">
        <h2 className="font-display text-[18px] font-semibold tracking-[-0.015em] text-fg-strong">{tx("Paralel kodlama ekibini kur")}</h2>
        <p className="text-[12.5px] leading-[1.55] text-fg-subtle" style={{ textWrap: "pretty" }}>
          {tx("Her ajan kendi izole git kopyasında çalışır; hiçbir değişiklik onayın olmadan ana koda girmez.")}
        </p>
      </div>
      <ol className="flex flex-wrap items-center justify-center gap-[6px] text-[11.5px] text-fg-muted">
        {steps.map((label, i) => (
          <li key={i} className="flex items-center gap-[6px]">
            {i > 0 && <ChevronRight size={11} strokeWidth={2} className="text-fg-ghost" />}
            <span className="flex items-center gap-[6px] rounded-control border border-line-soft bg-field px-[8px] py-[4px]">
              <span className="font-mono text-[10px] text-fg-faint">{i + 1}</span>
              {label}
            </span>
          </li>
        ))}
      </ol>
      <div className="flex flex-col items-center gap-[8px]">
        <button
          onClick={onAddAgent}
          className="flex h-[32px] items-center gap-[7px] rounded-control bg-accent px-[16px] text-[12px] font-semibold text-accent-text transition-colors hover:bg-accent-hover"
        >
          {hasWorkspace ? <Plus size={13} strokeWidth={2.2} /> : <FolderOpen size={13} strokeWidth={2} />}
          {hasWorkspace ? tx("Yeni ajan") : tx("Proje aç")}
        </button>
        {!hasWorkspace && <span className="text-[11px] text-fg-faint">{tx("Ajanlar bir projeye bağlı — önce çalışacakları klasörü seç.")}</span>}
      </div>
    </div>
  );
}
