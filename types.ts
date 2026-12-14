// Tek kaynak: UI'da kullanılan her alan burada tanımlı olmalı.
// Yeni bir alan gerekiyorsa önce buraya eklenir, sonra kullanılır.

export type AgentStatus = "working" | "awaiting_approval" | "error" | "idle";

export type CliEngine = "claude-code" | "codex" | "gemini" | "opencode";

export type TaskColumn = "queued" | "working" | "review" | "done";

/** claude `--effort` değerleri (v2.1.308 --help + spike ile doğrulandı). */
export type AgentEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** claude `--permission-mode` (v2.1.308). "plan" ajan ayarı değil, görev başına. */
export type AgentPermissionMode = "manual" | "acceptEdits" | "auto";

/** Açık oturumda Shift+Tab ile gezilen modlar — ajana kaydedilemeyen "plan" da dahil (lib/liveMode.ts). */
export type LivePermissionMode = AgentPermissionMode | "plan";

export interface Agent {
  id: string;
  name: string;
  cli: CliEngine;
  status: AgentStatus;
  /** Ajanın ait olduğu tek proje. 2026-10-26 öncesi kayıtlarda ilk açılışa kadar boş. */
  workspacePath?: string;
  /** claude `--model` (alias ya da tam ad). Boşsa CLI varsayılanı. */
  model?: string;
  /** claude `--effort`. Boşsa CLI varsayılanı. */
  effort?: AgentEffort;
  /** claude `--permission-mode`. Boşsa kullanıcının kendi Claude Code ayarı. */
  permissionMode?: AgentPermissionMode;
}

export interface Task {
  id: string;
  title: string;
  agentId: string;
  column: TaskColumn;
  /** "—" gösterilecekse literal string, henüz başlamadıysa "—". */
  elapsed: string;
  tokens: string;
  /** Bilinmiyorsa undefined kalır — UI "fiyatsız" der, sahte $0 yazılmaz. */
  costUsd?: number;
  lastStep: string;
  files: string[];
  /**
   * "review" kolonundayken kullanıcının bıraktığı not. Orijinal task
   * açıklamasından (title) ayrı bir alan — "review"da title'a dokunulmaz,
   * geri bildirim burada birikir.
   */
  feedback?: string;
  /** Ayrıntılı talimat. 2026-12-08'e kadar Liderin alt görevlerinde dolardı; ⌘K'da boş. */
  description?: string;
  /** Kabul kriteri (aynı şekilde eski alt görevlerde). */
  acceptance?: string;
  /** Ajanın gorevi_tamamla ile verdiği kapanış raporu. Yoksa undefined. */
  report?: TaskReport;
  /** ⌘K "Önce plan": oturum plan modunda açılır, ajan planı onaylatır. */
  planFirst: boolean;
  /** Onaylanınca ana repoya atılan merge commit'i (birleştirilecek bir şey yoksa yok). */
  mergeCommit?: string;
  /** "Otomatik birleştir" ayarı birleştirdi — board'da "Geri al" gösterilir. */
  autoMerged: boolean;
  /** ⌘K "Bitince denetle": ajan bitirince değişiklik AI ile denetlenir (genel ayar "Elle" olsa da). */
  aiReview: boolean;
}

/**
 * Ajanın görevi kapatırken verdiği rapor (main/boardmcp.js gorevi_tamamla).
 * Kısıt #6: bu ölçüm değil AJANIN BEYANI — UI öyle etiketler. Kanıt alanı
 * ajanın bu oturumda gerçekten çalıştırdığı komut + çıktısıdır; "çalışıyor"
 * gibi sıfatlar kanıt sayılmaz (roles/skills/kanitla-kapat).
 */
export interface TaskReport {
  summary: string;
  evidence: { command: string; output: string }[];
  risks?: string;
  openQuestions?: string;
}

// --- Canlı ajan durumu (2026-10-26) ----------------------------------------
// Board'un "şu an ne yapıyor" katmanı. Tamamen Claude Code hook olaylarından
// türer (main/activity.js) — PTY çıktısından değil (Kısıt #1). Kalıcı değil:
// main process belleğinde tutulur, oturum kapanınca adımlar kalır ama "şu an"
// silinir.

export type ActivityStepStatus = "pending" | "in_progress" | "completed";

/** Ajanın kendi adım listesi (TaskCreate/TaskUpdate hook'larından). */
export interface ActivityStep {
  id: string;
  title: string;
  /** "c.txt oluşturuluyor" gibi; ajan verirse. */
  activeForm?: string;
  status: ActivityStepStatus;
}

export interface ActivityNote {
  text: string;
  at: string;
}

/**
 * Detay panelindeki sohbetin bir mesajı (main/narration.js, transcript'ten).
 * Takip kartındaki `ActivityNote` ilk satıra kısalır; bu mesajın TAMAMIdır.
 */
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
}

export type AttentionKind = "permission" | "question" | "plan" | "waiting" | "api_error";

/** Ajanın AskUserQuestion ile sorduğu soru (hook girdisinden). */
export interface AgentQuestion {
  question: string;
  header?: string;
  multiSelect: boolean;
  options: { label: string; description?: string }[];
}

