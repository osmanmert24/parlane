"use client";

import { useState } from "react";
import { GitCommit, X } from "lucide-react";
import type { Agent, AgentAiReview, AiReviewerTarget, DiffLineTarget, EngineAccount, TaskReport } from "@/types";
import { DiffExplorer } from "@/components/diff/DiffExplorer";
import { AiReviewCard } from "@/components/diff/AiReviewCard";
import { ReviewerPicker } from "@/components/diff/ReviewerPicker";
import { useAgentDiff } from "@/lib/useAgentDiff";
import { findingCountsOf, targetOfReview } from "@/lib/aiReview";
import { tx } from "@/lib/i18n";

interface DiffViewerModalProps {
  agent: Agent;
  /** İncelemedeki görevin başlığı (varsa) — terminalden verilen işte yok. */
  title?: string;
  /** Ajanın gorevi_tamamla raporu (varsa). */
  report?: TaskReport;
  onApprove: () => Promise<void>;
  onDiscard: () => Promise<void>;
  onClose: () => void;
  /** md/pdf/resim dosyasını ajanın kopyasından Belge sekmesinde açar (onaylamadan okumak için). */
  onOpenDoc: (path: string) => void;
  /** AI kod denetimi: başlıkta seçici, diff'in üstünde sonuç (Takip ayrıntısıyla aynı). */
  ai: AiReviewControls;
}

export interface AiReviewControls {
  review: AgentAiReview | undefined;
  agents: Agent[];
  accounts: EngineAccount[] | undefined;
  target: AiReviewerTarget;
  onRun: (target?: AiReviewerTarget) => Promise<void>;
  onCancel: () => void;
  onDismiss: () => void;
  onSend: (findingIds: string[]) => Promise<void>;
}

type Action = "approve" | "discard" | null;

// `review:diff` her açılışta canlı `git diff` çalıştırıyor (Kısıt #6 —
// SQLite'a cache'lenmiyor, her zaman gerçek çalışma ağacı). Üstteki özet +
// dosya listesi görev raporu yerine geçer — ayrı bir tip eklenmedi çünkü "hatalar" alanı için ölçülebilir bir kaynak yok (Kısıt #6),
// geri kalanı zaten Task.lastStep + FileDiff[]'in birleşiminden ibaret.
//
// Takip paneli (2026-10-28): inceleme ajan başına — ajanın worktree'sindeki
// tüm değişiklik (görev olsun olmasın). "Reddet" yerine "Değişiklikleri at":
// worktree geri sarılır, ajan ve oturumu kalır.
//
// 2026-12-04: pencere ekrana göre genişler
// (sabit 880px'te kod ~620px'e sıkışıyordu), başlıkta toplam değişim, dosya
// listesinde ad üstte / klasör altta, satır numaraları, Birleşik ↔ Yan yana
// ve hafif sözdizimi renklendirme (lib/syntax.ts).
//
// 2026-12-05: dosya listesi ve diff
// görünümü components/diff/DiffExplorer.tsx'e taşındı — Takip ayrıntısındaki
// gömülü diff ile aynı bileşen.
export function DiffViewerModal({ agent, title, report, onApprove, onDiscard, onClose, onOpenDoc, ai }: DiffViewerModalProps) {
  const [pending, setPending] = useState<Action>(null);
  const [jump, setJump] = useState<DiffLineTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Pencere ajan başına açılır (çağıran key={agent.id} veriyor): açılışta bir kez okunur.
  const { diffs, loading: diffLoading, error: diffError, refresh } = useAgentDiff(agent.id, "open");

  const totals = (diffs ?? []).reduce((t, d) => ({ add: t.add + d.additions, del: t.del + d.deletions }), { add: 0, del: 0 });

  async function run(action: Action, fn: () => Promise<void>) {
    setPending(action);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center modal-scrim">
      <div onClick={onClose} className="absolute inset-0" />
      <div className="relative flex h-[min(820px,calc(100dvh-48px))] w-[min(1160px,calc(100vw-48px))] flex-col overflow-hidden modal-card">
        <div className="flex flex-none items-center gap-[10px] border-b border-line-soft p-[16px_18px_14px]">
          <GitCommit size={13} strokeWidth={1.9} className="text-fg-subtle" />
          <span className="font-display text-[11.5px] font-semibold tracking-[.11em] text-fg-subtle uppercase">
            {tx("Değişiklikleri incele")}
          </span>
          <span className="overflow-hidden text-[12.5px] text-ellipsis whitespace-nowrap text-fg">
            {agent.name}
            {title && <span className="text-fg-subtle"> · {title}</span>}
          </span>
          {diffs && diffs.length > 0 && (
            <span className="flex-none font-mono text-[11px] whitespace-nowrap text-fg-faint">
              {tx("{n} dosya", { n: diffs.length })} · <span className="text-ok-soft">+{totals.add}</span>{" "}
              <span className="text-danger-soft">−{totals.del}</span>
            </span>
          )}
          <span className="flex-1" />
          {diffs && diffs.length > 0 && <ReviewerPicker author={agent} agents={ai.agents} accounts={ai.accounts} review={ai.review} target={ai.target} onRun={ai.onRun} />}
          <button onClick={onClose} className="flex h-[26px] w-[26px] items-center justify-center rounded-control transition-colors hover:bg-hover-strong">
            <X size={12} strokeWidth={2.2} className="text-fg-subtle" />
          </button>
        </div>

        {report && <ReportPanel report={report} />}

        {ai.review && (
          <div className="max-h-[40%] flex-none overflow-y-auto border-b border-line-soft p-[12px_18px]">
            <AiReviewCard
              key={ai.review.startedAt}
              review={ai.review}
              onJump={(file, line) => setJump((j) => ({ file, line, seq: (j?.seq ?? 0) + 1 }))}
              onRerun={() => ai.onRun(targetOfReview(ai.review!))}
              onCancel={ai.onCancel}
              onDismiss={ai.onDismiss}
              onSend={ai.onSend}
            />
          </div>
        )}

        {/* Okunamazsa DiffExplorer gövdesinde hata ve "Tekrar dene"; Yenile ajan hâlâ çalışıyorsa diye. */}
        <DiffExplorer
          variant="modal"
          diffs={diffs}
          error={diffError}
          onRefresh={refresh}
          refreshing={diffLoading}
          onOpenDoc={onOpenDoc}
          jumpTo={jump}
          findingCountsByFile={findingCountsOf(ai.review)}
        />

        <div className="flex flex-none items-center gap-[10px] border-t border-line-soft bg-sunken p-[12px_18px]">
          {error && <span className="flex-1 text-[11.5px] leading-[1.4] text-danger-soft">{error}</span>}
          {!error && <span className="flex-1" />}
          {diffs && diffs.length > 0 && (
            <button
              onClick={() => (confirmDiscard ? run("discard", () => onDiscard()) : setConfirmDiscard(true))}
              onMouseLeave={() => setConfirmDiscard(false)}
              disabled={pending !== null}
              title={tx("Ajanın kopyasındaki tüm değişiklikler silinir; ajan ve oturumu kalır")}
              className="flex h-[32px] items-center rounded-control border border-danger-line px-[14px] text-[12px] font-medium text-danger-soft transition-colors hover:bg-danger-tint disabled:opacity-60"
            >
              {pending === "discard" ? tx("Atılıyor…") : confirmDiscard ? tx("Emin misin? Geri alınamaz") : tx("Değişiklikleri at")}
            </button>
          )}
          <button
            onClick={() => run("approve", () => onApprove())}
            disabled={pending !== null}
            className="flex h-[32px] items-center rounded-control bg-accent px-[16px] text-[12px] font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {pending === "approve" ? tx("Birleştiriliyor…") : tx("Onayla ve ana koda al")}
          </button>
        </div>
      </div>
    </div>
  );
}

