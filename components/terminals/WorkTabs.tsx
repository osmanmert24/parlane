"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppWindow, Check, ChevronDown, Columns2, FileImage, FileText, GitBranch, LayoutGrid, MessageSquare, PanelLeft, PanelRight, Plus, UserPlus, X } from "lucide-react";
import type { Agent, AgentActivity, DocRef, PreviewState, WorkPane, WorkView } from "@/types";
import { docKey, docKindOf, docName } from "@/lib/docs";
import { isTerminalView, sameWorkView, workViewKey } from "@/lib/workView";
import { tx } from "@/lib/i18n";

// Code alanının üst şeridi (kullanıcı isteği, 2026-11-02: "agentların işi,
// önizleme ekranları yukarıda google sekme mantığı gibi"): Tümü (ızgara) +
// her ajana otomatik bir sekme + açıksa Önizleme. Ajan sekmesini × kapatmak
// sadece gizler (ajan ve oturumu yerinde); Önizleme'yi kapatmak sunucuyu durdurur.
// 2026-11-06: açık belgeler de birer sekme; "Belgeler" düğmesi projedeki
// md/pdf/resim listesini açar.
// 2026-11-07: yan paneldeki ajan sohbeti de sekmeye alınabilir. "+" sadece
// sekme açar; Önizleme/Belgeler sekme değil birer araç, bu yüzden şeridin sağ
// ucunda etiketli duruyor (eskiden "+" yanında üç çıplak ikondu).
// 2026-11-20 (kullanıcı seçimi): o iki araç üst bara taşındı (ProjectTools),
// şeritte sadece sekmeler kaldı; açtıkları sekmeler yine burada.
// 2026-11-30: sekmeler sığmayınca (kullanıcı: "sekmeler çok olunca
// sıkışıyor") şeridin yanında "⌄" çıkar, tüm sekmeleri gruplu listeler; seçili
// sekme her zaman görünür alana kaydırılır. İkinci sekme satırı reddedildi
// (terminallerden yer çalar, sorunu sadece erteler).

export const PREVIEW_DOT: Record<PreviewState["status"], string> = {
  idle: "var(--color-fg-ghost)",
  starting: "var(--color-accent)",
  running: "var(--color-ok)",
  exited: "var(--color-danger)",
};

interface WorkTabsProps {
  view: WorkView;
  onChangeView: (view: WorkView) => void;
  /** Sekmesi açık ajanlar (gizlenenler hariç), ızgaradaki sırayla. */
  agentTabs: Agent[];
  /** Projenin tüm ajanları — "+" menüsü gizlenen sekmeleri buradan bulur. */
  agents: Agent[];
  /** Sohbeti sekmeye alınmış ajanlar, açılış sırasıyla. */
  chatTabs: Agent[];
  onCloseChatTab: (agentId: string) => void;
  onCloseAgentTab: (agentId: string) => void;
  /** Gizli sekmeyi geri açıp ona geçer. */
  onRevealAgentTab: (agentId: string) => void;
  agentSessions: Record<string, string>;
  sessionExits: Record<string, number | null>;
  activityFor: (agentId: string) => AgentActivity | undefined;
  previewOpen: boolean;
  previewStatus: PreviewState["status"];
  onTogglePreview: () => void;
  onAddAgent: () => void;
  /** Aktif projenin açık belgeleri. */
  docTabs: DocRef[];
  onCloseDoc: (doc: DocRef) => void;
  /** Bölünmüş alanın sağ yanındaki görünüm (2026-12-04); kapalıysa null. */
  side: WorkView | null;
  /** Sekme tıklamasının açılacağı yan — o yandaki sekme tam vurgulu. */
  focusedPane: WorkPane;
  /** Görünümü bir yana taşır (bölme menüsü, sekmenin sağ tık menüsü). */
  onMoveToPane: (view: WorkView, pane: WorkPane) => void;
  onCloseSplit: () => void;
  /** Takip sayfası sekmede açık. */
  trackTab: boolean;
  onCloseTrackTab: () => void;
}