/** Kullanıcının bakması gereken bir durum — board'da "Dikkat" kolonunu besler. */
export interface Attention {
  kind: AttentionKind;
  message: string;
  at: string;
  /** kind "question": board'da seçenek düğmeleriyle cevaplanır. */
  questions?: AgentQuestion[];
  /** kind "plan": ajanın onaya sunduğu plan (markdown). */
  plan?: string;
  /** Karar bekleyen araç çağrısı — board'un cevabı bu çağrıyla eşleşir. */
  toolUseId?: string;
  /**
   * kind "question", Gemini (agy): cevap CLI'ın soru paneline tuşla yazılır.
   * Yalnız listelenen seçenekler; serbest metin ve çoklu seçim terminalde.
   */
  answerByKeys?: boolean;
}

/**
 * Board'dan bekleyen bir isteğe cevap (main/hooks.js, main.js
 * "approval:respond"). answers: { [soru metni]: seçilen seçenek etiketi }.
 */
export type ApprovalResponse = { kind: "allow" } | { kind: "deny" } | { kind: "answer"; answers: Record<string, string> } | { kind: "plan" };

export interface AgentActivity {
  agentId: string;
  sessionId: string;
  /** Oturumun bağlı olduğu task (varsa). */
  taskId?: string;
  live: boolean;
  /** CLI komut almaya hazır (SessionStart hook'u geldi — trust penceresi geçildi). */
  ready?: boolean;
  /** Son araç çağrısının insan-okur özeti, örn. "Düzenliyor: src/app.tsx". */
  current?: string;
  /** Oturumun gerçekte kullandığı model, hook'tan (Gemini/agy: "gemini-4-neon-high"); ilk mesajdan önce yok. */
  model?: string;
  steps: ActivityStep[];
  /**
   * Ajanın ara mesajları (ilk satırları, en yeni sonda) — "Şimdi testleri
   * çalıştırıyorum" gibi. Transcript'ten, sadece görüntü için (main/narration.js);
   * yeni bir mesaj yazılınca sıfırlanır.
   */
  notes: ActivityNote[];
  attention?: Attention;
  /** Turun bittiği an (ISO, `current` boşaldığında); ajan yeniden çalışınca düşer. Otomatik birleştirme bundan sayar. */
  idleSince?: string;
  updatedAt: string;
}

/** Arayüz görünümü (Ayarlar → Genel); <html data-theme>. SQLite'ta kalıcı. */
export type ThemeId = "night" | "graphite" | "cream";

/** Arayüz dili (Ayarlar → Genel); SQLite'ta `language`. Varsayılan İngilizce. */
export type LanguageId = "en" | "tr";

/** Yan panele yerleşebilen paneller: Takip ve ajan sohbeti. */
export type DockPanelId = "track" | "chat";

export type DockSide = "left" | "right";

/**
 * Yan panellerin yerleşimi (2026-11-09): panel sol/sağ sütuna ve üst/alt sıraya
 * sürüklenir, sütun genişliği ve dilim oranı serbest. Kalıcı (settings:
 * "dockLayout"); büyütülmüş panel oturum içi kalır.
 */
export interface DockLayout {
  /** Üstten alta panel sırası; her panel tam olarak bir sütunda. */
  columns: Record<DockSide, DockPanelId[]>;
  /** Sütun genişliği (px). */
  widths: Record<DockSide, number>;
  /** İki panel açıkken üsttekinin payı (0-1). */
  split: Record<DockSide, number>;
  /** Sadece başlığına küçültülmüş paneller. */
  collapsed: Record<DockPanelId, boolean>;
}

/** Panel başlığındaki pencere düğmeleri ve sürükleme tutamağı için. */
export interface DockControls {
  collapsed: boolean;
  maximized: boolean;
  onToggleCollapse: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onDragStart: (e: React.MouseEvent) => void;
}

/**
 * Code alanının üstündeki sekme şeridinde seçili sekme (2026-11-02): "Tümü"
 * terminal ızgarası, ajan sekmesi o ajanın terminali tam alan, "Önizleme"
 * ana projenin canlı önizlemesi. "chat" (2026-11-07): yan paneldeki ajan
 * sohbetinin tam alan sekmesi. "track" (2026-12-04): Takip sayfası (liste +
 * seçili ajanın ayrıntısı). Kalıcı değil (Kısıt #8), React state'i.
 */
export type WorkView =
  | { kind: "all" }
  | { kind: "agent"; agentId: string }
  | { kind: "preview" }
  | { kind: "doc"; doc: DocRef }
  | { kind: "chat"; agentId: string }
  | { kind: "track" };

/**
 * Bölünmüş çalışma alanının iki yanı (2026-12-04, kullanıcı isteği: "bir şey
 * tam ekranken diğerlerine erişim zorlaşıyor"). "main" solda, terminal
 * ızgarası hep burada; "side" sağda — Takip, sohbet, belge ya da önizleme.
 */
export type WorkPane = "main" | "side";

export interface NewAgentForm {
  name: string;
  cli: CliEngine;
  /** "" = CLI varsayılanı. */
  model: string;
  effort: AgentEffort | "";
  permissionMode: AgentPermissionMode | "";
}

// --- Workspace -----------------------------------------------------------
// Agent'ların çalışacağı ana git deposu. Worktree'ler buradan türer — Kısıt #4 gereği agent'lar asla bu klasörün kendisinde
// çalışmaz, her biri kendi worktree'sinde.

export interface WorkspaceInfo {
  path: string;
  name: string;
  isGitRepo: boolean;
  branch?: string;
}

