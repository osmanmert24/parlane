"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Circle, FileDiff, GitMerge, Loader2, MessageSquare, PanelRight, ShieldCheck, TerminalSquare, X } from "lucide-react";
import type { ActivityNote, ActivityStep, Agent, AgentActivity, AgentAiReview, AgentChanges, AgentCheck, AgentLastMerge, AiReviewerTarget, ApprovalResponse, Attention, DiffLineTarget, DockControls, EngineAccount, RevertAgentMergeResult, Task, TaskReport, WorkPane, WorkView } from "@/types";
import { visualStateOf, workSettled } from "@/lib/status";
import { EFFORT_OPTIONS, agentEffort, cliLabel, engineFeatures, familyOf, groupEffortVariants, modelLabel, sidebarModelLabel } from "@/lib/agentOptions";
import { useEngineModels } from "@/lib/useEngineModels";
import { effortLevel } from "@/components/modals/AgentFormFields";
import { DiffExplorer } from "@/components/diff/DiffExplorer";
import { AiReviewCard } from "@/components/diff/AiReviewCard";
import { ReviewerPicker } from "@/components/diff/ReviewerPicker";
import { useAgentDiff } from "@/lib/useAgentDiff";
import { findingCountsOf, reviewerModelText, targetOfReview, traceText } from "@/lib/aiReview";
import { useFlip } from "@/lib/motion";
import { tx } from "@/lib/i18n";
import { AgentGlyph } from "./AgentGlyph";
import { DockHeader, WindowButton } from "./DockColumn";
import { ATTENTION_STYLE, AttentionPanel, ConfirmButton, btnGhost, btnPrimary, stop } from "./AttentionPanel";

/** Takip sayfası (sekmede ya da bölmenin bir yanında); yoksa panel yan sütunda. */
export interface TrackPageControls {
  pane: WorkPane;
  /** Sayfada ayrıntısı açık ajan; yoksa ilk karar bekleyen. */
  selectedId: string | null;
  onSelect: (agentId: string) => void;
  /** Sayfayı kapatır, Takip yan sütuna döner. */
  onDock: () => void;
  /** Takip'i tamamen kapatır. */
  onClose: () => void;
  /** Ajanın terminalini ya da sohbetini öbür yanda açar. */
  onOpenBeside: (view: WorkView) => void;
}

export interface TrackPanelProps {
  /** Yan sütundayken pencere düğmeleri. */
  dock?: DockControls;
  page?: TrackPageControls;
  /** Satırdaki ok: Takip sayfasında o ajanın ayrıntısı. */
  onOpenDetail: (agentId: string) => void;
  agents: Agent[];
  tasks: Task[];
  activityFor: (agentId: string) => AgentActivity | undefined;
  /** Ajanın ana koda girmemiş değişiklikleri; henüz ölçülmediyse undefined. */
  changes: Record<string, AgentChanges | undefined>;
  /** Sohbeti altta açık olan ajan. */
  chatAgentId: string | undefined;
  /** Kart tıklaması: ajanın terminaline odaklanır, sohbeti açar. */
  onFocusAgent: (agentId: string) => void;
  /** Karttaki hızlı düğmeler. */
  onToggleChat: (agentId: string) => void;
  onOpenTerminal: (agentId: string) => void;
  onRespond: (sessionId: string, toolUseId: string | undefined, response: ApprovalResponse) => void;
  /** Ajanın sorusuna serbest metin cevabı — terminaline yazılır. */
  onReply: (sessionId: string, text: string) => void;
  onOpenDiff: (agentId: string) => void;
  /** Değişen md/pdf/resim dosyasını ajanın kopyasından Belge sekmesinde açar (gömülü diff). */
  onOpenDoc: (agentId: string, path: string) => void;
  /** Pencere açmadan birleştirir; hata olursa çağıran diff penceresini açar. skipCheck: "Yine de onayla". */
  onApprove: (agentId: string, skipCheck?: boolean) => Promise<boolean>;
  /** Onaylandı, çakışmayı ajan çözüyor; bitince kendiliğinden birleşir. */
  queuedApprovals: Record<string, true>;
  onCancelQueuedApproval: (agentId: string) => void;
  /** Otomatik birleştirme geri sayımı: agentId → işin ana koda gireceği an (ms). */
  autoMergeDue: Record<string, number>;
  /** Geri sayımdaki "Bekle": bu tur birleştirilmez, Onayla elle kalır. */
  onHoldAutoMerge: (agentId: string) => void;
  /** Terminal işinin son birleştirmesi (otomatik ya da elle Onayla); kartta "Geri al". */
  lastMerge: Record<string, AgentLastMerge>;
  onRevertLastMerge: (agentId: string) => Promise<RevertAgentMergeResult>;
  onRevertTask: (taskId: string) => void;
  /** Onaydan önce kontrol (9.2): süren ya da kırılan kontrol, ajan başına. */
  checks: Record<string, AgentCheck>;
  /** Kırılan kontrolün çıktısı ajanın terminaline; açık oturum yoksa hata fırlatır. */
  onSendCheck: (agentId: string) => Promise<void>;
  onDismissCheck: (agentId: string) => void;
  /** Ana dalla çakışmayı çözmesi için ajana gönderir; açık oturum yoksa hata fırlatır. */
  onSendConflict: (agentId: string) => Promise<void>;
  /** AI kod denetimi (main/aireview.js): ajan başına son denetim. */
  aiReviews: Record<string, AgentAiReview>;
  /** Seçicideki "Denetle"nin inceleyicisi: son seçilen ya da Ayarlar'daki varsayılan. */
  reviewerTarget: AiReviewerTarget;
  /** Bu bilgisayardaki CLI hesapları (seçicide bağlı olmayan motor soluk). */
  accounts: EngineAccount[] | undefined;
  /** Ön koşul hatası (değişiklik yok, motor bağlı değil) fırlatır. */
  onRunAiReview: (agentId: string, target?: AiReviewerTarget) => Promise<void>;
  onCancelAiReview: (agentId: string) => void;
  onDismissAiReview: (agentId: string) => void;
  /** Seçili bulgular (yoksa kritik + uyarı) yazan ajanın terminaline; açık oturum yoksa hata fırlatır. */
  onSendAiReview: (agentId: string, findingIds?: string[]) => Promise<void>;
}