export function WorkTabs({
  view,
  onChangeView,
  agentTabs,
  agents,
  chatTabs,
  onCloseChatTab,
  onCloseAgentTab,
  onRevealAgentTab,
  agentSessions,
  sessionExits,
  activityFor,
  previewOpen,
  previewStatus,
  onTogglePreview,
  onAddAgent,
  docTabs,
  onCloseDoc,
  side,
  focusedPane,
  onMoveToPane,
  onCloseSplit,
  trackTab,
  onCloseTrackTab,
}: WorkTabsProps) {
  const hiddenAgents = agents.filter((a) => !agentTabs.includes(a));
  const stripRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const tabCount = agentTabs.length + chatTabs.length + docTabs.length + (previewOpen ? 1 : 0) + (trackTab ? 1 : 0);
  const activeKey = workViewKey(focusedPane === "side" && side ? side : view);
  // Sekme hangi yanda açık: odaktaki yanınki tam vurgulu, öbür yanınki soluk
  // vurgulu; sağ yandakinin sonunda küçük bir işaret.
  const placeOf = (v: WorkView): TabPlace => {
    if (sameWorkView(side, v)) return focusedPane === "side" ? "side-focused" : "side";
    if (sameWorkView(view, v)) return side && focusedPane === "side" ? "open" : "focused";
    return null;
  };
  // Sekmenin ortak özellikleri: yeri, tıklaması ve sağ tık menüsünün taşıması.
  const tabOf = (v: WorkView) => ({ place: placeOf(v), view: v, onSelect: () => onChangeView(v), onMove: (pane: WorkPane) => onMoveToPane(v, pane) });

  // Bölme menüsünde sağa alınabilecekler: Takip ve açık sekmeler (terminal hariç).
  const sideCandidates: SplitItem[] = [
    { key: "track", icon: <PanelRight size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />, label: tx("Takip"), view: { kind: "track" } },
    ...chatTabs.map((agent) => ({
      key: `chat:${agent.id}`,
      icon: <MessageSquare size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />,
      label: tx("{name} — sohbet", { name: agent.name }),
      view: { kind: "chat", agentId: agent.id } as WorkView,
    })),
    ...docTabs.map((doc) => ({
      key: `doc:${docKey(doc)}`,
      icon: <FileText size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />,
      label: docName(doc.path),
      view: { kind: "doc", doc } as WorkView,
    })),
    ...(previewOpen ? [{ key: "preview", icon: <AppWindow size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />, label: tx("Önizleme"), view: { kind: "preview" } as WorkView }] : []),
  ];

  // Sekme eklenip çıkınca ya da pencere boyu değişince taşma yeniden ölçülür.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const check = () => setOverflowing(strip.scrollWidth > strip.clientWidth + 1);
    const observer = new ResizeObserver(check);
    observer.observe(strip);
    check();
    return () => observer.disconnect();
  }, [tabCount]);

  // Seçili sekme (Takip'ten, bildirimden ya da menüden geçilse de) görünür
  // alana kayar. scrollIntoView kullanılmıyor: overflow-hidden atalar da
  // kaydırılıp yerleşim bozulabiliyor; sadece şeridin scrollLeft'i değişir.
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!strip || !tab) return;
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
  }, [activeKey, tabCount, overflowing]);

  function agentDot(agent: Agent): { color: string; title: string } {
    const sessionId = agentSessions[agent.id];
    const live = sessionId !== undefined && !(sessionId in sessionExits);
    const act = activityFor(agent.id);
    const attention = live && act?.sessionId === sessionId ? act.attention : undefined;
    if (!live) return { color: "var(--color-line-strong)", title: sessionId ? tx("Oturum kapandı") : tx("Oturum yok") };
    if (attention) {
      const color = attention.kind === "api_error" ? "var(--color-danger-soft)" : "var(--color-accent-hover)";
      return { color, title: attention.message };
    }
    return { color: "var(--color-ok-soft)", title: tx("Oturum çalışıyor") };
  }

  return (
    <div className="panel-card work-tabs flex h-[var(--work-tabs-h)] flex-none items-stretch">
      {/* Sığmayan sekmeler kesilmesin: şerit yatay kayar (kaydırma çubuğu
          gizli, tekerlek/trackpad ile), "+" şeridin dışında sabit kalır. */}
      <div
        ref={stripRef}
        role="tablist"
        onWheel={(e) => {
          if (e.deltaY !== 0 && e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY;
        }}
        className="relative flex min-w-0 items-stretch gap-[2px] overflow-x-auto p-[3px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <Tab {...tabOf({ kind: "all" })} title={tx("Tüm terminaller")} grow={false}>
          <LayoutGrid size={12} strokeWidth={1.8} className="flex-none" />
          <span>{tx("Tümü")}</span>
        </Tab>

        {trackTab && (
          <Tab
            {...tabOf({ kind: "track" })}
            onClose={onCloseTrackTab}
            closeTitle={tx("Takip sayfasını kapat (yan panele döner)")}
            title={tx("Takip: karar bekleyenler ve ajanların ayrıntısı")}
            grow={false}
          >
            <PanelRight size={12} strokeWidth={1.8} className="flex-none" />
            <span>{tx("Takip")}</span>
          </Tab>
        )}

        {agentTabs.map((agent) => {
          const dot = agentDot(agent);
          return (
            <Tab
              key={agent.id}
              {...tabOf({ kind: "agent", agentId: agent.id })}
              onClose={() => onCloseAgentTab(agent.id)}
              closeTitle={tx("Sekmeyi kapat (ajan çalışmaya devam eder)")}
              title={`${agent.name} — ${dot.title}`}
            >
              <span className="h-[6px] w-[6px] flex-none rounded-full" style={{ background: dot.color }} />
              <span className="min-w-0 truncate">{agent.name}</span>
            </Tab>
          );
        })}

        {chatTabs.map((agent) => (
          <Tab
            key={`chat:${agent.id}`}
            {...tabOf({ kind: "chat", agentId: agent.id })}
            onClose={() => onCloseChatTab(agent.id)}
            closeTitle={tx("Sohbet sekmesini kapat")}
            title={tx("{name} — sohbet", { name: agent.name })}
          >
            <MessageSquare size={12} strokeWidth={1.8} className="flex-none" />
            <span className="min-w-0 truncate">{agent.name}</span>
            <span className="flex-none text-[10px] text-fg-faint">{tx("sohbet")}</span>
          </Tab>
        ))}

        {previewOpen && (
          <Tab
            {...tabOf({ kind: "preview" })}
            onClose={onTogglePreview}
            closeTitle={tx("Önizlemeyi kapat (sunucu durur)")}
            title={tx("Ana projenin canlı önizlemesi")}
            // Tek ve sabit genişlikte — sığmadığında ajan sekmeleri daralır.
            grow={false}
          >
            <AppWindow size={12} strokeWidth={1.8} className="flex-none" />
            <span className="min-w-0 truncate">{tx("Önizleme")}</span>
            <span className="h-[6px] w-[6px] flex-none rounded-full" style={{ background: PREVIEW_DOT[previewStatus] }} />
          </Tab>
        )}

        {docTabs.map((doc) => {
          const agentName = doc.agentId ? agents.find((a) => a.id === doc.agentId)?.name : undefined;
          const Icon = docKindOf(doc.path) === "markdown" || docKindOf(doc.path) === "pdf" ? FileText : FileImage;
          return (
            <Tab
              key={docKey(doc)}
              {...tabOf({ kind: "doc", doc })}
              onClose={() => onCloseDoc(doc)}
              closeTitle={tx("Belgeyi kapat")}
              title={agentName ? tx("{path} — {name}'in kopyası (onaylanmadı)", { path: doc.path, name: agentName }) : doc.path}
            >
              <Icon size={12} strokeWidth={1.8} className="flex-none" />
              <span className="min-w-0 truncate">{docName(doc.path)}</span>
              {agentName && <GitBranch size={10} strokeWidth={2} className="flex-none text-accent" />}
            </Tab>
          );
        })}
      </div>
      {overflowing && (
        <TabsMenu
          sections={[
            {
              items: [
                {
                  key: "all",
                  icon: <LayoutGrid size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />,
                  label: tx("Tümü"),
                  view: { kind: "all" },
                },
                ...(previewOpen
                  ? [
                      {
                        key: "preview",
                        icon: <AppWindow size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />,
                        label: tx("Önizleme"),
                        view: { kind: "preview" } as WorkView,
                      },
                    ]
                  : []),
              ],
            },
            {
              title: tx("Ajanlar"),
              items: agentTabs.map((agent) => {
                const dot = agentDot(agent);
                return {
                  key: `agent:${agent.id}`,
                  icon: <span className="mx-[3px] h-[6px] w-[6px] flex-none rounded-full" style={{ background: dot.color }} />,
                  label: agent.name,
                  view: { kind: "agent", agentId: agent.id } as WorkView,
                };
              }),
            },
            {
              title: tx("Sohbet"),
              items: chatTabs.map((agent) => ({
                key: `chat:${agent.id}`,
                icon: <MessageSquare size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />,
                label: agent.name,
                view: { kind: "chat", agentId: agent.id } as WorkView,
              })),
            },
            {
              title: tx("Belgeler"),
              items: docTabs.map((doc) => ({
                key: `doc:${docKey(doc)}`,
                icon:
                  docKindOf(doc.path) === "image" ? (
                    <FileImage size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
                  ) : (
                    <FileText size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
                  ),
                label: docName(doc.path),
                detail: doc.agentId ? agents.find((a) => a.id === doc.agentId)?.name : undefined,
                view: { kind: "doc", doc } as WorkView,
              })),
            },
          ]}
          activeKey={activeKey}
          onChangeView={onChangeView}
        />
      )}
      <SplitMenu items={sideCandidates} side={side} onPick={(v) => onMoveToPane(v, "side")} onCloseSplit={onCloseSplit} />
      <AddMenu hiddenAgents={hiddenAgents} onRevealAgentTab={onRevealAgentTab} onAddAgent={onAddAgent} />

    </div>
  );
}