// --- Git worktree --------------------------------------------------------
// Kısıt #4: agent'lar asla ana workspace'in kendisinde çalışmaz, her agent
// kendi worktree'sinde (2026-10-26'ya kadar rol başınaydı). Branch adı
// `agent/<agentId>`.

export interface WorktreeInfo {
  agentId: string;
  path: string;
  branch: string;
}

export interface CliOption {
  key: CliEngine;
  name: string;
  vendor: string;
  hue: string;
  /** Adaptörü henüz yok: seçilemez, "Yakında" görünür. */
  soon?: boolean;
}

// --- Electron IPC sözleşmesi -------------------------------------------
// Main <-> renderer arasındaki tek kaynak. Yeni komutlar önce burada
// tanımlanır, sonra main.js'te handle edilir; preload.js değişmez (generic
// invoke/on zaten kanal-agnostik).

export type SessionId = string;

// "interactive": kullanıcı panodaki Başlat düğmesiyle açtı.
// "task": main process bir board task'ı için kendisi açtı (main/orchestrator.js)
// — task metni ilk mesaj olarak gider. İkisi de aynı interaktif CLI oturumu;
// fark sadece kimin başlattığı.
export type SessionMode = "interactive" | "task";

/**
 * Bir workspace'in main'den gelen ham sayıları (sessions/tasks tablolarından,
 * Kısıt #6). Sol raydaki ışık bunu doğrudan değil, ajan durumlarıyla
 * birleştirilmiş `WorkspaceLightInfo` üzerinden gösterir.
 */
export interface WorkspaceStatus {
  path: string;
  runningCount: number;
  reviewCount: number;
}

/**
 * Sol raydaki workspace ışığı (renderer'da türer, lib/useAgentWorkspace.ts):
 * yeşil = bir ajan çalışıyor · sarı = iş bitti, bekliyor (onay/inceleme ya da
 * boşta canlı oturum) · kırmızı = bir ajan hata verdi · gri = boşta.
 * Öncelik: error > working > waiting > idle. `count` o durumdaki ajan/iş sayısı.
 */
export type WorkspaceLightState = "error" | "working" | "waiting" | "idle";

export interface WorkspaceLightInfo {
  path: string;
  state: WorkspaceLightState;
  count: number;
}

export interface StartSessionArgs {
  agentId: string;
  mode: SessionMode;
  /**
   * Ajanın bir workspace'i varsa SessionManager gerçek CLI'ı ajanın
   * worktree'sinde spawn eder, yoksa generic shell'e düşer. Workspace burada
   * verilmez — main process ajanın kendi workspacePath'ini kullanır.
   */
  taskId?: string;
  /**
   * Verilirse interaktif oturumun ilk mesajı olur — ajan hemen başlar,
   * terminal canlı kalır. main/orchestrator.js task.title (+ varsa
   * task.feedback) üzerinden kurar.
   */
  prompt?: string;
}

export interface SessionStartedResult {
  sessionId: SessionId;
}

export interface SessionDataEvent {
  sessionId: SessionId;
  chunk: string;
}

export interface SessionExitEvent {
  sessionId: SessionId;
  exitCode: number | null;
  signal: string | null;
}

export interface SessionStartedEvent {
  sessionId: SessionId;
  agentId: string;
  mode: SessionMode;
  taskId?: string;
}

export interface CreateAgentInput {
  /** Zorunlu, aynı workspace'te benzersiz — main process reddederse hata fırlatır. */
  name: string;
  cli: CliEngine;
  workspacePath: string;
  model?: string;
  effort?: AgentEffort;
  permissionMode?: AgentPermissionMode;
}

/** applied: hemen yazıldı · pending: ajan meşgul, boşalınca · no-session: canlı geçişli açık oturum yok · next-session: motor bu seçimi açık oturuma yazamıyor (Gemini'de "Varsayılan"). */
export type LiveModelApplyResult = "applied" | "pending" | "no-session" | "next-session";

/** Sağ tık → Ayarlar. CLI/workspace sonradan değişmez. */
export interface UpdateAgentInput {
  name: string;
  model?: string;
  effort?: AgentEffort;
  permissionMode?: AgentPermissionMode;
}

export interface CreateTaskInput {
  title: string;
  agentId: string;
  column?: TaskColumn;
  /** ⌘K "Önce plan". */
  planFirst?: boolean;
  /** ⌘K "Bitince denetle". */
  aiReview?: boolean;
}

export interface ActivityChangedEvent {
  activities: AgentActivity[];
}

// --- Bildirimler ---------------------------------------------------------
// main/notifications.js — tek kanal, SQLite'ta kalıcı, tüm projeler için
// global. Sadece üst bardaki zilde gösterilir (macOS bildirimi yok).

/**
 * İlk beşi ajanın "Dikkat" durumundan (AttentionKind) gelir ve
 * durum kalkınca kendiliğinden okundu sayılır; diğerleri görev kapanışı ve
 * otomatik birleştirme sonucu.
 */
export type NotificationKind =
  | "permission"
  | "question"
  | "plan"
  | "waiting"
  | "api_error"
  | "task_review"
  | "auto_merged"
  | "auto_merge_failed"
  | "check_failed"
  | "merge_conflict"
  | "ai_review_issues"
  | "ai_review_failed";

/** critical: kullanıcının bir şey yapması gerekiyor. info: haber. */
export type NotificationSeverity = "critical" | "info";

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  title: string;
  body?: string;
  agentId?: string;
  taskId?: string;
  /** Ajanın projesi — zil global, tıklanınca bu projeye geçilir. */
  workspacePath?: string;
  read: boolean;
  createdAt: string;
}