// Takip paneli (2026-10-28, kullanıcı kararı): kanban board'un yerine. Görev
// girmek gerekmiyor — terminalden ya da ⌘K'dan ne verilirse verilsin, her
// ajanın canlı durumu, kendi adım listesi (Claude Code'un TaskCreate/
// TaskUpdate'i, hook'lardan) ve ana koda girmemiş değişiklikleri burada.
// İnceleme/onay ajan başına: değişiklik ajanın worktree'sinde, görev olsun
// olmasın ancak buradan ana koda girer. Kısıt #1: hiçbir şey terminal
// çıktısından türetilmiyor.
//
// Kuyruk + satır düzeni (2026-12-04, kullanıcı: "kullanıcı hızlıca okuyup her
// şeyi yönetsin"; kart/satır gidip gelmesi, kırpılma ve görsel kalabalık
// şikâyeti): üstte senden karar bekleyenler (izin, soru, plan, kontrol,
// çakışma, Onayla), kararı satırın üstünde; altta diğer ajanlar tek satır. Her
// satırın boyu sabit, içerik boyuna göre mod değişmez. Ayrıntı kırpılmaz,
// büyütülmüş panelde (Takip sayfası) solda liste, sağda seçili ajan.
export function TrackPanel(props: TrackPanelProps) {
  const { agents, dock } = props;
  const listRef = useRef<HTMLDivElement>(null);
  // Onayla basıldı, birleştirme sürüyor — satır ve ayrıntı aynı düğmeyi gösterir.
  const [approving, setApproving] = useState<Record<string, true>>({});
  // Ayrıntıdaki gömülü diff kapatıldıysa başka ajana geçince de kapalı kalır (oturum boyunca).
  const [diffClosed, setDiffClosed] = useState(false);

  // Tur bitti (2026-12-05, kullanıcı: "iş bitince normal boşta ajandan farkı
  // anlaşılmıyor"): çalışırken `current` dolu, tur bitince boşalır. O geçişi
  // yakalayıp ajan satıra tıklanana (ya da yeniden çalışana) kadar "Bitti"
  // gösteriyoruz. Oturum kapandıysa ya da bir şey soruyorsa bitti sayılmaz.
  const [finished, setFinished] = useState<Record<string, true>>({});
  const [wasWorking, setWasWorking] = useState<Record<string, true>>({});
  const workingNow: Record<string, true> = {};
  for (const agent of agents) {
    const act = props.activityFor(agent.id);
    if (act?.live && act.current) workingNow[agent.id] = true;
  }
  if (Object.keys(workingNow).join() !== Object.keys(wasWorking).join()) {
    const next = { ...finished };
    for (const id of Object.keys(wasWorking)) {
      const act = props.activityFor(id);
      if (!workingNow[id] && act?.live && !act.attention) next[id] = true;
    }
    for (const id of Object.keys(workingNow)) delete next[id];
    setFinished(next);
    setWasWorking(workingNow);
  }
  const dismissFinished = (agentId: string) =>
    setFinished((s) => {
      if (!s[agentId]) return s;
      const next = { ...s };
      delete next[agentId];
      return next;
    });

  const views = agents.map((agent) => agentView(agent, props, !!finished[agent.id]));
  // Sıralama kararlı: aynı derecedekiler ajan sırasında kalır.
  const decisions = views.filter((v) => v.decision).sort((x, y) => x.decision!.rank - y.decision!.rank);
  const others = views.filter((v) => !v.decision).sort((x, y) => restRank(x) - restRank(y));
  useFlip(listRef, [...decisions, ...others].map((v) => v.agent.id).join(), { moved: "fade" });

  const urgentCount = decisions.filter((v) => v.decision!.rank === 0).length;
  const workingCount = others.filter((v) => v.current).length;
  const reviewCount = decisions.filter((v) => v.decision!.kind === "approve").length;
  const doneCount = others.filter((v) => v.tone === "done").length;

  const page = !!props.page;
  const selected = views.find((v) => v.agent.id === props.page?.selectedId) ?? decisions[0] ?? others[0];

  async function approve(agentId: string, skipCheck = false) {
    setApproving((s) => ({ ...s, [agentId]: true }));
    try {
      await props.onApprove(agentId, skipCheck);
    } finally {
      setApproving((s) => {
        const next = { ...s };
        delete next[agentId];
        return next;
      });
    }
  }

  // Dar sütunda satır tıklaması eskisi gibi ajanın terminaline odaklanır, ok
  // Takip sayfasında ayrıntıyı açar; sayfada tıklama ajanı seçer.
  const row = (v: AgentView) => ({
    view: v,
    page,
    selected: page ? v.agent.id === selected?.agent.id : props.chatAgentId === v.agent.id,
    approving: !!approving[v.agent.id],
    onApproveAgent: approve,
    onSelect: (agentId: string) => {
      dismissFinished(agentId);
      (props.page ? props.page.onSelect : props.onFocusAgent)(agentId);
    },
    onOpenDetail: props.onOpenDetail,
    p: props,
  });

  const list = (
    <div ref={listRef} className="flex flex-col gap-[18px] pt-[4px]">
      <section className="flex flex-col gap-[8px]">
        <SectionLabel label={tx("Seni bekliyor")} count={decisions.length} accent />
        {decisions.length > 0 ? (
          <div className="track-queue">
            {decisions.map((v) => (
              <DecisionRow key={`${v.agent.id}:${v.attention?.at ?? v.decision!.kind}`} {...row(v)} />
            ))}
          </div>
        ) : (
          <span className="px-[10px] text-[12px] text-fg-faint">{tx("Şu an senden beklenen bir şey yok")}</span>
        )}
      </section>
      {others.length > 0 && (
        <section className="flex flex-col gap-[4px]">
          {/* Başlık da kartlarla kayar: yerine sıçrarsa kayan kartlar üstünden geçiyordu. */}
          <SectionLabel label={decisions.length > 0 ? tx("Diğer ajanlar") : tx("Ajanlar")} count={others.length} flip="section:others" />
          {others.map((v) => (
            <AgentRow key={v.agent.id} {...row(v)} />
          ))}
        </section>
      )}
    </div>
  );

  const counters = (
    <span className="flex flex-none items-center gap-[8px] pl-[3px]">
      <Counter count={urgentCount} color="var(--color-accent)" title={tx("{n} ajan seni bekliyor", { n: urgentCount })} />
      <Counter count={workingCount} color="var(--color-ok-soft)" title={tx("{n} ajan çalışıyor", { n: workingCount })} />
      <Counter count={doneCount} color="var(--color-ok)" title={tx("{n} ajan işini bitirdi", { n: doneCount })} />
      <Counter count={reviewCount} color="var(--color-info)" title={tx("{n} onay bekleyen değişiklik", { n: reviewCount })} />
    </span>
  );

  return (
    <div className="panel-card flex min-h-0 min-w-0 flex-1 flex-col">
      {dock ? (
        <DockHeader dock={dock} title={tx("Takip")} extra={counters} />
      ) : (
        <div className="panel-head flex h-[36px] flex-none items-center gap-[7px] border-b border-edge pr-[6px] pl-[13px]">
          <span className="min-w-0 truncate text-[12.5px] font-semibold text-fg">{tx("Takip")}</span>
          {counters}
          <span className="flex-1" />
          {props.page && (
            <div className="flex flex-none items-center gap-[1px]">
              <WindowButton onClick={props.page.onDock} label={tx("Yan panele al")}>
                <PanelRight size={12} strokeWidth={1.9} />
              </WindowButton>
              <WindowButton onClick={props.page.onClose} label={tx("Takip'i kapat")}>
                <X size={12} strokeWidth={2.2} />
              </WindowButton>
            </div>
          )}
        </div>
      )}
      {dock?.collapsed ? null : agents.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-[16px] text-center text-[11.5px] leading-[1.5] text-fg-faint">
          {tx("Soldan bir ajan ekle; terminalinde ne yaparsa burada adım adım görünür.")}
        </div>
      ) : page && selected ? (
        <div className="track-page flex min-h-0 flex-1">
          <div className="track-list track-page-list flex-none overflow-y-auto border-r border-edge p-[10px]">{list}</div>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <AgentDetail
              key={selected.agent.id}
              view={selected}
              approving={!!approving[selected.agent.id]}
              onApproveAgent={approve}
              diffOpen={!diffClosed}
              onToggleDiff={() => setDiffClosed((c) => !c)}
              p={props}
            />
          </div>
        </div>
      ) : (
        <div className="track-list min-h-0 flex-1 overflow-y-auto p-[8px]">{list}</div>
      )}
    </div>
  );
}

function Counter({ count, color, title }: { count: number; color: string; title: string }) {
  if (count === 0) return null;
  return (
    <span className="flex items-center gap-[4px] font-mono text-[10.5px] text-fg-muted" title={title}>
      <span className="h-[6px] w-[6px] rounded-full" style={{ background: color }} />
      {count}
    </span>
  );
}

function SectionLabel({ label, count, accent, flip }: { label: string; count: number; accent?: boolean; flip?: string }) {
  return (
    <span data-flip={flip} className="flex items-baseline gap-[6px] px-[10px] text-[11.5px] font-medium text-fg-muted">
      {label}
      {count > 0 && <span className={`tabular-nums ${accent ? "text-fg-soft" : "text-fg-faint"}`}>{count}</span>}
    </span>
  );
}

// Satırın tek bakışta okunan durumu (2026-12-04 sadeleştirme, kullanıcı:
// "renkler, hover efektleri amatör"): renk yalnız durum noktasında, yazı
// hep nötr. İkon, rozet ve renkli yazı yok.
type CardTone = "attention" | "danger" | "working" | "done" | "review" | "idle" | "off";

// Senden beklenen karar; rank 0 acil (ajan duruyor), 1 onay. ai_review: güncel
// AI denetimi kritik sorun buldu (kırılan kontrolle aynı öncelik).
type Decision = { kind: "attention" | "check" | "conflict" | "ai_review" | "approve"; rank: 0 | 1 };

