"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { docKey } from "@/lib/docs";
import { isTerminalView, sameWorkView } from "@/lib/workView";
import { useDockLayout } from "@/lib/useDockLayout";
import { noteSessionStart } from "@/lib/liveMode";
import type { AccountLimits, AccountsResult, AgentLastMerge, ActivityChangedEvent, Agent, AgentActivity, AgentAiReview, AgentChanges, AgentCheck, AiReviewerTarget, AiReviewMode, AgentEffort, AgentPermissionMode, AppNotification, ApprovalResponse, ApproveAgentResult, DocRef, LiveModelApplyResult, NewAgentForm, PreviewState, RevertAgentMergeResult, SessionExitEvent, SessionStartedEvent, Task, TaskColumn, UpdateAgentInput, WorkspaceInfo, WorkspaceLightInfo, WorkspaceStatus, WorktreeInfo, WorkPane, WorkView } from "@/types";
import { localizeAccounts, localizeActivity, localizeNotification } from "@/lib/mainText";
import { tx } from "@/lib/i18n";

// "workers" (Çalışan) sekmesi kaldırıldı: agent kartları sol raydaki liste
// ve task board ile birebir aynı bilgiyi tekrarlıyordu (kullanıcı kararı,
// 2026-09-09). Agent'a özel detaylar artık sol rayda çift tıklamayla açılıyor.
// 2026-11-18: "chat" (genel sohbet) sekmesi de kaldırıldı — statik mockup'tı,
// gerçeği ertelendi (kullanıcı kararı). Tek görünüm kaldığı için sekme state'i
// ve "başlangıç sekmesi" ayarı da gitti.
export type ModalKind = "task" | "agent" | "agentDetail" | "diff" | "settings" | "quickTask" | "deleteAgent" | null;

// Detay panelinin içeriğini belirleyen tek seçim modeli — activeAgentId (canvas'ta hangi agent gösteriliyor) ve selectedTaskId
// (board'da hangi kart vurgulu) ile karışmaz, sadece detay panelinin neyi
// gösterdiğini taşır. Aynı anda tek değer olabildiği için "ajan seçilince task
// seçimi düşer" kuralı ayrı kod gerektirmeden sağlanır.
export type Selection = { type: "agent"; id: string } | { type: "task"; id: string } | null;

// Model çipinden gelen değişiklik: undefined = dokunma, "" = varsayılana dön.
export interface AgentModelPatch {
  model?: string;
  effort?: AgentEffort | "";
  permissionMode?: AgentPermissionMode | "";
}

const EMPTY_AGENT_FORM: NewAgentForm = { name: "", cli: "claude-code", model: "", effort: "", permissionMode: "" };

// Electron, main'de fırlatılan hatayı "Error invoking remote method 'x':
// Error: <mesaj>" diye sarıyor — kullanıcıya sadece bizim mesajımız gösterilir.
function ipcErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

// Otomatik birleştirmede ajan durduktan sonra işin ana koda girmesine kadar
// geçen süre (kullanıcı kararı 2026-11-29): kartta geri sayım, "Bekle" ile durur.
const AUTO_MERGE_DELAY_MS = 15_000;

// Anahtar yoksa aynı nesne döner — gereksiz yeniden render olmasın.
function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

