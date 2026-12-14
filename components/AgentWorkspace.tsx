"use client";

import { useEffect, useRef, useState } from "react";
import { useAgentWorkspace } from "@/lib/useAgentWorkspace";
import { moveInColumns } from "@/lib/useDockLayout";
import { startPointerDrag } from "@/lib/panelDrag";
import { baseName } from "@/lib/platform";
import { workSettled } from "@/lib/status";
import type { DockLayout, DockPanelId, DockSide, WorkPane } from "@/types";
import { tx } from "@/lib/i18n";
import { TopBar } from "./TopBar";
import { StatusStrip } from "./StatusStrip";
import { TrackPanel, type TrackPanelProps } from "./terminals/TrackPanel";
import { ProjectTools } from "./ProjectTools";
import { PreviewPanel } from "./terminals/PreviewPanel";
import { TerminalsView } from "./terminals/TerminalsView";
import { AgentChatPanel, DetailPanel, type DetailPanelData } from "./terminals/DetailPanel";
import { DockColumn, DockContent, type DockPanelEntry } from "./terminals/DockColumn";
import { TaskEditModal } from "./modals/TaskEditModal";
import { AddAgentModal } from "./modals/AddAgentModal";
import { AgentDetailModal } from "./modals/AgentDetailModal";
import { QuickAddTaskModal } from "./modals/QuickAddTaskModal";
import { DiffViewerModal } from "./modals/DiffViewerModal";
import { SettingsModal } from "./modals/SettingsModal";
import { DeleteAgentModal } from "./modals/DeleteAgentModal";

const DOCK_TITLES: Record<DockPanelId, string> = { get track() { return tx("Takip"); }, get chat() { return tx("Sohbet"); } };

// Sürüklenen panelin bırakılacağı yer.
interface DockDrop {
  side: DockSide;
  before: DockPanelId | null;
}

// Paneli imlecin altındaki yere çözümler: başka bir panelin üst/alt yarısı ya da
// orta alanın sol/sağ kenarı (o tarafa sütun açılır).
function dockDropAt(id: DockPanelId, x: number, y: number): DockDrop | null {
  for (const el of document.querySelectorAll<HTMLElement>("[data-dock-panel]")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const other = el.dataset.dockPanel as DockPanelId;
    if (other === id) return null;
    return { side: el.dataset.dockSide as DockSide, before: y < r.top + r.height / 2 ? other : null };
  }
  const center = document.querySelector("[data-dock-center]")?.getBoundingClientRect();
  if (!center || y < center.top || y > center.bottom) return null;
  const edge = Math.max(120, center.width * 0.25);
  if (x >= center.left && x < center.left + edge) return { side: "left", before: null };
  if (x <= center.right && x > center.right - edge) return { side: "right", before: null };
  return null;
}

const PEEK_CLOSE_DELAY_MS = 220;