// Bir ajanın Takip'te gösterilen her şeyi — satır ve ayrıntı aynı hesaptan okur.
interface AgentView {
  agent: Agent;
  act: AgentActivity | undefined;
  live: boolean;
  attention: Attention | undefined;
  current: string | undefined;
  steps: ActivityStep[];
  notes: ActivityNote[];
  change: AgentChanges | undefined;
  hasChanges: boolean;
  check: AgentCheck | undefined;
  checking: boolean;
  conflict: ConflictState | null;
  mergeQueued: boolean;
  settled: boolean;
  autoAt: number | undefined;
  autoMerging: boolean;
  working: Task | undefined;
  queued: number;
  report: TaskReport | undefined;
  autoMerged: Task | undefined;
  agentMerge: AgentLastMerge | undefined;
  /** Son AI denetimi (bayat olabilir) ve ajanın şimdiki değişikliğine ait olanı. */
  aiReview: AgentAiReview | undefined;
  reviewCurrent: AgentAiReview | undefined;
  tone: CardTone;
  statusLabel: string;
  /** Tek satırda "ne yapıyor": şu anki adım, araç, iş başlığı, rapor ya da son mesaj. */
  doing: string | undefined;
  /** Ajan boştayken süren denetimin canlı adımı ("Denetim · Okuyor: main/review.js"). */
  reviewStep: string | undefined;
  decision: Decision | undefined;
}

function agentView(agent: Agent, p: TrackPanelProps, finished: boolean): AgentView {
  const act = p.activityFor(agent.id);
  const live = !!act?.live;
  const attention = live ? act?.attention : undefined;
  const current = live ? act?.current : undefined;
  const steps = act?.steps ?? [];
  // Ajanın ara mesajları ("Şimdi testleri çalıştırıyorum") — Claude Code'daki
  // gibi kısa bir akış; yeni bir iş yazılınca sıfırlanır.
  // Soru Dikkat kutusunda zaten yazıyor — aynı cümle akışta tekrar edilmez.
  const notes = (act?.notes ?? []).filter((n) => !(live && act?.attention?.message.startsWith(n.text.replace(/…$/, ""))));
  const change = p.changes[agent.id];
  const check = p.checks[agent.id];
  const checking = check?.status === "running";
  const hasChanges = !!change && change.files > 0;
  const conflict = conflictStateOf(act, change);
  const conflicted = conflict?.kind === "warn";
  // Tek tıkla onay (2026-11-18): çakışma ajana gitti, satır "Birleştiriliyor"
  // der, Onayla geri gelmez. Ajan çözemezse uyarı yine görünür.
  const mergeQueued = !!p.queuedApprovals[agent.id] && hasChanges && !conflicted;
  // Onayla iş bitince (2026-11-29, kullanıcı isteği): ajan çalışırken ya da
  // bir şey sorarken değişiklik "değişiyor" diye görünür, düğme çıkmaz.
  const settled = workSettled(act);
  const autoAt = p.autoMergeDue[agent.id];
  const autoMerging = autoAt !== undefined && hasChanges && settled && !mergeQueued;

  const own = p.tasks.filter((t) => t.agentId === agent.id);
  const working = own.find((t) => t.column === "working");
  const queued = own.filter((t) => t.column === "queued").length;
  const report = own.find((t) => t.column === "review" && t.report)?.report;
  // Otomatik birleştirilmiş son iş — "Geri al" burada. Terminal işininki
  // (görevi yok) lastMerge'de; ikisi birden varsa o daha yeni.
  const autoMerged = [...own].reverse().find((t) => t.column === "done" && t.autoMerged && t.mergeCommit);
  const agentMerge = p.lastMerge[agent.id];

  const checkFailed = !!check && !checking;
  // AI denetimi: yalnız ajanın şimdiki değişikliğine ait (bayat değil) sonuç karar doğurur.
  const aiReview = p.aiReviews[agent.id];
  const reviewCurrent = hasChanges && aiReview && !aiReview.stale ? aiReview : undefined;
  const reviewing = reviewCurrent?.status === "running";
  const reviewIssues = reviewCurrent?.status === "done" && reviewCurrent.verdict === "request_changes";
  const tone: CardTone = attention
    ? attention.kind === "api_error"
      ? "danger"
      : "attention"
    : checkFailed
      ? "danger"
      : conflicted
        ? "attention"
        : current || mergeQueued
          ? "working"
          : reviewIssues && settled
            ? "danger"
            : hasChanges
              ? "review"
            : live
              ? finished
                ? "done"
                : "idle"
              : "off";
  const statusLabel = attention
    ? ATTENTION_STYLE[attention.kind].label
    : checkFailed
      ? tx("Kontrol kırıldı")
      : conflicted
        ? tx("Birleştirme gerekli")
        : mergeQueued
          ? tx("Birleştiriliyor")
          : current
            ? tx("Çalışıyor")
            : reviewIssues && settled
              ? tx("Denetim sorun buldu")
              : reviewing
                ? tx("Denetleniyor")
                : autoMerging
              ? tx("Ana koda giriyor")
              : hasChanges
                ? tx("Onayını bekliyor")
                : live
                  ? finished
                    ? tx("Bitti")
                    : tx("Boşta")
                  : tx("Oturum kapalı");
  const decision: Decision | undefined = attention
    ? { kind: "attention", rank: 0 }
    : checkFailed
      ? { kind: "check", rank: 0 }
      : conflicted
        ? { kind: "conflict", rank: 0 }
        : reviewIssues && settled && !mergeQueued
          ? { kind: "ai_review", rank: 0 }
          : hasChanges && settled && !mergeQueued
            ? { kind: "approve", rank: 1 }
            : undefined;
  const activeStep = steps.find((s) => s.status === "in_progress");
  const reviewStep = reviewing && !current && reviewCurrent.currentTrace ? tx("Denetim · {step}", { step: traceText(reviewCurrent.currentTrace) }) : undefined;
  const doing = (activeStep && (activeStep.activeForm || activeStep.title)) || current || reviewStep || working?.title || report?.summary || notes[notes.length - 1]?.text;

  return {
    agent,
    act,
    live,
    attention,
    current,
    steps,
    notes,
    change,
    hasChanges,
    check,
    checking,
    conflict,
    mergeQueued,
    settled,
    autoAt,
    autoMerging,
    working,
    queued,
    report,
    autoMerged,
    agentMerge,
    aiReview,
    reviewCurrent,
    tone,
    statusLabel,
    doing,
    reviewStep,
    decision,
  };
}

// Diğer ajanlar: çalışan önde, sonra yeni bitenler, boşta, oturumu kapalı.
const restRank = (v: AgentView) => (v.current || v.mergeQueued ? 0 : v.tone === "done" ? 1 : v.live ? 2 : 3);

// Karar satırının ikinci satırındaki kısa açıklama.
function decisionText(v: AgentView): string {
  switch (v.decision?.kind) {
    case "attention":
      return v.attention?.questions?.[0]?.question ?? v.attention?.message ?? "";
    case "check":
      return v.check ? `$ ${v.check.command} · ${v.check.timedOut ? tx("zaman aşımı") : tx("çıkış kodu {code}", { code: v.check.exitCode ?? "?" })}` : "";
    case "conflict":
      return v.conflict?.text ?? "";
    case "ai_review": {
      const r = v.reviewCurrent;
      const critical = r?.findings.filter((f) => f.severity === "critical").length ?? 0;
      return [tx("{n} kritik sorun", { n: critical }), r?.summary].filter(Boolean).join(" · ");
    }
    case "approve":
      return v.reviewStep ?? v.report?.summary ?? v.notes[v.notes.length - 1]?.text ?? v.working?.title ?? "";
    default:
      return "";
  }
}

// Ajanın modeli ve eforu ("Opus 5.5 · Yüksek") — düz, sönük yazı (kullanıcı
// isteği 2026-11-20; 2026-12-04: satırlarda da, her motorda; kutu ve çubuk
// yok). Kayıtlı ayardan okunur, terminal çipiyle aynı kaynak: Claude'un adı
// sabit listeden, Codex/Gemini'ninki CLI'ın kendi listesinden (main
// önbellekli). Model boşsa CLI'ın hangi modeli seçtiğini bilmiyoruz —
// uydurmadan "Varsayılan" yazar — Codex/Gemini'de motorun adıyla ("Codex ·
// Varsayılan") ki her motor satırda eşit okunsun; model seçimi olmayan motorda
// motorun adı. CLI listesinde bulunmayan kimlik kenar çubuğundaki kısa adla.
function useModelText(agent: Agent): { label: string; effort?: string } {
  const features = engineFeatures(agent.cli);
  const cliModels = useEngineModels(agent.cli);
  const effortValue = agentEffort(agent);
  const effort = effortLevel(effortValue) ? EFFORT_OPTIONS.find((o) => o.value === effortValue)?.label : undefined;
  // Gemini'de efor modelin kimliğinde (gemini-4-neon-high): ad eksiz (model
  // ailesinin adı), efor yanında.
  const cliName = (model: string) =>
    features.effortInModel
      ? (familyOf(groupEffortVariants(cliModels), model)?.label ?? sidebarModelLabel(agent))
      : (cliModels.find((m) => m.value === model)?.label ?? sidebarModelLabel(agent));
  const label = !features.models
    ? cliLabel(agent.cli)
    : features.models === "claude"
      ? modelLabel(agent.model)
      : !agent.model
        ? tx("{cli} · Varsayılan", { cli: cliLabel(agent.cli) })
        : cliName(agent.model);
  return { label, effort };
}

