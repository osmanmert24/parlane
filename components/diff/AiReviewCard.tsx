"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Brain, Check, ChevronDown, ChevronRight, CircleCheck, FileText, FolderOpen, Info, Loader2, OctagonAlert, RotateCw, Search, Terminal, X } from "lucide-react";
import type { AgentAiReview, AiReviewFinding, AiReviewSeverity, AiReviewTraceItem, AiReviewTraceKind } from "@/types";
import { durationText, extraInspectedFiles, reviewerModelText, traceVerb } from "@/lib/aiReview";
import { tx, txKnown } from "@/lib/i18n";
import { btnGhost, btnPrimary } from "@/components/terminals/AttentionPanel";

interface AiReviewCardProps {
  review: AgentAiReview;
  /** Bulgunun dosya:satır'ı tıklanınca diff o satıra atlar. */
  onJump: (file: string, line?: number) => void;
  /** Aynı inceleyiciyle yeniden denetler. */
  onRerun: () => Promise<void>;
  onCancel: () => void;
  onDismiss: () => void;
  /** Seçili bulgular yazan ajanın terminaline; açık oturum yoksa hata fırlatır. */
  onSend: (findingIds: string[]) => Promise<void>;
}

const SEVERITY: Record<AiReviewSeverity, { label: () => string; className: string; Icon: typeof OctagonAlert }> = {
  critical: { label: () => tx("Kritik"), className: "border-danger-line bg-danger-tint text-danger-soft", Icon: OctagonAlert },
  warning: { label: () => tx("Uyarı"), className: "border-accent-line bg-accent-tint text-accent-hover", Icon: AlertTriangle },
  nit: { label: () => tx("Not"), className: "border-line bg-field text-fg-subtle", Icon: Info },
};