// --- Review / diff -------------------------------------------------------
// task_id → en son session (main/sessions.js) → worktree_path üzerinden
// `git diff <base>...HEAD` canlı hesaplanır, SQLite'a cache'lenmez — Kısıt #6
// gereği her zaman gerçek çalışma ağacını yansıtır.

export type FileChangeStatus = "added" | "modified" | "deleted" | "renamed";

/** Ajanın ana koda henüz girmemiş değişikliklerinin özeti (Takip paneli). */
export interface AgentChanges {
  files: number;
  additions: number;
  deletions: number;
  /** Şimdi onaylansa ana dalla çakışacak dosyalar (git merge-tree ön kontrolü, hiçbir şeye dokunmaz). */
  conflicts: string[];
  /** Bu çakışma (aynı ana dal ucu + aynı dosyalar) ajana zaten gönderildi. */
  conflictSent: boolean;
  /**
   * Gönderildiyse ne zaman (ISO). Kart ajanın canlı durumunun `updatedAt`'iyle
   * karşılaştırır: ajan bundan sonra çalışıp durduysa ve çakışma kaldıysa
   * çözemedi demektir.
   */
  conflictSentAt?: string;
}

export interface FileDiff {
  path: string;
  /** Sadece status "renamed" iken dolu — eski yol. */
  oldPath?: string;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  /** Unified diff patch metni. Binary dosyalarda boş string kalır. */
  patch: string;
}

// --- AI kod denetimi -----------------------------------------------------
// main/aireview.js: ajanın değişikliği başka bir ajanın profiliyle (aynı ya da
// farklı motor) ya da doğrudan bir motorla, ajanın worktree'sinde salt-okunur,
// tek seferlik bir CLI çağrısıyla denetlenir. Sonuç main belleğinde (check.js
// gibi), SQLite'a yazılmaz.

/** Ayarlar → Birleştirme: "manual" elle (varsayılan), "auto" ajan bitirince ve birleştirmeden önce. */
export type AiReviewMode = "manual" | "auto";

/** Kim denetler: otomatik seçim, projedeki bir ajanın profili ya da doğrudan motor (taze oturum). */
export type AiReviewerTarget =
  | { kind: "auto" }
  | { kind: "agent"; agentId: string }
  | { kind: "engine"; cli: CliEngine; model?: string; effort?: AgentEffort };

export type AiReviewSeverity = "critical" | "warning" | "nit";
/** Bulgulardan türetilir: kritik varsa request_changes, yalnız uyarı/not varsa comment, yoksa approve. */
export type AiReviewVerdict = "approve" | "comment" | "request_changes";
export type AiReviewStatus = "running" | "done" | "error" | "cancelled";

export interface AiReviewFinding {
  id: string;
  severity: AiReviewSeverity;
  /** Depo köküne göreli yol (FileDiff.path ile eşleşir). */
  file: string;
  /** Yeni dosyadaki satır (varsa). */
  line?: number;
  title: string;
  detail: string;
  suggestion?: string;
}

/** İnceleyicinin bir adımı (canlı denetim izi); arayüzde tx() ile çevrilir. */
export type AiReviewTraceKind = "read" | "search" | "list" | "thinking" | "other";

export interface AiReviewTraceItem {
  kind: AiReviewTraceKind;
  /** Worktree'ye göre göreli dosya yolu, arama deseni ya da kısa hedef (komut adı). */
  target?: string;
  /** Olayın alındığı ISO zaman damgası. */
  at: string;
}

export interface AgentAiReview {
  agentId: string;
  workspacePath: string;
  status: AiReviewStatus;
  /** Projedeki ajanın adı ya da motorun adı ("Backend", "Codex"); model ayrıca `reviewerModel`. */
  reviewerLabel: string;
  reviewerCli: CliEngine;
  /** Bir ajanın profiliyle denetlendiyse o ajan (oturumuna ve worktree'sine dokunulmaz). */
  reviewerAgentId?: string;
  reviewerModel?: string;
  reviewerEffort?: AgentEffort;
  /** Yazan ajandan farklı motor ("Çapraz motor"); aynıysa "İkinci göz". */
  crossEngine: boolean;
  /** Ajan bitirince/birleştirmeden önce kendiliğinden başlatıldı (Otomatik mod, "Bitince denetle"). */
  auto?: boolean;
  /** Denetlenen diff'in özeti (SHA-256); worktree'deki diff değişince `stale`. */
  diffHash: string;
  /** Denetimden sonra ajanın değişikliği değişti — sonuç artık bu kodu anlatmıyor. */
  stale?: boolean;
  verdict?: AiReviewVerdict;
  summary?: string;
  findings: AiReviewFinding[];
  error?: string;
  /** Kendiliğinden ajana düzeltmeye gönderilen tur (en fazla 1). */
  autoFixRound: number;
  /** Bulgular yazan ajana gönderildi. */
  sentAt?: string;
  /** Denetime verilen değişen dosyalar (FileDiff.path). */
  diffFiles?: string[];
  /** İnceleyicinin şu anki adımı (yalnız status === "running" iken). "thinking" yalnız burada, izde değil. */
  currentTrace?: AiReviewTraceItem;
  /** Kronolojik inceleme izi (son 60 adım, art arda aynı adım bir kez). */
  trace?: AiReviewTraceItem[];
  /** İnceleyicinin gerçekten okuduğu worktree içi dosyalar (benzersiz, göreli). */
  inspectedFiles?: string[];
  startedAt: string;
  finishedAt?: string;
}