function ModelText({ agent, className = "" }: { agent: Agent; className?: string }) {
  const { label, effort } = useModelText(agent);
  return (
    <span
      title={effort ? tx("Model: {model} · Efor: {effort}", { model: label, effort }) : tx("Model: {model}", { model: label })}
      // Uzun adın yanında tek harfe ("C") düşmesin: en az birkaç harf + "…".
      className={`min-w-[40px] flex-[0_4_auto] truncate text-fg-faint ${className}`}
    >
      {effort ? `${label} · ${effort}` : label}
    </span>
  );
}

// Durum rozeti (2026-12-05; kullanıcı:
// "Working çok sönük"): tonun renginde hafif zemin ve çerçeve; çalışırken
// nokta yerine üç çubuklu ekolayzer. Boşta/kapalı sakin, çerçevesiz.
const PILL_TONE: Record<CardTone, string> = {
  working: "border-ok-line bg-ok-tint text-ok-soft",
  attention: "border-accent-line bg-accent-tint text-accent-hover",
  done: "border-ok-line bg-ok-tint text-ok-soft",
  danger: "border-danger-line bg-danger-tint text-danger-soft",
  review: "border-info-line bg-info-tint text-info",
  idle: "border-transparent text-fg-subtle",
  off: "border-transparent text-fg-faint",
};

function StatusLabel({ tone, label }: { tone: CardTone; label: string }) {
  return (
    <span
      data-tone={tone}
      className={`row-status status-pill flex h-[20px] flex-none items-center gap-[5px] rounded-[5px] border px-[6px] text-[10.5px] font-semibold whitespace-nowrap ${PILL_TONE[tone]}`}
      title={label}
    >
      {tone === "working" ? (
        <span className="live-bars" aria-hidden>
          <i />
          <i />
          <i />
        </span>
      ) : tone === "done" ? (
        <Check size={11} strokeWidth={2.8} className="flex-none" aria-hidden />
      ) : (
        <i className="status-dot" data-tone={tone} aria-hidden />
      )}
      <span className="pill-label">{label}</span>
    </span>
  );
}

interface RowProps {
  view: AgentView;
  /** Takip sayfası (panel büyütülmüş): tıklama seçer, ayrıntı oku yok. */
  page: boolean;
  selected: boolean;
  approving: boolean;
  onApproveAgent: (agentId: string, skipCheck?: boolean) => Promise<void>;
  onSelect: (agentId: string) => void;
  onOpenDetail: (agentId: string) => void;
  p: TrackPanelProps;
}

// Üzerine gelince açılan hızlı eylemler.
function QuickActions({ agentId, p }: { agentId: string; p: TrackPanelProps }) {
  return (
    <div className="card-quick flex flex-none items-center gap-[2px]">
      <QuickButton label={p.chatAgentId === agentId ? tx("Sohbeti kapat") : tx("Sohbeti aç")} active={p.chatAgentId === agentId} onClick={() => p.onToggleChat(agentId)}>
        <MessageSquare size={12} strokeWidth={1.9} />
      </QuickButton>
      <QuickButton label={tx("Terminalini tam alanda aç")} onClick={() => p.onOpenTerminal(agentId)}>
        <TerminalSquare size={12} strokeWidth={1.9} />
      </QuickButton>
    </div>
  );
}

function DetailArrow({ agentId, onOpenDetail }: { agentId: string; onOpenDetail: (agentId: string) => void }) {
  return (
    <button
      onClick={stop(() => onOpenDetail(agentId))}
      title={tx("Ayrıntıyı Takip sayfasında aç")}
      aria-label={tx("Ayrıntıyı Takip sayfasında aç")}
      className="flex h-[20px] w-[18px] flex-none items-center justify-center rounded-[4px] text-fg-faint transition-colors hover:bg-hover-strong hover:text-fg-muted"
    >
      <ChevronRight size={13} strokeWidth={2.2} />
    </button>
  );
}

// Senden karar bekleyen ajan: iki satır, sabit boy. Üstte kim + ne bekliyor,
// altta kısa açıklama ve karar düğmeleri. Seçenekli soru, plan ve serbest
// cevap satıra sığmaz — "Cevapla" ayrıntıyı açar.
function DecisionRow({ view: v, page, selected, approving, onApproveAgent, onSelect, onOpenDetail, p }: RowProps) {
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { agent, decision } = v;
  if (!decision) return null;

  async function run(fn: () => Promise<void>) {
    setSending(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(ipcErrorText(err));
    } finally {
      setSending(false);
    }
  }
  const respond = (response: ApprovalResponse) => {
    if (!v.act || !v.attention) return;
    setSent(true);
    p.onRespond(v.act.sessionId, v.attention.toolUseId, response);
  };

  let actions: React.ReactNode = null;
  if (decision.kind === "attention" && v.attention) {
    const kind = v.attention.kind;
    actions =
      kind === "permission" ? (
        <>
          <button disabled={sent} onClick={stop(() => respond({ kind: "deny" }))} className={btnGhost}>
            {tx("Reddet")}
          </button>
          <button disabled={sent} onClick={stop(() => respond({ kind: "allow" }))} className={btnPrimary}>
            {tx("İzin ver")}
          </button>
        </>
      ) : kind === "api_error" ? (
        <button onClick={stop(() => p.onOpenTerminal(agent.id))} className={btnGhost}>
          {tx("Terminal")}
        </button>
      ) : (
        <button onClick={stop(() => onOpenDetail(agent.id))} className={btnGhost}>
          {kind === "plan" ? tx("Planı gör") : tx("Cevapla")}
        </button>
      );
  } else if (decision.kind === "check") {
    actions = (
      <button disabled={sending} onClick={stop(() => void run(() => p.onSendCheck(agent.id)))} title={tx("Çıktıyı işi yapan ajanın terminaline gönder")} className={btnGhost}>
        {sending ? tx("Gönderiliyor…") : tx("Ajana gönder")}
      </button>
    );
  } else if (decision.kind === "conflict" && v.conflict?.action) {
    actions = (
      <button disabled={sending} onClick={stop(() => void run(() => p.onSendConflict(agent.id)))} title={tx("Ajan ana dalı kendi dalına alıp iki tarafın işini birleştirir")} className={btnGhost}>
        {sending ? tx("Gönderiliyor…") : v.conflict.action}
      </button>
    );
  } else if (decision.kind === "ai_review") {
    // Son söz kullanıcıda (check.js skipCheck ilkesi): "Yine de onayla" birleştirir.
    // Bulgular satıra sığmaz: satır tıklaması (ya da ok) ayrıntıyı açar.
    actions = (
      <>
        <button disabled={sending} onClick={stop(() => void run(() => p.onSendAiReview(agent.id)))} title={tx("Kritik ve uyarı bulgularını işi yapan ajanın terminaline gönder")} className={btnGhost}>
          {sending ? tx("Gönderiliyor…") : tx("Ajana gönder")}
        </button>
        <ConfirmButton label={tx("Yine de onayla")} confirmLabel={tx("Sorunlarıyla birleştir?")} onConfirm={() => void onApproveAgent(agent.id)} />
      </>
    );
  } else if (decision.kind === "approve") {
    const busy = approving || v.checking;
    actions =
      v.autoMerging && v.autoAt !== undefined && !approving ? (
        <AutoMergeCountdown at={v.autoAt} onHold={() => p.onHoldAutoMerge(agent.id)} />
      ) : (
        <>
          <button onClick={stop(() => p.onOpenDiff(agent.id))} className={btnGhost}>
            {tx("İncele")}
          </button>
          <button disabled={busy} onClick={stop(() => void onApproveAgent(agent.id))} title={tx("Ana koda birleştir")} className={btnPrimary}>
            {busy && <Loader2 size={11} strokeWidth={2.4} className="animate-spin" />}
            {v.checking ? tx("Kontrol ediliyor…") : approving ? tx("Birleştiriliyor…") : tx("Onayla")}
          </button>
        </>
      );
  }

  const text = error ?? decisionText(v);
  return (
    <div
      data-flip={agent.id}
      data-selected={selected}
      onClick={() => onSelect(agent.id)}
      className="track-row flex h-[58px] min-w-0 cursor-pointer items-center gap-[11px] px-[10px]"
    >
      <AgentGlyph size={24} state={visualStateOf(v.live, v.attention?.kind, !!v.current)} />
      <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
        <div className="flex min-w-0 items-center gap-[8px]">
          <span className="min-w-[48px] flex-[0_1_auto] truncate text-[12.5px] leading-[1.25] font-medium text-fg-strong" title={agent.name}>
            {agent.name}
          </span>
          <ModelText agent={agent} className="text-[11.5px]" />
          <span className="flex-1" />
          <StatusLabel tone={v.tone} label={v.statusLabel} />
          <QuickActions agentId={agent.id} p={p} />
          {!page && <DetailArrow agentId={agent.id} onOpenDetail={onOpenDetail} />}
        </div>
        <div className="flex h-[24px] min-w-0 items-center gap-[8px]">
          {decision.kind === "approve" && <ReviewBadge review={v.reviewCurrent} />}
          {decision.kind === "approve" && v.change && (
            <span className="flex flex-none items-center gap-[5px] text-[12px] tabular-nums" title={tx("İncele: {n} dosya, +{add} −{del}", { n: v.change.files, add: v.change.additions, del: v.change.deletions })}>
              <span className="text-fg-muted">{tx("{n} dosya", { n: v.change.files })}</span>
              <span className="font-mono text-[11px] text-ok-soft">+{v.change.additions}</span>
              <span className="font-mono text-[11px] text-danger-soft">−{v.change.deletions}</span>
            </span>
          )}
          <span className={`min-w-0 flex-1 truncate text-[12px] leading-[1.4] ${error ? "text-danger-soft" : "text-fg-subtle"}`} title={text}>
            {text}
          </span>
          <span className="flex flex-none items-center gap-[6px]">{actions}</span>
        </div>
      </div>
    </div>
  );
}

