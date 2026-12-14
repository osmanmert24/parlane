"use client";

import { useRef } from "react";
import type { Agent, AgentActivity, DocRef, LiveModelApplyResult, PreviewState, WorkPane, WorkView, WorkspaceInfo, WorkspaceLightInfo } from "@/types";
import type { AgentModelPatch } from "@/lib/useAgentWorkspace";
import { usePresence } from "@/lib/motion";
import { CodePane, type SplitControls } from "./CodePane";
import { TerminalsSidebar } from "./TerminalsSidebar";

interface TerminalsViewProps {
  sidebarOpen: boolean;
  /** Kenar çubuğu kapalıyken fareyle süzülerek açık (üst çubuktaki düğmenin üstünde). */
  sidebarPeek: boolean;
  onPeekSidebar: (open: boolean) => void;
  /** Başlıktaki düğme: açıkken daraltır, süzülürken sabitler. */
  onToggleSidebarDock: () => void;
  activeAgentId: string;
  onSelectAgent: (id: string) => void;
  /** Grid'de bir panoya tıklanınca: sadece aktif (klavye odaklı) agent değişir, detay paneli açılmaz. */
  onActivateAgent: (id: string) => void;
  onOpenAgentDetail: (id: string) => void;
  /** Kenar çubuğunda yerinde yeniden adlandırma; hata mesajı ya da null döner. */
  onRenameAgent: (id: string, name: string) => Promise<string | null>;
  onAddAgent: () => void;
  onDeleteAgent: (id: string) => void;
  costForAgent: (agentId: string) => number | undefined;
  workspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  workspaceLights: WorkspaceLightInfo[];
  onAddWorkspace: () => void;
  onActivateWorkspace: (path: string) => void;
  onRemoveWorkspace: (path: string) => void;
  onInitWorkspaceGit: () => void;
  gitMissing: boolean;
  onOpenSettings: () => void;

  agents: Agent[];
  /** Tüm projelerin ajanları — sadece kenar çubuğundaki gruplu liste için. */
  allAgents: Agent[];
  agentSessions: Record<string, string>;
  sessionExits: Record<string, number | null>;
  /** agentId → oturum başlatılamadıysa sebebi. */
  startErrors: Record<string, string>;
  onStartSession: (agentId: string) => void;
  onStopSession: (agentId: string) => void;
  activityFor: (agentId: string) => AgentActivity | undefined;
  paneWidths: Record<string, number>;
  onResizePanes: (weights: Record<string, number>) => void;
  rowHeights: Record<number, number>;
  onResizeRows: (weights: Record<number, number>) => void;
  onSwapPanes: (a: string, b: string) => void;
  onToggleZoomAgent: (agentId: string) => void;
  onChangeAgentModel: (agentId: string, patch: AgentModelPatch) => Promise<LiveModelApplyResult>;
  workView: WorkView;
  onChangeWorkView: (view: WorkView) => void;
  agentTabs: Agent[];
  onCloseAgentTab: (agentId: string) => void;
  onRevealAgentTab: (agentId: string) => void;
  previewOpen: boolean;
  previewStatus: PreviewState["status"];
  onTogglePreview: () => void;
  previewPanel: React.ReactNode;
  docTabs: DocRef[];
  onOpenDoc: (doc: DocRef) => void;
  onCloseDoc: (doc: DocRef) => void;
  chatTabs: Agent[];
  onOpenChatTab: (agentId: string) => void;
  onCloseChatTab: (agentId: string) => void;
  /** Sohbet sekmesinin içeriği (yan paneldeki sohbetin tam alan hâli), bulunduğu yana göre. */
  renderChat: (agentId: string, pane: WorkPane) => React.ReactNode;
  /** Takip sayfası (sekmede ya da bölmenin bir yanında). */
  renderTrack: (pane: WorkPane) => React.ReactNode;
  split: SplitControls;
  trackTab: boolean;
  onCloseTrackTab: () => void;
  /** Terminal başlığındaki "Sohbeti yanda aç". */
  onOpenChatBeside: (agentId: string) => void;

  /** Yan panel sütunları (DockColumn) — her zaman render edilir, kapalıyken genişliği 0. */
  leftDock: React.ReactNode;
  rightDock: React.ReactNode;
}

// Orta alanın alt sınırı: yan paneller bundan sonrasını alamaz.
const MIN_CENTER_WIDTH = 340;

// Sabit kenar çubuğunun varsayılan genişliği (daralınca 168, geniş pencerede %22'ye kadar).
const DOCK_WIDTH = 240;

// Süzülen kenar çubuğunun genişliği (docked hâliyle aynı: TerminalsSidebar 240px).
const PEEK_WIDTH = 248;
const PEEK_SLIDE_MS = 200;