/** DiffExplorer'da atlanacak dosya ve satır (AI denetim bulgusu tıklanınca). */
export interface DiffLineTarget {
  /** FileDiff.path ile birebir aynı, depo köküne göreli yol. */
  file: string;
  /** Yeni dosyadaki satır numarası; yoksa yalnız dosya seçilir. */
  line?: number;
  /** Aynı satıra tekrar tıklanınca yeniden kaydırmak için artan sayaç. */
  seq: number;
}

/** Dosya listesinde gösterilen AI denetim bulgu sayıları (şiddete göre). */
export type DiffFindingCounts = Record<AiReviewSeverity, number>;

/** Önizleme dev sunucusunun durumu (main/preview.js). */
export type PreviewStatus = "idle" | "starting" | "running" | "exited";

export interface PreviewCommandInfo {
  /** Çalıştırılacak komut: kullanıcının düzelttiği, yoksa otomatik bulunan. İkisi de yoksa undefined. */
  command?: string;
  /** package.json'daki dev/start script'inden bulunan. */
  detectedCommand?: string;
  customCommand?: string;
}

export interface PreviewState extends PreviewCommandInfo {
  /** Sunucunun ait olduğu proje; hiç başlatılmadıysa null. */
  workspacePath: string | null;
  status: PreviewStatus;
  /** Komut çıktısından yakalanan adres — bulunana kadar undefined. */
  url?: string;
  exitCode?: number | null;
  /** Komut çıktısının son satırları (renksiz). */
  log: string[];
}

// --- Belge sekmesi (2026-11-06) ------------------------------------------
// Ajanların ürettiği rapor/plan (md), PDF ve resimleri uygulama içinde salt
// okunur göstermek için (main/docs.js).

export type DocKind = "markdown" | "pdf" | "image";

/**
 * Açılacak belge. `agentId` varsa dosya o ajanın kopyasından (henüz
 * onaylanmamış iş) okunur, yoksa proje klasöründen.
 */
export interface DocRef {
  /** Kökten göreli yol (`docs/rapor.md`). */
  path: string;
  workspacePath: string;
  agentId?: string;
}

export interface DocFile {
  path: string;
  kind: DocKind;
  mime: string;
  /** Bayt. */
  size: number;
  /** Sadece markdown. */
  text?: string;
  /** Sadece PDF ve resim — renderer Blob URL'ye çevirir. */
  bytes?: Uint8Array;
}

// --- Onaydan önce kontrol (main/check.js) --------------------------------
// İş ana koda birleşince projenin kontrol komutu ana workspace'te çalışır;
// kırılırsa birleştirme `reset --keep` ile geri alınır.

/** running: kontrol sürüyor. failed: kırıldı, birleştirme geri alındı. undo_failed: kırıldı ama geri alınamadı, iş ana kodda. */
export type AgentCheckStatus = "running" | "failed" | "undo_failed";