// Karar beklemeyen ajan. Boşta/kapalı: iki satır, sabit boy — üstte kim +
// model + durum, altta ne yapıyor. Çalışan ya da planı olan ajan (2026-12-05,
// "6 adımın neresinde, ne yapıyor" ayrıntı
// açmadan okunsun) sabit boya hapsedilmez: segmentli adım çubuğu + "Adım 3 / 6",
// numaralı aktif adım ve o an çalışan araç; satırın solunda akan yeşil şerit.
function AgentRow({ view: v, page, selected, onSelect, onOpenDetail, p }: RowProps) {
  const { agent } = v;
  const working = v.tone === "working";
  const rich = working || v.steps.length > 0;
  const activeIndex = v.steps.findIndex((s) => s.status === "in_progress");
  const activeStep = activeIndex >= 0 ? v.steps[activeIndex] : undefined;
  const doingText = activeStep ? `${activeIndex + 1}. ${activeStep.activeForm || activeStep.title}` : v.doing;
  // Araç satırı yalnız adımdan ayrı bir şey söylüyorsa.
  const tool = rich && v.current && v.current !== v.doing ? v.current : undefined;
  return (
    <div
      data-flip={agent.id}
      data-selected={selected}
      data-working={working}
      data-finished={v.tone === "done"}
      onClick={() => onSelect(agent.id)}
      className={`track-row flex min-w-0 cursor-pointer gap-[11px] px-[10px] ${rich ? "items-start py-[9px]" : "h-[50px] items-center"}`}
    >
      <AgentGlyph size={24} state={visualStateOf(v.live, v.attention?.kind, !!v.current)} />
      <div className={`flex min-w-0 flex-1 flex-col ${rich ? "gap-[6px]" : "gap-[4px]"}`}>
        <div className="flex min-w-0 items-center gap-[8px]">
          <span className="min-w-[48px] flex-[0_1_auto] truncate text-[12.5px] leading-[1.25] font-medium text-fg-strong" title={agent.name}>
            {agent.name}
          </span>
          <ModelText agent={agent} className="text-[11.5px]" />
          <span className="flex-1" />
          <StatusLabel tone={v.tone} label={v.statusLabel} />
          <QuickActions agentId={agent.id} p={p} />
          {!page && <DetailArrow agentId={agent.id} onOpenDetail={onOpenDetail} />}
        </div>
        {v.steps.length > 0 && <StepMini steps={v.steps} />}
        <div className="flex h-[16px] min-w-0 items-center gap-[6px] overflow-hidden">
          {working && doingText && <Loader2 size={11} strokeWidth={2.4} className="flex-none animate-spin text-ok-soft" aria-hidden />}
          <span
            className={`truncate text-[12px] leading-[1.4] ${activeStep ? "font-medium text-fg-soft" : doingText ? "text-fg-subtle" : "text-fg-faint"}`}
            title={doingText}
          >
            {doingText ?? (v.live ? tx("Yeni iş bekliyor.") : tx("Terminalinden oturum başlatınca burada görünür."))}
          </span>
        </div>
        {tool && (
          <span className="truncate font-mono text-[10.5px] leading-[14px] text-fg-subtle" title={tool}>
            {tool}
          </span>
        )}
      </div>
    </div>
  );
}

// "Yanda aç" düğmesi: tıklayınca Takip yerinde kalır, seçilen şey öbür yanda
// açılır. 2026-12-05: etiketin yanındaki bölme işareti kalktı (kullanıcı: "çok
// fazla bölme butonu var") — bölme ikonu yalnız şeritteki bölme düğmesinde.
function BesideButton({ label, title, onClick, children }: { label: string; title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} title={title} className={btnGhost}>
      {children}
      {label}
    </button>
  );
}

function DetailSection({ label, aside, children }: { label: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-[10px]">
      <span className="flex items-center gap-[8px] text-[12px] font-medium text-fg-muted">
        {label}
        {aside}
      </span>
      {children}
    </section>
  );
}