// focused: sol yanda, odak orada · open: sol yanda, odak sağda ·
// side-focused / side: sağ yanda, odak orada / solda.
type TabPlace = "focused" | "open" | "side-focused" | "side" | null;

function Tab({
  place,
  view,
  onSelect,
  onMove,
  onClose,
  closeTitle,
  title,
  grow = true,
  children,
}: {
  place: TabPlace;
  view: WorkView;
  onSelect: () => void;
  onMove: (pane: WorkPane) => void;
  onClose?: () => void;
  closeTitle?: string;
  title: string;
  grow?: boolean;
  children: React.ReactNode;
}) {
  const active = place === "focused" || place === "side-focused";
  const right = place === "side" || place === "side-focused";
  // Sağ tık menüsü: fare konumunda.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <div
      role="tab"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
      aria-selected={active}
      tabIndex={0}
      title={title}
      onClick={onSelect}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onSelect()}
      // Orta tık kapatır (tarayıcı sekmesi gibi).
      onAuxClick={(e) => e.button === 1 && onClose?.()}
      // En küçük genişlik adın okunacağı kadar: sığmayanlar kayar ve "⌄"
      // menüsünde listelenir (96px'te adlar "Ajan …"ya düşüyordu).
      // 2026-11-30: ayırıcı çizgili kutular ve üstteki sarı şerit yerine
      // şeridin içinde yuvarlak sekmeler; seçili olan yükseltilmiş yüzeyle belirir.
      className={`group flex min-w-[128px] cursor-pointer items-center gap-[7px] rounded-[5px] pr-[5px] pl-[10px] text-[12px] transition-colors select-none ${
        grow ? "w-[170px] flex-[0_1_auto]" : "flex-none pr-[12px]"
      } ${active ? "bg-raised font-medium text-fg-strong shadow-[inset_0_0_0_1px_var(--color-line-soft)]" : place ? "bg-hover text-fg-soft" : "text-fg-subtle hover:bg-hover hover:text-fg-soft"}`}
    >
      {children}
      {/* Sağ yandaki sekme: düğmeye benzeyen bölme ikonu yerine kısa yazı
          (2026-12-05, kullanıcı: "çok fazla bölme butonu var"). */}
      {right && (
        <span title={tx("Sağ yanda açık")} className="flex-none text-[10px] font-medium text-fg-faint">
          {tx("sağda")}
        </span>
      )}
      {onClose && (
        <>
          <span className="flex-1" />
          <button
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            title={closeTitle}
            aria-label={closeTitle}
            className={`flex h-[16px] w-[16px] flex-none items-center justify-center rounded-[3px] text-fg-faint transition-opacity hover:bg-hover-strong hover:text-fg-soft ${
              active ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            }`}
          >
            <X size={10} strokeWidth={2.2} />
          </button>
        </>
      )}
      {menuAt && <TabContextMenu at={menuAt} terminal={isTerminalView(view)} right={right} onMove={onMove} onClose={onClose} onDismiss={() => setMenuAt(null)} />}
    </div>
  );
}