// Denetim sonucu (2026-12-05): Takip
// ayrıntısında gömülü diff'in üstünde, inceleme penceresinde diff'in üstünde.
// Durum yalnız renkle değil ikon ve metinle de anlatılır. Kritik ve uyarılar
// varsayılan seçili, notlar değil; seçilenler tek tıkla yazan ajana gider.
// Çağıran key={review.startedAt} verir: yeni denetimde seçim sıfırlanır.
export function AiReviewCard({ review, onJump, onRerun, onCancel, onDismiss, onSend }: AiReviewCardProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(review.findings.filter((f) => f.severity !== "nit").map((f) => f.id)));
  const [sending, setSending] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const model = reviewerModelText(review);
  const who = model ? `${review.reviewerLabel} · ${model}` : review.reviewerLabel;

  async function act(fn: () => Promise<void>, setBusy: (b: boolean) => void) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(txKnown(String(err instanceof Error ? err.message : err).replace(/^.*Error: /, "")));
    } finally {
      setBusy(false);
    }
  }

  const rerun = () => void act(onRerun, setRerunning);

  // Canlı iz (2026-12-13): sürerken geçen süre,
  // şu anki adım ve adım listesi; adımlar inceleyici CLI'ın kendi olaylarından
  // (main/aireview.js), uydurma yok. Ekran okuyucu yalnız başlığı duyurur.
  if (review.status === "running") {
    return (
      <div className="ai-review-running notice-card cursor-default">
        <div className="flex min-w-0 items-center gap-[9px]">
          <Loader2 size={13} strokeWidth={2.2} className="flex-none animate-spin text-accent" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-fg-strong" role="status">
            {tx("{who} inceliyor…", { who })}
          </span>
          <Elapsed since={review.startedAt} />
          <span className="flex-none text-[11px] text-fg-faint">{review.crossEngine ? tx("Çapraz motor") : tx("İkinci göz")}</span>
          <button onClick={onCancel} className={btnGhost}>
            {tx("İptal")}
          </button>
        </div>
        <LiveTrace review={review} onJump={onJump} />
      </div>
    );
  }

  if (review.status === "error") {
    return (
      <div className="notice-card cursor-default" role="alert">
        <div className="flex min-w-0 items-start gap-[9px]">
          <i className="status-dot mt-[6px]" data-tone="danger" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <span className="text-[12.5px] leading-[1.5] font-medium text-fg-strong">{tx("AI denetimi yapılamadı")}</span>
            <span className="text-[11px] text-fg-subtle">{who}</span>
          </div>
          <DismissButton onClick={onDismiss} />
        </div>
        {review.error && <span className="selectable pl-[15px] text-[11.5px] leading-[1.5] break-words text-danger-soft">{txKnown(review.error)}</span>}
        {error && <span className="pl-[15px] text-[11.5px] text-danger-soft">{error}</span>}
        {(review.trace?.length ?? 0) > 0 && (
          <div className="pl-[15px]">
            <TraceDetails review={review} onJump={onJump} />
          </div>
        )}
        <div className="flex items-center justify-end">
          <button onClick={rerun} disabled={rerunning} className={btnGhost}>
            {rerunning ? <Loader2 size={11} strokeWidth={2.4} className="animate-spin" /> : <RotateCw size={11} strokeWidth={2} />}
            {tx("Tekrar dene")}
          </button>
        </div>
      </div>
    );
  }

  const counts = { critical: 0, warning: 0, nit: 0 };
  for (const f of review.findings) counts[f.severity]++;
  const verdict =
    review.verdict === "request_changes"
      ? { label: tx("{n} sorun", { n: counts.critical }), className: "border-danger-line bg-danger-tint text-danger-soft", Icon: OctagonAlert }
      : review.verdict === "comment"
        ? { label: tx("{n} öneri", { n: counts.warning + counts.nit }), className: "border-accent-line bg-accent-tint text-accent-hover", Icon: AlertTriangle }
        : { label: tx("Temiz"), className: "border-ok-line bg-ok-tint text-ok-soft", Icon: CircleCheck };
  const chosen = review.findings.filter((f) => selected.has(f.id));

  return (
    <section className="notice-card cursor-default" aria-label={tx("AI denetimi")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-[9px] gap-y-[6px]">
        <span className={`flex h-[22px] flex-none items-center gap-[5px] rounded-[5px] border px-[7px] text-[11px] font-semibold ${verdict.className}`}>
          <verdict.Icon size={12} strokeWidth={2.2} aria-hidden />
          {verdict.label}
        </span>
        <span className="flex min-w-0 flex-[1_1_160px] flex-col">
          <span className="truncate text-[12px] font-medium text-fg" title={who}>
            {tx("AI denetimi")} · {who}
          </span>
          <span className="text-[10.5px] text-fg-faint">{review.crossEngine ? tx("Çapraz motor") : tx("İkinci göz")}</span>
        </span>
        {review.stale && (
          <span className="flex h-[22px] flex-none items-center gap-[5px] rounded-[5px] border border-accent-line bg-accent-tint px-[7px] text-[11px] font-medium text-accent-hover" title={tx("Bu sonuçtan sonra ajan kodu değiştirdi")}>
            <AlertTriangle size={11} strokeWidth={2.2} aria-hidden />
            {tx("Yeni değişiklik var")}
          </span>
        )}
        <span className="flex flex-none items-center gap-[4px]">
          <button onClick={rerun} disabled={rerunning} title={tx("Aynı inceleyiciyle yeniden denetle")} className={review.stale ? btnPrimary : btnGhost}>
            {rerunning ? <Loader2 size={11} strokeWidth={2.4} className="animate-spin" /> : <RotateCw size={11} strokeWidth={2} />}
            {tx("Tekrar denetle")}
          </button>
          {review.findings.length > 0 && (
            <IconButton label={collapsed ? tx("Bulguları göster") : tx("Bulguları gizle")} onClick={() => setCollapsed((c) => !c)}>
              <ChevronDown size={13} strokeWidth={2.2} className={`transition-transform ${collapsed ? "-rotate-90" : ""}`} />
            </IconButton>
          )}
          <DismissButton onClick={onDismiss} />
        </span>
      </div>

      {review.summary && <p className={`selectable text-[12px] leading-[1.55] ${review.stale ? "text-fg-subtle" : "text-fg-soft"}`}>{review.summary}</p>}
      <TraceDetails review={review} onJump={onJump} />

      {!collapsed && review.findings.length > 0 && (
        <>
          <ul className="flex flex-col gap-[2px]">
            {review.findings.map((f) => (
              <FindingRow
                key={f.id}
                finding={f}
                checked={selected.has(f.id)}
                onToggle={() =>
                  setSelected((s) => {
                    const next = new Set(s);
                    if (next.has(f.id)) next.delete(f.id);
                    else next.add(f.id);
                    return next;
                  })
                }
                onJump={() => onJump(f.file, f.line)}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-end gap-[8px]">
            {error && <span className="min-w-0 flex-1 text-[11.5px] leading-[1.4] text-danger-soft">{error}</span>}
            {review.sentAt && !error && (
              <span className="flex min-w-0 flex-1 items-center gap-[5px] text-[11px] text-fg-subtle">
                <Check size={11} strokeWidth={2.4} className="text-ok-soft" aria-hidden />
                {review.autoFixRound > 0 ? tx("Ajana kendiliğinden gönderildi") : tx("Ajana gönderildi")}
              </span>
            )}
            <button
              onClick={() => void act(() => onSend(chosen.map((f) => f.id)), setSending)}
              disabled={sending || chosen.length === 0}
              title={tx("Seçili bulgular işi yapan ajanın terminaline yazılır")}
              className={btnPrimary}
            >
              {sending && <Loader2 size={11} strokeWidth={2.4} className="animate-spin" />}
              {tx("Seçilenleri ajana gönder ({n})", { n: chosen.length })}
            </button>
          </div>
        </>
      )}
      {review.findings.length === 0 && error && <span className="text-[11.5px] text-danger-soft">{error}</span>}
    </section>
  );
}

function FindingRow({ finding: f, checked, onToggle, onJump }: { finding: AiReviewFinding; checked: boolean; onToggle: () => void; onJump: () => void }) {
  const [open, setOpen] = useState(false);
  const sev = SEVERITY[f.severity];
  const where = f.line ? `${f.file}:${f.line}` : f.file;
  return (
    <li className="flex min-w-0 items-start gap-[8px] rounded-[6px] px-[4px] py-[5px] hover:bg-hover">
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        aria-label={tx("Ajana gönderilecekler arasında")}
        className="mt-[3px] h-[13px] w-[13px] flex-none accent-[var(--color-accent)]"
      />
      <span className={`mt-[1px] flex h-[18px] flex-none items-center gap-[4px] rounded-[4px] border px-[5px] text-[10px] font-semibold ${sev.className}`}>
        <sev.Icon size={10} strokeWidth={2.4} aria-hidden />
        {sev.label()}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-[8px] gap-y-[2px]">
          <button onClick={onJump} title={tx("Diff'te bu satıra git")} className="max-w-full truncate font-mono text-[11px] text-info underline-offset-2 hover:underline">
            {where}
          </button>
          <span className="min-w-0 text-[12px] leading-[1.45] font-medium break-words text-fg">{f.title}</span>
        </div>
        {(f.detail || f.suggestion) && (
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-left">
            <span className={`selectable block text-[11.5px] leading-[1.5] break-words text-fg-muted ${open ? "" : "line-clamp-2"}`}>
              {f.detail}
              {open && f.suggestion && (
                <span className="mt-[4px] block text-fg-soft">
                  <span className="text-ok-soft">{tx("Öneri:")}</span> {f.suggestion}
                </span>
              )}
            </span>
            {!open && f.suggestion && <span className="text-[11px] text-fg-faint">{tx("Öneriyi göster")}</span>}
          </button>
        )}
      </div>
    </li>
  );
}

const TRACE_ICON: Record<AiReviewTraceKind, typeof FileText> = { read: FileText, search: Search, list: FolderOpen, thinking: Brain, other: Terminal };

function TraceIcon({ kind }: { kind: AiReviewTraceKind }) {
  const Icon = TRACE_ICON[kind] ?? Terminal;
  return <Icon size={11} strokeWidth={2} className="flex-none text-fg-faint" aria-hidden />;
}

// Geçen süre (0:14), saniyede bir.
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return (
    <span className="flex-none font-mono text-[11px] text-fg-subtle tabular-nums" title={tx("Geçen süre")}>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}

// Adım hedefi: diff'teki dosyaysa tıklanınca diff o dosyaya geçer.
function TraceTarget({ target, diffFiles, onJump, strong }: { target: string; diffFiles: string[]; onJump: (file: string) => void; strong?: boolean }) {
  if (diffFiles.includes(target)) {
    return (
      <button onClick={() => onJump(target)} title={tx("Diff'te bu dosyaya git")} className="min-w-0 truncate font-mono text-[11px] text-info underline-offset-2 hover:underline">
        {target}
      </button>
    );
  }
  return (
    <span className={`selectable min-w-0 truncate font-mono text-[11px] ${strong ? "text-fg-soft" : "text-fg-muted"}`} title={target}>
      {target}
    </span>
  );
}

function TraceRow({ item, startedAt, diffFiles, onJump, latest }: { item: AiReviewTraceItem; startedAt: string; diffFiles: string[]; onJump: (file: string) => void; latest?: boolean }) {
  const offset = Math.max(0, Math.round((Date.parse(item.at) - Date.parse(startedAt)) / 1000));
  return (
    <li className="ai-review-step flex h-[18px] min-w-0 items-center gap-[6px]" data-latest={latest || undefined}>
      <span className="w-[38px] flex-none text-right font-mono text-[10.5px] text-fg-faint tabular-nums">{tx("+{n} sn", { n: offset })}</span>
      <TraceIcon kind={item.kind} />
      <span className={`flex-none text-[11px] ${latest ? "font-medium text-fg-soft" : "text-fg-subtle"}`}>{traceVerb(item.kind)}</span>
      {item.target && <TraceTarget target={item.target} diffFiles={diffFiles} onJump={onJump} strong={latest} />}
    </li>
  );
}

// Sürerken: şu anki adım (yoksa verilen diff), adım listesi (en yeni altta,
// kendiliğinden kayar; adım yokken boş kutu yok) ve inceleyiciye verilen dosyalar.
function LiveTrace({ review, onJump }: { review: AgentAiReview; onJump: (file: string, line?: number) => void }) {
  const trace = review.trace ?? [];
  const diffFiles = review.diffFiles ?? [];
  const now = review.currentTrace;
  const [showDiff, setShowDiff] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [trace.length]);
  if (!now && diffFiles.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-[6px] pl-[22px]">
      <div className="flex h-[18px] min-w-0 items-center gap-[6px] text-[11.5px]">
        {now ? (
          <>
            <TraceIcon kind={now.kind} />
            <span className="flex-none text-fg-subtle">
              {traceVerb(now.kind)}
              {now.target ? ":" : "…"}
            </span>
            {now.target && <TraceTarget target={now.target} diffFiles={diffFiles} onJump={onJump} strong />}
          </>
        ) : (
          <span className="text-fg-subtle">{tx("Diff'teki {n} dosya inceleniyor…", { n: diffFiles.length })}</span>
        )}
      </div>
      {trace.length > 0 && (
        <ol ref={listRef} className="ai-review-trace flex max-h-[96px] flex-col gap-[2px] overflow-y-auto rounded-[6px] border border-line bg-field px-[6px] py-[4px]" aria-label={tx("Adımlar")}>
          {trace.map((item, i) => (
            <TraceRow key={i} item={item} startedAt={review.startedAt} diffFiles={diffFiles} onJump={onJump} latest={i === trace.length - 1} />
          ))}
        </ol>
      )}
      {diffFiles.length > 0 && (
        <div className="flex min-w-0 flex-col gap-[4px]">
          <button onClick={() => setShowDiff((o) => !o)} aria-expanded={showDiff} className="flex items-center gap-[3px] self-start text-[11px] text-fg-faint transition-colors hover:text-fg-subtle">
            <ChevronRight size={11} strokeWidth={2.2} className={`transition-transform ${showDiff ? "rotate-90" : ""}`} aria-hidden />
            {tx("Verilen diff ({n})", { n: diffFiles.length })}
          </button>
          {showDiff && <FileChips files={diffFiles} diffFiles={diffFiles} onJump={onJump} />}
        </div>
      )}
    </div>
  );
}

function FileChips({ files, diffFiles, onJump }: { files: string[]; diffFiles: string[]; onJump: (file: string) => void }) {
  return (
    <ul className="flex min-w-0 flex-wrap gap-[4px]">
      {files.map((f) => (
        <li key={f} className="flex h-[20px] max-w-full min-w-0 items-center rounded-[4px] border border-line bg-surface px-[6px]">
          <TraceTarget target={f} diffFiles={diffFiles} onJump={onJump} />
        </li>
      ))}
    </ul>
  );
}

// Bitince: tek satırlık katlanabilir "İnceleme izi" (varsayılan kapalı) — süre,
// verilen dosya sayısı, okunan ek dosyalar; açınca dosyalar ve adım geçmişi.
// Canlı izden önceki kayıtlarda (diffFiles yok) hiç görünmez.
function TraceDetails({ review, onJump }: { review: AgentAiReview; onJump: (file: string, line?: number) => void }) {
  const [open, setOpen] = useState(false);
  if (!review.diffFiles) return null;
  const diffFiles = review.diffFiles;
  const trace = review.trace ?? [];
  const inspected = review.inspectedFiles ?? [];
  const extra = extraInspectedFiles(review);
  const parts: string[] = [];
  if (review.finishedAt) parts.push(durationText(Date.parse(review.finishedAt) - Date.parse(review.startedAt)));
  parts.push(tx("{n} değişen dosya", { n: diffFiles.length }));
  if (extra.length > 0) parts.push(tx("{n} ek dosya okundu", { n: extra.length }));
  else if (trace.length === 0) parts.push(tx("yalnız diff incelendi"));
  else parts.push(tx("{n} adım", { n: trace.length }));
  return (
    <div className="flex min-w-0 flex-col gap-[6px]">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 items-center gap-[4px] self-start text-left text-[11px] text-fg-faint transition-colors hover:text-fg-subtle">
        <ChevronRight size={11} strokeWidth={2.2} className={`flex-none transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
        <span className="min-w-0 truncate">
          {tx("İnceleme izi")} · {parts.join(" · ")}
        </span>
      </button>
      {open && (
        <div className="flex min-w-0 flex-col gap-[8px] rounded-[6px] border border-line bg-field px-[8px] py-[7px]">
          <TraceGroup title={tx("Değişen dosyalar")}>
            <FileChips files={diffFiles} diffFiles={diffFiles} onJump={onJump} />
          </TraceGroup>
          {inspected.length > 0 && (
            <TraceGroup title={tx("Okunan dosyalar")}>
              <FileChips files={inspected} diffFiles={diffFiles} onJump={onJump} />
            </TraceGroup>
          )}
          {trace.length > 0 && (
            <TraceGroup title={tx("Adımlar")}>
              <ol className="flex max-h-[160px] flex-col gap-[2px] overflow-y-auto">
                {trace.map((item, i) => (
                  <TraceRow key={i} item={item} startedAt={review.startedAt} diffFiles={diffFiles} onJump={onJump} />
                ))}
              </ol>
            </TraceGroup>
          )}
        </div>
      )}
    </div>
  );
}

function TraceGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-[4px]">
      <span className="text-[10.5px] font-medium tracking-wide text-fg-faint uppercase">{title}</span>
      {children}
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-[5px] text-fg-faint transition-colors hover:bg-hover-strong hover:text-fg-soft">
      {children}
    </button>
  );
}

function DismissButton({ onClick }: { onClick: () => void }) {
  return (
    <IconButton label={tx("Kapat")} onClick={onClick}>
      <X size={12} strokeWidth={2} />
    </IconButton>
  );
}