// Takip sayfasının sağı: seçili ajanın her şeyi, kırpılmadan. Karar kutuları
// en üstte, sonra değişiklik, sonra ne yaptığı.
function AgentDetail({
  view: v,
  approving,
  onApproveAgent,
  diffOpen,
  onToggleDiff,
  p,
}: {
  view: AgentView;
  approving: boolean;
  onApproveAgent: (agentId: string, skipCheck?: boolean) => Promise<void>;
  diffOpen: boolean;
  onToggleDiff: () => void;
  p: TrackPanelProps;
}) {
  // Terminal işinin Geri al'ı: hata ya da "ajanın kopyası güncellenemedi" notu.
  const [revertNote, setRevertNote] = useState<string | null>(null);
  // AI denetim bulgusu tıklanınca gömülü diff o dosya ve satıra atlar (kapalıysa açılır).
  const [jump, setJump] = useState<DiffLineTarget | null>(null);
  const { agent, change } = v;
  const jumpTo = (file: string, line?: number) => {
    if (!diffOpen) onToggleDiff();
    setJump((j) => ({ file, line, seq: (j?.seq ?? 0) + 1 }));
  };
  // Sayfada sohbet/terminal öbür yanda açılır, Takip görünür kalır.
  const beside = (view: WorkView) => {
    if (p.page) p.page.onOpenBeside(view);
    else if (view.kind === "chat") p.onToggleChat(agent.id);
    else p.onOpenTerminal(agent.id);
  };
  const quiet = !v.working && !v.attention && !v.current && v.notes.length === 0 && v.steps.length === 0 && !v.report?.summary && !v.hasChanges && !v.check && !v.autoMerged && !v.agentMerge;

  async function revertAuto() {
    setRevertNote(null);
    try {
      const result = await p.onRevertLastMerge(agent.id);
      if (!result.worktreeSynced) setRevertNote(tx("Ana koddan geri alındı. Ajanın kopyası güncellenemedi (kaydedilmemiş işi var): ana dalı kendi dalına almasını söyle."));
    } catch (err) {
      setRevertNote(ipcErrorText(err));
    }
  }

  return (
    // Değişiklik varken gömülü diff geniş okunsun diye sayfa genişler.
    <div className={`mx-auto flex w-full min-w-0 flex-col gap-[24px] px-[24px] py-[22px] ${v.hasChanges ? "max-w-[1040px]" : "max-w-[820px]"}`}>
      {/* Dar yanda (bölmenin bir yarısı) düğmeler alt satıra iner. */}
      <header className="flex min-w-0 flex-wrap items-center gap-x-[12px] gap-y-[12px]">
        <AgentGlyph size={36} state={visualStateOf(v.live, v.attention?.kind, !!v.current)} />
        <div className="flex min-w-[160px] flex-1 flex-col gap-[3px]">
          <span className="flex min-w-0 items-center gap-[10px]">
            <span className="truncate text-[15px] leading-[1.25] font-semibold text-fg-strong">{agent.name}</span>
            <StatusLabel tone={v.tone} label={v.statusLabel} />
          </span>
          <span className="flex min-w-0 items-center gap-[6px] text-[12px]">
            <ModelText agent={agent} />
          </span>
        </div>
        <span className="ml-auto flex flex-none items-center gap-[6px]">
          <BesideButton label={tx("Sohbet")} title={tx("Sohbetini yanda aç")} onClick={() => beside({ kind: "chat", agentId: agent.id })}>
            <MessageSquare size={11} strokeWidth={1.9} />
          </BesideButton>
          <BesideButton label={tx("Terminal")} title={tx("Terminalini yanda aç")} onClick={() => beside({ kind: "agent", agentId: agent.id })}>
            <TerminalSquare size={11} strokeWidth={1.9} />
          </BesideButton>
        </span>
      </header>

      {v.attention && (
        <AttentionPanel
          // Yeni bir istek gelince (farklı an) düğmelerin "gönderildi" hâli sıfırlanır.
          key={v.attention.at}
          attention={v.attention}
          canRespond={v.live}
          onRespond={(response) => v.act && v.attention && p.onRespond(v.act.sessionId, v.attention.toolUseId, response)}
          onReply={(text) => v.act && p.onReply(v.act.sessionId, text)}
          onFocusAgent={() => p.onFocusAgent(agent.id)}
        />
      )}

      {v.check && (
        <CheckBox
          check={v.check}
          canApproveAnyway={!approving && (change?.files ?? 0) > 0}
          onSend={() => p.onSendCheck(agent.id)}
          onApproveAnyway={() => void onApproveAgent(agent.id, true)}
          onDismiss={() => p.onDismissCheck(agent.id)}
        />
      )}

      {v.mergeQueued && !v.checking ? (
        <div className="flex min-w-0 items-center gap-[6px]">
          <GitMerge size={11} strokeWidth={1.9} className="flex-none text-fg-subtle" />
          <span className="flex-1 text-[11px] leading-[1.4] text-fg-muted" title={change?.conflicts.join("\n")}>
            {tx("Onayın alındı. Ajan ana daldaki yeni işleri kendi işine katıyor, bitince kendiliğinden ana koda girer.")}
          </span>
          <button onClick={() => p.onCancelQueuedApproval(agent.id)} title={tx("Otomatik birleştirmeyi iptal et; iş onayını beklemeye döner")} className={btnGhost}>
            {tx("Vazgeç")}
          </button>
        </div>
      ) : (
        v.conflict && change && !v.checking && <ConflictBox state={v.conflict} files={change.conflicts} onSend={() => p.onSendConflict(agent.id)} />
      )}

      {v.aiReview && v.hasChanges && (
        <AiReviewCard
          key={v.aiReview.startedAt}
          review={v.aiReview}
          onJump={jumpTo}
          onRerun={() => p.onRunAiReview(agent.id, targetOfReview(v.aiReview!))}
          onCancel={() => p.onCancelAiReview(agent.id)}
          onDismiss={() => p.onDismissAiReview(agent.id)}
          onSend={(ids) => p.onSendAiReview(agent.id, ids)}
        />
      )}

      {v.hasChanges && change && (
        <ChangesCard view={v} change={change} approving={approving} onApproveAgent={onApproveAgent} open={diffOpen} onToggleOpen={onToggleDiff} jump={jump} p={p} />
      )}

      {v.current && !v.attention && (
        <DetailSection label={tx("Şu an")}>
          <div className="now-box flex min-w-0 items-center gap-[9px] rounded-[6px] border border-ok-line/60 bg-field px-[10px] py-[8px] font-mono text-[12px] text-fg-soft">
            <Loader2 size={13} strokeWidth={2.2} className="flex-none animate-spin text-ok-soft" />
            <span className="selectable break-all">{v.current}</span>
          </div>
        </DetailSection>
      )}

      {v.working && (
        <DetailSection label={tx("Görev")}>
          <span className="selectable text-[13px] leading-[1.45] font-medium break-words text-fg">{v.working.title}</span>
        </DetailSection>
      )}

      {v.steps.length > 0 && (
        <DetailSection label={tx("Adımlar")}>
          <StepProgress steps={v.steps} />
        </DetailSection>
      )}

      {v.notes.length > 0 && (
        <DetailSection label={tx("Ajanın mesajları")}>
          <div className="selectable">
            <NoteFeed notes={v.notes} />
          </div>
        </DetailSection>
      )}

      {v.report?.summary && (
        <DetailSection label={tx("Rapor")}>
          <span className="selectable text-[12px] leading-[1.5] break-words text-fg-muted">{v.report.summary}</span>
        </DetailSection>
      )}

      {v.agentMerge ? (
        <div className="flex items-center gap-[6px] text-[11px] text-fg-faint">
          <span className="truncate">{v.agentMerge.auto ? tx("İşi otomatik birleştirildi") : tx("İşi ana koda alındı")}</span>
          <span className="flex-1" />
          <ConfirmButton label={tx("Geri al")} confirmLabel={tx("Emin misin?")} icon onConfirm={() => void revertAuto()} />
        </div>
      ) : (
        v.autoMerged && (
          <div className="flex items-center gap-[6px] text-[11px] text-fg-faint">
            <span className="truncate">{tx("Otomatik birleştirildi: {title}", { title: v.autoMerged.title })}</span>
            <span className="flex-1" />
            <ConfirmButton label={tx("Geri al")} confirmLabel={tx("Emin misin?")} icon onConfirm={() => p.onRevertTask(v.autoMerged!.id)} />
          </div>
        )
      )}
      {revertNote && <span className="text-[11px] leading-[1.4] text-fg-muted">{revertNote}</span>}

      {v.queued > 0 && <span className="text-[10.5px] text-fg-faint">{tx("Sırada {n} iş", { n: v.queued })}</span>}

      {quiet && <span className="text-[12px] leading-[1.5] text-fg-faint">{v.live ? tx("Yeni iş bekliyor.") : tx("Terminalinden oturum başlatınca burada görünür.")}</span>}
    </div>
  );
}