// Sekmenin sağ tık menüsü (2026-12-05, kullanıcı: "sağ tarafa Takip dışında
// bir şey alamıyorum"): sekmeyi sağ ya da sol yana taşır. Terminal sağa
// alınamaz (ızgara hep solda) — madde soluk, nedeni yazılı. Dışarı tıklama,
// Esc ve kaydırma kapatır. body'ye portal: sekmenin içinde kalsa metni
// sekmenin adına karışır, tıklaması sekmeyi seçerdi.
function TabContextMenu({
  at,
  terminal,
  right,
  onMove,
  onClose,
  onDismiss,
}: {
  at: { x: number; y: number };
  terminal: boolean;
  right: boolean;
  onMove: (pane: WorkPane) => void;
  onClose?: () => void;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function onPointer(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) onDismiss();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onDismiss();
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onDismiss, { passive: true });
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onDismiss);
    };
  }, [onDismiss]);

  function run(action: () => void) {
    onDismiss();
    action();
  }
  const item = "flex h-[28px] w-full items-center gap-[8px] rounded-[4px] px-[8px] text-left text-[12px] transition-colors";
  return createPortal(
    <div
      ref={ref}
      // Portal React ağacında yine sekmenin içinde: tıklaması/klavyesi sekmeyi seçmesin.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="popover-card fixed z-50 flex w-[200px] flex-col p-[4px]"
      style={{ left: Math.min(at.x, window.innerWidth - 208), top: at.y + 4 }}
    >
      {terminal ? (
        <span className={`${item} cursor-default text-fg-faint`} title={tx("Terminaller hep sol yanda; sağ yana belge, sohbet, Takip ya da önizleme alınır")}>
          <PanelRight size={12} strokeWidth={1.8} className="flex-none" />
          {tx("Terminal hep sol yanda")}
        </span>
      ) : right ? (
        <button onClick={() => run(() => onMove("main"))} className={`${item} text-fg-soft hover:bg-hover-strong`}>
          <PanelLeft size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
          {tx("Sol yana al")}
        </button>
      ) : (
        <button onClick={() => run(() => onMove("side"))} className={`${item} text-fg-soft hover:bg-hover-strong`}>
          <PanelRight size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
          {tx("Sağ yanda aç")}
        </button>
      )}
      {onClose && (
        <>
          <div className="my-[4px] h-px bg-line-soft" />
          <button onClick={() => run(onClose)} className={`${item} text-fg-soft hover:bg-hover-strong`}>
            <X size={12} strokeWidth={2} className="flex-none text-fg-subtle" />
            {tx("Sekmeyi kapat")}
          </button>
        </>
      )}
    </div>,
    document.body
  );
}