export function TerminalsView(props: TerminalsViewProps) {
  const { mounted: peekMounted, shown: peekShown } = usePresence(props.sidebarPeek);
  const { mounted: dockMounted, shown: dockShown, phase: dockPhase } = usePresence(props.sidebarOpen);
  const peekRef = useRef<HTMLDivElement>(null);

  const sidebar = (floating: boolean) => (
    <TerminalsSidebar
      floating={floating}
      onToggleDock={props.onToggleSidebarDock}
      workspace={props.workspace}
      workspaces={props.workspaces}
      workspaceLights={props.workspaceLights}
      onAddWorkspace={props.onAddWorkspace}
      onActivateWorkspace={props.onActivateWorkspace}
      onRemoveWorkspace={props.onRemoveWorkspace}
      onInitWorkspaceGit={props.onInitWorkspaceGit}
      gitMissing={props.gitMissing}
      onOpenSettings={props.onOpenSettings}
      agents={props.allAgents}
      activeAgentId={props.activeAgentId}
      onSelectAgent={props.onSelectAgent}
      onOpenAgentDetail={props.onOpenAgentDetail}
      onRenameAgent={props.onRenameAgent}
      onAddAgent={props.onAddAgent}
      onDeleteAgent={props.onDeleteAgent}
      isSessionLive={(id) => {
        const sessionId = props.agentSessions[id];
        return sessionId !== undefined && !(sessionId in props.sessionExits);
      }}
      onStopSession={props.onStopSession}
      costForAgent={props.costForAgent}
      liveModelFor={(id) => props.activityFor(id)?.model}
    />
  );

  return (
    <div className="relative flex min-h-0 flex-1" style={{ gap: "var(--panel-gap)" }}>
      {dockMounted && (
        <div
          data-shown={dockShown}
          className="sidebar-dock flex min-h-0 overflow-hidden"
          style={{
            flex: dockShown ? `0 1 ${DOCK_WIDTH}px` : "0 1 0px",
            minWidth: dockShown ? 168 : 0,
            maxWidth: dockShown ? "22%" : 0,
            marginRight: dockShown ? 0 : "calc(var(--panel-gap) * -1)",
          }}
        >
          {/* Açılıp kapanırken genişlik sabit: içerik her karede yeniden kırılmasın. */}
          <div className="sidebar-dock-inner flex min-h-0 min-w-0" style={dockPhase === "open" ? { flex: "1 1 0%" } : { flex: "none", width: DOCK_WIDTH }}>
            {sidebar(false)}
          </div>
        </div>
      )}

      {/* Kapalıyken: üst çubuktaki düğmenin üstüne gelince içeriğin ÜSTÜNDE
          süzülür, fare düğmeden de panelden de çekilince kapanır. Kaydırma
          `left`, gölge `box-shadow` ile — transform/filter kullanılsaydı
          içindeki sağ tık menüsünün (fixed) konumu bu kutuya göre kayardı. Yeniden adlandırırken
          (yazı kutusu odakta) fare ayrılsa da kapanmaz. */}
      {!props.sidebarOpen && peekMounted && (
        <div
          ref={peekRef}
          onMouseEnter={() => props.onPeekSidebar(true)}
          onMouseLeave={() => {
            if (peekRef.current?.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement) return;
            props.onPeekSidebar(false);
          }}
          className="absolute inset-y-0 z-30 flex"
          style={{
            width: PEEK_WIDTH,
            left: peekShown ? 0 : -(PEEK_WIDTH + 12),
            opacity: peekShown ? 1 : 0,
            pointerEvents: peekShown ? "auto" : "none",
            borderRadius: "var(--panel-radius)",
            boxShadow: "var(--shadow-popover)",
            transition: `left ${PEEK_SLIDE_MS}ms var(--ease-soft), opacity ${PEEK_SLIDE_MS}ms ease`,
          }}
        >
          {sidebar(true)}
        </div>
      )}

      {/* Çalışma satırı: [sol sütun][orta alan][sağ sütun]. Ayırıcılar sütunların
          içinde; aradaki boşluğu onlar veriyor. Büyütülen panel bu satıra göre
          konumlanan bir katman (DockColumn maximizedTop): orta alan daralmaz,
          sekme şeridi görünür kalır. */}
      <div data-dock-row className="relative flex min-h-0 min-w-0 flex-1">
        {props.leftDock}
        <div
          data-dock-center
          className="dock-center relative flex min-h-0 overflow-hidden"
          style={{ flex: "1 1 0%", minWidth: MIN_CENTER_WIDTH }}
        >
          {/* CodePane hiç unmount edilmemeli: içindeki PtyTerminal/xterm.js
              instance'ları sökülürse PTY main'de yaşasa da scrollback kaybolur. */}
          <div className="view-in flex min-h-0 min-w-0 flex-1">
            <CodePane
              agents={props.agents}
              activeAgentId={props.activeAgentId}
              onSelectAgent={props.onActivateAgent}
              agentSessions={props.agentSessions}
              sessionExits={props.sessionExits}
              startErrors={props.startErrors}
              onStart={props.onStartSession}
              onStop={props.onStopSession}
              activityFor={props.activityFor}
              paneWidths={props.paneWidths}
              onResizePanes={props.onResizePanes}
              rowHeights={props.rowHeights}
              onResizeRows={props.onResizeRows}
              onSwapPanes={props.onSwapPanes}
              onToggleZoom={props.onToggleZoomAgent}
              onChangeAgentModel={props.onChangeAgentModel}
              view={props.workView}
              onChangeView={props.onChangeWorkView}
              agentTabs={props.agentTabs}
              onCloseAgentTab={props.onCloseAgentTab}
              onRevealAgentTab={props.onRevealAgentTab}
              previewOpen={props.previewOpen}
              previewStatus={props.previewStatus}
              onTogglePreview={props.onTogglePreview}
              onAddAgent={props.onAddAgent}
              hasWorkspace={!!props.workspace}
              previewPanel={props.previewPanel}
              docTabs={props.docTabs}
              onOpenDoc={props.onOpenDoc}
              onCloseDoc={props.onCloseDoc}
              chatTabs={props.chatTabs}
              onCloseChatTab={props.onCloseChatTab}
              renderChat={props.renderChat}
              renderTrack={props.renderTrack}
              split={props.split}
              trackTab={props.trackTab}
              onCloseTrackTab={props.onCloseTrackTab}
              onOpenChatBeside={props.onOpenChatBeside}
            />
          </div>
        </div>
        {props.rightDock}
      </div>
    </div>
  );
}