// Ayrıntıdaki "Değişiklikler" kartı (2026-12-05):
// üstte özet ve karar düğmeleri, altında modal açmadan dosya listesi
// ve satır satır fark (DiffExplorer). Diff, ajanın değişiklik özeti (dosya,
// +/−) ya da işi bitirmesi değişince 400 ms sonra sessizce yeniden okunur —
// her araç çağrısında değil; aynı sayılarla kalan bir düzenleme ajan durunca
// ya da Yenile'yle görünür. Kapalıyken okunmaz.
function ChangesCard({
  view: v,
  change,
  approving,
  onApproveAgent,
  open,
  onToggleOpen,
  jump,
  p,
}: {
  view: AgentView;
  change: AgentChanges;
  approving: boolean;
  onApproveAgent: (agentId: string, skipCheck?: boolean) => Promise<void>;
  open: boolean;
  onToggleOpen: () => void;
  jump: DiffLineTarget | null;
  p: TrackPanelProps;
}) {
  const { agent } = v;
  const refreshKey = open ? `${agent.id}:${change.files}:${change.additions}:${change.deletions}:${v.settled ? 1 : 0}` : null;
  const { diffs, loading, error, refresh } = useAgentDiff(agent.id, refreshKey, 400);
  const busy = approving || v.checking || v.mergeQueued;
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-card border border-line-soft bg-field">
      <div className="flex flex-wrap items-center gap-[8px] py-[9px] pr-[10px] pl-[8px]">
        <button
          onClick={onToggleOpen}
          aria-expanded={open}
          title={open ? tx("Farkları gizle") : tx("Farkları göster")}
          className="flex min-w-0 items-center gap-[8px] rounded-control px-[6px] py-[3px] text-[12.5px] whitespace-nowrap text-fg-soft transition-colors hover:bg-hover-strong"
        >
          <ChevronRight size={13} strokeWidth={2.2} className={`flex-none text-fg-subtle transition-transform ${open ? "rotate-90" : ""}`} />
          <FileDiff size={14} strokeWidth={1.7} className="flex-none text-fg-subtle" />
          {v.settled ? tx("{n} dosya", { n: change.files }) : tx("{n} dosya değişiyor", { n: change.files })}
          <span className="font-mono text-[11.5px] tabular-nums text-ok-soft">+{change.additions}</span>
          <span className="font-mono text-[11.5px] tabular-nums text-danger-soft">−{change.deletions}</span>
        </button>
        <span className="flex-1" />
        {/* Ajan çalışırken denetim yarım işi okurdu: seçici iş bitince (Onayla ile aynı an). */}
        {(v.settled || v.reviewCurrent?.status === "running") && (
          <ReviewerPicker
            author={agent}
            agents={p.agents}
            accounts={p.accounts}
            review={v.reviewCurrent}
            target={p.reviewerTarget}
            onRun={(target) => p.onRunAiReview(agent.id, target)}
          />
        )}
        <button onClick={() => p.onOpenDiff(agent.id)} title={tx("Tam pencerede incele: rapor, değişiklikleri atma")} className={btnGhost}>
          {tx("İncele")}
        </button>
        {v.autoMerging && v.autoAt !== undefined && !approving ? (
          <AutoMergeCountdown at={v.autoAt} onHold={() => p.onHoldAutoMerge(agent.id)} />
        ) : (
          (v.settled || busy) && (
            <button disabled={busy} onClick={() => void onApproveAgent(agent.id)} title={tx("Ana koda birleştir")} className={btnPrimary}>
              {busy && <Loader2 size={11} strokeWidth={2.4} className="animate-spin" />}
              {v.checking ? tx("Kontrol ediliyor…") : approving || v.mergeQueued ? tx("Birleştiriliyor…") : tx("Onayla")}
            </button>
          )
        )}
      </div>
      {open && (
        <div className="border-t border-line-soft">
          <DiffExplorer
            variant="inline"
            diffs={diffs}
            error={error}
            onRefresh={refresh}
            refreshing={loading}
            onOpenDoc={(path) => p.onOpenDoc(agent.id, path)}
            onExpandModal={() => p.onOpenDiff(agent.id)}
            jumpTo={jump}
            findingCountsByFile={findingCountsOf(v.aiReview)}
          />
        </div>
      )}
    </section>
  );
}

// Onay satırında geçen denetim: sakin yeşil kalkan, kim ve ne dediği ipucunda
// (dar sütunda Onayla'yı itmesin diye yazısız). Süren denetim durum rozetinde,
// kritik bulgu ayrı karar (ai_review), hata ayrıntıda.
function ReviewBadge({ review }: { review: AgentAiReview | undefined }) {
  if (review?.status !== "done" || review.verdict === "request_changes") return null;
  const model = reviewerModelText(review);
  const who = model ? `${review.reviewerLabel} · ${model}` : review.reviewerLabel;
  const label = review.verdict === "approve" ? tx("Temiz") : tx("{n} öneri", { n: review.findings.length });
  const text = tx("AI denetimi: {label} — {who}", { label, who });
  return (
    <span className="flex flex-none text-ok-soft" title={text} aria-label={text} role="img">
      <ShieldCheck size={13} strokeWidth={2} aria-hidden />
    </span>
  );
}

function QuickButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={stop(onClick)}
      title={label}
      aria-label={label}
      className={`flex h-[24px] w-[24px] items-center justify-center rounded-[5px] transition-colors hover:bg-hover-strong hover:text-fg ${active ? "text-accent" : "text-fg-subtle"}`}
    >
      {children}
    </button>
  );
}

