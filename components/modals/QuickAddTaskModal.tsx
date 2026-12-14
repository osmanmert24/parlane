"use client";

import { useState } from "react";
import { ListChecks, ShieldCheck, X } from "lucide-react";
import { cliLabel, engineFeatures } from "@/lib/agentOptions";
import { shortcutLabel } from "@/lib/platform";
import type { Agent, AiReviewMode } from "@/types";
import { initials } from "@/lib/status";
import { tx } from "@/lib/i18n";

interface QuickAddTaskModalProps {
  agents: Agent[];
  defaultAgentId: string;
  /**
   * start: true → oluşturulur ve ajan boşsa hemen başlar; false → sadece sıraya eklenir.
   * planFirst: ajan önce plan modunda başlar, planı onaylatır.
   * aiReview: iş bitince değişiklik AI ile denetlenir (genel ayar "Elle" olsa da).
   */
  onCreate: (title: string, agentId: string, start: boolean, planFirst: boolean, aiReview: boolean) => void;
  /** Ayarlar'daki AI denetim modu: "auto"da her iş zaten denetlenir. */
  aiReviewMode: AiReviewMode;
  onClose: () => void;
}

// ⌘K ile açılan hızlı iş verme — "Task yok" boş durumunun ve global
// kısayolun ortak hedefi. AddAgentModal'ın
// aksine tek adım: metin + agent. Varsayılan agent aktif olan (2026-12-05'e
// kadar Lider'di; roller kalktı). Varsayılan eylem "oluştur ve başlat":
// eskiden task sadece sıraya düşüyor, kullanıcı terminalde hiçbir şey
// olmadığını görüyordu.
export function QuickAddTaskModal({ agents, defaultAgentId, onCreate, aiReviewMode, onClose }: QuickAddTaskModalProps) {
  const [title, setTitle] = useState("");
  const [agentId, setAgentId] = useState(defaultAgentId);
  // "Önce plan": Claude Code'un kendi plan modu — ajan sadece okur, bir plan
  // sunar; board'dan ya da terminalden onaylanınca uygular.
  const [planFirst, setPlanFirst] = useState(false);
  // "Bitince denetle" (2026-12-05): bu iş
  // için AI denetimi; genel mod Otomatik ise zaten açık, kutu bilgi verir.
  const [aiReview, setAiReview] = useState(false);
  const reviewOn = aiReviewMode === "auto" || aiReview;

  const selected = agents.find((a) => a.id === agentId);
  // Codex'in plan modu yok (lib/agentOptions engineFeatures).
  const canPlan = !selected || engineFeatures(selected.cli).planFirst;

  function submit(start: boolean) {
    const trimmed = title.trim();
    if (!trimmed) return;
    onCreate(trimmed, agentId, start, planFirst && canPlan, aiReview && aiReviewMode !== "auto");
  }

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center modal-scrim">
      <div onClick={onClose} className="absolute inset-0" />
      <div className="relative flex w-[480px] flex-col overflow-hidden modal-card">
        <div className="flex flex-none items-center gap-[10px] border-b border-line-soft p-[16px_18px_14px]">
          <span className="font-display text-[11.5px] font-semibold tracking-[.11em] text-fg-subtle uppercase">{tx("Yeni iş")}</span>
          <span className="rounded-[5px] border border-line bg-raised px-[6px] py-px font-mono text-[10px] text-fg-faint">{shortcutLabel("K")}</span>
          <span className="flex-1" />
          <button onClick={onClose} className="flex h-[26px] w-[26px] items-center justify-center rounded-control transition-colors hover:bg-hover-strong">
            <X size={12} strokeWidth={2.2} className="text-fg-subtle" />
          </button>
        </div>

        <div className="flex flex-col gap-[16px] p-[18px]">
          <div className="flex flex-col gap-[6px]">
            <textarea
              autoFocus
              rows={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit(true);
                }
                if (e.key === "Escape") onClose();
              }}
              placeholder={tx("Ne yapılması gerekiyor?")}
              className="resize-none rounded-card border border-line bg-field px-[13px] py-[10px] text-[13.5px] leading-[1.45] text-fg-strong outline-none transition-colors placeholder:text-fg-ghost focus:border-accent"
            />
            <span className="text-[10.5px] text-fg-faint">
              {tx("Ajan işi kendi worktree'sinde yapar, bitirince kanıtıyla incelemeye gönderir.")}
              {" "}
              {tx("Enter: başlat · Shift+Enter: yeni satır")}
            </span>
          </div>

          {canPlan && (
            <label
              className="flex cursor-pointer items-center gap-[10px] rounded-card border p-[9px_12px] transition-colors hover:border-line-strong"
              style={{ background: planFirst ? "var(--color-accent-tint)" : "var(--color-field)", borderColor: planFirst ? "var(--color-accent)" : "var(--color-line-soft)" }}
            >
              <ListChecks size={14} strokeWidth={1.9} className="flex-none" style={{ color: planFirst ? "var(--color-accent-soft)" : "var(--color-fg-subtle)" }} />
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="text-[12.5px] font-medium" style={{ color: planFirst ? "var(--color-accent-soft)" : "var(--color-fg)" }}>
                  {tx("Önce plan")}
                </span>
                <span className="text-[10.5px] text-fg-faint">{tx("Ajan önce sadece okur ve plan sunar; onaylayınca uygular.")}</span>
              </div>
              <input type="checkbox" checked={planFirst} onChange={(e) => setPlanFirst(e.target.checked)} className="h-[15px] w-[15px] accent-accent" />
            </label>
          )}

          <label
            className={`flex items-center gap-[10px] rounded-card border p-[9px_12px] transition-colors ${aiReviewMode === "auto" ? "cursor-default" : "cursor-pointer hover:border-line-strong"}`}
            style={{ background: reviewOn ? "var(--color-accent-tint)" : "var(--color-field)", borderColor: reviewOn ? "var(--color-accent)" : "var(--color-line-soft)" }}
          >
            <ShieldCheck size={14} strokeWidth={1.9} className="flex-none" style={{ color: reviewOn ? "var(--color-accent-soft)" : "var(--color-fg-subtle)" }} />
            <div className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="text-[12.5px] font-medium" style={{ color: reviewOn ? "var(--color-accent-soft)" : "var(--color-fg)" }}>
                {tx("Bitince denetle")}
              </span>
              <span className="text-[10.5px] text-fg-faint">
                {aiReviewMode === "auto"
                  ? tx("Ayarlar'da otomatik denetim açık — her iş bitince denetlenir.")
                  : tx("İş bitince başka bir ajan ya da motor salt okunur denetler; kritik sorun varsa otomatik birleştirme durur.")}
              </span>
            </div>
            <input
              type="checkbox"
              checked={reviewOn}
              disabled={aiReviewMode === "auto"}
              onChange={(e) => setAiReview(e.target.checked)}
              className="h-[15px] w-[15px] accent-accent"
            />
          </label>

          <div className="flex flex-col gap-[8px]">
            <span className="text-[11px] font-medium tracking-[.08em] text-fg-subtle uppercase">{tx("Atanan agent")}</span>
            <div className="grid grid-cols-2 gap-[8px]">
              {agents.map((a) => {
                const on = a.id === agentId;
                return (
                  <div
                    key={a.id}
                    onClick={() => setAgentId(a.id)}
                    className="flex cursor-pointer items-center gap-[9px] rounded-card border p-[9px_11px] transition-colors hover:border-line-strong"
                    style={{ background: on ? "var(--color-accent-tint)" : "var(--color-field)", borderColor: on ? "var(--color-accent)" : "var(--color-line-soft)" }}
                  >
                    <div className="flex h-[28px] w-[28px] flex-none items-center justify-center rounded-card border border-line bg-raised font-display text-[11px] font-semibold text-fg-soft">
                      {initials(a.name)}
                    </div>
                    <div className="flex min-w-0 flex-col gap-px">
                      <span
                        className="overflow-hidden text-[12.5px] text-ellipsis whitespace-nowrap"
                        style={{ fontWeight: on ? 600 : 500, color: on ? "var(--color-accent-soft)" : "var(--color-fg)" }}
                      >
                        {a.name}
                      </span>
                      <span className="overflow-hidden text-[10.5px] text-ellipsis whitespace-nowrap text-fg-subtle">{cliLabel(a.cli)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-none items-center gap-[8px] border-t border-line-soft bg-sunken p-[14px_18px]">
          <span className="flex-1" />
          <button
            onClick={onClose}
            className="flex h-[32px] items-center rounded-control border border-line px-[14px] text-[12px] font-medium text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            {tx("Vazgeç")}
          </button>
          <button
            onClick={() => submit(false)}
            disabled={!title.trim()}
            className="flex h-[32px] items-center rounded-control border border-line px-[14px] text-[12px] font-medium text-fg-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-40"
          >
            {tx("Sıraya ekle")}
          </button>
          <button
            onClick={() => submit(true)}
            disabled={!title.trim()}
            className="flex h-[32px] items-center rounded-control bg-accent px-[16px] text-[12px] font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-40"
          >
            {tx("Oluştur ve başlat")}
          </button>
        </div>
      </div>
    </div>
  );
}