// Ajanın gorevi_tamamla / hedefi_tamamla ile verdiği kapanış raporu. Kısıt #6:
// bu bir ölçüm değil AJANIN BEYANI — başlıkta öyle yazıyor. Kanıt
// satırları ajanın yapıştırdığı komut çıktısı; asıl doğrulama aşağıdaki
// gerçek diff.
function ReportPanel({ report }: { report: TaskReport }) {
  return (
    <div className="flex max-h-[240px] flex-none flex-col gap-[10px] overflow-y-auto border-b border-line-soft p-[12px_18px]">
      <div className="flex items-center gap-[8px]">
        <span className="text-[10px] font-medium tracking-[.08em] text-fg-faint uppercase">{tx("Ajanın raporu")}</span>
        <span className="text-[10px] text-fg-ghost">{tx("— ajanın beyanı; asıl kanıt aşağıdaki diff")}</span>
      </div>
      <p className="selectable text-[12px] leading-[1.55] whitespace-pre-wrap text-fg-soft">{report.summary}</p>
      {report.evidence.length > 0 && (
        <div className="flex flex-col gap-[4px]">
          {report.evidence.map((ev, i) => (
            <details key={i} className="rounded-[7px] border border-line-soft bg-field">
              <summary className="cursor-pointer px-[9px] py-[5px] font-mono text-[11px] text-fg-muted">$ {ev.command}</summary>
              <pre className="selectable max-h-[160px] overflow-auto border-t border-line-soft px-[9px] py-[6px] font-mono text-[10.5px] leading-[1.5] whitespace-pre-wrap text-fg-subtle">
                {ev.output}
              </pre>
            </details>
          ))}
        </div>
      )}
      {report.risks && (
        <div className="text-[11.5px] leading-[1.5]">
          <span className="text-accent">{tx("Riskler:")} </span>
          <span className="text-fg-muted">{report.risks}</span>
        </div>
      )}
      {report.openQuestions && (
        <div className="text-[11.5px] leading-[1.5]">
          <span className="text-info">{tx("Açık sorular:")}{" "}</span>
          <span className="text-fg-muted">{report.openQuestions}</span>
        </div>
      )}
    </div>
  );
}