export function AgentWorkspace() {
  const ws = useAgentWorkspace();

  // Kenar çubuğu kapalıyken açma düğmesinin üstüne gelince süzülerek açılır
  // (claude.ai gibi). Geçici arayüz durumu — kalıcı değil. Kapanış kısa
  // gecikmeli: fare düğmeden panele geçerken aradaki boşlukta kapanmasın.
  const [sidebarPeek, setSidebarPeek] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function peekSidebar(open: boolean) {
    clearTimeout(peekTimer.current);
    if (open) setSidebarPeek(true);
    else peekTimer.current = setTimeout(() => setSidebarPeek(false), PEEK_CLOSE_DELAY_MS);
  }
  useEffect(() => () => clearTimeout(peekTimer.current), []);
  // Sürükleme sürerken ekrandaki yerleşim; kaydedilen düzene bırakınca yazılır.
  const [dockDrag, setDockDrag] = useState<{ id: DockPanelId; columns: DockLayout["columns"] } | null>(null);

  // SQLite'tan agents/tasks ilk yüklenene kadar (kısa bir IPC round-trip)
  // aşağıdaki türetilmiş değerler activeAgent gibi agents[0] varsayıyor —
  // boşken patlamasın diye burada erken çık.
  if (!ws.loaded) {
    return <div className="flex h-dvh w-full items-center justify-center bg-page text-[13px] text-fg-faint">{tx("Yükleniyor…")}</div>;
  }
  // Hiç agent yokken eskiden tüm ekranı devralan bir "İlk çalışanını oluştur"
  // sayfası vardı — kullanıcı isteğiyle kaldırıldı. Artık normal arayüz
  // (sidebar, sekmeler, durum şeridi) her zaman görünür kalıyor; agent yokluğu
  // sadece ortadaki panelde satır içi bir boş durum olarak görünüyor, agent
  // ekleme sidebar'daki "Agent ekle" satırından yapılıyor.
  // Ana koda girmemiş, bitmiş işi olan ajanlar (üst bardaki "N onay
  // bekliyor"; çalışırken sayılmaz) ve kullanıcıdan karar bekleyenler (Takip
  // düğmesinin rozeti).
  // Önizleme başka projenin sunucusuysa bu projede henüz "başlıyor" sayılır.
  const previewStatus = ws.preview.workspacePath === ws.workspace?.path ? ws.preview.status : "starting";
  const pendingApprovalAgents = ws.agents.filter((a) => (ws.agentChanges[a.id]?.files ?? 0) > 0 && workSettled(ws.activityFor(a.id)));
  const pendingApprovalCount = pendingApprovalAgents.length;
  // "N onay bekliyor"a tıklama: tek ajan bekliyorsa ya da Takip zaten
  // açıksa doğrudan ilkinin değişiklikleri; birden çoksa önce Takip (sıra orada).
  function openReview() {
    const first = pendingApprovalAgents[0];
    if (!first) return;
    if (pendingApprovalAgents.length === 1 || ws.boardOpen || ws.trackTab) ws.openDiffViewer(first.id);
    else ws.toggleBoardOpen();
  }
  const attentionCount = ws.agents.filter((a) => {
    const act = ws.activityFor(a.id);
    return act?.live && act.attention;
  }).length;

  // Hiçbir görevin maliyeti ölçülmediyse undefined: şerit "fiyatsız" der, sahte $0.00 değil (Kısıt #6).
  const priced = ws.tasks.filter((t) => t.costUsd !== undefined);
  const totalCost = priced.length ? priced.reduce((s, t) => s + (t.costUsd ?? 0), 0) : undefined;

  const editingTask = ws.editingTaskId ? ws.tasks.find((t) => t.id === ws.editingTaskId) : undefined;

  // Detay paneli tek seçim modeline göre çözülür — activeAgentId/selectedTaskId'den bağımsız, sadece ws.selection'a bakar.
  const selectedAgentForDetail = ws.selection?.type === "agent" ? ws.agents.find((a) => a.id === ws.selection!.id) : undefined;
  const selectedTaskForDetail = ws.selection?.type === "task" ? ws.tasks.find((t) => t.id === ws.selection!.id) : undefined;
  // Sohbeti sekmeye alınmış ajanın yan paneli açılmaz (aynı sohbet iki yerde olmasın).
  const chatInTab = !!selectedAgentForDetail && ws.chatTabs.some((a) => a.id === selectedAgentForDetail.id);
  const detailPanelData: DetailPanelData = selectedAgentForDetail && !chatInTab
    ? {
        kind: "agent",
        agent: selectedAgentForDetail,
        worktree: ws.worktreeForAgent(selectedAgentForDetail),
        costUsd: ws.costForAgent(selectedAgentForDetail.id),
        activity: ws.activityFor(selectedAgentForDetail.id),
      }
    : selectedTaskForDetail
      ? { kind: "task", task: selectedTaskForDetail, agent: ws.agentOf(selectedTaskForDetail), column: ws.columnOf(selectedTaskForDetail) }
      : null;

  // Sohbet sekmesinin içeriği: yan panelle aynı veri, tam alanda.
  const workView = ws.workView;
  const sideView = ws.sideView;
  const chatTabAgent =
    workView.kind === "chat"
      ? ws.chatTabs.find((a) => a.id === workView.agentId)
      : sideView?.kind === "chat"
        ? ws.chatTabs.find((a) => a.id === sideView.agentId)
        : undefined;

  // Yan paneller (2026-11-09): Takip ve sohbet aynı sütunda alt alta, terminal
  // alanı ikisi için ayrı ayrı daralmaz. Sohbet sadece gösterecek bir şey
  // varken açılır; kapatmak seçimi bırakır.
  const panelVisible: Record<DockPanelId, boolean> = { track: ws.boardOpen && !ws.trackTab, chat: detailPanelData !== null };
  // Büyütülmüş panel kapandıysa (× ya da sohbet sekmeye alındı) büyütme de düşer;
  // yoksa panel bir sonraki açılışta tüm alanı kaplardı.
  if (ws.maximizedPanel && !panelVisible[ws.maximizedPanel]) ws.setMaximizedPanel(null);
  const maximized = ws.maximizedPanel && panelVisible[ws.maximizedPanel] ? ws.maximizedPanel : null;

  function startDockDrag(e: React.MouseEvent, id: DockPanelId) {
    if (maximized) return;
    const from = ws.dock.columns;
    let drop: DockDrop | null = null;
    startPointerDrag(e, {
      label: DOCK_TITLES[id],
      onStart: () => setDockDrag({ id, columns: from }),
      onMove: (x, y) => {
        // Çalışma satırından çıkınca başlangıca döner. Satırın kutusu panel
        // yer değiştirince oynamaz, gidip gelme olmaz.
        const row = document.querySelector("[data-dock-row]")?.getBoundingClientRect();
        if (row && (x < row.left || x > row.right || y < row.top || y > row.bottom)) {
          if (drop) setDockDrag({ id, columns: from });
          drop = null;
          return;
        }
        const next = dockDropAt(id, x, y);
        // Satır içinde hedef yoksa panel son yerinde kalır: geri dönseydi kapanan
        // sütunla orta alan genişler, imleç yine kenara düşer, panel gidip gelirdi.
        // Çizim yalnız hedef değişince; Esc başlangıç düzenine döner.
        if (!next || (next.side === drop?.side && next.before === drop?.before)) return;
        drop = next;
        setDockDrag({ id, columns: moveInColumns(from, id, next.side, next.before) });
      },
      onDrop: () => {
        if (drop) ws.moveDockPanel(id, drop.side, drop.before);
      },
      onEnd: () => setDockDrag(null),
    });
  }

  // Takip iki yerde açılabilir (2026-12-04): yan sütunda (dock) ya da sekmede /
  // bölmenin bir yanında sayfa olarak. Aynı anda biri: sekme açıkken sütundaki gizli.
  const trackProps: Omit<TrackPanelProps, "dock" | "page"> = {
    agents: ws.agents,
    tasks: ws.tasks,
    activityFor: ws.activityFor,
    changes: ws.agentChanges,
    chatAgentId: panelVisible.chat && ws.selection?.type === "agent" ? ws.selection.id : chatTabAgent?.id,
    onFocusAgent: (agentId) => {
      // Sohbeti sekmedeyse karta tıklamak o sekmeyi açar (yan panel açılmaz).
      if (ws.focusChatTab(agentId)) return;
      ws.openAgentTerminal(agentId);
      ws.selectAgent(agentId);
    },
    onOpenDetail: ws.openTrackTab,
    onToggleChat: ws.toggleAgentChat,
    onOpenTerminal: ws.openAgentTab,
    onRespond: ws.respondApproval,
    onReply: ws.replyToAgent,
    onOpenDiff: ws.openDiffViewer,
    // Gömülü diff'teki "Belge olarak oku": pencere açmadan Belge sekmesi.
    onOpenDoc: (agentId, path) => {
      const agent = ws.agents.find((a) => a.id === agentId);
      const workspacePath = agent?.workspacePath ?? ws.workspace?.path;
      if (workspacePath) ws.openDoc({ path, workspacePath, agentId });
    },
    onApprove: ws.quickApproveAgent,
    queuedApprovals: ws.queuedApprovals,
    onCancelQueuedApproval: ws.cancelQueuedApproval,
    autoMergeDue: ws.autoMergeDue,
    onHoldAutoMerge: ws.holdAutoMerge,
    lastMerge: ws.lastMerge,
    onRevertLastMerge: ws.revertLastMerge,
    onRevertTask: ws.revertTask,
    checks: ws.checks,
    onSendCheck: ws.sendCheckToAgent,
    onDismissCheck: ws.dismissCheck,
    onSendConflict: ws.sendConflictToAgent,
    aiReviews: ws.aiReviews,
    reviewerTarget: ws.reviewerTarget,
    accounts: ws.accounts?.accounts,
    onRunAiReview: ws.runAiReview,
    onCancelAiReview: ws.cancelAiReview,
    onDismissAiReview: ws.dismissAiReview,
    onSendAiReview: ws.sendAiReviewToAgent,
  };
  const renderTrack = (pane: WorkPane) => (
    <TrackPanel
      {...trackProps}
      page={{
        pane,
        selectedId: ws.trackAgentId,
        onSelect: ws.setTrackAgentId,
        onDock: ws.closeTrackTab,
        onClose: ws.closeTrack,
        onOpenBeside: (view) => ws.openBeside(view, pane),
      }}
    />
  );
  // Sohbet sekmesinin içeriği: yan panelle aynı veri, tam alanda.
  const renderChat = (agentId: string, pane: WorkPane) => {
    const agent = ws.agents.find((a) => a.id === agentId);
    if (!agent) return null;
    return (
      <AgentChatPanel
        key={agent.id}
        data={{ kind: "agent", agent, worktree: ws.worktreeForAgent(agent), costUsd: ws.costForAgent(agent.id), activity: ws.activityFor(agent.id) }}
        onToggleMode={() => ws.dockChat(agent.id)}
        onOpenTerminalBeside={() => ws.openBeside({ kind: "agent", agentId: agent.id }, pane)}
      />
    );
  };

  const dockEntries: Record<DockPanelId, DockPanelEntry> = {
    track: {
      id: "track",
      visible: panelVisible.track,
      onClose: ws.toggleBoardOpen,
      onDragStart: (e) => startDockDrag(e, "track"),
      render: (dock) => <TrackPanel dock={dock} {...trackProps} />,
    },
    chat: {
      id: "chat",
      visible: panelVisible.chat,
      onClose: ws.clearSelection,
      onDragStart: (e) => startDockDrag(e, "chat"),
      render: (dock) => <DetailPanel dock={dock} data={detailPanelData} onOpenDiff={ws.openDiffViewer} onExpandChat={ws.openChatTab} />,
    },
  };

  const dockColumn = (side: DockSide) => (
    <DockColumn
      side={side}
      panels={(dockDrag?.columns ?? ws.dock.columns)[side].map((id) => dockEntries[id])}
      width={ws.dock.widths[side]}
      split={ws.dock.split[side]}
      collapsed={ws.dock.collapsed}
      maximized={maximized}
      maximizedTop="calc(var(--work-tabs-h) + var(--panel-gap))"
      draggingId={dockDrag?.id ?? null}
      onResizeWidth={(w) => ws.setDockWidth(side, w)}
      onResizeSplit={(share) => ws.setDockSplit(side, share)}
    />
  );

  return (
    // 2026-12-04: üst bar ve durum şeridi
    // pencerenin kenarlarına oturur (kart değil); boşluklu kartlar ortadaki
    // çalışma satırında kalır.
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-page text-[13px] text-fg">
      <TopBar
        sidebarOpen={ws.sidebarOpen}
        onToggleSidebar={() => {
          setSidebarPeek(false);
          ws.setSidebarOpen((v) => !v);
        }}
        onPeekSidebar={peekSidebar}
        boardOpen={ws.boardOpen}
        onToggleBoard={ws.toggleBoardOpen}
        reviewCount={pendingApprovalCount}
        onOpenReview={openReview}
        attentionCount={attentionCount}
        commandMode={ws.agents.length > 0 ? "task" : ws.workspace ? "agent" : "workspace"}
        onCommand={ws.runCommandBar}
        notifications={ws.notifications}
        workspaceNameOf={(path) => ws.workspaces.find((w) => w.path === path)?.name ?? (path ? baseName(path) : undefined)}
        onOpenNotification={ws.openNotification}
        onMarkAllNotificationsRead={ws.markAllNotificationsRead}
        tools={
          <ProjectTools
            previewOpen={ws.previewOpen}
            previewStatus={previewStatus}
            previewActive={ws.workView.kind === "preview"}
            docActive={ws.workView.kind === "doc"}
            onShowPreview={() => (ws.previewOpen ? ws.setWorkView({ kind: "preview" }) : ws.togglePreviewOpen())}
            workspacePath={ws.workspace?.path ?? null}
            onOpenDoc={ws.openDoc}
          />
        }
      />

      {/* Tam ekran önizleme (PreviewPanel) bu satırı değil, TerminalsView'daki orta alanı (dock-center) kaplar. */}
      <div className="relative flex min-h-0 flex-1" style={{ gap: "var(--panel-gap)", padding: "var(--panel-gap)" }}>
        <div className="flex min-w-0 flex-1 flex-col">
          <TerminalsView
            sidebarOpen={ws.sidebarOpen}
            sidebarPeek={sidebarPeek && !ws.sidebarOpen}
            onPeekSidebar={peekSidebar}
            onToggleSidebarDock={() => {
              setSidebarPeek(false);
              ws.setSidebarOpen((v) => !v);
            }}
            activeAgentId={ws.activeAgentId}
            onSelectAgent={ws.selectAgentFromSidebar}
            onActivateAgent={ws.setActiveAgentId}
            onOpenAgentDetail={ws.openAgentDetail}
            onRenameAgent={ws.renameAgent}
            onAddAgent={ws.openAddAgentModal}
            onDeleteAgent={ws.requestDeleteAgent}
            costForAgent={ws.costForAgent}
            workspace={ws.workspace}
            workspaces={ws.workspaces}
            workspaceLights={ws.workspaceLights}
            onAddWorkspace={ws.addWorkspace}
            onActivateWorkspace={ws.activateWorkspace}
            onRemoveWorkspace={ws.removeWorkspace}
            onInitWorkspaceGit={ws.initWorkspaceGit}
            gitMissing={ws.gitMissing}
            onOpenSettings={ws.openSettingsModal}
            agents={ws.gridAgents}
            allAgents={ws.allAgents}
            agentSessions={ws.agentSessions}
            sessionExits={ws.sessionExits}
            startErrors={ws.startErrors}
            onStartSession={ws.startAgentSession}
            onStopSession={ws.stopAgentSession}
            activityFor={ws.activityFor}
            paneWidths={ws.splitPaneWidths}
            onResizePanes={ws.setPaneWeights}
            rowHeights={ws.splitRowHeights}
            onResizeRows={ws.setRowWeights}
            onSwapPanes={ws.swapGridPanes}
            onToggleZoomAgent={ws.toggleAgentTab}
            onChangeAgentModel={ws.changeAgentModel}
            workView={ws.workView}
            onChangeWorkView={ws.showWorkView}
            agentTabs={ws.agentTabs}
            onCloseAgentTab={ws.closeAgentTab}
            onRevealAgentTab={ws.openAgentTab}
            previewOpen={ws.previewOpen}
            previewStatus={previewStatus}
            onTogglePreview={ws.togglePreviewOpen}
            previewPanel={
              <PreviewPanel
                workspace={ws.workspace}
                state={ws.preview}
                onClose={ws.togglePreviewOpen}
                onRestart={ws.restartPreview}
                onChangeCommand={ws.changePreviewCommand}
              />
            }
            docTabs={ws.docTabs}
            onOpenDoc={ws.openDoc}
            onCloseDoc={ws.closeDoc}
            chatTabs={ws.chatTabs}
            onOpenChatTab={ws.openChatTab}
            onCloseChatTab={ws.closeChatTab}
            renderChat={renderChat}
            renderTrack={renderTrack}
            split={{
              side: ws.sideView,
              focused: ws.focusedPane,
              share: ws.sideShare,
              onFocus: ws.setFocusedPane,
              onResize: ws.setSideShare,
              onMove: ws.moveToPane,
              onClose: ws.closeSide,
            }}
            trackTab={ws.trackTab}
            onCloseTrackTab={ws.closeTrackTab}
            onOpenChatBeside={(agentId) => ws.openBeside({ kind: "chat", agentId }, "main")}
            leftDock={dockColumn("left")}
            rightDock={dockColumn("right")}
          />
        </div>
      </div>

      {Object.values(dockEntries).map((panel) => (
        <DockContent
          key={panel.id}
          panel={panel}
          controls={{
            collapsed: ws.dock.collapsed[panel.id],
            maximized: maximized === panel.id,
            onToggleCollapse: () => ws.toggleDockCollapsed(panel.id),
            // Büyüt (2026-12-04): Takip sayfası ve sohbet artık sekmede açılır —
            // orada bölme düğmeleriyle terminal yanına alınabiliyor.
            onToggleMaximize: () =>
              panel.id === "track"
                ? ws.openTrackTab()
                : selectedAgentForDetail
                  ? ws.openChatTab(selectedAgentForDetail.id)
                  : ws.toggleDockMaximized(panel.id),
            onClose: panel.onClose,
            onDragStart: panel.onDragStart,
          }}
        />
      ))}

      <StatusStrip
        agentCount={ws.agents.length}
        runningCount={ws.agents.filter((a) => ws.liveSessionFor(a.id)).length}
        reviewCount={pendingApprovalCount}
        totalCostUsd={totalCost}
        worktreeReady={!!ws.workspace?.isGitRepo}
        limits={ws.limits}
        accounts={ws.accounts?.accounts ?? []}
      />

      {ws.modal === "task" && editingTask && (
        <TaskEditModal
          task={editingTask}
          column={ws.columnOf(editingTask)}
          assignedAgentId={ws.agentOf(editingTask).id}
          agents={ws.agents}
          onAssign={(agentId) => ws.reassignTask(editingTask.id, agentId)}
          onChangeColumn={(column) => ws.moveTask(editingTask.id, column)}
          agentBusy={ws.tasks.some(
            (t) => t.agentId === ws.agentOf(editingTask).id && t.column === "working" && t.id !== editingTask.id
          )}
          onFeedback={(feedback) => ws.setTaskFeedback(editingTask.id, feedback)}
          onStopAndEdit={() => ws.stopAndEditTask(editingTask.id)}
          onOpenTerminal={() => ws.openAgentTerminal(ws.agentOf(editingTask).id, editingTask.id)}
          onDelete={() => ws.deleteTask(editingTask.id)}
          onClose={ws.closeModal}
        />
      )}

      {ws.modal === "diff" && ws.diffAgentId && (() => {
        const diffAgent = ws.agents.find((a) => a.id === ws.diffAgentId);
        if (!diffAgent) return null;
        const reviewTask = ws.tasks.find((t) => t.agentId === diffAgent.id && t.column === "review");
        return (
          <DiffViewerModal
            key={diffAgent.id}
            agent={diffAgent}
            title={reviewTask?.title}
            report={reviewTask?.report}
            // Kontrol kırılırsa pencere yine kapanır; sonuç Takip kartında.
            onApprove={async () => {
              await ws.approveAgentChanges(diffAgent.id);
            }}
            onDiscard={() => ws.discardAgentChanges(diffAgent.id)}
            onClose={ws.closeModal}
            onOpenDoc={(path) => {
              const workspacePath = diffAgent.workspacePath ?? ws.workspace?.path;
              if (!workspacePath) return;
              ws.closeModal();
              ws.openDoc({ path, workspacePath, agentId: diffAgent.id });
            }}
            ai={{
              review: ws.aiReviews[diffAgent.id],
              agents: ws.agents,
              accounts: ws.accounts?.accounts,
              target: ws.reviewerTarget,
              onRun: (target) => ws.runAiReview(diffAgent.id, target),
              onCancel: () => ws.cancelAiReview(diffAgent.id),
              onDismiss: () => ws.dismissAiReview(diffAgent.id),
              onSend: (ids) => ws.sendAiReviewToAgent(diffAgent.id, ids),
            }}
          />
        );
      })()}

      {/* Sol raydan çift tıklamayla açılır — "Çalışan" sekmesindeki agent
          kartlarının yerini alıyor. Veri kaynağı DetailPanel'inkiyle aynı. */}
      {ws.modal === "agentDetail" && selectedAgentForDetail && (
        <AgentDetailModal
          agent={selectedAgentForDetail}
          worktree={ws.worktreeForAgent(selectedAgentForDetail)}
          costUsd={ws.costForAgent(selectedAgentForDetail.id)}
          recentTasks={ws.recentTasksForAgent(selectedAgentForDetail.id)}
          onSelectTask={ws.selectTask}
          onClose={ws.closeModal}
        />
      )}

      {/* Ajan bir projeye ait — proje seçilmeden ajan açılamaz. */}
      {ws.modal === "agent" && ws.workspace && (
        <AddAgentModal
          form={ws.newAgentForm}
          workspaceName={ws.workspace.name}
          error={ws.agentFormError}
          accounts={ws.accounts?.accounts ?? []}
          onChange={(patch) => ws.setNewAgentForm((f) => ({ ...f, ...patch }))}
          onCreate={ws.createAgent}
          onClose={ws.closeModal}
        />
      )}

      {/* Task her zaman bir agent'a atanır (tasks.agent_id NOT NULL FK) — hiç
          agent yokken bu modal açılamaz, ⌘K kısayolu da zaten aynı koşulu
          kontrol ediyor (useAgentWorkspace). */}
      {ws.modal === "quickTask" && ws.agents.length > 0 && (
        <QuickAddTaskModal
          agents={ws.agents}
          defaultAgentId={(ws.agents.find((a) => a.id === ws.activeAgentId) ?? ws.agents[0]).id}
          aiReviewMode={ws.aiReviewMode}
          onCreate={async (title, agentId, start, planFirst, aiReview) => {
            const created = start ? await ws.createAndStartTask(title, agentId, planFirst, aiReview) : await ws.createTask(title, agentId, "queued", planFirst, aiReview);
            ws.selectTask(created.id);
            ws.closeModal();
          }}
          onClose={ws.closeModal}
        />
      )}

      {ws.modal === "deleteAgent" && ws.deletingAgent && (() => {
        const { agentId, changes } = ws.deletingAgent;
        const agent = ws.allAgents.find((a) => a.id === agentId);
        if (!agent) return null;
        return (
          <DeleteAgentModal
            agent={agent}
            changes={changes}
            onReview={() => void ws.reviewBeforeDelete(agentId)}
            onDiscardAndDelete={() => ws.discardAndDeleteAgent(agentId)}
            onDeleteAnyway={() => {
              ws.closeModal();
              void ws.deleteAgent(agentId);
            }}
            onClose={ws.closeModal}
          />
        );
      })()}

      {ws.modal === "settings" && (
        <SettingsModal
          sidebarOpenDefault={ws.sidebarOpenDefault}
          onChangeSidebarOpenDefault={ws.changeSidebarOpenDefault}
          autoMerge={ws.autoMerge}
          onChangeAutoMerge={ws.changeAutoMerge}
          checkBeforeApprove={ws.checkBeforeApprove}
          onChangeCheckBeforeApprove={ws.changeCheckBeforeApprove}
          aiReviewMode={ws.aiReviewMode}
          onChangeAiReviewMode={ws.changeAiReviewMode}
          aiReviewDefaultTarget={ws.aiReviewDefaultTarget}
          onChangeAiReviewDefaultTarget={ws.changeAiReviewDefaultTarget}
          aiReviewAutoFix={ws.aiReviewAutoFix}
          onChangeAiReviewAutoFix={ws.changeAiReviewAutoFix}
          agents={ws.agents}
          theme={ws.theme}
          onChangeTheme={ws.changeTheme}
          language={ws.language}
          onChangeLanguage={ws.changeLanguage}
          workspace={ws.workspace}
          accounts={ws.accounts}
          onRefreshAccounts={ws.refreshAccounts}
          onClose={ws.closeModal}
        />
      )}
    </div>
  );
}
