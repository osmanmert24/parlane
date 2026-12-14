"use client";

import { GitBranch, Lock, X } from "lucide-react";
import type { Agent, Task, WorktreeInfo } from "@/types";
import { COLUMN_META, formatCost } from "@/lib/status";
import { EFFORT_OPTIONS, PERMISSION_OPTIONS, agentEffort, cliLabel, engineFeatures, familyOf, groupEffortVariants, modelLabel } from "@/lib/agentOptions";
import { useEngineModels } from "@/lib/useEngineModels";
import { AgentGlyph } from "@/components/terminals/AgentGlyph";
import { tx } from "@/lib/i18n";
import { EffortBars, PERMISSION_ICONS, effortLevel } from "./AgentFormFields";

interface AgentDetailModalProps {
  agent: Agent;
  /** Workspace seçilmemiş veya ajan için worktree henüz açılmamışsa undefined. */
  worktree?: WorktreeInfo;
  costUsd?: number;
  recentTasks: Task[];
  onSelectTask: (id: string) => void;
  onClose: () => void;
}

// "Çalışan" sekmesindeki agent kartı grid'i kaldırıldığında (kullanıcı kararı,
// 2026-09-09: sol ray + task board zaten aynı bilgiyi veriyordu) agent'a özel
// detayların gideceği yer burası oldu — sol raydaki agent satırına ÇİFT
// tıklanınca açılır. Tek tıklama eskisi gibi agent'ı seçiyor.
//
// İçerik DetailPanel'in "agent" dalıyla aynı gerçek alanlardan geliyor; yeni
// bir veri kaynağı ya da düzenleme yolu eklenmedi (Kısıt #6/#7 — ölçülemeyen
// "—" kalır). 2026-11-18: ajan ekleme penceresiyle aynı kart diline geçti;
// model/efor/izin özeti salt okunur, değiştirme yeri yine terminal panosundaki
// çip. 2026-12-05: roller kalktı — rol çipi ve "Rol kilidi" bölümü gitti.
export function AgentDetailModal({ agent, worktree, costUsd, recentTasks, onSelectTask, onClose }: AgentDetailModalProps) {
  const features = engineFeatures(agent.cli);
  // Codex/Gemini model adının okunur hâli CLI listesinde; Claude için istek atılmaz.
  const cliModels = useEngineModels(agent.cli);
  // Gemini: efor modelin kimliğinde — ad, efor eki olmadan ("Gemini 4 Neon").
  const shownModel = (features.effortInModel ? familyOf(groupEffortVariants(cliModels), agent.model ?? "")?.label : undefined) ?? cliModels.find((m) => m.value === agent.model)?.label ?? modelLabel(agent.model);
  const effort = agentEffort(agent);
  const permission = PERMISSION_OPTIONS.find((o) => o.value === (agent.permissionMode ?? ""))!;
  const PermissionIcon = PERMISSION_ICONS[permission.value];

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center modal-scrim">
      <div onClick={onClose} className="absolute inset-0" />
      <div className="modal-card relative flex max-h-[min(640px,calc(100dvh-48px))] w-[min(560px,calc(100vw-48px))] flex-col overflow-hidden">
        <header className="flex flex-none items-center gap-[12px] border-b border-line-soft px-[20px] py-[16px]">
          <AgentGlyph size={42} />
          <div className="flex min-w-0 flex-col items-start gap-[5px]">
            <span className="max-w-full truncate font-display text-[16px] font-semibold tracking-[-0.015em] text-fg-strong">{agent.name}</span>
            <span className="flex-none rounded-[4px] border border-line bg-raised px-[6px] py-px font-mono text-[10px] text-fg-muted">{cliLabel(agent.cli)}</span>
          </div>
          <span className="flex-1" />
          <button onClick={onClose} aria-label={tx("Kapat")} className="flex h-[28px] w-[28px] flex-none items-center justify-center rounded-[5px] transition-colors hover:bg-hover-strong">
            <X size={13} strokeWidth={2.2} className="text-fg-subtle" />
          </button>
        </header>

        <div className="flex min-h-0 flex-col gap-[18px] overflow-y-auto px-[20px] pt-[16px] pb-[20px]">
          {features.models && (
            <Group label={tx("Davranış")} hint={features.liveSwitch ? tx("Terminal panosundaki model çipinden değişir") : undefined}>
              <div className={`grid ${features.effort ? "grid-cols-3" : "grid-cols-2"}`}>
                <Tile label="Model">
                  <span className="truncate">{shownModel}</span>
                </Tile>
                {features.effort && (
                  <Tile label={tx("Efor")}>
                    <EffortBars level={effortLevel(effort)} />
                    {EFFORT_OPTIONS.find((o) => o.value === effort)?.label}
                  </Tile>
                )}
                <Tile label={tx("İzinler")}>
                  {features.permission ? (
                    <PermissionIcon size={12} strokeWidth={2} className="flex-none text-fg-subtle" />
                  ) : (
                    <Lock size={12} strokeWidth={2} className="flex-none text-fg-subtle" />
                  )}
                  <span className="truncate">{features.permission ? permission.label : tx("Sabit")}</span>
                </Tile>
              </div>
            </Group>
          )}

          <div className="grid grid-cols-[1fr_auto] gap-[10px]">
            <Group label="Worktree">
              <div className="flex items-start gap-[8px] p-[12px]">
                <GitBranch size={12} strokeWidth={1.9} className="mt-[2px] flex-none text-fg-subtle" />
                <span className="selectable font-mono text-[11px] break-all text-fg-muted">{worktree?.path ?? "—"}</span>
              </div>
            </Group>
            <Group label={tx("Oturum maliyeti")}>
              <div className="flex h-full items-center px-[14px] py-[12px]">
                <span className="font-mono text-[14px] text-fg-strong" title={costUsd === undefined ? tx("bu oturum için maliyet ölçülemedi") : undefined}>
                  {formatCost(costUsd)}
                </span>
              </div>
            </Group>
          </div>

          <Group label={tx("Son 5 task")}>
            {recentTasks.length === 0 ? (
              <span className="p-[12px] text-[11.5px] text-fg-ghost">{tx("Henüz task yok")}</span>
            ) : (
              recentTasks.map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    onSelectTask(t.id);
                    onClose();
                  }}
                  className="flex items-center gap-[9px] border-b border-line-soft px-[12px] py-[8px] text-left transition-colors last:border-b-0 hover:bg-raised"
                >
                  <span className="h-[7px] w-[7px] flex-none rounded-[2px]" style={{ background: COLUMN_META[t.column].hue }} />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-fg-soft">{t.title}</span>
                  <span className="flex-none text-[10.5px] text-fg-faint">{COLUMN_META[t.column].label}</span>
                </button>
              ))
            )}
          </Group>
        </div>
      </div>
    </div>
  );
}

function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-[7px]">
      <div className="flex items-baseline gap-[8px]">
        <span className="text-[11px] font-medium text-fg-subtle">{label}</span>
        {hint && <span className="truncate text-[10.5px] text-fg-ghost">{hint}</span>}
      </div>
      <div className="flex flex-1 flex-col overflow-hidden rounded-[5px] border border-line bg-field">{children}</div>
    </div>
  );
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-[5px] border-r border-line-soft px-[12px] py-[10px] last:border-r-0">
      <span className="text-[10.5px] text-fg-faint">{label}</span>
      <span className="flex min-w-0 items-center gap-[6px] text-[12px] font-medium text-fg">{children}</span>
    </div>
  );
}
