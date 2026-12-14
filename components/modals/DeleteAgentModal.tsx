"use client";

import { useState } from "react";
import { TriangleAlert, X } from "lucide-react";
import type { Agent, AgentChanges } from "@/types";
import { tx } from "@/lib/i18n";

interface DeleteAgentModalProps {
  agent: Agent;
  /** null: değişiklikler ölçülemedi — iş olup olmadığı bilinmiyor. */
  changes: AgentChanges | null;
  onReview: () => void;
  /** Hata fırlatırsa pencere mesajı gösterir, ajan silinmez. */
  onDiscardAndDelete: () => Promise<void>;
  onDeleteAnyway: () => void;
  onClose: () => void;
}

// Ajan silinirken kopyasında ana koda girmemiş iş varsa açılır (2026-11-07).
// Silme kopyaya dokunmaz; uyarı olmadan iş diskte kalıp uygulamadan
// görünmez oluyordu. "İşi at" DiffViewerModal'daki "Değişiklikleri at"la
// aynı iki tıklamalık onayı kullanır.
export function DeleteAgentModal({ agent, changes, onReview, onDiscardAndDelete, onDeleteAnyway, onClose }: DeleteAgentModalProps) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function discardAndDelete() {
    setPending(true);
    setError(null);
    try {
      await onDiscardAndDelete();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPending(false);
      setConfirmDiscard(false);
    }
  }

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center modal-scrim">
      <div onClick={onClose} className="absolute inset-0" />
      <div className="relative flex w-[440px] flex-col overflow-hidden modal-card">
        <div className="flex flex-none items-center gap-[10px] border-b border-line-soft p-[16px_18px_14px]">
          <span className="font-display text-[11.5px] font-semibold tracking-[.11em] text-fg-subtle uppercase">{tx("Ajanı sil")}</span>
          <span className="flex-1" />
          <button onClick={onClose} className="flex h-[26px] w-[26px] items-center justify-center rounded-control transition-colors hover:bg-hover-strong">
            <X size={12} strokeWidth={2.2} className="text-fg-subtle" />
          </button>
        </div>

        <div className="flex gap-[12px] p-[18px]">
          <TriangleAlert size={18} strokeWidth={1.9} className="mt-px flex-none text-danger-soft" />
          <div className="flex min-w-0 flex-col gap-[8px]">
            {changes ? (
              <>
                <span className="text-[13px] font-medium leading-[1.45] text-fg-strong">
                  {tx("{name} ajanının onaylanmamış işi var.", { name: agent.name })}
                </span>
                <span className="font-mono text-[11.5px] text-fg-muted">
                  {tx("{n} dosya", { n: changes.files })} · <span className="text-ok-soft">+{changes.additions}</span>{" "}
                  <span className="text-danger-soft">-{changes.deletions}</span>
                </span>
                <span className="text-[11.5px] leading-[1.5] text-fg-subtle">
                  {tx("Bu iş henüz ana koda girmedi. Ajanı silersen uygulamadan bir daha ulaşamazsın. Önce inceleyip onaylayabilir ya da işi atıp silebilirsin.")}
                </span>
              </>
            ) : (
              <>
                <span className="text-[13px] font-medium leading-[1.45] text-fg-strong">
                  {tx("{name} ajanının değişiklikleri okunamadı.", { name: agent.name })}
                </span>
                <span className="text-[11.5px] leading-[1.5] text-fg-subtle">
                  {tx("Onaylanmamış bir işi olup olmadığı bilinmiyor. Silersen olası iş uygulamadan bir daha görünmez.")}
                </span>
              </>
            )}
            <span className="text-[11px] leading-[1.5] text-fg-faint">{tx("Ajanın görevleri ve raporları da silinir.")}</span>
          </div>
        </div>

        <div className="flex flex-none items-center gap-[10px] border-t border-line-soft bg-sunken p-[12px_18px]">
          {error && <span className="flex-1 text-[11.5px] leading-[1.4] text-danger-soft">{error}</span>}
          {!error && <span className="flex-1" />}
          <button
            onClick={onClose}
            disabled={pending}
            className="flex h-[32px] items-center rounded-control border border-line px-[14px] text-[12px] font-medium text-fg-muted transition-colors hover:bg-hover-strong disabled:opacity-60"
          >
            {tx("Vazgeç")}
          </button>
          {changes ? (
            <>
              <button
                onClick={() => (confirmDiscard ? discardAndDelete() : setConfirmDiscard(true))}
                onMouseLeave={() => setConfirmDiscard(false)}
                disabled={pending}
                title={tx("Ajanın kopyasındaki tüm değişiklikler silinir, sonra ajan silinir")}
                className="flex h-[32px] items-center rounded-control border border-danger-line px-[14px] text-[12px] font-medium text-danger-soft transition-colors hover:bg-danger-tint disabled:opacity-60"
              >
                {pending ? tx("Siliniyor…") : confirmDiscard ? tx("Emin misin? Geri alınamaz") : tx("İşi at ve sil")}
              </button>
              <button
                autoFocus
                onClick={onReview}
                disabled={pending}
                className="flex h-[32px] items-center rounded-control bg-accent px-[16px] text-[12px] font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {tx("Önce incele")}
              </button>
            </>
          ) : (
            <button
              onClick={onDeleteAnyway}
              className="flex h-[32px] items-center rounded-control border border-danger-line px-[14px] text-[12px] font-medium text-danger-soft transition-colors hover:bg-danger-tint"
            >
              {tx("Yine de sil")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
