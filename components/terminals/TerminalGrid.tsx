"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronsDown, GripVertical, Maximize2, MessageSquare, Minimize2, Play, RotateCcw, Square } from "lucide-react";
import type { Agent, AgentActivity, LiveModelApplyResult } from "@/types";
import type { AgentModelPatch } from "@/lib/useAgentWorkspace";
import { visualStateOf } from "@/lib/status";
import { useFlip } from "@/lib/motion";
import { startPointerDrag } from "@/lib/panelDrag";
import { AgentGlyph, TerminalGlyph } from "./AgentGlyph";
import { cliLabel, engineFeatures } from "@/lib/agentOptions";
import { ModelChip } from "./ModelChip";
import { dragResize } from "@/lib/dragResize";
import { terminalFontSizeFor } from "@/lib/terminalFonts";
import { tx } from "@/lib/i18n";
import { mainText } from "@/lib/mainText";
import { PtyTerminal } from "./PtyTerminal";

const DEFAULT_PANE_WEIGHT = 420;
const DEFAULT_ROW_WEIGHT = 320;
// Ayırıcıyla inilebilecek en küçük boyut: başlık ve birkaç satır görünür kalır.
const MIN_PANE_PX = 150;
const MIN_ROW_PX = 90;

// Agent sayısından grid'in sütun sayısı. Kullanıcı isteği (2026-10-26):
// "3 agent varsa 3 pencere olsun, 4. eklendiğinde 4'lü gride geçilsin" — yani
// kabaca-kare bir ceil(sqrt(n)) değil, az panoda yan yana, çok panoda en fazla
// 4 sütun. 16'ya kadar her sayı boşluksuz ya da tek boşluklu bir ızgaraya oturur.
function columnsFor(n: number): number {
  if (n <= 3) return Math.max(1, n);
  if (n === 4) return 2;
  if (n <= 6) return 3;
  if (n <= 8) return 4;
  if (n === 9) return 3;
  return 4;
}

// Bir panonun rahat kullanılabilir en küçük boyutu. Takip/Chat paneli
// büyütülünce orta alan daralır; sütunlar bunun altına inecekse bir pano
// alt satıra geçer (2026-11-16: 3 terminal yan yana ezilip okunmaz oluyordu).
const MIN_PANE_WIDTH = 360;
const MIN_PANE_HEIGHT = 160;

// columnsFor'un istediği sütun sayısını, kapsayıcıya sığacak kadar düşürür.
// Önce genişlik belirler; ama bu satırları dilim kadar inceltiyorsa (çok ajan,
// dar alan) sütun, yükseklik yetene dek geri artırılır — iki sınır da
// tutmuyorsa genişlik öncelikli kalır.
function responsiveColumns(n: number, width: number, height: number): number {
  const gap = 6; // globals.css --panel-gap
  const wanted = columnsFor(n);
  let cols = wanted;
  while (cols > 1 && (width - (cols - 1) * gap) / cols < MIN_PANE_WIDTH) cols--;
  while (cols < wanted) {
    const rows = Math.ceil(n / cols);
    if ((height - (rows - 1) * gap) / rows >= MIN_PANE_HEIGHT) break;
    const next = cols + 1;
    if ((width - (next - 1) * gap) / next < MIN_PANE_WIDTH * 0.7) break;
    cols = next;
  }
  return cols;
}

const inside = (rect: DOMRect, x: number, y: number) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