// Otomatik birleştirmeye kalan süre ve "Bekle"; süre dolunca birleştirme sürüyor.
function AutoMergeCountdown({ at, onHold }: { at: number; onHold: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const left = Math.ceil((at - now) / 1000);
  if (left <= 0) {
    return (
      <span className="flex flex-none items-center gap-[5px] text-[10.5px] text-fg-muted">
        <Loader2 size={11} strokeWidth={2.4} className="animate-spin" />
        {tx("Birleştiriliyor…")}
      </span>
    );
  }
  return (
    <span className="flex flex-none items-center gap-[6px]">
      <span className="font-mono text-[10.5px] text-info" title={tx("Ajan durdu; süre dolunca iş kendiliğinden ana koda girer")}>
        {tx("{n} sn", { n: left })}
      </span>
      <button onClick={stop(onHold)} title={tx("Bu tur otomatik birleştirme, Onayla elle kalsın")} className={btnGhost}>
        {tx("Bekle")}
      </button>
    </span>
  );
}

// Adım sayacı: çalışan adım varsa "Adım 3 / 6", yoksa "4/6 tamamlandı".
function stepCounter(steps: ActivityStep[]): string {
  const active = steps.findIndex((s) => s.status === "in_progress");
  if (active >= 0) return tx("Adım {n} / {total}", { n: active + 1, total: steps.length });
  return tx("{done}/{total} tamamlandı", { done: steps.filter((s) => s.status === "completed").length, total: steps.length });
}

// Her adım bir dilim (globals.css `.step-seg`): biten yeşil, çalışan akan
// parıltılı, bekleyen gri — kaçıncı adımda olunduğu sayıya bakmadan okunur.
function StepBar({ steps, height }: { steps: ActivityStep[]; height: number }) {
  return (
    <span className="step-bar" style={{ height, gap: steps.length > 12 ? 2 : 3 }} aria-hidden>
      {steps.map((step) => (
        <i key={step.id} className="step-seg" data-status={step.status} />
      ))}
    </span>
  );
}

// Satırdaki hâli: tam genişlikte dilimli çubuk ve sayaç.
function StepMini({ steps }: { steps: ActivityStep[] }) {
  return (
    <span className="flex min-w-0 items-center gap-[8px]">
      <StepBar steps={steps} height={5} />
      <span className="flex-none font-mono text-[10.5px] font-semibold text-fg-soft tabular-nums">{stepCounter(steps)}</span>
    </span>
  );
}

// Adım ilerlemesi: dilimli çubuk, sayaç ve numaralı tüm liste (Takip sayfası).
function StepProgress({ steps }: { steps: ActivityStep[] }) {
  return (
    <div className="flex flex-col gap-[12px]">
      <span className="flex w-full items-center gap-[10px]">
        <StepBar steps={steps} height={6} />
        <span className="flex-none font-mono text-[11px] font-semibold text-fg-soft tabular-nums">{stepCounter(steps)}</span>
      </span>
      <div className="flex flex-col gap-[4px]">
        {steps.map((step, i) => {
          const active = step.status === "in_progress";
          const done = step.status === "completed";
          return (
            <div
              key={step.id}
              className={`flex min-w-0 items-start gap-[9px] text-[12px] leading-[1.45] ${active ? "rounded-[6px] border border-ok-line/50 bg-ok-tint/35 px-[8px] py-[6px]" : "px-[9px] py-[1px]"}`}
            >
              <span className="mt-[2px] flex h-[13px] w-[13px] flex-none items-center justify-center">
                {done ? (
                  <Check size={13} strokeWidth={2.4} className="text-ok-soft" />
                ) : active ? (
                  <Loader2 size={13} strokeWidth={2.4} className="animate-spin text-ok-soft" />
                ) : (
                  <Circle size={10} strokeWidth={2} className="text-line-strong" />
                )}
              </span>
              <span className={`w-[18px] flex-none font-mono text-[11px] leading-[17px] tabular-nums ${active ? "font-semibold text-fg-strong" : "text-fg-faint"}`}>{i + 1}.</span>
              <span className={`min-w-0 break-words ${done ? "text-fg-muted" : active ? "font-medium text-fg-strong" : "text-fg-subtle"}`}>
                {active && step.activeForm ? step.activeForm : step.title}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Ajanın ara mesajları (main en fazla 6 tutuyor), eskiden yeniye; en yenisi belirgin.
function NoteFeed({ notes }: { notes: ActivityNote[] }) {
  return (
    <div className="flex flex-col gap-[8px] border-l-2 border-line pl-[10px]">
      {notes.map((note, i) => (
        <p key={note.at + i} className={`text-[12.5px] leading-[1.55] break-words ${i === notes.length - 1 ? "text-fg" : "text-fg-muted"}`}>
          {note.text}
        </p>
      ))}
    </div>
  );
}

// Electron IPC hatayı "Error invoking remote method …: Error: <mesaj>" diye sarar.
const ipcErrorText = (err: unknown) => String(err instanceof Error ? err.message : err).replace(/^.*Error: /, "");

// Çakışma ön kontrolü: ajanın işi şimdi onaylansa ana dalla bu dosyalarda
// çakışır (main git merge-tree ile hesaplar, hiçbir şeye dokunmaz). Çözüm
// ajana gider — Onayla'da kendiliğinden, burada elle de; ajan çözünce uyarı
// kendiliğinden düşer.
//
// Paralel çalışmanın olağan bir adımı, hata değil (kullanıcı isteği
// 2026-11-16: sürekli çakışma uyarısı "işler yanlış yapılıyor" kaygısı
// yaratıyordu). Ajan kendisi çözebildiği sürece kartta sakin bir satır;
// uyarı sadece ajan denedi ama çözemediyse ya da oturumu kapalıysa:
// - çalışıyor, talimat gitmemiş → hiçbir şey (yarım iş anlık çakışabilir)
// - çalışıyor, talimat gitmiş → "yeni işleri alıyor"
// - boşta, talimat gitmemiş → Onayla'da gidecek
// - boşta, talimat gitti, ajan o zamandan beri kıpırdamadı → başlaması bekleniyor
// - boşta, talimat gitti, ajan çalışıp durdu, çakışma kaldı → uyarı
// - oturum kapalı → uyarı
// primary: oturum kapalıyken "Ajana gönder" asıl eylem — buton vurgulu. (Eskiden
// etiket metniyle karşılaştırılıyordu; metin artık dile göre değişiyor.)
type ConflictState = { kind: "quiet"; text: string; action?: string } | { kind: "warn"; text: string; action: string; primary?: boolean };

function conflictStateOf(act: AgentActivity | undefined, change: AgentChanges | undefined): ConflictState | null {
  if (!change || change.files === 0 || change.conflicts.length === 0) return null;
  if (!act?.live) {
    return { kind: "warn", text: tx("Ana dalda bu ajanın dosyalarına dokunan yeni işler var — birleştirmesi için ajanın terminalini aç"), action: tx("Ajana gönder"), primary: true };
  }
  if (act.current) return change.conflictSent ? { kind: "quiet", text: tx("Ajan ana daldaki yeni işleri kendi işiyle birleştiriyor") } : null;
  if (!change.conflictSent) return { kind: "quiet", text: tx("Ana dalda yeni işler var — Onayla'da ajan kendi işiyle birleştirir"), action: tx("Şimdi gönder") };
  if (change.conflictSentAt && act.updatedAt > change.conflictSentAt) {
    return { kind: "warn", text: tx("Ajan ana daldaki yeni işleri kendi işiyle birleştiremedi — terminaline bakabilirsin"), action: tx("Tekrar gönder") };
  }
  return { kind: "quiet", text: tx("Ana daldaki yeni işleri birleştirmesi için ajana gönderildi"), action: tx("Tekrar gönder") };
}

function ConflictBox({ state, files, onSend }: { state: ConflictState; files: string[]; onSend: () => Promise<void> }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setSending(true);
    setError(null);
    try {
      await onSend();
    } catch (err) {
      setError(ipcErrorText(err));
    } finally {
      setSending(false);
    }
  }

  const button = state.action && (
    <button
      disabled={sending}
      onClick={send}
      title={tx("Ajan ana dalı kendi dalına alıp iki tarafın işini birleştirir")}
      className={state.kind === "warn" && state.primary ? btnPrimary : btnGhost}
    >
      {sending ? tx("Gönderiliyor…") : state.action}
    </button>
  );

  if (state.kind === "quiet") {
    return (
      <div onClick={(e) => e.stopPropagation()} className="flex cursor-default flex-col gap-[4px]">
        <div className="flex min-w-0 items-center gap-[6px]">
          <GitMerge size={13} strokeWidth={1.7} className="flex-none text-fg-subtle" />
          <span className="flex-1 truncate text-[12px] text-fg-muted" title={`${state.text}\n${files.join("\n")}`}>
            {state.text}
          </span>
          {button}
        </div>
        {error && <span className="text-[10.5px] text-danger-soft">{error}</span>}
      </div>
    );
  }

  return (
    <div onClick={(e) => e.stopPropagation()} className="notice-card cursor-default">
      <div className="flex min-w-0 items-start gap-[9px]">
        <i className="status-dot mt-[6px]" data-tone="attention" aria-hidden />
        <span className="flex-1 text-[12.5px] leading-[1.5] font-medium text-fg-strong">{state.text}</span>
      </div>
      <span className="line-clamp-3 pl-[15px] font-mono text-[11px] leading-[1.5] break-all text-fg-subtle" title={files.join("\n")}>
        {files.join(", ")}
      </span>
      {error && <span className="pl-[15px] text-[11.5px] text-danger-soft">{error}</span>}
      <div className="flex items-center justify-end">{button}</div>
    </div>
  );
}

// Kırılan kontrolün kartta gösterilen son satırları (tamamı ajana giden dosyada).
const CHECK_TAIL_LINES = 12;

// Onaydan önce kontrol (9.2): kontrol sürerken tek satır; kırılınca komut,
// çıktının sonu ve iki yol — hatayı işi yapan ajana göndermek ya da yine de
// birleştirmek. Birleştirme geri alınamadıysa (undo_failed) iş zaten ana
// kodda, "Yine de onayla" anlamsız — gösterilmez.
function CheckBox({
  check,
  canApproveAnyway,
  onSend,
  onApproveAnyway,
  onDismiss,
}: {
  check: AgentCheck;
  canApproveAnyway: boolean;
  onSend: () => Promise<void>;
  onApproveAnyway: () => void;
  onDismiss: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (check.status === "running") {
    return (
      <div className="flex min-w-0 items-center gap-[6px] font-mono text-[10.5px] text-fg-muted">
        <Loader2 size={10} strokeWidth={2.2} className="flex-none animate-spin text-accent" />
        <span className="truncate">{tx("Kontrol: {cmd}", { cmd: check.command })}</span>
      </div>
    );
  }

  const tail = check.output.split("\n").slice(-CHECK_TAIL_LINES).join("\n");
  const why = check.timedOut ? tx("zaman aşımı") : tx("çıkış kodu {code}", { code: check.exitCode ?? "?" });

  async function send() {
    setSending(true);
    setError(null);
    try {
      await onSend();
    } catch (err) {
      setError(ipcErrorText(err));
      setSending(false);
    }
  }

  return (
    <div onClick={(e) => e.stopPropagation()} className="notice-card cursor-default">
      <div className="flex min-w-0 items-start gap-[9px]">
        <i className="status-dot mt-[6px]" data-tone="danger" aria-hidden />
        <span className="flex-1 text-[12.5px] leading-[1.5] font-medium text-fg-strong">
          {check.status === "failed" ? tx("Kontrol kırıldı, birleştirme geri alındı") : tx("Kontrol kırıldı, birleştirme geri alınamadı — iş ana kodda")}
        </span>
        <button onClick={onDismiss} title={tx("Kapat")} className="flex h-[20px] w-[20px] flex-none items-center justify-center rounded-[5px] text-fg-faint transition-colors hover:bg-hover-strong hover:text-fg-soft">
          <X size={12} strokeWidth={2} />
        </button>
      </div>
      <span className="truncate pl-[15px] font-mono text-[11px] text-fg-subtle" title={check.command}>
        $ {check.command} · {why}
      </span>
      {check.undoError && <span className="pl-[15px] text-[11.5px] leading-[1.5] text-fg-muted">{check.undoError}</span>}
      {tail && (
        <pre className="selectable max-h-[180px] overflow-auto rounded-[6px] border border-line-soft bg-sunken p-[10px] font-mono text-[11px] leading-[1.5] whitespace-pre-wrap text-fg-muted">
          {tail}
        </pre>
      )}
      {error && <span className="text-[11.5px] text-danger-soft">{error}</span>}
      <div className="flex items-center justify-end gap-[6px]">
        {check.status === "failed" && canApproveAnyway && <ConfirmButton label={tx("Yine de onayla")} confirmLabel={tx("Kırık haliyle birleştir?")} onConfirm={onApproveAnyway} />}
        <button disabled={sending} onClick={send} title={tx("Çıktıyı işi yapan ajanın terminaline gönder")} className={btnPrimary}>
          {sending ? tx("Gönderiliyor…") : tx("Ajana gönder")}
        </button>
      </div>
    </div>
  );
}