/** Ajanın son birleştirmesinin kontrolü — geçince silinir, SQLite'a yazılmaz. */
export interface AgentCheck {
  agentId: string;
  workspacePath: string;
  command: string;
  status: AgentCheckStatus;
  /** Komut çıktısı (renksiz, en fazla son 64 KB); çalışırken boş. */
  output: string;
  exitCode?: number | null;
  /** 5 dakikayı aştı, durduruldu (kullanıcı kararı). */
  timedOut?: boolean;
  /** Sadece undo_failed'da — git'in hatası. */
  undoError?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface CheckCommandInfo {
  /** Çalıştırılacak komut: kullanıcının düzelttiği, yoksa otomatik bulunan. İkisi de yoksa undefined (kontrol atlanır). */
  command?: string;
  /** package.json'dan bulunan (typecheck/tsc + test, yoksa lint). */
  detectedCommand?: string;
  customCommand?: string;
}

/** Onaydan sonra: mergeCommit null ise ana koda bir şey girmedi (boştu ya da kontrol kırılıp geri alındı). */
/** worktreeSynced false: ajanın commit edilmemiş işi engelledi, geri alınan kod ajanın kopyasında duruyor. */
export interface RevertAgentMergeResult {
  revertCommit: string;
  worktreeSynced: boolean;
}

/**
 * Takip kartındaki "Geri al"ın commit'i: ajanın son birleştirmesi (kalıcı
 * değil, Kısıt #8). auto: geri sayım birleştirdi; değilse elle Onayla.
 */
export interface AgentLastMerge {
  commit: string;
  auto: boolean;
}

export interface ApproveAgentResult {
  mergeCommit: string | null;
  checkFailed: boolean;
  /** Ana dalla çakıştı, ana koda dokunulmadı; sent: çözmesi için ajana gönderildi (açık oturum yoksa false). */
  conflict?: { files: string[]; sent: boolean };
}

/** CLI'ın bildirdiği bir model (main/engines listModels). efforts: Codex'te modelin desteklediği efor seviyeleri. */
export interface EngineModel {
  value: string;
  label: string;
  efforts: string[];
}

/**
 * Eforu modelin kimliğinde olan CLI'da (Gemini = agy: gemini-4-neon-high…)
 * aynı modelin efor sürümleri tek satırda (lib/agentOptions groupEffortVariants).
 */
export interface EngineModelFamily {
  /** Efor eki olmadan ad ("Gemini 4 Neon"). */
  label: string;
  /** Efor bilinmezken seçilecek kimlik: CLI listesinde ilk gelen sürüm, tek sürümlü modelde kendisi. */
  value: string;
  /** Efor → CLI'daki tam model kimliği, düşükten yükseğe. Boş: model tek sürüm. */
  variants: { effort: AgentEffort; value: string }[];
}

/**
 * Claude model seçeneği (lib/agentOptions MODEL_OPTIONS). latest: takma ad
 * (opus…), CLI en yeni sürüme yönlendirir. previous: önceki nesil. custom:
 * kullanıcının elle eklediği model adı (settings `claudeCustomModels`).
 */
export interface ClaudeModelOption {
  value: string;
  label: string;
  hint?: string;
  latest?: boolean;
  previous?: boolean;
  custom?: boolean;
}

/** Bir abonelik limit penceresi (5 saatlik ya da haftalık). */
export interface UsageLimitWindow {
  /** 0–100. */
  usedPercent: number;
  /** Pencerenin sıfırlanacağı an (epoch ms). */
  resetsAt: number;
  /** Pencerenin uzunluğu (dakika) — sadece `windows` içindekilerde. */
  minutes?: number;
}

/**
 * Bir hesabın abonelik limitleri (main/limits.js). Claude: statusline'ın
 * `rate_limits` alanından (5 saatlik + haftalık). Codex: rollout'taki
 * token_count olayından, pencere süresi plana göre değiştiği için `windows`.
 * Codex açılışta app-server'dan da okunur (main/accounts.js). API anahtarıyla
 * çalışanda hiç gelmez. Gemini (Antigravity CLI, 2026-12-02): `agy -p "/usage"`
 * ile 5 saatlik + haftalık; eski Gemini CLI'dan kalan "limit doldu" (exhausted).
 */
export interface GeminiQuotaHit {
  /** Limite çarpılan an (epoch ms). */
  at: number;
  /** Google'ın mesajında süre yazıyorsa açılma anı (epoch ms); yoksa arayüz 24 saat sonra gizler. */
  resetsAt?: number;
  /** Limiti dolan model (biliniyorsa). */
  model?: string;
  /** Gemini yedek modele geçtiyse onun adı. */
  fallbackModel?: string;
}

/** Antigravity'de ortak kotayı paylaşan model grubu (main/limits.js applyGeminiUsage). */
export interface UsageLimitGroup {
  /** CLI'ın verdiği grup adı ("Claude and GPT models"). */
  name: string;
  fiveHour?: UsageLimitWindow;
  sevenDay?: UsageLimitWindow;
}

export interface AccountLimits {
  provider: CliEngine;
  fiveHour?: UsageLimitWindow;
  sevenDay?: UsageLimitWindow;
  windows?: UsageLimitWindow[];
  /** Codex'in bildirdiği plan ("free", "plus"…). */
  plan?: string;
  /**
   * Gemini: limite çarpıldı (sohbet dosyasındaki hata/yedek model kaydından;
   * yüzde yok). resetsAt geçince ya da aynı modelden cevap gelince kalkar.
   */
  exhausted?: GeminiQuotaHit;
  /**
   * Gemini (Antigravity CLI `/usage`): Gemini modelleri dışındaki kota grupları
   * (ör. "Claude and GPT models"); ana grup fiveHour/sevenDay'de.
   */
  groups?: UsageLimitGroup[];
  /** Son verinin geldiği an (epoch ms) — veri sadece ajanlar çalıştıkça tazelenir. */
  updatedAt: number;
}

/**
 * Bir CLI'ın bu bilgisayardaki hesap durumu (main/accounts.js). Her seferinde
 * CLI'ın kendisinden okunur, ürün saklamaz; token içeriği hiç okunmaz.
 */
export interface EngineAccount {
  cli: CliEngine;
  installed: boolean;
  version?: string;
  loggedIn: boolean;
  /** "Claude hesabı", "ChatGPT hesabı", "Google hesabı", "API anahtarı"… */
  method?: string;
  email?: string;
  /** CLI'ın bildirdiği plan ("pro", "free"…). */
  plan?: string;
  /** Durumu belirsizleştiren not (okunamadı, ücretsiz hesap uyarısı…). */
  note?: string;
}

export interface AccountsResult {
  /** Okumanın yapıldığı an (epoch ms). */
  checkedAt: number;
  accounts: EngineAccount[];
}

export interface IpcCommands {
  "session:start": (args: StartSessionArgs) => SessionStartedResult;
  "session:input": (sessionId: SessionId, data: string) => void;
  "session:resize": (sessionId: SessionId, cols: number, rows: number) => void;
  "session:kill": (sessionId: SessionId) => void;
  /** package.json sürümü (Electron app.getVersion). */
  "app:version": () => string;
  "settings:list": () => Record<string, string>;
  "settings:set": (key: string, value: string) => void;
  /** Açık workspace listesi (settings'teki workspacePaths) — kayıp klasörler düşer. */
  "workspace:list": () => WorkspaceInfo[];
  /** Klasör seçtirir ve listeye ekler; aktif workspace yapar. İptal edilirse null. */
  "workspace:add": () => WorkspaceInfo | null;
  /** Listeden çıkarır (worktree'lere/diske dokunmaz). Güncel listeyi döner. */
  "workspace:remove": (path: string) => WorkspaceInfo[];
  /** Aktif workspace'i değiştirir — yeni oturumlar burada açılır. */
  "workspace:setActive": (path: string) => void;
  /** Her workspace için canlı durum (ışık) — sessions/tasks'tan türer. */
  "workspace:statuses": () => WorkspaceStatus[];
  "workspace:select": () => WorkspaceInfo | null;
  /** Bu bilgisayarda git çalışıyor mu — yoksa ajan başlatılamaz (main/workspace.js). */
  "git:installed": () => boolean;
  "workspace:initGit": (path: string) => WorkspaceInfo;
  /** Açılışta son seçilen workspace'i geri yükler — klasör artık yoksa null (uydurma veri yok). */
  "workspace:reopen": (path: string) => WorkspaceInfo | null;
  "worktree:list": (repoPath: string) => WorktreeInfo[];
  "worktree:create": (repoPath: string, agentId: string) => WorktreeInfo;
  "worktree:remove": (repoPath: string, agentId: string) => void;
  "agents:list": () => Agent[];
  "agents:create": (input: CreateAgentInput) => Agent;
  /** Yeni model/efor bir sonraki oturumda geçerli olur. */
  "agents:update": (agentId: string, input: UpdateAgentInput) => Agent;
  /**
   * Kayıtlı model/eforu açık oturuma `/model`, `/effort` ile uygular (CLI bunu
   * genel varsayılan olarak da kaydeder — kabul edildi). Ajan meşgulse
   * bekletilir, boşalınca uygulanır.
   */
  "agents:applyModelLive": (agentId: string) => LiveModelApplyResult;
  /** Ajanın kendi task'larını da (FK) siler, worktree/branch'e dokunmaz (içinde onaylanmamış iş olabilir). */
  "agents:delete": (agentId: string) => void;
  "tasks:list": () => Task[];
  "tasks:create": (input: CreateTaskInput) => Task;
  "tasks:move": (taskId: string, column: TaskColumn) => Task;
  "tasks:assign": (taskId: string, agentId: string) => Task;
  "tasks:feedback": (taskId: string, feedback: string) => Task;
  /**
   * Task'ı agent'a elle yeniden koşturur. "working"e taşımak zaten otomatik
   * tetikliyor — bu, ön koşulu sonradan sağlanan ya da oturumu ölmüş
   * task'lar için. Ön koşul yoksa sessizce hiçbir şey yapmaz.
   */
  "tasks:run": (taskId: string) => void;
  "tasks:delete": (taskId: string) => void;
  "review:diff": (taskId: string) => FileDiff[];
  /** Ana workspace'e `git merge` eder (worktree kalır), task "done"a taşır. Merge çakışırsa hata fırlatır. */
  "review:approve": (taskId: string) => Task;
  /** Worktree + branch'i tamamen siler, task "queued"a döner. */
  "review:reject": (taskId: string) => Task;
  /** Birleştirmeyi ana repoda git revert ile geri çevirir; görev sıraya döner. */
  "review:revert": (taskId: string) => Task;
  /** Takip paneli — ajanın worktree'sindeki tüm değişiklik (görevden bağımsız). */
  "review:agentDiff": (agentId: string) => FileDiff[];
  /** Ajan başına değişiklik özeti; panelin "Değişiklikler" satırı. */
  "review:agentChanges": (agentIds: string[]) => Record<string, AgentChanges>;
  /**
   * Ajanın işini ana koda birleştirir; incelemedeki görevleri "done" olur.
   * Çakışmada hata fırlatır, ana koda dokunulmaz. "Onaydan önce kontrol"
   * açıksa kontrol bitene kadar döner; kırılırsa checkFailed (bkz. AgentCheck).
   * skipCheck: "Yine de onayla". auto: Takip'in geri sayımı birleştirdi —
   * birleşirse zile "otomatik birleştirildi" bildirimi düşer.
   */
  "review:approveAgent": (agentId: string, options?: { skipCheck?: boolean; auto?: boolean }) => ApproveAgentResult;
  /**
   * Ajanın otomatik birleştirmesini ana repoda git revert ile geri çevirir
   * (görev yok, oturum ve worktree kalır); ana dalın yeni ucu ajanın dalına
   * alınır. Çakışırsa hata fırlatır, ana koda dokunulmaz.
   */
  "review:revertAgentMerge": (agentId: string, mergeCommit: string) => RevertAgentMergeResult;
  /** Ajanın worktree'sini ayrıldığı noktaya geri sarar (worktree ve oturum kalır). */
  "review:discardAgent": (agentId: string) => void;
  /** Tüm ajanların canlı durumu (main/activity.js). */
  "activity:list": () => AgentActivity[];
  /** Ajanın son oturumunun sohbeti (eski → yeni, tam metin); oturum yoksa boş. */
  "chat:messages": (agentId: string) => ChatMessage[];
  /** Bağlı hesapların son bilinen abonelik limitleri. */
  "limits:list": () => AccountLimits[];
  /** Claude/Codex/Gemini hesap durumu. refresh: yeniden oku (yoksa açılıştaki sonuç). */
  "accounts:list": (refresh?: boolean) => AccountsResult;
  /** Codex/Gemini'nin kendi model listesi (Claude için boş — liste arayüzde sabit). */
  "engines:models": (cli: CliEngine) => EngineModel[];
  /** Board'dan onay/ret, soru cevabı ya da plan onayı. İstek artık geçerli değilse false. */
  "approval:respond": (sessionId: string, toolUseId: string | undefined, response: ApprovalResponse) => boolean;
  /** Tüm projelerin bildirimleri, en yeni önce (en fazla 200). */
  "notifications:list": () => AppNotification[];
  "notifications:markRead": (id: string) => void;
  "notifications:markAllRead": () => void;
  /** Ajan başına son kontrol (sadece sürenler ve kırılanlar). */
  "check:list": () => Record<string, AgentCheck>;
  "check:commandInfo": (workspacePath: string) => CheckCommandInfo;
  /** Komutu düzeltir; boş string otomatik bulunana döner. */
  "check:setCommand": (workspacePath: string, command: string) => void;
  /** Kırılan kontrolün çıktısını ajanın terminaline gönderir, kartı kapatır. Açık oturum yoksa hata fırlatır. */
  "check:sendToAgent": (agentId: string) => void;
  /** Kartı kapatır (birleştirmeye dokunmaz). */
  "check:dismiss": (agentId: string) => void;
  /** Ajan başına son AI denetimi (süren, biten, hatalı). */
  "aireview:list": () => Record<string, AgentAiReview>;
  /**
   * Denetimi başlatır, "running" kaydını hemen döner (sonuç aireview:changed ile).
   * Değişiklik yoksa ya da inceleyici motor bağlı değilse hata fırlatır. auto:
   * Otomatik moddan tetiklendi — bitince bildirim ve isteğe bağlı oto-düzeltme.
   */
  "aireview:run": (agentId: string, target?: AiReviewerTarget, options?: { auto?: boolean }) => AgentAiReview;
  "aireview:cancel": (agentId: string) => void;
  "aireview:dismiss": (agentId: string) => void;
  /** Seçili bulguları (yoksa kritik + uyarı) yazan ajanın terminaline gönderir. Açık oturum yoksa hata fırlatır. */
  "aireview:sendToAgent": (agentId: string, findingIds?: string[]) => void;
  /** Ana dalla çakışmayı çözmesi için ajanın terminaline talimat. Açık oturum yoksa ya da çakışma kalmadıysa hata fırlatır. */
  "review:sendConflictToAgent": (agentId: string) => void;
  /** Canlı önizleme — aynı anda tek dev sunucusu (başka projede başlatılırsa eskisi durur). */
  "preview:state": () => PreviewState;
  "preview:commandInfo": (workspacePath: string) => PreviewCommandInfo;
  "preview:start": (workspacePath: string) => PreviewState;
  "preview:stop": () => void;
  /** Komutu düzeltir; boş string otomatik bulunana döner. Çalışan sunucuyu yeniden başlatmaz. */
  "preview:setCommand": (workspacePath: string, command: string) => void;
  /** Projedeki görüntülenebilir belgeler (md, pdf, resim), kökten göreli yollar. */
  "docs:list": (workspacePath: string) => string[];
  /** Kök dışına çıkan yol, bilinmeyen proje ya da desteklenmeyen tür hata fırlatır. */
  "docs:read": (ref: DocRef) => DocFile;
}

export interface IpcEvents {
  "session:data": SessionDataEvent;
  "session:exit": SessionExitEvent;
  /**
   * Oturumu renderer başlatmadı — main process otomatik açtı (task "working"e
   * taşınınca, main/orchestrator.js). Renderer bunu agentSessions'a yazmazsa
   * terminal paneli canlı PTY'ye hiç bağlanmaz.
   */
  "session:started": SessionStartedEvent;
  /** Hook/OTel dinleyicisi task'ı arka planda güncelledi — renderer tasks:list'i tazelemeli. */
  "tasks:changed": undefined;
  /** Bir ajanın canlı durumu değişti (hook olayı) — tam liste gelir. */
  "activity:changed": ActivityChangedEvent;
  /** Ajanların status alanı değişti (activity'den türetilip SQLite'a yazıldı). */
  "agents:changed": undefined;
  /** Bildirim eklendi/güncellendi/okundu — renderer notifications:list'i tazeler. */
  "notifications:changed": undefined;
  /** Önizleme sunucusunun durumu/çıktısı değişti. */
  "preview:changed": PreviewState;
  /** Bir ajanın kontrolü başladı/bitti — tam liste gelir. */
  "check:changed": Record<string, AgentCheck>;
  /** AI denetimi başladı/bitti/bayatladı — tam liste gelir. */
  "aireview:changed": Record<string, AgentAiReview>;
  /** İleri sarma: bu ajanların kopyası ana dalla eşitlendi — değişiklik/çakışma satırı tazelenmeli. */
  "review:synced": { agentIds: string[] };
  /** Abonelik limitleri değişti — tam liste gelir. */
  "limits:changed": AccountLimits[];
  /** Hesap durumu yeniden okundu. */
  "accounts:changed": AccountsResult;
  /** Pencere tam ekrana girdi/çıktı (macOS: trafik ışıkları gizlenir, TopBar payı kalkar). */
  "window:fullscreen": boolean;
}

export interface ElectronApi {
  invoke<K extends keyof IpcCommands>(
    channel: K,
    ...args: IpcCommands[K] extends (...a: infer A) => unknown ? A : never[]
  ): Promise<IpcCommands[K] extends (...a: never[]) => infer R ? R : never>;
  on<K extends keyof IpcEvents>(channel: K, listener: (payload: IpcEvents[K]) => void): () => void;
}

declare global {
  interface Window {
    api: ElectronApi;
  }
}