// Şeritteki açılır menüler. Şerit `panel-card` (overflow: hidden) — menü
// düğmenin konumuna göre fixed açılır; dışarı tıklama ve Esc kapatır.
function useAnchoredMenu() {
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!anchor) return;
    function onPointer(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setAnchor(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setAnchor(null);
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [anchor]);

  return { anchor, setAnchor, wrapRef, buttonRef };
}

interface TabsMenuItem {
  key: string;
  icon: React.ReactNode;
  label: string;
  detail?: string;
  view: WorkView;
}

const TABS_MENU_WIDTH = 260;

// "⌄" — sadece sekmeler şeride sığmadığında görünür; açık tüm sekmeleri
// gruplu listeler, seçilen sekme şeritte görünür alana kayar.
function TabsMenu({
  sections,
  activeKey,
  onChangeView,
}: {
  sections: { title?: string; items: TabsMenuItem[] }[];
  activeKey: string;
  onChangeView: (view: WorkView) => void;
}) {
  const { anchor, setAnchor, wrapRef, buttonRef } = useAnchoredMenu();
  const shown = sections.filter((section) => section.items.length > 0);

  function toggle() {
    if (anchor) {
      setAnchor(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - TABS_MENU_WIDTH - 8)) });
  }

  return (
    <div ref={wrapRef} className="flex flex-none items-center border-l border-line-soft pl-[6px]">
      <button
        ref={buttonRef}
        onClick={toggle}
        aria-expanded={!!anchor}
        title={tx("Tüm sekmeler")}
        className="flex h-[22px] w-[22px] items-center justify-center rounded-[4px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg-soft"
        style={anchor ? { background: "var(--color-accent-tint)", color: "var(--color-accent)" } : undefined}
      >
        <ChevronDown size={13} strokeWidth={2} />
      </button>

      {anchor && (
        <div
          className="popover-card fixed z-50 flex max-h-[420px] flex-col overflow-y-auto p-[4px]"
          style={{ top: anchor.top, left: anchor.left, width: TABS_MENU_WIDTH }}
        >
          {shown.map((section, i) => (
            <div key={section.title ?? i}>
              {i > 0 && <div className="my-[4px] h-px bg-line-soft" />}
              {section.title && (
                <div className="px-[8px] pt-[4px] pb-[3px] text-[10px] font-semibold tracking-[.08em] text-fg-faint uppercase">{section.title}</div>
              )}
              {section.items.map((item) => {
                const active = item.key === activeKey;
                return (
                  <button
                    key={item.key}
                    onClick={() => {
                      setAnchor(null);
                      onChangeView(item.view);
                    }}
                    className={`flex h-[28px] w-full items-center gap-[8px] rounded-[4px] px-[8px] text-left text-[12px] transition-colors hover:bg-hover-strong ${
                      active ? "font-medium text-fg-strong" : "text-fg-soft"
                    }`}
                  >
                    {item.icon}
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.detail && <span className="max-w-[40%] flex-none truncate text-[10.5px] text-fg-faint">{item.detail}</span>}
                    {active && <Check size={11} strokeWidth={2.2} className="flex-none text-accent" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface SplitItem {
  key: string;
  icon: React.ReactNode;
  label: string;
  view: WorkView;
}

// Bölme düğmesi (2026-12-05, kullanıcı: "sağ tarafa Takip dışında bir şey
// alamıyorum"): eskiden tek tıkla hep Takip'i sağa açıyordu. Artık sağ yanda
// ne açılacağı seçilir — Takip ve açık sekmeler (sohbet, belge, önizleme).
// Bölme açıksa en üstte "Bölmeyi kapat".
function SplitMenu({
  items,
  side,
  onPick,
  onCloseSplit,
}: {
  items: SplitItem[];
  side: WorkView | null;
  onPick: (view: WorkView) => void;
  onCloseSplit: () => void;
}) {
  const { anchor, setAnchor, wrapRef, buttonRef } = useAnchoredMenu();
  const width = 240;

  function toggle() {
    if (anchor) {
      setAnchor(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) });
  }

  function pick(action: () => void) {
    setAnchor(null);
    action();
  }

  const item = "flex h-[28px] w-full items-center gap-[8px] rounded-[4px] px-[8px] text-left text-[12px] text-fg-soft transition-colors hover:bg-hover-strong";
  return (
    <div ref={wrapRef} className="ml-[4px] flex flex-none items-center">
      <button
        ref={buttonRef}
        onClick={toggle}
        aria-expanded={!!anchor}
        aria-pressed={!!side}
        title={side ? tx("Sağ yan: değiştir ya da kapat") : tx("Ekranı ikiye böl: sağda ne açılsın?")}
        className="flex h-[22px] w-[22px] items-center justify-center rounded-[4px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg-soft"
        style={side || anchor ? { background: "var(--color-accent-tint)", color: "var(--color-accent)" } : undefined}
      >
        <Columns2 size={13} strokeWidth={1.9} />
      </button>

      {anchor && (
        <div className="popover-card fixed z-50 flex max-h-[420px] flex-col overflow-y-auto p-[4px]" style={{ top: anchor.top, left: anchor.left, width }}>
          {side && (
            <>
              <button onClick={() => pick(onCloseSplit)} className={item}>
                <X size={12} strokeWidth={2} className="flex-none text-fg-subtle" />
                {tx("Bölmeyi kapat")}
              </button>
              <div className="my-[4px] h-px bg-line-soft" />
            </>
          )}
          <div className="px-[8px] pt-[4px] pb-[3px] text-[10px] font-semibold tracking-[.08em] text-fg-faint uppercase">{tx("Sağ yanda aç")}</div>
          {items.map((it) => {
            const current = sameWorkView(side, it.view);
            return (
              <button key={it.key} onClick={() => pick(() => onPick(it.view))} className={`${item} ${current ? "font-medium text-fg-strong" : ""}`}>
                {it.icon}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {current && <Check size={11} strokeWidth={2.2} className="flex-none text-accent" />}
              </button>
            );
          })}
          <div className="px-[8px] pt-[6px] pb-[4px] text-[10.5px] leading-[1.4] text-fg-faint">
            {tx("Sekmeye sağ tıklayarak da yanını seçebilirsin. Solda terminal varken açtığın belgeler sağa gelir.")}
          </div>
        </div>
      )}
    </div>
  );
}

// "+" — kapatılan ajan sekmelerini geri açar, ajan ekler.
function AddMenu({
  hiddenAgents,
  onRevealAgentTab,
  onAddAgent,
}: {
  hiddenAgents: Agent[];
  onRevealAgentTab: (agentId: string) => void;
  onAddAgent: () => void;
}) {
  const { anchor, setAnchor, wrapRef, buttonRef } = useAnchoredMenu();

  function toggle() {
    if (anchor) {
      setAnchor(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ top: rect.bottom + 4, left: rect.left });
  }

  function pick(action: () => void) {
    setAnchor(null);
    action();
  }

  const item = "flex h-[28px] w-full items-center gap-[8px] rounded-[4px] px-[8px] text-left text-[12px] text-fg-soft transition-colors hover:bg-hover-strong";

  return (
    <div ref={wrapRef} className="flex flex-none items-center pr-[2px] pl-[6px]">
      <button
        ref={buttonRef}
        onClick={toggle}
        aria-expanded={!!anchor}
        title={tx("Sekme aç")}
        className="flex h-[22px] w-[22px] items-center justify-center rounded-[4px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg-soft"
        style={anchor ? { background: "var(--color-accent-tint)", color: "var(--color-accent)" } : undefined}
      >
        <Plus size={13} strokeWidth={2} />
      </button>

      {anchor && (
        <div className="popover-card fixed z-50 flex w-[220px] flex-col p-[4px]" style={{ top: anchor.top, left: anchor.left }}>
          {hiddenAgents.length > 0 && (
            <>
              <div className="px-[8px] pt-[4px] pb-[3px] text-[10px] font-semibold tracking-[.08em] text-fg-faint uppercase">{tx("Kapatılan sekmeler")}</div>
              {hiddenAgents.map((a) => (
                <button key={a.id} onClick={() => pick(() => onRevealAgentTab(a.id))} className={item}>
                  <span className="min-w-0 flex-1 truncate">{a.name}</span>
                </button>
              ))}
              <div className="my-[4px] h-px bg-line-soft" />
            </>
          )}
          <button onClick={() => pick(onAddAgent)} className={item}>
            <UserPlus size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
            {tx("Yeni ajan…")}
          </button>
        </div>
      )}
    </div>
  );
}