interface TerminalGridProps {
  /** Ekrandaki sıra: sürüklenirken önizlenen takas uygulanmış olarak gelir. */
  agents: Agent[];
  /** Sürüklerken yer değiştirmiş görünen iki pano. */
  panePreview: [string, string] | null;
  onPreviewPanes: (pair: [string, string] | null) => void;
  activeAgentId: string;
  onSelectAgent: (id: string) => void;
  /** agentId → o agent'ın en son oturumu (canlı ya da kapanmış). */
  agentSessions: Record<string, string>;
  /** sessionId → çıkış kodu; anahtar varsa oturum kapanmış demektir. */
  sessionExits: Record<string, number | null>;
  /** agentId → oturum başlatılamadıysa main'in hata mesajı. */
  startErrors: Record<string, string>;
  onStart: (agentId: string) => void;
  onStop: (agentId: string) => void;
  /** Ajanın hook'lardan türeyen canlı durumu (main/activity.js). */
  activityFor: (agentId: string) => AgentActivity | undefined;
  paneWidths: Record<string, number>;
  /** Ağırlıkları topluca yazar: ayırıcı yalnız iki komşusunu değiştirir. */
  onResizePanes: (weights: Record<string, number>) => void;
  rowHeights: Record<number, number>;
  onResizeRows: (weights: Record<number, number>) => void;
  /** Başlıktan sürükleyip bırakınca iki panonun yeri değişir. */
  onSwapPanes: (a: string, b: string) => void;
  /** Tam alanı kaplayan pano (ajanın sekmesi) — null ise normal grid görünümü. */
  zoomedAgentId: string | null;
  onToggleZoom: (agentId: string) => void;
  /** Pano başlığındaki model çipi — ajanın model/eforunu kaydeder (yeni oturumda geçerli). */
  onChangeAgentModel: (agentId: string, patch: AgentModelPatch) => Promise<LiveModelApplyResult>;
  /** Ajanın sohbetini çalışma alanının sağ yanında açar (2026-12-04). */
  onOpenChatBeside: (agentId: string) => void;
}

