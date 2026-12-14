"use client";

import type { AccountLimits, EngineAccount } from "@/types";
import { formatCost } from "@/lib/status";
import { tx } from "@/lib/i18n";
import { UsageLimits } from "./UsageLimits";

interface StatusStripProps {
  agentCount: number;
  runningCount: number;
  reviewCount: number;
  /** Hiçbir görevin maliyeti ölçülmediyse undefined ("fiyatsız"). */
  totalCostUsd: number | undefined;
  worktreeReady: boolean;
  limits: AccountLimits[];
  accounts: EngineAccount[];
}

// Alt kenar, her sekmede sabit — salt bilgi, tıklanabilir öğe yok
// Sağ uçta abonelik limitleri.
// 2026-12-04: kart değil, pencerenin alt
// kenarına oturan şerit. Sıfırdan büyük sayaçlar noktalı ve bir ton parlak —
// canlı durum tek bakışta okunsun; sıfırlar soluk kalır.
export function StatusStrip({ agentCount, runningCount, reviewCount, totalCostUsd, worktreeReady, limits, accounts }: StatusStripProps) {
  return (
    <div className="flex h-[26px] flex-none items-center gap-[8px] border-t border-edge bg-surface px-[14px] font-mono text-[11px] text-fg-faint">
      <span>{tx("{n} çalışan", { n: agentCount })}</span>
      <span className="text-line-strong">·</span>
      <LiveCount count={runningCount} dot="bg-ok-soft">
        {tx("{n} koşuyor", { n: runningCount })}
      </LiveCount>
      <span className="text-line-strong">·</span>
      <LiveCount count={reviewCount} dot="bg-accent">
        {tx("{n} incelemede", { n: reviewCount })}
      </LiveCount>
      <span className="text-line-strong">·</span>
      <span className="text-fg-muted">{tx("toplam {cost}", { cost: formatCost(totalCostUsd) })}</span>
      <span className="text-line-strong">·</span>
      <span className="flex items-center gap-[5px]">
        worktree
        <span style={{ color: worktreeReady ? "var(--color-ok)" : "var(--color-danger)" }}>{worktreeReady ? "✓" : "✗"}</span>
      </span>
      <UsageLimits limits={limits} accounts={accounts} />
    </div>
  );
}

function LiveCount({ count, dot, children }: { count: number; dot: string; children: React.ReactNode }) {
  if (count === 0) return <span>{children}</span>;
  return (
    <span className="flex items-center gap-[5px] text-fg-muted">
      <span className={`h-[5px] w-[5px] flex-none rounded-full ${dot}`} />
      {children}
    </span>
  );
}