export function useAgentWorkspace() {
  const dockLayout = useDockLayout();
  const { hydrateDock, setMaximizedPanel, paneOrder } = dockLayout;
  const [activeAgentId, setActiveAgentId] = useState<string>("");
  const [selectedTaskId, setSelectedTaskId] = useState<string>("");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  // Board artık ayrı bir sekme değil — açılıp kapanabilen tek bir yan panel
  // (üst bardaki düğmeyle).
  const [boardOpen, setBoardOpen] = useState(false);
  // Canlı önizleme paneli: varsayılan kapalı, açıkken
  // aktif projenin dev sunucusu çalışır (main/preview.js), kapanınca durur.
  // null = açılış yüklemesi bitmedi: sayfa yenilenince (sunucu main'de çalışmaya
  // devam ediyor) panel önce kapalı sayılıp sunucuyu durdurmasın.
  // 2026-11-02'den beri yan panel değil, sekme şeridinde "Önizleme" sekmesi.
  const [previewOpen, setPreviewOpen] = useState<boolean | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ workspacePath: null, status: "idle", log: [] });
  // Abonelik limitleri (alt şerit) — main/limits.js, ajanlar çalıştıkça tazelenir.
  const [limits, setLimits] = useState<AccountLimits[]>([]);
  // CLI hesap durumu (main/accounts.js) — açılışta main okur, Ayarlar'dan
  // yenilenir. Sadece bellekte; null = ilk okuma sürüyor.
  const [accounts, setAccounts] = useState<AccountsResult | null>(null);
  // Son pane hariç her panenin px genişliği (son pane flex-1 kalan alanı
  // doldurur) — mouse ile sürüklenerek ayarlanır, agentId anahtarlı.
  const [splitPaneWidths, setSplitPaneWidths] = useState<Record<string, number>>({});
  // Son satır hariç her satırın px yüksekliği (son satır flex-1 kalanı
  // doldurur) — splitPaneWidths ile birebir aynı desen, satır index'i anahtarlı.
  // Sütun sayısı artık kullanıcıdan bir düğmeyle alınmıyor — TerminalGrid
  // agent sayısına göre kendisi otomatik bir grid hesaplıyor (kullanıcı
  // isteği: "gridi butonla ayarlamayalım, otomatik genişlesin"), burada
  // sadece hesaplanan grid'in satır/sütun boyutları sürüklemeyle tutulur.
  const [splitRowHeights, setSplitRowHeights] = useState<Record<number, number>>({});
  // Sekme şeridi (kullanıcı isteği, 2026-11-02: "google sekme mantığı gibi"):
  // eskiden pano başlığındaki büyüt ikonuyla açılan "zoom" artık ajanın kendi
  // sekmesi. Her ajanın sekmesi otomatik var; × ile kapatılanlar burada
  // gizli tutulur, ajana soldan tıklayınca geri açılır.
  const [workView, setWorkView] = useState<WorkView>({ kind: "all" });
  const [hiddenAgentTabs, setHiddenAgentTabs] = useState<string[]>([]);
  // Açık belge sekmeleri (2026-11-06), açılış sırasıyla. Her proje kendi
  // belgelerini görür (docTabs); kalıcı değil (Kısıt #8).
  const [openDocs, setOpenDocs] = useState<DocRef[]>([]);
  // Sohbeti yan panelden sekmeye alınan ajanlar (2026-11-07), açılış sırasıyla.
  const [openChats, setOpenChats] = useState<string[]>([]);
  // Bölünmüş çalışma alanı (2026-12-04, kullanıcı isteği): sağ yandaki
  // görünüm ve odaktaki yan. Sekme tıklaması odaktaki yana açılır; terminal
  // ızgarası hep sol yanda (lib/workView.ts). Kalıcı değil (Kısıt #8).
  const [sideView, setSideView] = useState<WorkView | null>(null);
  const [focusedPane, setFocusedPane] = useState<WorkPane>("main");
  // Sağ yanın genişlik payı (0-1), aradaki çizgi sürüklenerek değişir.
  const [sideShare, setSideShare] = useState(0.5);
  // Takip sayfası sekmede açık mı (açıkken yan sütundaki Takip gizlenir) ve
  // sayfada seçili ajan.
  const [trackTab, setTrackTab] = useState(false);
  const [trackAgentId, setTrackAgentId] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalKind>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [diffAgentId, setDiffAgentId] = useState<string | null>(null);
  // Silinmek istenen ajan, onaylanmamış işi varsa ya da ölçülemediyse
  // (changes: null) — "deleteAgent" penceresi bunu gösterir.
  const [deletingAgent, setDeletingAgent] = useState<{ agentId: string; changes: AgentChanges | null } | null>(null);
  // Ajan başına ana koda girmemiş değişiklik özeti (Takip paneli). Kalıcı
  // değil, her zaman gerçek worktree'den ölçülür (Kısıt #6).
  const [agentChanges, setAgentChanges] = useState<Record<string, AgentChanges | undefined>>({});
  // Onaylandı ama ana dalla çakıştı, çözüm ajana gitti: ajan bitirince
  // (çakışma kalmadı, tur bitti) iş kendiliğinden birleşir — kullanıcı ikinci
  // kez Onayla'ya basmaz (kullanıcı isteği 2026-11-18). Kalıcı değil (Kısıt
  // #8): uygulama yeniden açılırsa kart yine Onayla gösterir.
  const [queuedApprovals, setQueuedApprovals] = useState<Record<string, true>>({});
  const firingApprovals = useRef(new Set<string>());
  // Otomatik birleştirme (2026-11-29, kullanıcı kararı): ajan durunca iş
  // AUTO_MERGE_DELAY_MS sonra kendiliğinden ana koda girer. Geri sayım
  // ajanın turunu bitirdiği andan (AgentActivity.idleSince) türer, saklanmaz.
  // "Bekle" ya da başarısız deneme: agentId → o turun idleSince'i; ajan
  // yeniden çalışıp durunca yeni an gelir, bekletme kendiliğinden düşer.
  const [autoMergeHeld, setAutoMergeHeld] = useState<Record<string, string>>({});
  // Sayım en erken bu andan başlar (açılış, ayarın açılması): uygulama
  // açıldığında saatlerdir duran bir ajanın işi geri sayımsız birleşmesin.
  const [autoMergeSince, setAutoMergeSince] = useState<number | null>(null);
  // Son birleştirmenin commit'i — terminal işinin "Geri al"ı. 2026-12-11'den
  // beri elle Onayla'da da (eskiden yalnız otomatik birleştirmede). Kalıcı
  // değil (Kısıt #8): uygulama yeniden açılınca Geri al görünmez.
  const [lastMerge, setLastMerge] = useState<Record<string, AgentLastMerge>>({});
  const [newAgentForm, setNewAgentForm] = useState<NewAgentForm>(EMPTY_AGENT_FORM);
  // Ajan oluşturma penceresinde main process'in reddi (boş ya da aynı ad).
  const [agentFormError, setAgentFormError] = useState<string | null>(null);
  // agentId → o agent'ın EN SON oturumu. Oturum kapanınca haritadan
  // silinmiyor (eskiden siliniyordu, terminal panosu anında "oturum yok"a
  // dönüp ajanın son çıktısı kayboluyordu) — kapandığı sessionExits'ten anlaşılır.
  const [agentSessions, setAgentSessions] = useState<Record<string, string>>({});
  // sessionId → çıkış kodu. Anahtar varsa oturum kapanmış demektir.
  const [sessionExits, setSessionExits] = useState<Record<string, number | null>>({});
  // agentId → oturum başlatılamadıysa main'in hata mesajı. Eskiden reddedilen
  // session:start sessizce yutuluyor, pano "Oturum yok"ta kalıyordu (Windows'ta
  // claude bulunamayınca ya da worktree açılamayınca sebep görünmüyordu).
  const [startErrors, setStartErrors] = useState<Record<string, string>>({});
  // Bilgisayarda git yoksa kenar çubuğu uyarır; ajan başlatma main'de durur.
  const [gitMissing, setGitMissing] = useState(false);
  // Aktif ana git deposu — ajanların worktree'leri buradan türer.
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  // Çoklu workspace (kullanıcı kararı, 2026-09-09): birden fazla proje aynı
  // anda açık olabilir, `workspace` bunlardan AKTİF olanı. 2026-10-26'dan
  // beri her ajan tek bir workspace'e ait: grid, board ve ⌘K sadece aktif
  // projenin ajanlarını görür, arka plandaki projeler çalışmaya devam eder.
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  // Sol raydaki durum ışıkları — gerçek oturum/task verisinden türer.
  const [workspaceCounts, setWorkspaceCounts] = useState<WorkspaceStatus[]>([]);
  // Ajanlar/görevler SQLite'ta (main/db.js), açılışta gerçek veriyle
  // doldurulur (Kısıt #8: kalıcı veri SQLite'ta).
  // Tüm projelerin ajanları/görevleri. Dışarıya sadece aktif workspace'inkiler
  // verilir (aşağıdaki `agents`/`tasks`) — süzme tek yerde, bileşenler
  // başka projenin kaydını hiç görmez.
  const [allAgents, setAgents] = useState<Agent[]>([]);
  const [allTasks, setTasks] = useState<Task[]>([]);
  // Ajanların canlı durumu (main/activity.js, hook olaylarından) — board'un
  // "şu an ne yapıyor / Dikkat" katmanı. Kalıcı değil, main belleğinde.
  const [activities, setActivities] = useState<AgentActivity[]>([]);
  // Üst bardaki zil (main/notifications.js). Aktif projeye göre SÜZÜLMEZ:
  // arka plandaki projenin onay bekleyen ajanı da burada görünmeli.
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  // İlk IPC round-trip bitmeden agents.length === 0 hem "henüz yüklenmedi" hem
  // "gerçekten hiç agent yok" anlamına gelebilir — artık sahte seed verisi
  // (main/seed.js kaldırıldı) her zaman en az bir agent garanti etmiyor, bu
  // yüzden bu iki durumu ayırmak için ayrı bir bayrak gerekiyor.
  const [loaded, setLoaded] = useState(false);
  // Ayarlar panelindeki "genel tercihler" — Kısıt #8 gereği SQLite'ta
  // (main/settings.js), sadece açılıştaki başlangıç değerlerini belirler;
  // sidebarOpen'ın kendisi hâlâ canlı, oturum içi React state'i.
  const [sidebarOpenDefault, setSidebarOpenDefaultState] = useState(true);
  // "Otomatik birleştir" (2026-11-29'dan beri varsayılan açık) — main process
  // ayarı okuyup ajan görevi kanıtla kapatınca birleştiriyor (main.js
  // autoMerge); terminalden verilen işi ajan durunca buradaki geri sayım.
  const [autoMerge, setAutoMergeState] = useState(false);
  // "Onaydan önce kontrol" (9.2, varsayılan kapalı — kullanıcı kararı): main
  // birleştirince projenin kontrol komutunu çalıştırır (main/check.js).
  const [checkBeforeApprove, setCheckBeforeApproveState] = useState(false);
  // Ajan başına süren/kırılan kontrol; geçen kontrol listeden düşer.
  const [checks, setChecks] = useState<Record<string, AgentCheck>>({});
  // AI kod denetimi (main/aireview.js): ajan başına son denetim, main belleğinde.
  const [aiReviews, setAiReviews] = useState<Record<string, AgentAiReview>>({});
  // Ayarlar → Birleştirme: "Elle" (varsayılan, sürpriz kota yok) ya da "Otomatik".
  const [aiReviewMode, setAiReviewModeState] = useState<AiReviewMode>("manual");
  const [aiReviewDefaultTarget, setAiReviewDefaultTargetState] = useState<AiReviewerTarget>({ kind: "auto" });
  // Otomatik modda kritik bulgu yazan ajana bir tur kendiliğinden gider (varsayılan kapalı).
  const [aiReviewAutoFix, setAiReviewAutoFixState] = useState(false);
  // Seçicide son seçilen inceleyici — oturum boyunca hatırlanır (kalıcı değil).
  const [lastReviewerTarget, setLastReviewerTarget] = useState<AiReviewerTarget | null>(null);
  // Detay panelinin gösterdiği seçim (Selection) — bkz. yukarıdaki tip notu.
  const [selection, setSelection] = useState<Selection>(null);
  // Worktree'ler workspace'e bağlı — workspace değişince yeniden çekilir.
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);

  const agentById = useMemo(() => new Map(allAgents.map((a) => [a.id, a])), [allAgents]);
  // session:started dinleyicisi bir kez kurulur; oturumun başlangıç izin modunu
  // (ajan ayarı / "Önce plan" görevi) güncel veriden okuyabilsin diye ref.
  const modeContextRef = useRef({ agents: allAgents, tasks: allTasks });
  modeContextRef.current = { agents: allAgents, tasks: allTasks };
  const agents = useMemo(() => allAgents.filter((a) => a.workspacePath === workspace?.path), [allAgents, workspace]);
  // Terminal ızgarası ve sekmeler kullanıcının sırasıyla; listede olmayan ajan sona.
  const gridAgents = useMemo(() => {
    const rank = (a: Agent) => {
      const i = paneOrder.indexOf(a.id);
      return i < 0 ? paneOrder.length : i;
    };
    return agents.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map(({ a }) => a);
  }, [agents, paneOrder]);

  // Sol raydaki ışık: ham sayılar (workspace:statuses) + ajanların canlı durumu
  // (agents.status, activity'den türüyor). Öncelik error > working > waiting.
  // "waiting" = tur bitti, kullanıcıyı bekliyor: onay isteyen ajan, "review"
  // kolonunda iş ya da boşta bekleyen canlı oturum.
  const workspaceLights = useMemo<WorkspaceLightInfo[]>(() => {
    const paths = new Set<string>([...workspaceCounts.map((c) => c.path), ...allAgents.flatMap((a) => (a.workspacePath ? [a.workspacePath] : []))]);
    return Array.from(paths).map((path) => {
      const inWs = allAgents.filter((a) => a.workspacePath === path);
      const counts = workspaceCounts.find((c) => c.path === path);
      const errors = inWs.filter((a) => a.status === "error").length;
      const working = inWs.filter((a) => a.status === "working").length;
      const waiting = inWs.filter((a) => a.status === "awaiting_approval").length + (counts?.reviewCount ?? 0);
      const liveIdle = Math.max(0, (counts?.runningCount ?? 0) - working - errors);
      if (errors > 0) return { path, state: "error", count: errors };
      if (working > 0) return { path, state: "working", count: working };
      if (waiting > 0 || liveIdle > 0) return { path, state: "waiting", count: waiting || liveIdle };
      return { path, state: "idle", count: 0 };
    });
  }, [workspaceCounts, allAgents]);
  const tasks = useMemo(() => {
    const ids = new Set(agents.map((a) => a.id));
    return allTasks.filter((t) => ids.has(t.agentId));
  }, [allTasks, agents]);

  // Proje değişince (ya da ajan silinince) seçimler başka projenin ajanında
  // asılı kalmasın: ham state'e dokunulmuyor, dışarıya her render'da aktif
  // projede geçerli olan değer veriliyor. Kullanıcı eski projeye dönerse
  // oradaki seçimi aynen bulur.
  const visibleActiveAgentId = agents.some((a) => a.id === activeAgentId) ? activeAgentId : (agents[0]?.id ?? "");
  // Sekmesi kapatılmış, silinmiş ya da başka projenin ajanı / kapanmış
  // önizleme seçili kalmışsa "Tümü" gösterilir.
  const agentTabs = gridAgents.filter((a) => !hiddenAgentTabs.includes(a.id));
  const docTabs = openDocs.filter((d) => d.workspacePath === workspace?.path);
  const chatTabs = openChats.flatMap((id) => agents.find((a) => a.id === id) ?? []);
  const viewOpen = (view: WorkView) =>
    view.kind === "agent"
      ? agentTabs.some((a) => a.id === view.agentId)
      : view.kind === "preview"
        ? !!previewOpen
        : view.kind === "doc"
          ? docTabs.some((d) => docKey(d) === docKey(view.doc))
          : view.kind === "chat"
            ? chatTabs.some((a) => a.id === view.agentId)
            : view.kind === "track"
              ? trackTab
              : true;
  const visibleWorkView: WorkView = viewOpen(workView) ? workView : { kind: "all" };
  // Sağ yandaki görünümün sekmesi kapandıysa bölme de kapanır; sol yanla
  // aynıysa (oraya alındı) gösterilmez.
  const visibleSideView = sideView && viewOpen(sideView) && !isTerminalView(sideView) && !sameWorkView(sideView, visibleWorkView) ? sideView : null;
  const visibleFocusedPane: WorkPane = visibleSideView ? focusedPane : "main";
  const visibleSelection: Selection =
    selection?.type === "agent" && !agents.some((a) => a.id === selection.id)
      ? null
      : selection?.type === "task" && !tasks.some((t) => t.id === selection.id)
        ? null
        : selection;

  useEffect(() => {
    (async () => {
      const [loadedAgents, loadedTasks, settings, loadedActivities, loadedNotifications, loadedChecks, loadedReviews] = await Promise.all([
        window.api.invoke("agents:list"),
        window.api.invoke("tasks:list"),
        window.api.invoke("settings:list"),
        window.api.invoke("activity:list"),
        window.api.invoke("notifications:list"),
        window.api.invoke("check:list"),
        window.api.invoke("aireview:list"),
      ]);
      setAgents(loadedAgents);
      setTasks(loadedTasks);
      setActivities(loadedActivities);
      setNotifications(loadedNotifications);
      setChecks(loadedChecks);
      setAiReviews(loadedReviews);

      const sod = settings.sidebarOpenDefault !== "false";
      setSidebarOpenDefaultState(sod);
      setAutoMergeState(settings.autoMerge !== "false");
      setCheckBeforeApproveState(settings.checkBeforeApprove === "true");
      setAiReviewModeState(settings.aiReviewMode === "auto" ? "auto" : "manual");
      setAiReviewDefaultTargetState(parseReviewerTarget(settings.aiReviewDefaultTarget));
      setAiReviewAutoFixState(settings.aiReviewAutoFix === "true");
      setSidebarOpen(sod);
      hydrateDock(settings);

      // workspace daha önce hiç kalıcı değildi (sadece React state) — uygulama
      // her yeniden başlatıldığında sıfırlanıyordu, yeni agent'lar bu yüzden
      // hiçbir workspacePath almadan generic shell'e (ev dizini, worktree/branch
      // yok) düşüyordu. Artık son seçilen yol settings'te, açılışta geri
      // yükleniyor — klasör taşınmış/silinmişse main process null döner,
      // sessizce workspace'siz açılışa düşülür.
      setGitMissing(!(await window.api.invoke("git:installed")));
      setWorkspaces(await window.api.invoke("workspace:list"));
      const restored = settings.workspacePath ? await window.api.invoke("workspace:reopen", settings.workspacePath) : null;
      if (restored) setWorkspace(restored);

      // Sayfa yenilendiyse ve aktif projenin önizleme sunucusu hâlâ çalışıyorsa
      // panel açık gelir; yoksa kapalı (varsayılan).
      const pv = await window.api.invoke("preview:state");
      setPreview(pv);
      setPreviewOpen(pv.status !== "idle" && !!restored && pv.workspacePath === restored.path);

      setAutoMergeSince(Date.now());
      setLoaded(true);
    })();
  }, [hydrateDock]);

  function changeSidebarOpenDefault(value: boolean) {
    setSidebarOpenDefaultState(value);
    window.api.invoke("settings:set", "sidebarOpenDefault", String(value));
  }


  function changeAutoMerge(value: boolean) {
    setAutoMergeState(value);
    if (value) setAutoMergeSince(Date.now());
    window.api.invoke("settings:set", "autoMerge", String(value));
  }

  function changeCheckBeforeApprove(value: boolean) {
    setCheckBeforeApproveState(value);
    window.api.invoke("settings:set", "checkBeforeApprove", String(value));
  }

  function changeAiReviewMode(value: AiReviewMode) {
    setAiReviewModeState(value);
    window.api.invoke("settings:set", "aiReviewMode", value);
  }

  function changeAiReviewDefaultTarget(value: AiReviewerTarget) {
    setAiReviewDefaultTargetState(value);
    window.api.invoke("settings:set", "aiReviewDefaultTarget", JSON.stringify(value));
  }

  function changeAiReviewAutoFix(value: boolean) {
    setAiReviewAutoFixState(value);
    window.api.invoke("settings:set", "aiReviewAutoFix", String(value));
  }

  function openSettingsModal() {
    setModal("settings");
  }

  // Hook listener (main/hooks.js) bir task'ı arka planda güncelleyince
  // (Stop hook → main process → SQLite) renderer'ı hiçbir IPC isteği tetiklemez
  // — bu event olmadan board yeni veriyi görene kadar sayfa yenilenmesi gerekirdi.
  useEffect(() => {
    return window.api.on("tasks:changed", async () => {
      setTasks(await window.api.invoke("tasks:list"));
    });
  }, []);

  useEffect(() => {
    return window.api.on("activity:changed", (payload: ActivityChangedEvent) => {
      setActivities(payload.activities);
    });
  }, []);

  useEffect(() => {
    return window.api.on("notifications:changed", async () => {
      setNotifications(await window.api.invoke("notifications:list"));
    });
  }, []);

  useEffect(() => {
    return window.api.on("preview:changed", setPreview);
  }, []);

  useEffect(() => {
    return window.api.on("check:changed", setChecks);
  }, []);

  useEffect(() => {
    return window.api.on("aireview:changed", setAiReviews);
  }, []);

  useEffect(() => {
    window.api.invoke("limits:list").then(setLimits);
    return window.api.on("limits:changed", setLimits);
  }, []);

  useEffect(() => {
    window.api.invoke("accounts:list").then(setAccounts);
    return window.api.on("accounts:changed", setAccounts);
  }, []);

  const refreshAccounts = useCallback(() => window.api.invoke("accounts:list", true).then(setAccounts), []);

  // Panel açıkken aktif projenin sunucusu çalışır; proje değişirse main
  // eskisini durdurup yenisini başlatır. preview:start aynı proje için zaten
  // çalışıyorsa hiçbir şey yapmaz — efektin iki kez koşması (StrictMode)
  // sunucuyu yeniden başlatmaz.
  const workspacePath = workspace?.path;
  useEffect(() => {
    if (previewOpen === null) return;
    if (previewOpen && workspacePath) window.api.invoke("preview:start", workspacePath);
    else window.api.invoke("preview:stop");
  }, [previewOpen, workspacePath]);

  // Ajan rozetleri (status) main process'te canlı durumdan türetilip SQLite'a
  // yazılıyor — değişince liste tazelenir.
  useEffect(() => {
    return window.api.on("agents:changed", async () => {
      setAgents(await window.api.invoke("agents:list"));
    });
  }, []);

  // PTY süreci gerçekten öldüğünde oturum "kapandı" işaretlenir ama
  // agentSessions'tan silinmez — terminal panosu son çıktıyla ekranda kalır.
  useEffect(() => {
    return window.api.on("session:exit", (payload: SessionExitEvent) => {
      setSessionExits((s) => ({ ...s, [payload.sessionId]: payload.exitCode }));
    });
  }, []);

  // Task "working"e taşınınca main process agent'ı kendisi başlatıyor
  // (main/orchestrator.js, print modu) — o oturumu renderer istemediği için
  // sessionId'yi ancak bu event'ten öğrenebiliriz. Yazmazsak terminal paneli
  // canlı PTY'ye hiç bağlanmaz, kullanıcı çalışan agent'ı göremez.
  useEffect(() => {
    return window.api.on("session:started", (payload: SessionStartedEvent) => {
      setAgentSessions((s) => ({ ...s, [payload.agentId]: payload.sessionId }));
      setStartErrors((e) => withoutKey(e, payload.agentId));
      // Main'in başlattığı oturum: "Önce plan" görevi plan modunda açılır
      // (main/orchestrator.js), yoksa ajanın kayıtlı modu geçerli.
      const { agents, tasks } = modeContextRef.current;
      const task = payload.taskId ? tasks.find((t) => t.id === payload.taskId) : undefined;
      noteSessionStart(payload.sessionId, task?.planFirst ? "plan" : agents.find((a) => a.id === payload.agentId)?.permissionMode);
    });
  }, []);

  // Durum ışıkları: oturum açılıp kapandıkça ve task'lar değiştikçe tazelenir.
  // Ayrı bir zamanlayıcı YOK — bu iki sinyal (agentSessions, tasks) zaten
  // ışığı belirleyen her şeyi kapsıyor, boşuna polling yapılmıyor.
  useEffect(() => {
    let cancelled = false;
    window.api
      .invoke("workspace:statuses")
      .then((s) => {
        if (!cancelled) setWorkspaceCounts(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [agentSessions, tasks]);

  // Takip panelindeki "Değişiklikler" satırı: ajanların canlı durumu (her
  // araç çağrısı) ya da görevler değiştikçe tazelenir — art arda gelen
  // olaylar tek git çağrısında toplansın diye kısa bir gecikmeyle.
  const visibleAgentIds = agents.map((a) => a.id).join(",");
  // Değişikliği kalmayan ajan (birleşti, atıldı) onay sırasından düşer — yoksa
  // sonraki yeni işi sorulmadan birleşirdi.
  const applyAgentChanges = useCallback((next: Record<string, AgentChanges>) => {
    setAgentChanges((s) => ({ ...s, ...next }));
    const done = Object.keys(next).filter((id) => next[id].files === 0);
    if (done.length) setQueuedApprovals((s) => done.reduce((acc, id) => withoutKey(acc, id), s));
  }, []);
  // T9 (2026-12-05): yalnız bu projenin ajanlarının olayları ve görevleri
  // tetikler — eskiden `activities`/`allTasks` globaldi, arka plandaki projenin
  // her araç çağrısı öndekinin git hesabını yeniden başlatıyordu.
  const changesTrigger = useMemo(() => {
    const ids = new Set(visibleAgentIds.split(","));
    const acts = activities.filter((a) => ids.has(a.agentId)).map((a) => `${a.agentId}:${a.updatedAt}`);
    return [...acts, ...tasks.map((t) => `${t.id}:${t.column}`)].join("|");
  }, [visibleAgentIds, activities, tasks]);
  // Hesap sürerken yenisi istenirse üst üste binmez: biteni bekler, bir kez
  // daha çalışır (git süreçleri ikiye katlanmasın).
  const changesRun = useRef<{ running: boolean; again: string | null }>({ running: false, again: null });
  useEffect(() => {
    if (!visibleAgentIds) return;
    const run = (ids: string) => {
      const state = changesRun.current;
      if (state.running) {
        state.again = ids;
        return;
      }
      state.running = true;
      window.api
        .invoke("review:agentChanges", ids.split(","))
        .then(applyAgentChanges)
        .catch(() => {})
        .finally(() => {
          state.running = false;
          const pending = state.again;
          state.again = null;
          if (pending) run(pending);
        });
    };
    const timer = setTimeout(() => run(visibleAgentIds), 700);
    return () => clearTimeout(timer);
  }, [visibleAgentIds, changesTrigger, applyAgentChanges]);

  // ⌘K (Ctrl+K) — hızlı task ekleme ("Task yok" boş durumundaki ipucu). Zaten bir modal açıksa sessizce yok sayılır.
  // 2026-12-04: üst bardaki ⌘K çubuğuyla aynı iş (runCommandBar) — atanacak
  // agent yoksa (CreateTaskInput agentId ister) önce agent ekleme açılır.
  const commandBarRef = useRef(runCommandBar);
  commandBarRef.current = runCommandBar;
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (modal === null) commandBarRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modal]);

  // Agent'ın canlı (kapanmamış) oturumu — yoksa undefined.
  function liveSessionFor(agentId: string): string | undefined {
    const sessionId = agentSessions[agentId];
    return sessionId && !(sessionId in sessionExits) ? sessionId : undefined;
  }

  async function startAgentSession(agentId: string) {
    if (liveSessionFor(agentId)) return;
    const agent = agentById.get(agentId);
    // Agent'ın "working" task'ı varsa oturumu ona bağlar — Stop hook'u o
    // task'ı güncelleyebilsin diye. "review"daki task'a BİLEREK bağlanmıyor:
    // bitmiş bir task için açılan sohbet, task'ın raporunu (lastStep) ve
    // maliyetini kendi cevabıyla eziyordu (2026-10-26 testinde bulundu).
    const taskId = tasks.find((t) => t.agentId === agentId && t.column === "working")?.id;
    // Workspace gönderilmiyor: main process ajanın kendi projesini kullanır.
    let sessionId: string;
    try {
      ({ sessionId } = await window.api.invoke("session:start", {
        agentId,
        mode: "interactive",
        taskId,
      }));
    } catch (err) {
      setStartErrors((e) => ({ ...e, [agentId]: ipcErrorMessage(err) }));
      return;
    }
    setStartErrors((e) => withoutKey(e, agentId));
    setAgentSessions((s) => ({ ...s, [agentId]: sessionId }));
    noteSessionStart(sessionId, agent?.permissionMode);
  }

  // Kapanış session:exit event'iyle işaretlenir — burada sadece öldürülür.
  async function stopAgentSession(agentId: string) {
    const sessionId = liveSessionFor(agentId);
    if (!sessionId) return;
    await window.api.invoke("session:kill", sessionId);
  }

  // "+" ile yeni bir proje klasörü ekler ve onu aktif yapar. Mevcut açık
  // workspace'ler listede kalır (eskiden seçim tekildi, öncekinin yerini
  // alıyordu).
  async function addWorkspace() {
    const result = await window.api.invoke("workspace:add");
    if (!result) return;
    setWorkspaces(await window.api.invoke("workspace:list"));
    // Main, workspace'siz eski ajanları buna bağlamış olabilir.
    setAgents(await window.api.invoke("agents:list"));
    setWorkspace(result);
  }

  // Listedeki başka bir workspace'e geçer — yeni oturumlar artık burada açılır.
  async function activateWorkspace(path: string) {
    const target = workspaces.find((w) => w.path === path);
    if (!target) return;
    await window.api.invoke("workspace:setActive", path);
    setAgents(await window.api.invoke("agents:list"));
    setWorkspace(target);
  }

  // Sadece listeden çıkarır — diskteki hiçbir şey silinmez (worktree'ler dahil).
  async function removeWorkspace(path: string) {
    const next = await window.api.invoke("workspace:remove", path);
    setWorkspaces(next);
    if (workspace?.path === path) setWorkspace(null);
  }

  // Worktree'ler workspace'e bağlı (Kısıt #4: rol başına bir worktree) — workspace
  // değişince tazelenir, seçilmemişken boş kalır (Kısıt #6: ölçülemeyen gösterilmez).
  useEffect(() => {
    // isGitRepo === false iken de çağrılırsa `git worktree list` "fatal: not
    // a git repository" ile patlıyordu (gerçek hata: henüz git init
    // edilmemiş bir workspace seçilince) — .catch yokluğu yüzünden bu hata
    // sessizce yutuluyor ve setWorktrees hiç çağrılmadığı için ESKİ
    // workspace'in worktree listesi ekranda asılı kalıyordu.
    if (!workspace || !workspace.isGitRepo) {
      setWorktrees([]);
      return;
    }
    window.api
      .invoke("worktree:list", workspace.path)
      .then(setWorktrees)
      .catch((err) => {
        console.error("worktree:list başarısız:", err);
        setWorktrees([]);
      });
  }, [workspace]);

  async function initWorkspaceGit() {
    if (!workspace || workspace.isGitRepo) return;
    const result = await window.api.invoke("workspace:initGit", workspace.path);
    setWorkspace(result);
  }

  function columnOf(task: Task): TaskColumn {
    return task.column;
  }

  function agentOf(task: Task): Agent {
    return agentById.get(task.agentId) ?? agents[0];
  }

  // Bir agent'ın ölçülebilir tüm task'larının toplam maliyeti. Hiçbiri
  // ölçülmediyse undefined kalır — Kısıt #6 (sahte $0 yazılmaz), çağıran "—"
  // gösterir.
  // Tüm görevlerden: kenar çubuğu arka plandaki projenin ajanlarını da gösteriyor.
  function costForAgent(agentId: string): number | undefined {
    const owned = allTasks.filter((t) => t.agentId === agentId && t.costUsd !== undefined);
    return owned.length ? owned.reduce((s, t) => s + (t.costUsd ?? 0), 0) : undefined;
  }

  // Worktree agent başınadır (Kısıt #4, 2026-10-26'dan beri). Workspace
  // seçilmemişse veya agent için henüz worktree açılmamışsa undefined
  // (Kısıt #6: ölçülemeyen gösterilmez).
  function worktreeForAgent(agent: Agent): WorktreeInfo | undefined {
    return worktrees.find((w) => w.agentId === agent.id);
  }

  // En son 5 task, en yeniden en eskiye — timestamp alanı yok (types.ts'te
  // tanımlı değil), tasks:list'in döndürdüğü sıra (oluşturulma sırası) proxy
  // olarak kullanılıyor, uydurma bir tarih eklenmiyor.
  function recentTasksForAgent(agentId: string, limit = 5): Task[] {
    return tasks.filter((t) => t.agentId === agentId).slice(-limit).reverse();
  }

  // Takip tüm alana büyütülmüşken sohbet açılınca panel eski boyutuna döner:
  // sohbet onun altında açılıyor, görünsün.
  function selectAgent(id: string) {
    setMaximizedPanel((m) => (m === "track" ? null : m));
    setSelection({ type: "agent", id });
  }

  // Sohbeti sekmeye alınmış ajanın yan paneli açılmaz (aynı sohbet iki yerde
  // olmasın) — Takip'ten kart ya da sohbet düğmesiyle istenince sekmesine
  // geçilir (2026-11-18, kullanıcı isteği: eskiden hiçbir şey olmuyordu).
  // Sekmede değilse false döner, çağıran yan paneli açar.
  function focusChatTab(id: string): boolean {
    if (!chatTabs.some((a) => a.id === id)) return false;
    setActiveAgentId(id);
    placeView({ kind: "chat", agentId: id });
    return true;
  }

  // Takip kartındaki hızlı düğme: aynı ajanın sohbeti açıksa kapatır. Sohbet
  // sekmedeyse sekmesine geçer; zaten o sekmedeyse Tümü'ne döner (sekme kalır).
  function toggleAgentChat(id: string) {
    if (visibleWorkView.kind === "chat" && visibleWorkView.agentId === id) setWorkView({ kind: "all" });
    else if (visibleSideView?.kind === "chat" && visibleSideView.agentId === id) closeSide();
    else if (focusChatTab(id)) return;
    else if (selection?.type === "agent" && selection.id === id) setSelection(null);
    else selectAgent(id);
  }

  // Sekme şeridinden geçiş: büyütülmüş panel varsa küçülür, yoksa seçilen
  // sekme katmanın altında kalırdı.
  function showWorkView(view: WorkView) {
    placeView(view);
  }

  // Bir görünümü bir yana yerleştirir (2026-12-04). Zaten bir yanda açıksa
  // oraya odaklanır, kopyası açılmaz. Terminal hep sol yana; bölme kapalıyken
  // her şey sol yana. 2026-12-05 (kullanıcı: "solda terminal varken sağa
  // Takip dışında bir şey alamıyorum"): solda terminal varken belge, sohbet,
  // Takip ve önizleme odak neredeyse orada olsun sağa açılır — terminale
  // tıklamak odağı sola alıp belgeyi terminalin yerine açtırıyordu.
  function placeView(view: WorkView, pane: WorkPane = visibleFocusedPane) {
    setMaximizedPanel(null);
    if (sameWorkView(visibleSideView, view)) {
      setFocusedPane("side");
      return;
    }
    if (visibleSideView && !isTerminalView(view) && isTerminalView(visibleWorkView)) pane = "side";
    if (!visibleSideView || pane === "main" || isTerminalView(view) || sameWorkView(visibleWorkView, view)) {
      setWorkView(view);
      setFocusedPane("main");
      return;
    }
    setSideView(view);
    setFocusedPane("side");
  }

  // Görünümün sekmesi yoksa açar (sohbet sekmesi, gizlenmiş ajan sekmesi, Takip).
  function ensureTab(view: WorkView) {
    if (view.kind === "chat") {
      setOpenChats((list) => (list.includes(view.agentId) ? list : [...list, view.agentId]));
      // Aynı sohbet yan sütunda da açık kalmasın.
      if (selection?.type === "agent" && selection.id === view.agentId) setSelection(null);
    } else if (view.kind === "agent") {
      setHiddenAgentTabs((list) => list.filter((id) => id !== view.agentId));
    } else if (view.kind === "track") {
      setTrackTab(true);
      setBoardOpen(true);
    }
  }

  // "Yanında aç" (Takip ayrıntısı, sohbet, terminal başlığı): from yanındaki
  // görünümün öbür yanına açar, bölme kapalıysa açar. Terminal istenince
  // ızgara sol yana gelir, o sırada solda olan (Takip, sohbet…) sağa kayar.
  function openBeside(view: WorkView, from: WorkPane) {
    setMaximizedPanel(null);
    ensureTab(view);
    if (isTerminalView(view)) {
      if (from === "main" && !isTerminalView(visibleWorkView)) setSideView(visibleWorkView);
      setWorkView(view);
      setFocusedPane("side");
    } else if (from === "main") {
      setSideView(view);
      setFocusedPane("main");
    } else {
      setWorkView(view);
      setFocusedPane("side");
    }
  }

  function closeSide() {
    setSideView(null);
    setFocusedPane("main");
  }

  // Görünümü istenen yana taşır (2026-12-05): şeritteki bölme menüsü ve
  // sekmenin sağ tık menüsü. Sağ yana: bölme kapalıysa açılır; görünüm solda
  // açıksa sol yan terminallere döner. Sol yana: sağdaysa bölme kapanır.
  // Terminal sağa alınamaz (ızgara hep solda, lib/workView.ts).
  function moveToPane(view: WorkView, pane: WorkPane) {
    setMaximizedPanel(null);
    ensureTab(view);
    if (pane === "side" && !isTerminalView(view)) {
      if (sameWorkView(visibleWorkView, view)) setWorkView({ kind: "all" });
      setSideView(view);
      setFocusedPane("side");
      return;
    }
    if (sameWorkView(visibleSideView, view)) setSideView(null);
    setWorkView(view);
    setFocusedPane("main");
  }

  // Takip sayfası (yan sütundaki ok ya da büyüt): sol yanda açılır, ajan seçili.
  function openTrackTab(agentId?: string) {
    if (agentId) setTrackAgentId(agentId);
    ensureTab({ kind: "track" });
    placeView({ kind: "track" }, "main");
  }

  // Sekmesi kapanan Takip yan sütuna döner; closeTrack tamamen kapatır.
  function closeTrackTab() {
    setTrackTab(false);
    if (workView.kind === "track") setWorkView({ kind: "all" });
    if (sideView?.kind === "track") closeSide();
  }

  function closeTrack() {
    closeTrackTab();
    setBoardOpen(false);
  }

  function selectTask(id: string) {
    setSelection({ type: "task", id });
  }

  function clearSelection() {
    setSelection(null);
  }

  async function moveTask(taskId: string, column: TaskColumn) {
    try {
      const updated = await window.api.invoke("tasks:move", taskId, column);
      setTasks((s) => s.map((t) => (t.id === taskId ? updated : t)));
    } catch (err) {
      // Rol başına sıralı kuyruk ihlali (main/tasks.js moveTask) gibi
      // beklenen reddler burada sessizce yutulur — UI zaten TaskEditModal'da
      // bu geçişi önden griliyor (agentBusy), sürükle-bırak'ta da task
      // olduğu yerde kalır.
      console.warn("moveTask reddedildi:", err);
    }
  }

  async function reassignTask(taskId: string, agentId: string) {
    const updated = await window.api.invoke("tasks:assign", taskId, agentId);
    setTasks((s) => s.map((t) => (t.id === taskId ? updated : t)));
  }

  async function createTask(title: string, agentId: string, column: TaskColumn = "queued", planFirst = false, aiReview = false) {
    const created = await window.api.invoke("tasks:create", { title, agentId, column, planFirst, aiReview });
    setTasks((s) => [...s, created]);
    return created;
  }

  // ⌘K'nin varsayılan yolu: iş oluşturulur ve ajan boşsa hemen başlar
  // (kullanıcı geri bildirimi: "task verdim, terminalde hiçbir şey olmadı").
  // Ajanın zaten çalışan bir işi varsa sıraya girer — rol başına tek
  // "working" kuralı (main/tasks.js) korunur.
  async function createAndStartTask(title: string, agentId: string, planFirst = false, aiReview = false) {
    const created = await createTask(title, agentId, "queued", planFirst, aiReview);
    const busy = tasks.some((t) => t.agentId === agentId && t.column === "working");
    if (!busy) await moveTask(created.id, "working");
    return created;
  }

  // Main'in Türkçe ürettiği metinler (ajan durumu, bildirim, hesap) arayüz
  // diline gösterilirken çevrilir (lib/mainText.ts). İç mantık ham veriyi okur.
  const { language } = dockLayout;
  const shownActivities = useMemo(() => activities.map((a) => localizeActivity(a, language)), [activities, language]);
  const shownNotifications = useMemo(() => notifications.map((n) => localizeNotification(n, language)), [notifications, language]);
  const shownAccounts = useMemo(() => localizeAccounts(accounts, language), [accounts, language]);

  function activityFor(agentId: string): AgentActivity | undefined {
    return shownActivities.find((a) => a.agentId === agentId);
  }

  // Düzenleme kuralı: "review"da orijinal başlık değişmez, sadece bu ayrı
  // alan güncellenir.
  async function setTaskFeedback(taskId: string, feedback: string) {
    const updated = await window.api.invoke("tasks:feedback", taskId, feedback);
    setTasks((s) => s.map((t) => (t.id === taskId ? updated : t)));
  }

  // "Durdur ve düzenle": task "working"ken kilitli — önce canlı oturumu
  // öldür, sonra "queued"ya al. Session yoksa (örn. workspace hiç seçilmemiş
  // generic shell senaryosu) sadece taşır.
  async function stopAndEditTask(taskId: string) {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    await stopAgentSession(task.agentId);
    await moveTask(taskId, "queued");
  }

  // Task silme: geri alınamaz. Canlı bir oturum ona bağlıysa (stopAndEditTask
  // ile aynı desen) önce durdurulur, sonra gerçekten silinir.
  async function deleteTask(taskId: string) {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    await stopAgentSession(task.agentId);
    await window.api.invoke("tasks:delete", taskId);
    setTasks((s) => s.filter((t) => t.id !== taskId));
    if (editingTaskId === taskId) closeModal();
    if (selectedTaskId === taskId) setSelectedTaskId("");
  }

  function openTaskEditor(taskId: string) {
    setModal("task");
    setEditingTaskId(taskId);
    setSelectedTaskId(taskId);
  }

  function closeModal() {
    setModal(null);
    setEditingTaskId(null);
    setDiffAgentId(null);
    setDeletingAgent(null);
  }

  // İnceleme ajan başına (Takip paneli, 2026-10-28): ajanın worktree'sindeki
  // tüm değişiklik — terminalden verilen işin görevi yok.
  function openDiffViewer(agentId: string) {
    setModal("diff");
    setDiffAgentId(agentId);
  }

  // İleri sarma (main): kopyası ana dalla eşitlenen ajanların satırı tazelenir.
  useEffect(
    () =>
      window.api.on("review:synced", ({ agentIds }) => {
        window.api.invoke("review:agentChanges", agentIds).then(applyAgentChanges, () => {});
      }),
    [applyAgentChanges]
  );

  async function refreshAgentChanges(agentIds: string[]) {
    if (agentIds.length === 0) return;
    applyAgentChanges(await window.api.invoke("review:agentChanges", agentIds));
  }

  // Merge çakışması gibi gerçek hatalar burada YUTULMUYOR — çağıran
  // (DiffViewerModal) yakalayıp kullanıcıya gösteriyor. Kontrolün kırılması
  // hata değil: sonuç `checks`'e gelir, Takip kartında görünür.
  // skipCheck: kırılan kontrol kartındaki "Yine de onayla". auto: geri sayım
  // birleştirdi. Kartta "… birleştirildi · Geri al" bu commit'le.
  async function approveAgentChanges(agentId: string, skipCheck = false, auto = false): Promise<ApproveAgentResult> {
    const result = await window.api.invoke("review:approveAgent", agentId, { skipCheck, auto });
    // Çakışma ajana gittiyse onay sıraya girer; oturumu kapalıysa (gitmedi) kart uyarır.
    setQueuedApprovals((s) => (result.conflict?.sent ? { ...s, [agentId]: true } : withoutKey(s, agentId)));
    if (result.mergeCommit && !result.checkFailed) {
      const commit = result.mergeCommit;
      setLastMerge((s) => ({ ...s, [agentId]: { commit, auto } }));
    }
    setTasks(await window.api.invoke("tasks:list"));
    await refreshAgentChanges([agentId]);
    return result;
  }

  function cancelQueuedApproval(agentId: string) {
    setQueuedApprovals((s) => withoutKey(s, agentId));
  }

  // Kırılan kontrolün çıktısı ajanın terminaline (main yazar); açık oturum
  // yoksa main hata fırlatır, çağıran gösterir.
  async function sendCheckToAgent(agentId: string) {
    await window.api.invoke("check:sendToAgent", agentId);
  }

  // Çakışma uyarısındaki "Ajana gönder"; hata (oturum yok vb.) çağırana gider.
  async function sendConflictToAgent(agentId: string) {
    await window.api.invoke("review:sendConflictToAgent", agentId);
    await refreshAgentChanges([agentId]);
  }

  async function dismissCheck(agentId: string) {
    await window.api.invoke("check:dismiss", agentId);
  }

  // AI kod denetimi (main/aireview.js). Hedef verilmezse son seçilen, o da
  // yoksa Ayarlar'daki varsayılan. Ön koşul hatası (değişiklik yok, motor
  // bağlı değil) çağırana gider; sonuç aireview:changed ile gelir.
  const reviewerTarget = lastReviewerTarget ?? aiReviewDefaultTarget;
  async function runAiReview(agentId: string, target?: AiReviewerTarget) {
    if (target) setLastReviewerTarget(target);
    await window.api.invoke("aireview:run", agentId, target ?? reviewerTarget);
  }

  async function cancelAiReview(agentId: string) {
    await window.api.invoke("aireview:cancel", agentId);
  }

  async function dismissAiReview(agentId: string) {
    await window.api.invoke("aireview:dismiss", agentId);
  }

  // Seçili bulgular yazan ajanın terminaline; açık oturum yoksa main hata fırlatır.
  async function sendAiReviewToAgent(agentId: string, findingIds?: string[]) {
    await window.api.invoke("aireview:sendToAgent", agentId, findingIds);
  }

  async function discardAgentChanges(agentId: string) {
    await window.api.invoke("review:discardAgent", agentId);
    setTasks(await window.api.invoke("tasks:list"));
    await refreshAgentChanges([agentId]);
  }

  // Paneldeki "Onayla": pencere açmadan birleştirir. Çakışma gibi bir hata
  // olursa diff penceresi açılır — hatayı ve değişikliği orada görür.
  async function quickApproveAgent(agentId: string, skipCheck = false, auto = false): Promise<boolean> {
    try {
      await approveAgentChanges(agentId, skipCheck, auto);
      return true;
    } catch (err) {
      console.warn("onay başarısız:", err);
      setQueuedApprovals((s) => withoutKey(s, agentId));
      openDiffViewer(agentId);
      return false;
    }
  }

  // Sıradaki onay ne zaman tetiklenir: ajanın oturumu açık, turu bitmiş, bir
  // şey sormuyor, kontrol sürmüyor ve ana dalla çakışma kalmamış. Çakışma
  // ölçümü (agentChanges) ajanın her olayında tazelendiği için ajan birleştirme
  // commit'ini atıp durunca liste boşalır. Ajan çözemezse sıra bekler, kart
  // uyarıyı gösterir; kullanıcı Vazgeç'le sıradan çıkarabilir.
  const readyApprovals = Object.keys(queuedApprovals)
    .filter((id) => {
      const change = agentChanges[id];
      const act = activities.find((a) => a.agentId === id);
      return !!change && change.files > 0 && change.conflicts.length === 0 && !!act?.live && !act.current && !act.attention && checks[id]?.status !== "running";
    })
    .join(",");
  const quickApproveRef = useRef(quickApproveAgent);
  quickApproveRef.current = quickApproveAgent;
  useEffect(() => {
    if (!readyApprovals) return;
    for (const id of readyApprovals.split(",")) {
      if (firingApprovals.current.has(id)) continue;
      firingApprovals.current.add(id);
      // Sıra durumunu approveAgentChanges günceller (yine çakışırsa yeniden sıraya girer).
      // Oto modda çakışma sonrası birleştirme de otomatik sayılır: Geri al + bildirim.
      void quickApproveRef.current(id, false, autoMerge).finally(() => firingApprovals.current.delete(id));
    }
  }, [readyApprovals, autoMerge]);

  // Otomatik birleştirmeye hazır ajan → işin ana koda gireceği an. Ayar açık,
  // ana koda girmemiş iş var, oturum açık, tur bitti, bir şey sormuyor,
  // kontrol yok, çakışma ajana gitmemiş (gittiyse yukarıdaki sıra bekler),
  // "Bekle" denmemiş. Aktif projenin ajanları:
  // değişiklik ölçümü yalnız onlar için tazeleniyor.
  //
  // AI denetimi (2026-12-05): süren, hatalı ya da kritik bulgulu güncel
  // denetim geri sayımı başlatmaz (elle başlatılmış da olsa). Otomatik modda
  // ya da görevde "Bitince denetle" varsa geri sayım ancak geçen (Temiz ya da
  // yalnız öneri) güncel bir denetimden sonra başlar; denetimi aşağıdaki
  // autoReviewKey başlatır. Elle "Onayla"yı hiçbir şey kilitlemez.
  const aiReviewWanted = (agentId: string) =>
    aiReviewMode === "auto" || tasks.some((t) => t.agentId === agentId && t.aiReview && (t.column === "working" || t.column === "review"));
  const autoMergeDue: Record<string, number> = {};
  // Kendiliğinden denetlenecek ajanlar (agentId@idleSince): tur başına bir kez.
  const autoReviewDue: string[] = [];
  if (autoMergeSince !== null) {
    for (const a of agents) {
      const change = agentChanges[a.id];
      const act = activities.find((x) => x.agentId === a.id);
      if (!change || change.files === 0 || change.conflictSent || queuedApprovals[a.id] || checks[a.id]) continue;
      if (!act?.live || act.current || act.attention || !act.idleSince) continue;
      const review = aiReviews[a.id];
      const current = review && !review.stale ? review : undefined;
      if (aiReviewWanted(a.id) && !current) autoReviewDue.push(`${a.id}@${act.idleSince}`);
      if (!autoMerge || autoMergeHeld[a.id] === act.idleSince) continue;
      if (current && (current.status !== "done" || current.verdict === "request_changes")) continue;
      if (aiReviewWanted(a.id) && !current) continue;
      autoMergeDue[a.id] = Math.max(Date.parse(act.idleSince), autoMergeSince) + AUTO_MERGE_DELAY_MS;
    }
  }
  const autoReviewKey = autoReviewDue.join(",");
  const firedAutoReviews = useRef(new Set<string>());
  useEffect(() => {
    if (!autoReviewKey) return;
    for (const entry of autoReviewKey.split(",")) {
      if (firedAutoReviews.current.has(entry)) continue;
      firedAutoReviews.current.add(entry);
      const agentId = entry.slice(0, entry.indexOf("@"));
      // Hedef verilmez: main Ayarlar'daki varsayılanı kullanır. Süren denetim varsa ona katılır.
      window.api.invoke("aireview:run", agentId, undefined, { auto: true }).catch((err) => console.warn("AI denetimi başlatılamadı:", err));
    }
  }, [autoReviewKey]);
  const autoMergeKey = Object.entries(autoMergeDue)
    .map(([id, at]) => `${id}@${at}`)
    .join(",");
  const autoApproveRef = useRef(autoApproveAgent);
  autoApproveRef.current = autoApproveAgent;
  useEffect(() => {
    if (!autoMergeKey) return;
    const pending = autoMergeKey.split(",").map((entry) => {
      const [id, at] = entry.split("@");
      return { id, at: Number(at) };
    });
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const now = Date.now();
      for (const { id, at } of pending) {
        if (at > now || firingApprovals.current.has(id)) continue;
        firingApprovals.current.add(id);
        void autoApproveRef.current(id).finally(() => firingApprovals.current.delete(id));
      }
      const later = pending.filter((p) => p.at > now);
      if (later.length) timer = setTimeout(tick, Math.min(...later.map((p) => p.at)) - now);
    };
    timer = setTimeout(tick, Math.max(0, Math.min(...pending.map((p) => p.at)) - Date.now()));
    return () => clearTimeout(timer);
  }, [autoMergeKey]);

  async function autoApproveAgent(agentId: string) {
    // Başarısızsa (diff penceresi açıldı) bu tur yeniden denenmez.
    if (!(await quickApproveAgent(agentId, false, true))) holdAutoMerge(agentId);
  }

  // Kartın "Bekle"si: bu tur birleştirilmez, Onayla elle kalır.
  function holdAutoMerge(agentId: string) {
    const at = activities.find((a) => a.agentId === agentId)?.idleSince;
    if (at) setAutoMergeHeld((s) => ({ ...s, [agentId]: at }));
  }

  // Terminal işinin "Geri al"ı: son birleştirme (otomatik ya da elle) ana
  // koddan geri çevrilir. Ajan aynı turda hemen yeniden birleştirilmesin diye bekletilir.
  async function revertLastMerge(agentId: string): Promise<RevertAgentMergeResult> {
    const commit = lastMerge[agentId]?.commit;
    if (!commit) throw new Error(tx("Geri alınacak birleştirme yok."));
    holdAutoMerge(agentId);
    const result = await window.api.invoke("review:revertAgentMerge", agentId, commit);
    setLastMerge((s) => withoutKey(s, agentId));
    setTasks(await window.api.invoke("tasks:list"));
    await refreshAgentChanges([agentId]);
    return result;
  }

  // Geri al: birleştirme ana repoda git revert ile geri çevrilir, görev sıraya döner.
  async function revertTask(taskId: string) {
    const updated = await window.api.invoke("review:revert", taskId);
    setTasks((s) => s.map((t) => (t.id === taskId ? updated : t)));
  }

  // Panelden onay/ret, soru cevabı ya da plan onayı (main/hooks.js). İstek
  // bu arada terminalden cevaplandıysa main false döner; durum zaten hook
  // olaylarıyla tazelenir.
  async function respondApproval(sessionId: string, toolUseId: string | undefined, response: ApprovalResponse) {
    await window.api.invoke("approval:respond", sessionId, toolUseId, response);
  }

  // Takip panelindeki "Seni bekliyor" cevap kutusu: metin ajanın terminaline
  // kullanıcı yazmış gibi gider (PTY'ye GİRDİ, Kısıt #1'e dokunmaz). Tur
  // bitmiş, terminal boşta. Satır sonu Enter sayılacağı için boşluğa çevrilir;
  // metin ile Enter ayrı yazılır (yapıştırma sanılmasın — notifyLead dersi).
  async function replyToAgent(sessionId: string, text: string) {
    await window.api.invoke("session:input", sessionId, text.replace(/\s*\n\s*/g, " "));
    await new Promise((r) => setTimeout(r, 500));
    await window.api.invoke("session:input", sessionId, "\r");
  }

  // Ajan bir projeye ait: proje seçilmemişse önce proje seçtirilir.
  function openAddAgentModal() {
    if (!workspace) {
      addWorkspace();
      return;
    }
    setNewAgentForm(EMPTY_AGENT_FORM);
    setAgentFormError(null);
    setModal("agent");
  }

  function openQuickAddTask() {
    setModal("quickTask");
  }

  // Üst bardaki ⌘K çubuğu ve kısayol: ajan varsa yeni iş, yoksa ajan ekleme
  // (proje de seçili değilse openAddAgentModal önce proje seçtirir).
  function runCommandBar() {
    if (agents.length > 0) openQuickAddTask();
    else openAddAgentModal();
  }

  // id main process'te üretilir (main/agents.js) — tek yaratım yolu.
  // Ad zorunlu ve projede benzersiz; kuralı main uyguluyor, reddi pencerede
  // gösteriliyor.
  async function createAgent() {
    if (!workspace) return;
    try {
      const agent = await window.api.invoke("agents:create", {
        name: newAgentForm.name,
        cli: newAgentForm.cli,
        workspacePath: workspace.path,
        model: newAgentForm.model || undefined,
        effort: newAgentForm.effort || undefined,
        permissionMode: newAgentForm.permissionMode || undefined,
      });
      setAgents((s) => [...s, agent]);
      setActiveAgentId(agent.id);
      closeModal();
    } catch (err) {
      setAgentFormError(ipcErrorMessage(err));
    }
  }

  // agents:update tüm alanları birlikte yazıyor — değişmeyenler ajandan alınır.
  async function patchAgent(agentId: string, patch: Partial<UpdateAgentInput>): Promise<Agent | null> {
    const agent = agentById.get(agentId);
    if (!agent) return null;
    const updated = await window.api.invoke("agents:update", agentId, {
      name: agent.name,
      model: agent.model,
      effort: agent.effort,
      permissionMode: agent.permissionMode,
      ...patch,
    });
    setAgents((s) => s.map((a) => (a.id === agentId ? updated : a)));
    return updated;
  }

  // Kenar çubuğunda yerinde yeniden adlandırma. Main boş/aynı adı reddederse
  // mesajı döner (satır kırmızı çerçeveyle gösterir), başarılıysa null.
  async function renameAgent(agentId: string, name: string): Promise<string | null> {
    try {
      await patchAgent(agentId, { name });
      return null;
    } catch (err) {
      return ipcErrorMessage(err);
    }
  }

  // Terminal panosundaki model çipi (model, efor, izin modu). Açık oturum
  // varsa model/efor ona da anlık uygulanır (main: agents:applyModelLive).
  // İzin modu burada sadece kaydedilir (sonraki oturum); açık oturuma geçişi
  // çip kendisi yapar (lib/liveMode.ts, Shift+Tab).
  async function changeAgentModel(agentId: string, patch: AgentModelPatch): Promise<LiveModelApplyResult> {
    const before = agentById.get(agentId);
    const updated = await patchAgent(agentId, {
      model: patch.model === undefined ? before?.model : patch.model || undefined,
      effort: patch.effort === undefined ? before?.effort : patch.effort || undefined,
      permissionMode: patch.permissionMode === undefined ? before?.permissionMode : patch.permissionMode || undefined,
    });
    if (!updated || !before) return "no-session";
    const modelChanged = updated.model !== before.model || updated.effort !== before.effort;
    if (!modelChanged || !liveSessionFor(agentId)) return "no-session";
    return window.api.invoke("agents:applyModelLive", agentId);
  }

  // Agent silme: geri alınamaz. Backend agent'a ait tüm task'ları da siler
  // (tasks.agent_id gerçek bir FK, bkz. main/agents.js) — worktree'ye
  // dokunmaz (Kısıt #4; worktree 2026-10-26'dan beri agent başına).
  async function deleteAgent(agentId: string) {
    await stopAgentSession(agentId);
    await window.api.invoke("agents:delete", agentId);
    setAgents((s) => s.filter((a) => a.id !== agentId));
    setTasks((s) => s.filter((t) => t.agentId !== agentId));
    if (activeAgentId === agentId) setActiveAgentId("");
    if (selection?.type === "agent" && selection.id === agentId) setSelection(null);
  }

  // Silme worktree'ye dokunmadığı için onaylanmamış iş diskte kalıyor ama
  // uygulamadan bir daha ulaşılamıyordu (2026-11-07) — böyle bir iş varsa
  // önce uyarı penceresi açılır. Değişiklik yoksa eskisi gibi hemen siler.
  async function requestDeleteAgent(agentId: string) {
    let changes: AgentChanges | null = null;
    try {
      changes = (await window.api.invoke("review:agentChanges", [agentId]))[agentId] ?? null;
    } catch (err) {
      console.warn("silmeden önce değişiklikler ölçülemedi:", err);
    }
    if (changes && changes.files === 0) return deleteAgent(agentId);
    setDeletingAgent({ agentId, changes });
    setModal("deleteAgent");
  }

  // "Önce incele": inceleme penceresi aktif projenin ajanlarını gösterir —
  // kenar çubuğundan başka projenin ajanı silinmek istendiyse önce oraya geçilir.
  async function reviewBeforeDelete(agentId: string) {
    closeModal();
    await enterAgentWorkspace(agentId);
    openDiffViewer(agentId);
  }

  // "İşi at ve sil": oturum önce kapanır ki ajan atılan kopyaya yazmaya
  // devam etmesin. Hata çağırana (pencere gösterir), ajan silinmez.
  async function discardAndDeleteAgent(agentId: string) {
    await stopAgentSession(agentId);
    await window.api.invoke("review:discardAgent", agentId);
    await deleteAgent(agentId);
    closeModal();
  }

  // Sol raydaki agent satırına ÇİFT tıklayınca — agent'a özel detaylar
  // (worktree, model, maliyet, son task'lar). Kaldırılan
  // "Çalışan" sekmesinin yerini alıyor. Tek tıklama eskisi gibi sadece seçiyor.
  async function openAgentDetail(agentId: string) {
    await enterAgentWorkspace(agentId);
    setActiveAgentId(agentId);
    setSelection({ type: "agent", id: agentId });
    setModal("agentDetail");
  }

  // Ajanın sekmesi kapatılmışsa geri açar; "Tümü"de değilsek (başka bir
  // ajanın sekmesi ya da önizleme) o ajanın sekmesine geçer — Tümü'de pano
  // zaten görünüyor, orada sadece odaklanır.
  function revealAgentTab(agentId: string) {
    const hidden = hiddenAgentTabs.includes(agentId);
    if (hidden) setHiddenAgentTabs((s) => s.filter((id) => id !== agentId));
    if (hidden || visibleWorkView.kind !== "all") setWorkView({ kind: "agent", agentId });
  }

  function closeAgentTab(agentId: string) {
    setHiddenAgentTabs((s) => (s.includes(agentId) ? s : [...s, agentId]));
  }

  // Kenar çubuğu tüm projelerin ajanlarını gösteriyor (aynı anda birden fazla
  // projeyi takip için): başka projenin ajanına tıklanınca önce o projeye geçilir.
  async function enterAgentWorkspace(agentId: string) {
    const path = agentById.get(agentId)?.workspacePath;
    if (path && path !== workspace?.path) await activateWorkspace(path);
  }

  // Sol raydan tek tıklama: detay paneli + gerekirse ajanın sekmesi.
  async function selectAgentFromSidebar(agentId: string) {
    await enterAgentWorkspace(agentId);
    setActiveAgentId(agentId);
    selectAgent(agentId);
    revealAgentTab(agentId);
  }

  function openAgentTerminal(agentId: string, taskId?: string) {
    setMaximizedPanel(null);
    setActiveAgentId(agentId);
    revealAgentTab(agentId);
    if (taskId) setSelectedTaskId(taskId);
    setModal(null);
    setEditingTaskId(null);
  }

  function toggleBoardOpen() {
    if (trackTab) closeTrack();
    else setBoardOpen((v) => !v);
  }

  // Açınca Önizleme sekmesine geçilir; kapanınca sekme kaybolur ve görünüm
  // Tümü'ye döner (visibleWorkView).
  function togglePreviewOpen() {
    if (previewOpen) {
      setPreviewOpen(false);
      if (sideView?.kind === "preview") closeSide();
      return;
    }
    setPreviewOpen(true);
    placeView({ kind: "preview" });
  }

  // Belge sekmesi: zaten açıksa ona geçer (yeniden okunur). DocViewer içindeki bağlantılar da
  // bunu çağırıyor — sabit kalsın diye useCallback (sadece setter'lar).
  function openDoc(doc: DocRef) {
    setOpenDocs((list) => (list.some((d) => docKey(d) === docKey(doc)) ? list : [...list, doc]));
    placeView({ kind: "doc", doc });
  }

  // Kapatılan sekme seçiliyse solundaki belgeye, o da yoksa Tümü'ye geçilir.
  function closeDoc(doc: DocRef) {
    const key = docKey(doc);
    const index = docTabs.findIndex((d) => docKey(d) === key);
    setOpenDocs((list) => list.filter((d) => docKey(d) !== key));
    if (sideView?.kind === "doc" && docKey(sideView.doc) === key) closeSide();
    if (visibleWorkView.kind === "doc" && docKey(visibleWorkView.doc) === key) {
      const neighbor = docTabs[index - 1] ?? docTabs[index + 1];
      setWorkView(neighbor ? { kind: "doc", doc: neighbor } : { kind: "all" });
    }
  }

  // Yan paneldeki sohbeti sekmeye alır: panel kapanır (seçim düşer), sekme
  // açılıp ona geçilir. Kapatılan sekme geri yana dönmez — bunun için dockChat.
  function openChatTab(agentId: string) {
    ensureTab({ kind: "chat", agentId });
    placeView({ kind: "chat", agentId });
  }

  function closeChatTab(agentId: string) {
    setOpenChats((list) => list.filter((id) => id !== agentId));
    if (visibleWorkView.kind === "chat" && visibleWorkView.agentId === agentId) setWorkView({ kind: "all" });
    if (sideView?.kind === "chat" && sideView.agentId === agentId) closeSide();
  }

  // Sohbet sekmesini yan panele geri alır.
  function dockChat(agentId: string) {
    closeChatTab(agentId);
    setActiveAgentId(agentId);
    setSelection({ type: "agent", id: agentId });
  }

  async function restartPreview() {
    if (!workspace) return;
    await window.api.invoke("preview:stop");
    await window.api.invoke("preview:start", workspace.path);
  }

  // Komut düzeltilince (boş = otomatik bulunana dön) sunucu yeni komutla
  // yeniden başlar.
  async function changePreviewCommand(command: string) {
    if (!workspace) return;
    await window.api.invoke("preview:setCommand", workspace.path, command);
    await restartPreview();
  }

  function markAllNotificationsRead() {
    window.api.invoke("notifications:markAllRead");
  }

  // Bildirime tıklama: okundu sayılır, gerekirse ajanın projesine geçilir,
  // board açılır (onay/soru/plan düğmeleri ve İncele orada) ve ajanın
  // terminaliyle görevi seçilir. Ajan ya da görev silinmişse sadece okundu olur.
  async function openNotification(n: AppNotification) {
    if (!n.read) window.api.invoke("notifications:markRead", n.id);
    const agent = n.agentId ? agentById.get(n.agentId) : undefined;
    if (!agent) return;
    if (agent.workspacePath && agent.workspacePath !== workspace?.path) await activateWorkspace(agent.workspacePath);
    // AI denetimi: sonuç kartı ve bulgular Takip ayrıntısında.
    if (n.kind === "ai_review_issues" || n.kind === "ai_review_failed") {
      openTrackTab(agent.id);
      return;
    }
    setBoardOpen(true);
    openAgentTerminal(agent.id, n.taskId);
    if (n.taskId && allTasks.some((t) => t.id === n.taskId)) setSelection({ type: "task", id: n.taskId });
    else setSelection({ type: "agent", id: agent.id });
  }

  // Bu değerler artık mutlak piksel DEĞİL, TerminalGrid'de flex-grow
  // ağırlığı olarak kullanılıyor (bkz. oradaki açıklama: panolar kalan alanı
  // oransal paylaşır, taşma imkânsız). Alt/üst sınır bu yüzden "en fazla şu
  // kadar piksel" değil, "bir pano komşusundan en fazla ~4 kat büyük olabilir"
  // anlamına geliyor — bir panonun tamamen ezilmesini engelliyor.
  // 2026-11-09: ayırıcı artık yalnız iki komşunun payını değiştiriyor; ağırlıklar
  // ölçülen piksel olarak topluca yazılır, üst sınır yok (alt sınır TerminalGrid'de).
  function setPaneWeights(weights: Record<string, number>) {
    setSplitPaneWidths((s) => ({ ...s, ...weights }));
  }

  function setRowWeights(weights: Record<number, number>) {
    setSplitRowHeights((s) => ({ ...s, ...weights }));
  }

  function swapGridPanes(a: string, b: string) {
    dockLayout.swapPanes(gridAgents.map((g) => g.id), a, b);
  }

  // Kapatılmış olsa bile ajanın sekmesini açıp ona geçer ("+" menüsü).
  function openAgentTab(agentId: string) {
    setMaximizedPanel(null);
    setHiddenAgentTabs((s) => s.filter((id) => id !== agentId));
    setWorkView({ kind: "agent", agentId });
  }

  // Pano başlığındaki büyüt/küçült ikonu: ajanın sekmesi ↔ Tümü.
  function toggleAgentTab(agentId: string) {
    if (visibleWorkView.kind === "agent" && visibleWorkView.agentId === agentId) setWorkView({ kind: "all" });
    else openAgentTab(agentId);
  }

  return {
    ...dockLayout,
    gridAgents,
    loaded,
    activeAgentId: visibleActiveAgentId,
    setActiveAgentId,
    selectedTaskId,
    setSelectedTaskId,
    sidebarOpen,
    setSidebarOpen,
    boardOpen,
    toggleBoardOpen,
    previewOpen: !!previewOpen,
    togglePreviewOpen,
    preview,
    restartPreview,
    changePreviewCommand,
    splitPaneWidths,
    setPaneWeights,
    splitRowHeights,
    setRowWeights,
    swapGridPanes,
    workView: visibleWorkView,
    sideView: visibleSideView,
    focusedPane: visibleFocusedPane,
    setFocusedPane,
    sideShare,
    setSideShare,
    openBeside,
    closeSide,
    moveToPane,
    trackTab,
    trackAgentId,
    setTrackAgentId,
    openTrackTab,
    closeTrackTab,
    closeTrack,
    setWorkView,
    agentTabs,
    docTabs,
    openDoc,
    closeDoc,
    chatTabs,
    openChatTab,
    closeChatTab,
    dockChat,
    closeAgentTab,
    openAgentTab,
    toggleAgentTab,
    selectAgentFromSidebar,
    modal,
    editingTaskId,
    diffAgentId,
    deletingAgent,
    openTaskEditor,
    openDiffViewer,
    closeModal,
    openAddAgentModal,
    openQuickAddTask,
    runCommandBar,
    openSettingsModal,
    sidebarOpenDefault,
    changeSidebarOpenDefault,
    newAgentForm,
    setNewAgentForm,
    agentFormError,
    renameAgent,
    changeAgentModel,
    tasks,
    columnOf,
    agentOf,
    costForAgent,
    worktrees,
    worktreeForAgent,
    recentTasksForAgent,
    selection: visibleSelection,
    selectAgent,
    toggleAgentChat,
    focusChatTab,
    showWorkView,
    selectTask,
    clearSelection,
    moveTask,
    reassignTask,
    createTask,
    createAndStartTask,
    activities: shownActivities,
    activityFor,
    notifications: shownNotifications,
    limits,
    accounts: shownAccounts,
    refreshAccounts,
    openNotification,
    markAllNotificationsRead,
    setTaskFeedback,
    stopAndEditTask,
    deleteTask,
    agentChanges,
    approveAgentChanges,
    discardAgentChanges,
    quickApproveAgent,
    queuedApprovals,
    cancelQueuedApproval,
    autoMergeDue,
    holdAutoMerge,
    lastMerge,
    revertLastMerge,
    revertTask,
    respondApproval,
    replyToAgent,
    autoMerge,
    changeAutoMerge,
    checkBeforeApprove,
    changeCheckBeforeApprove,
    checks,
    sendCheckToAgent,
    dismissCheck,
    aiReviews,
    reviewerTarget,
    runAiReview,
    cancelAiReview,
    dismissAiReview,
    sendAiReviewToAgent,
    aiReviewMode,
    changeAiReviewMode,
    aiReviewDefaultTarget,
    changeAiReviewDefaultTarget,
    aiReviewAutoFix,
    changeAiReviewAutoFix,
    sendConflictToAgent,
    openAgentDetail,
    openAgentTerminal,
    agentSessions,
    sessionExits,
    startErrors,
    liveSessionFor,
    startAgentSession,
    stopAgentSession,
    workspace,
    workspaces,
    workspaceLights,
    addWorkspace,
    activateWorkspace,
    removeWorkspace,
    initWorkspaceGit,
    gitMissing,
    agents,
    // Sadece kenar çubuğu için (projelere göre gruplu liste); geri kalan her yer `agents`.
    allAgents,
    createAgent,
    deleteAgent,
    requestDeleteAgent,
    reviewBeforeDelete,
    discardAndDeleteAgent,
  };
}

export type AgentWorkspaceState = ReturnType<typeof useAgentWorkspace>;

// settings'teki JSON (Kısıt #8: SQLite); bozuksa otomatik seçim.
function parseReviewerTarget(raw: string | undefined): AiReviewerTarget {
  try {
    const t = JSON.parse(raw || "null");
    if (t?.kind === "auto" || (t?.kind === "agent" && typeof t.agentId === "string") || (t?.kind === "engine" && typeof t.cli === "string")) return t;
  } catch {
    // bozuk kayıt
  }
  return { kind: "auto" };
}
