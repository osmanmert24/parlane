"use client";

import { useState } from "react";
import { AppWindow, PanelRight, TerminalSquare } from "lucide-react";
import type { Agent, AgentActivity, DockControls, Task, TaskColumn, WorktreeInfo } from "@/types";
import { COLUMN_META, formatCost, visualStateOf } from "@/lib/status";
import { useAgentChat } from "@/lib/useAgentChat";
import { tx } from "@/lib/i18n";
import { AgentChat } from "./AgentChat";
import { AgentGlyph } from "./AgentGlyph";
import { DockHeader, WindowButton } from "./DockColumn";

export type DetailPanelData =
  | {
      kind: "agent";
      agent: Agent;
      /** Workspace seçilmemiş veya ajan için worktree henüz açılmamışsa undefined. */
      worktree?: WorktreeInfo;
      costUsd?: number;
      /** Sohbetin ne zaman tazeleneceğini belirler; oturum hiç açılmadıysa undefined. */
      activity?: AgentActivity;
    }
  | { kind: "task"; task: Task; agent: Agent; column: TaskColumn }
  | null;

interface DetailPanelProps {
  dock: DockControls;
  data: DetailPanelData;
  /** Ajanın değişikliklerini açar (inceleme ajan başına). */
  onOpenDiff: (agentId: string) => void;
  /** Ajan sohbetini yan panelden tam alan sekmesine alır. */
  onExpandChat: (agentId: string) => void;
}

type AgentPanelData = Extract<NonNullable<DetailPanelData>, { kind: "agent" }>;

// Panelin içeriğini sekme değil seçili nesne belirler. Kapanış animasyonu boyunca seçim boşalmış olur; panel kaybolana
// kadar son içerik ekranda kalır. Kısıt #6 gereği ölçülemeyen alanlar burada da
// "—" der, uydurulmaz.
export function DetailPanel({ dock, data, onOpenDiff, onExpandChat }: DetailPanelProps) {
  const [held, setHeld] = useState(data);
  if (data && data !== held) setHeld(data);
  const shown = data ?? held;
  if (!shown) return null;

  if (shown.kind === "agent") {
    // key: ajan değişince sohbetin kaydırma/yükleme durumu sıfırlansın.
    return <AgentChatPanel key={shown.agent.id} data={shown} dock={dock} onToggleMode={() => onExpandChat(shown.agent.id)} />;
  }

  const { task, agent, column } = shown;
  return (
    <div className="panel-card flex min-h-0 min-w-0 flex-1 flex-col">
      <DockHeader dock={dock} leading={<AgentGlyph size={20} />} title={task.title} />
      {!dock.collapsed && (
        <div key={task.id} className="content-in flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto p-[12px]">
          <Row label={tx("Atanan agent")}>
            <span className="truncate text-[12px] text-fg">{agent.name}</span>
          </Row>
          <Row label={tx("Durum")}>
            <span className="text-[12px] font-semibold" style={{ color: COLUMN_META[column].hue }}>
              {COLUMN_META[column].label}
            </span>
          </Row>
          <Row label={tx("Maliyet")}>
            <span
              className="font-mono text-[12px] text-fg"
              title={task.costUsd === undefined ? tx("bu oturum için maliyet ölçülemedi") : undefined}
            >
              {formatCost(task.costUsd)}
            </span>
          </Row>
          {column === "review" && (
            <button
              onClick={() => onOpenDiff(task.agentId)}
              className="self-start rounded-control bg-accent px-[12px] py-[7px] text-[11.5px] font-semibold text-accent-text transition-colors hover:bg-accent-hover"
            >
              {tx("Değişiklikleri incele")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Ajan seçilince: üstte tek satır künye (worktree · maliyet), altında ajanın
// sohbeti — Takip kartındaki kısaltılmış mesajların tam hâli. Rolün
// allowedTools/skill listesi ve son task'lar buradan çıkarıldı (2026-11-06,
// kullanıcı kararı): okunacak asıl şey ajanın yazdıkları. Rol adı da
// 2026-12-05'te rollerle kalktı.
// 2026-11-07: aynı panel iki yerde — yan kolon (dock verilir) ve sekme
// şeridindeki tam alan sohbeti. Biri kapanıp ötekine geçer.
export function AgentChatPanel({
  data,
  dock,
  onToggleMode,
  onOpenTerminalBeside,
}: {
  data: AgentPanelData;
  /** Yan paneldeyken pencere düğmeleri; yoksa sekmede tam alan. */
  dock?: DockControls;
  /** Yan panel → sekmede aç, sekme → yana al. */
  onToggleMode: () => void;
  /** Sekmede: ajanın terminalini çalışma alanının öbür yanında açar (2026-12-04). */
  onOpenTerminalBeside?: () => void;
}) {
  const { agent, worktree, costUsd, activity } = data;
  const messages = useAgentChat(agent.id, `${activity?.sessionId ?? ""}|${activity?.updatedAt ?? ""}`);
  const live = !!activity?.live;
  const glyph = <AgentGlyph size={20} state={visualStateOf(live, live ? activity?.attention?.kind : undefined, live && !!activity?.current)} />;
  const toggle = (
    <WindowButton onClick={onToggleMode} label={dock ? tx("Sekmede aç") : tx("Yan panele al")}>
      {dock ? <AppWindow size={12} strokeWidth={1.9} /> : <PanelRight size={12} strokeWidth={1.9} />}
    </WindowButton>
  );
  return (
    <div className="panel-card flex min-h-0 min-w-0 flex-1 flex-col">
      {dock ? (
        <DockHeader dock={dock} leading={glyph} title={agent.name} actions={toggle} />
      ) : (
        <div className="panel-head flex h-[36px] flex-none items-center gap-[8px] border-b border-edge pr-[6px] pl-[10px]">
          {glyph}
          <span className="min-w-0 truncate text-[12.5px] font-semibold text-fg">{agent.name}</span>
          <span className="flex-1" />
          {onOpenTerminalBeside && (
            <button
              onClick={onOpenTerminalBeside}
              title={tx("Terminalini yanda aç")}
              className="flex h-[24px] flex-none items-center gap-[5px] rounded-[5px] px-[7px] text-[11px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg"
            >
              <TerminalSquare size={12} strokeWidth={1.9} />
              {tx("Terminal")}
            </button>
          )}
          {toggle}
        </div>
      )}
      {!dock?.collapsed && (
        <div className="content-in flex min-h-0 flex-1 flex-col">
          <div className="flex flex-none items-center gap-[8px] border-b border-line-soft px-[12px] py-[6px] text-[11.5px]">
            <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-fg-faint" title={worktree?.path}>
              {worktree?.path ?? tx("worktree yok")}
            </span>
            <span className="flex-none font-mono text-fg-muted" title={costUsd === undefined ? tx("bu oturum için maliyet ölçülemedi") : tx("oturum maliyeti")}>
              {formatCost(costUsd)}
            </span>
          </div>
          <AgentChat messages={messages} hasSession={!!activity} agentName={agent.name} variant={dock && !dock.maximized ? "panel" : "tab"} />
        </div>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-[5px]">
      <span className="text-[10px] font-medium tracking-[.08em] text-fg-faint uppercase">{label}</span>
      {children}
    </div>
  );
}
