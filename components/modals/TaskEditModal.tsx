"use client";

import { useState } from "react";
import { Terminal, Trash2, X } from "lucide-react";
import type { Agent, Task, TaskColumn } from "@/types";
import { COLUMN_META, COLUMN_ORDER, formatCost, initials } from "@/lib/status";
import { cliLabel } from "@/lib/agentOptions";
import { tx } from "@/lib/i18n";

interface TaskEditModalProps {
  task: Task;
  column: TaskColumn;
  assignedAgentId: string;
  agents: Agent[];
  onAssign: (agentId: string) => void;
  onChangeColumn: (column: TaskColumn) => void;
  /** Atanan agent'ın başka bir "working" task'ı zaten var mı — varsa "Devam eden"e geçiş engellenir. */
  agentBusy: boolean;
  onFeedback: (feedback: string) => void;
  onStopAndEdit: () => void;
  onOpenTerminal: () => void;
  onDelete: () => void;
  onClose: () => void;
}

// Düzenleme kuralı: "working" kilitli — atama/kolon değişmez,
// önce "Durdur ve düzenle" ile oturum durdurulup "queued"ya alınmalı.
// "review"da başlığa dokunulmaz, sadece ayrı bir geri bildirim alanı var.
export function TaskEditModal({
  task,
  column,
  assignedAgentId,
  agents,
  onAssign,
  onChangeColumn,
  agentBusy,
  onFeedback,
  onStopAndEdit,
  onOpenTerminal,
  onDelete,
  onClose,
}: TaskEditModalProps) {
  const [feedbackDraft, setFeedbackDraft] = useState(task.feedback ?? "");
  const locked = column === "working";

  const stats = [
    { k: "Token", v: task.tokens },
    { k: tx("Maliyet"), v: formatCost(task.costUsd), muted: task.costUsd === undefined },
    { k: tx("Süre"), v: task.elapsed },
  ];

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center modal-scrim">
      <div onClick={onClose} className="absolute inset-0" />
      <div className="relative flex max-h-[640px] w-[560px] flex-col overflow-hidden modal-card">
        <div className="flex flex-none items-center gap-[10px] border-b border-line-soft p-[16px_18px_14px]">
          <span className="font-display text-[11.5px] font-semibold tracking-[.11em] text-fg-subtle uppercase">{tx("Task düzenle")}</span>
          <span className="font-mono text-[10.5px] text-fg-ghost">{task.id.toUpperCase()}</span>
          <span className="flex-1" />
          <button onClick={onClose} className="flex h-[26px] w-[26px] items-center justify-center rounded-control transition-colors hover:bg-hover-strong">
            <X size={12} strokeWidth={2.2} className="text-fg-subtle" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-[18px] overflow-y-auto p-[18px]">
          <Field label={tx("Başlık")}>
            <div className="flex h-[40px] items-center rounded-card border border-line bg-field px-[13px] font-display text-[14px] font-semibold tracking-[-0.015em] text-fg-strong transition-colors hover:border-accent">
              {task.title}
            </div>
          </Field>

          <Field label={tx("Atanan agent")}>
            <div className="grid grid-cols-2 gap-[8px]" style={locked ? { opacity: 0.5, pointerEvents: "none" } : undefined}>
              {agents.map((a) => {
                const on = a.id === assignedAgentId;
                return (
                  <div
                    key={a.id}
                    onClick={() => onAssign(a.id)}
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
                    <span className="flex-1" />
                    <span
                      className="h-[14px] w-[14px] flex-none rounded-full"
                      style={{ background: on ? "var(--color-accent)" : "transparent", boxShadow: `inset 0 0 0 ${on ? "4px" : "1.5px"} ${on ? "var(--color-accent-text)" : "var(--color-line-strong)"}` }}
                    />
                  </div>
                );
              })}
            </div>
          </Field>

          <Field label={tx("Durum")}>
            {locked ? (
              <div className="flex items-center justify-between gap-[10px] rounded-card border border-accent-line bg-accent-tint p-[10px_12px]">
                <span className="text-[12px] text-accent-soft">{tx("Task çalışıyor, düzenlemeden önce durdurulmalı.")}</span>
                <button
                  onClick={onStopAndEdit}
                  className="flex-none rounded-[7px] bg-accent px-[11px] py-[6px] text-[11.5px] font-semibold text-accent-text transition-colors hover:bg-accent-hover"
                >
                  {tx("Durdur ve düzenle")}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-[6px]">
                {COLUMN_ORDER.map((c) => {
                  const on = column === c;
                  const disabled = c === "working" && agentBusy;
                  return (
                    <div
                      key={c}
                      onClick={() => !disabled && onChangeColumn(c)}
                      title={disabled ? tx("Bu agent'ın zaten devam eden bir task'ı var") : undefined}
                      className="rounded-control px-[12px] py-[6px] text-[12px] transition-colors"
                      style={{
                        fontWeight: on ? 600 : 500,
                        background: on ? "var(--color-accent)" : "var(--color-field)",
                        color: on ? "var(--color-accent-text)" : disabled ? "var(--color-line-strong)" : "var(--color-fg-muted)",
                        boxShadow: `inset 0 0 0 1px ${on ? "var(--color-accent)" : "var(--color-line)"}`,
                        cursor: disabled ? "not-allowed" : "pointer",
                        opacity: disabled ? 0.6 : 1,
                      }}
                    >
                      {COLUMN_META[c].label}
                    </div>
                  );
                })}
              </div>
            )}
          </Field>

          <Field label={tx("Son adım")}>
            <div className="rounded-card border border-line-soft bg-field p-[12px_13px] text-[12.5px] leading-[1.6] text-fg-muted" style={{ textWrap: "pretty" }}>
              {task.lastStep}
            </div>
          </Field>

          {column === "review" && (
            <Field label={tx("Geri bildirim")}>
              <textarea
                value={feedbackDraft}
                onChange={(e) => setFeedbackDraft(e.target.value)}
                onBlur={() => {
                  if (feedbackDraft !== (task.feedback ?? "")) onFeedback(feedbackDraft);
                }}
                placeholder={tx("Agent'a değişiklik isteği yaz...")}
                rows={3}
                className="resize-none rounded-card border border-line bg-field p-[11px_12px] text-[12.5px] leading-[1.5] text-fg outline-none transition-colors placeholder:text-fg-ghost focus:border-accent"
              />
            </Field>
          )}

          <div className="grid grid-cols-3 gap-[8px]">
            {stats.map((s) => (
              <div key={s.k} className="flex flex-col gap-[4px] rounded-card border border-line-soft bg-field p-[11px_12px]">
                <span className="text-[10px] font-medium tracking-[.08em] text-fg-faint uppercase">{s.k}</span>
                <span className={`font-mono text-[13px] ${s.muted ? "font-sans text-fg-ghost italic" : "text-fg"}`}>{s.v}</span>
              </div>
            ))}
          </div>

          {task.files.length > 0 && (
            <Field label={tx("Değişen dosyalar")}>
              <div className="flex flex-col gap-[5px]">
                {task.files.map((f) => (
                  <div key={f} className="flex items-center gap-[8px] rounded-card border border-line-soft bg-field p-[7px_11px]">
                    <span className="h-[12px] w-[2px] flex-none rounded-[1px] bg-accent" />
                    <span className="overflow-hidden font-mono text-[11px] text-ellipsis whitespace-nowrap text-fg-muted">{f}</span>
                  </div>
                ))}
              </div>
            </Field>
          )}
        </div>

        <div className="flex flex-none items-center gap-[8px] border-t border-line-soft bg-sunken p-[14px_18px]">
          <button
            onClick={() => {
              if (window.confirm(tx("\"{title}\" silinsin mi? Bu geri alınamaz.", { title: task.title }))) onDelete();
            }}
            title={tx("Task'ı sil")}
            className="flex h-[32px] w-[32px] items-center justify-center rounded-control border border-line bg-raised transition-colors hover:border-danger hover:text-danger"
          >
            <Trash2 size={13} strokeWidth={2} className="text-fg-muted" />
          </button>
          <button
            onClick={onOpenTerminal}
            className="flex h-[32px] items-center gap-[7px] rounded-control border border-line bg-raised px-[13px] text-[12px] font-medium text-fg transition-colors hover:border-accent"
          >
            <Terminal size={12} strokeWidth={2} className="text-fg-muted" />
            Terminal
          </button>
          <span className="flex-1" />
          <button
            onClick={onClose}
            className="flex h-[32px] items-center rounded-control border border-line px-[14px] text-[12px] font-medium text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            {tx("Vazgeç")}
          </button>
          <button onClick={onClose} className="flex h-[32px] items-center rounded-control bg-accent px-[16px] text-[12px] font-semibold text-accent-text transition-colors hover:bg-accent-hover">
            {tx("Kaydet")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-[8px]">
      <span className="text-[11px] font-medium tracking-[.08em] text-fg-subtle uppercase">{label}</span>
      {children}
    </div>
  );
}