// Ana çalışma alanı: workspace'teki tüm agent'ların terminalleri tek bir
// grid'de, agent eklendikçe kendiliğinden genişler (en fazla 4 sütun).
//
// Sütun genişlikleri ve satır yükseklikleri mutlak piksel değil flex-grow
// AĞIRLIĞI — bir panonun gerçek boyutu daima "kapsayıcı × kendi ağırlığı /
// ağırlıklar toplamı", yani toplam her zaman kapsayıcıya eşit, taşma
// matematiksel olarak imkânsız. Sürükleme ağırlığı değiştirir.
export function TerminalGrid({
  agents,
  panePreview,
  onPreviewPanes,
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
  zoomedAgentId,
  onToggleZoom,
  onChangeAgentModel,
  onOpenChatBeside,
}: TerminalGridProps) {
  const zoomed = !!zoomedAgentId && agents.some((a) => a.id === zoomedAgentId);

  // Boştaki panolar ızgaradan çıkıp alttaki şeride katlanır (2026-12-06,
  // kullanıcı isteği: çalışmayan terminaller yer kaplıyordu). Katlanan: hiç
  // başlatılmamış ajan ve kullanıcının kendi kapattığı/katladığı oturum.
  // Kendiliğinden kapanan oturum (çökme, CLI'dan çıkış) ve başlatılamayan ajan
  // ızgarada kalır — son çıktı ve hata sessizce gözden kaybolmasın. Canlı
  // oturum (onay bekleyen dahil) hiç katlanmaz; ajanın sekmesindeyken de açık.
  const [foldedSessions, setFoldedSessions] = useState<Set<string>>(() => new Set());
  const foldSession = (sessionId: string | undefined) => {
    if (sessionId) setFoldedSessions((prev) => new Set(prev).add(sessionId));
  };
  const isFolded = (agent: Agent) => {
    if (agent.id === zoomedAgentId || startErrors[agent.id]) return false;
    const sessionId = agentSessions[agent.id];
    if (sessionId === undefined) return true;
    return sessionId in sessionExits && foldedSessions.has(sessionId);
  };
  const shown = agents.filter((a) => !isFolded(a));
  const folded = agents.filter(isFolded);

  // Sütun sayısı kapsayıcının gerçek boyutuna bağlı. Boyut ref'te tutulur,
  // state'e sadece sütun sayısı yazılır — sürükleme sırasında her piksel için
  // yeniden render olmasın. Gizliyken (Chat sekmesi) ölçü 0 gelir; o durumda
  // son değer korunur, yoksa ajan sayısına göre varsayılan kullanılır.
  const gridRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const [fit, setFit] = useState<{ n: number; cols: number } | null>(null);
  const agentCount = agents.length - folded.length;

  const recomputeCols = useCallback(() => {
    const { w, h } = sizeRef.current;
    if (!w || !h) return;
    const cols = responsiveColumns(agentCount, w, h);
    setFit((prev) => (prev && prev.n === agentCount && prev.cols === cols ? prev : { n: agentCount, cols }));
  }, [agentCount]);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      sizeRef.current = { w: entry.contentRect.width, h: entry.contentRect.height };
      recomputeCols();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [recomputeCols]);

  const gridFontSize = terminalFontSizeFor(shown.length);
  const zoomedFontSize = terminalFontSizeFor(1);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  useFlip(gridRef, shown.map((a) => a.id).join());

  // Yuvanın genişliği yerinde kalır, takasta pano girdiği yuvanın ağırlığını
  // alır: komşular kaymaz, pano imlecin altındaki yuvaya tam oturur.
  const weightOf = (id: string) => paneWidths[id] ?? DEFAULT_PANE_WEIGHT;
  const slotOwner = (id: string) => (id === panePreview?.[0] ? panePreview[1] : id === panePreview?.[1] ? panePreview[0] : id);

  // Başlıktan sürükleme: imlecin geldiği panoyla yer değiştirir. Sekmede
  // (tek pano) ya da tek ajanda yapılacak bir şey yok.
  function startPaneDrag(e: React.MouseEvent, agent: Agent) {
    if (zoomed || shown.length < 2) return;
    let target: string | null = null;
    let grid: DOMRect | undefined;
    let slots: { id: string; rect: DOMRect }[] = [];
    startPointerDrag(e, {
      label: agent.name,
      onStart: () => {
        // Hedef, başlangıçtaki yerlere göre bulunur: takas sırasında panolar
        // kayarken imlecin altındaki canlı konuma bakılsaydı gidip gelirdi.
        const panes = gridRef.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? [];
        slots = Array.from(panes, (el) => ({ id: el.dataset.flip as string, rect: el.getBoundingClientRect() }));
        grid = gridRef.current?.getBoundingClientRect();
        setDraggingId(agent.id);
      },
      onMove: (x, y) => {
        const slot = slots.find(({ rect }) => inside(rect, x, y));
        // Panolar arası boşlukta son hâli kalır; ızgaradan çıkınca başlangıca döner.
        if (!slot && grid && inside(grid, x, y)) return;
        const next = !slot || slot.id === agent.id ? null : slot.id;
        if (next === target) return;
        target = next;
        onPreviewPanes(target ? [agent.id, target] : null);
      },
      onDrop: () => {
        if (!target) return;
        onSwapPanes(agent.id, target);
        onResizePanes({ [agent.id]: weightOf(target), [target]: weightOf(agent.id) });
      },
      onEnd: () => {
        setDraggingId(null);
        onPreviewPanes(null);
      },
    });
  }

  // Satırdaki panoların gerçek genişliği: ağırlık buna çekilince ayırıcı fareyi
  // birebir izler, diğer panolar yerinden oynamaz.
  function measureRow(rowAgents: Agent[], handle: HTMLElement): Record<string, number> {
    const row = handle.parentElement?.parentElement as HTMLElement;
    const slots = Array.from(row.children) as HTMLElement[];
    return Object.fromEntries(rowAgents.map((a, i) => [a.id, slots[i].getBoundingClientRect().width]));
  }

  function renderPane(agent: Agent, isZoomed: boolean) {
    const fontSize = isZoomed ? zoomedFontSize : gridFontSize;
    const sessionId = agentSessions[agent.id];
    const exited = sessionId !== undefined && sessionId in sessionExits;
    const live = sessionId !== undefined && !exited;
    const startError = live ? undefined : startErrors[agent.id];
    const active = agent.id === activeAgentId;
    const act = activityFor(agent.id);
    const attention = live && act?.sessionId === sessionId ? act.attention : undefined;
    const current = live && act?.sessionId === sessionId ? act.current : undefined;
    const attentionColor = attention?.kind === "api_error" ? "var(--color-danger-soft)" : "var(--color-accent-hover)";

    return (
      <div
        onMouseDown={() => !active && onSelectAgent(agent.id)}
        // is-active: odaktaki pano — kenarlığı/efekti globals.css'te (görünüm tek yerden).
        data-flip={agent.id}
        className={`panel-card term-pane flex min-h-0 min-w-0 flex-1 flex-col ${active ? "is-active" : ""} ${draggingId === agent.id ? "is-dragging" : ""}`}
      >
        <div
          onMouseDown={(e) => startPaneDrag(e, agent)}
          className={`term-head panel-head relative flex h-[32px] flex-none items-center gap-[8px] border-b border-line-soft pr-[6px] pl-[10px] ${!zoomed && shown.length > 1 ? "drag-handle" : ""}`}
        >
          <GripVertical size={11} strokeWidth={2} className="drag-grip absolute left-[1px] text-fg-faint" />
          {/* Ajan ikonu yerine terminal ikonu (2026-12-02, kullanıcı isteği). */}
          <span className="term-glyph flex flex-none" title={live ? tx("Oturum çalışıyor") : exited ? tx("Oturum kapandı") : tx("Oturum yok")}>
            <TerminalGlyph size={18} state={visualStateOf(live, attention?.kind, !!current)} />
          </span>
          {/* Ad en son küçülür — hangi ajanın terminali olduğu her genişlikte
              okunabilsin. Yanındaki rol yazısı 2026-12-05'te rollerle kalktı. */}
          <span className="term-name min-w-[24px] flex-[0_1_auto] overflow-hidden text-[12px] font-semibold text-ellipsis whitespace-nowrap text-fg-strong">
            {agent.name}
          </span>
          {exited && (
            <span className="flex-none rounded-[4px] bg-hover px-[5px] py-px font-mono text-[10px] text-fg-subtle">{tx("kapandı · {code}", { code: sessionExits[sessionId] ?? "-" })}</span>
          )}
          {/* Canlı durum hook olaylarından (Kısıt #1) — dar panoda kırpılır. */}
          {attention ? (
            <span className="flex min-w-0 flex-1 items-center gap-[5px] text-[11px]" style={{ color: attentionColor }} title={attention.message}>
              <AlertTriangle size={11} strokeWidth={2.1} className="flex-none" />
              <span className="overflow-hidden text-ellipsis whitespace-nowrap">{attention.message}</span>
            </span>
          ) : current ? (
            <span className="min-w-0 flex-1 overflow-hidden font-mono text-[10.5px] text-ellipsis whitespace-nowrap text-fg-faint" title={current}>
              {current}
            </span>
          ) : (
            <span className="flex-1" />
          )}
          {/* Codex/Gemini'de de var (anlık geçiş yok, sonraki oturumda geçerli);
              ayarı olmayan motorda (OpenCode) çip çizilmez. */}
          {engineFeatures(agent.cli).models && (
            <span className="term-model flex flex-none" data-no-drag>
              <ModelChip agent={agent} live={live} sessionId={live ? sessionId : undefined} locked={!!attention} onChange={(patch) => onChangeAgentModel(agent.id, patch)} />
            </span>
          )}
          <span className="term-actions flex flex-none items-center gap-[1px]">
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (live) {
                  // Kullanıcının kapattığı oturum kapanınca şeride katlanır.
                  foldSession(sessionId);
                  onStop(agent.id);
                } else onStart(agent.id);
              }}
              title={live ? tx("Oturumu kapat — ajan ve geçmişi kalır, terminal son çıktıyla durur") : exited ? tx("Yeniden başlat") : tx("Oturum başlat")}
              className={`flex h-[22px] flex-none items-center justify-center gap-[4px] rounded-[5px] text-fg-subtle transition-colors hover:bg-hover-strong ${live ? "px-[6px] hover:text-danger-soft" : "w-[22px] hover:text-fg"}`}
            >
              {live ? <Square size={9} strokeWidth={2.4} /> : exited ? <RotateCcw size={11} strokeWidth={2.1} /> : <Play size={11} strokeWidth={2.1} />}
              {/* Etiketsiz kare fark edilmiyordu, oturum silmeyle kapatılıyordu (2026-11-30). Dar panoda sadece ikon. */}
              {live && <span className="stop-label text-[10.5px] font-medium">{tx("Kapat")}</span>}
            </button>
            {exited && !isZoomed && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  foldSession(sessionId);
                }}
                title={tx("Panoyu alttaki boşta şeridine katla")}
                className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-[5px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg"
              >
                <ChevronsDown size={11} strokeWidth={2} />
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenChatBeside(agent.id);
              }}
              title={tx("Sohbetini yanda aç")}
              className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-[5px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg"
            >
              <MessageSquare size={11} strokeWidth={2} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleZoom(agent.id);
              }}
              title={isZoomed ? tx("Tümü sekmesine dön") : tx("Bu ajanın sekmesine geç")}
              className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-[5px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg"
            >
              {isZoomed ? <Minimize2 size={11} strokeWidth={2} /> : <Maximize2 size={11} strokeWidth={2} />}
            </button>
          </span>
        </div>
        {/* overflow-hidden: pano daralınca xterm yeniden sığana kadar eski
            genişlikte kalıyor — komşu panelin (Takip) üstüne taşmasın.
            Oturum hiç açılmadıysa zemin terminal değil temanın çukur yüzeyi
            (krem temada koyu kutu durmasın), üstünde hafif nokta dokusu. */}
        <div className={`relative min-h-0 flex-1 overflow-hidden ${sessionId ? "bg-term" : "dot-grid bg-sunken"}`}>
          {sessionId ? (
            // Oturum kapansa bile terminal ekranda kalır — son çıktı ve
            // "[oturum kapandı]" satırı okunabilsin diye (eskiden çıkışta pano
            // anında "oturum yok"a dönüyor, ajanın ne dediği kayboluyordu).
            <PtyTerminal key={sessionId} sessionId={sessionId} fontSize={fontSize} focused={active} />
          ) : (
            // Ad ve model başlıkta zaten var — burada tekrar edilmez; alt
            // satır başlatınca ne olacağını söyler.
            // Alçak panoda önce ikon, sonra açıklama gider (globals.css .term-empty).
            <div className="term-empty flex h-full flex-col items-center justify-center gap-[12px] px-[14px] text-center">
              <span className="term-empty-glyph flex">
                <AgentGlyph size={36} state="offline" />
              </span>
              <div className="flex flex-col items-center gap-[3px]">
                <span className="text-[12.5px] font-medium text-fg-muted">{tx("Oturum yok")}</span>
                <span className="term-empty-hint text-[11px] text-fg-faint">{tx("Başlatınca {engine} bu panoda açılır", { engine: cliLabel(agent.cli) })}</span>
              </div>
              <button
                onClick={() => onStart(agent.id)}
                className="flex h-[28px] flex-none items-center gap-[6px] rounded-control bg-accent px-[12px] text-[11.5px] font-semibold text-accent-text transition-colors hover:bg-accent-hover"
              >
                <Play size={10} strokeWidth={2.4} />
                {tx("Oturum başlat")}
              </button>
            </div>
          )}
          {/* Başlatma reddedildiyse sebep panoda: Windows'ta claude
              bulunamayınca sessizce "Oturum yok"ta kalıyordu. Metin seçilebilir,
              kullanıcı kopyalayıp gönderebilsin. */}
          {startError && (
            <div className="absolute inset-x-0 bottom-0 flex items-start gap-[8px] border-t border-danger-line bg-danger-tint px-[12px] py-[6px] text-[11px] text-danger-soft">
              <AlertTriangle size={11} strokeWidth={2.2} className="mt-[2px] flex-none" />
              <span className="max-h-[96px] min-w-0 flex-1 overflow-auto font-mono text-[10.5px] break-words whitespace-pre-wrap select-text">
                {tx("Oturum başlatılamadı: {error}", { error: mainText(startError) })}
              </span>
              <button
                onClick={() => onStart(agent.id)}
                className="flex-none rounded-[4px] border border-danger-line px-[8px] py-[2px] transition-colors hover:border-danger"
              >
                {tx("Tekrar dene")}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Boştaki ajanın çipi: ad → başlat; kapanmış oturumda ad → son çıktısı
  // (ajanın sekmesi), ↻ → yeniden başlat.
  function renderChip(agent: Agent) {
    const sessionId = agentSessions[agent.id];
    const exited = sessionId !== undefined;
    return (
      <span key={agent.id} className="flex h-[24px] flex-none items-center rounded-control border border-line-soft bg-surface">
        <button
          onClick={() => {
            onSelectAgent(agent.id);
            if (exited) onToggleZoom(agent.id);
            else onStart(agent.id);
          }}
          title={exited ? tx("Son çıktısını aç") : tx("Oturum başlat")}
          className="flex h-full items-center gap-[6px] rounded-control pr-[8px] pl-[4px] text-[11.5px] font-medium text-fg-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <TerminalGlyph size={16} state="offline" />
          <span className="max-w-[160px] overflow-hidden text-ellipsis whitespace-nowrap">{agent.name}</span>
          {exited ? (
            <span className="font-mono text-[10px] text-fg-subtle">{tx("kapandı · {code}", { code: sessionExits[sessionId] ?? "-" })}</span>
          ) : (
            <Play size={9} strokeWidth={2.4} className="text-fg-subtle" />
          )}
        </button>
        {exited && (
          <button
            onClick={() => {
              onSelectAgent(agent.id);
              onStart(agent.id);
            }}
            title={tx("Yeniden başlat")}
            className="flex h-full w-[22px] items-center justify-center rounded-control border-l border-line-soft text-fg-subtle transition-colors hover:bg-hover hover:text-fg"
          >
            <RotateCcw size={10} strokeWidth={2.1} />
          </button>
        )}
      </span>
    );
  }

  // Ajan sekmesi (eski "zoom") ızgarayı ayrı bir ağaçla değil, aynı ağaçta
  // diğer satır/panoları gizleyerek gösterir: PtyTerminal sökülürse xterm'in
  // geçmişi kaybolur (main eski çıktıyı yeniden göndermez). Gizli pano
  // display:none — FitAddon boyut ölçemeyince PTY'yi yeniden boyutlandırmaz.
  // Ajan sayısı değişip ölçüm henüz güncellenmediyse eski sütun sayısı
  // kullanılmaz (fit.n eşleşmez) — varsayılan devreye girer.
  const cols = fit && fit.n === agentCount ? fit.cols : columnsFor(agentCount);
  const rows: Agent[][] = [];
  for (let i = 0; i < shown.length; i += cols) rows.push(shown.slice(i, i + cols));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ gap: "var(--panel-gap)" }}>
      <div ref={gridRef} className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ gap: "var(--panel-gap)" }}>
        {shown.length === 0 && (
          // Hiç oturum çalışmıyorken (uygulama yeni açıldı, ajan yeni eklendi)
          // başlatma ekranın ortasında kalır — eskiden her panoda olduğu gibi.
          <div className="panel-card dot-grid flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-[12px] overflow-y-auto px-[14px] text-center">
            <span className="text-[12.5px] font-medium text-fg-muted">{tx("Çalışan oturum yok")}</span>
            <div className="flex max-w-[640px] flex-wrap justify-center gap-[6px]">{folded.map(renderChip)}</div>
          </div>
        )}
        {rows.map((rowAgents, rowIndex) => {
          const isLastRow = rowIndex === rows.length - 1;
          const rowWeight = rowHeights[rowIndex] ?? DEFAULT_ROW_WEIGHT;
          const rowHidden = zoomed && !rowAgents.some((a) => a.id === zoomedAgentId);

          return (
            <div key={rowIndex} className={rowHidden ? "hidden" : "flex min-h-0 flex-col"} style={{ flex: `${rowWeight} 1 0%` }}>
              <div className="flex min-h-0 flex-1" style={{ gap: "var(--panel-gap)" }}>
                {rowAgents.map((agent, i) => {
                  const isLastCol = i === rowAgents.length - 1;
                  const paneWeight = weightOf(slotOwner(agent.id));
                  const isZoomed = zoomed && agent.id === zoomedAgentId;

                  return (
                    <div
                      key={agent.id}
                      className={zoomed && !isZoomed ? "hidden" : "flex min-h-0 min-w-0"}
                      style={{ flex: `${paneWeight} 1 0%` }}
                    >
                      {renderPane(agent, isZoomed)}

                      {!isLastCol && !zoomed && (
                        // Sürüklerken başlangıç değeri state'ten değil GERÇEK
                        // render genişliğinden okunuyor — ağırlık ile piksel
                        // aynı şey olmadığı için state'ten okusaydık ilk hareket
                        // sıçrardı. Sadece sağ komşuyla pay değişir (2026-11-09).
                        // Net genişliği sıfır: panolar arasındaki boşluğun üstünde durur.
                        <div
                          onMouseDown={dragResize(
                            (e) => ({ x: e.clientX, widths: measureRow(rowAgents, e.currentTarget as HTMLElement) }),
                            (ev, s0) => {
                              const next = rowAgents[i + 1].id;
                              const total = s0.widths[agent.id] + s0.widths[next];
                              const width = Math.max(MIN_PANE_PX, Math.min(total - MIN_PANE_PX, s0.widths[agent.id] + ev.clientX - s0.x));
                              onResizePanes({ ...s0.widths, [agent.id]: width, [next]: total - width });
                            }
                          )}
                          className="splitter relative z-10 flex-none cursor-col-resize self-stretch"
                          style={{ width: "var(--panel-gap)", marginRight: "calc(var(--panel-gap) * -1)" }}
                        >
                          <span className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {!isLastRow && !zoomed && (
                <div
                  onMouseDown={dragResize(
                    (e) => {
                      const row = (e.currentTarget as HTMLElement).parentElement as HTMLElement;
                      const all = Array.from((row.parentElement as HTMLElement).children);
                      return { y: e.clientY, heights: Object.fromEntries(all.map((el, n) => [n, el.getBoundingClientRect().height])) as Record<number, number> };
                    },
                    (ev, s0) => {
                      const total = s0.heights[rowIndex] + s0.heights[rowIndex + 1];
                      const height = Math.max(MIN_ROW_PX, Math.min(total - MIN_ROW_PX, s0.heights[rowIndex] + ev.clientY - s0.y));
                      onResizeRows({ ...s0.heights, [rowIndex]: height, [rowIndex + 1]: total - height });
                    },
                    "row-resize"
                  )}
                  className="splitter relative z-10 w-full flex-none cursor-row-resize"
                  style={{ height: "var(--panel-gap)", marginBottom: "calc(var(--panel-gap) * -1)" }}
                >
                  <span className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full" />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Boşta şeridi. Ajan sekmesinde tek pano var, hiç pano yokken çipler
          ortada — ikisinde de şerit çizilmez. */}
      {!zoomed && shown.length > 0 && folded.length > 0 && (
        <div className="panel-card flex h-[34px] flex-none items-center gap-[6px] overflow-x-auto px-[8px]">
          <span className="flex-none pr-[2px] text-[11px] font-medium text-fg-faint">{tx("Boşta")}</span>
          {folded.map(renderChip)}
        </div>
      )}
    </div>
  );
}
