"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Loader2, ShieldCheck } from "lucide-react";
import type { Agent, AgentAiReview, AiReviewerTarget, EngineAccount } from "@/types";
import { cliLabel, sidebarModelLabel } from "@/lib/agentOptions";
import { REVIEW_ENGINES, engineReady, sameTarget, targetLabel } from "@/lib/aiReview";
import { tx, txKnown } from "@/lib/i18n";

interface ReviewerPickerProps {
  /** İşi yazan ajan. */
  author: Agent;
  /** Tüm ajanlar; listede yazanın projesindekiler gösterilir. */
  agents: Agent[];
  accounts: EngineAccount[] | undefined;
  review: AgentAiReview | undefined;
  /** Düğmeye basınca kullanılacak inceleyici (son seçim ya da Ayarlar'daki varsayılan). */
  target: AiReviewerTarget;
  /** Hata (motor bağlı değil, değişiklik yok) fırlatılırsa düğmenin yanında gösterilir. */
  onRun: (target: AiReviewerTarget) => Promise<void>;
}

// Esnek inceleyici seçici (2026-12-05):
// solda "Denetle · <seçili>", okta menü — projedeki ajanlar (aynı motorlular
// dahil, kullanıcı kararı: farklı motor şart değil) ve doğrudan motor (taze
// oturum). Menüden seçmek hemen başlatır. Menü `fixed`: kart ve pencere
// kabukları overflow-hidden, kırpılmasın.
export function ReviewerPicker({ author, agents, accounts, review, target, onRun }: ReviewerPickerProps) {
  const [menu, setMenu] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [starting, setStarting] = useState(false);
  // Hata, denendiği andaki denetime bağlı: yeni bir denetim başlayınca ya da bitince düşer.
  const [failure, setFailure] = useState<{ message: string; for?: string } | null>(null);
  const error = failure && failure.for === review?.startedAt ? failure.message : null;
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const running = review?.status === "running";

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    // Sayfa kayınca sabit menü düğmeden kopar: kapanır.
    const onScroll = (e: Event) => !menuRef.current?.contains(e.target as Node) && close();
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  function toggleMenu() {
    if (menu) {
      setMenu(null);
      return;
    }
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const right = Math.max(8, window.innerWidth - rect.right);
    // Altta yer yoksa yukarı açılır.
    setMenu(rect.bottom + 340 > window.innerHeight ? { bottom: window.innerHeight - rect.top + 4, right } : { top: rect.bottom + 4, right });
  }

  async function run(next: AiReviewerTarget) {
    setMenu(null);
    setStarting(true);
    setFailure(null);
    try {
      await onRun(next);
    } catch (err) {
      setFailure({ message: txKnown(String(err instanceof Error ? err.message : err).replace(/^.*Error: /, "")), for: review?.startedAt });
    } finally {
      setStarting(false);
    }
  }

  const others = agents.filter((a) => a.id !== author.id && a.workspacePath === author.workspacePath);

  return (
    <div ref={wrapRef} className="flex min-w-0 flex-none items-center gap-[8px]">
      {error && (
        <span className="max-w-[240px] text-[11px] leading-[1.35] text-danger-soft" title={error}>
          {error}
        </span>
      )}
      {running ? (
        <span className="flex h-[24px] flex-none items-center gap-[6px] rounded-[6px] px-[9px] text-[11.5px] font-medium text-fg-muted shadow-[inset_0_0_0_1px_var(--color-line)]">
          <Loader2 size={11} strokeWidth={2.4} className="animate-spin" />
          {tx("Denetleniyor…")}
        </span>
      ) : (
        <div className="flex h-[24px] flex-none items-stretch rounded-[6px] shadow-[inset_0_0_0_1px_var(--color-line)]">
          <button
            onClick={() => void run(target)}
            disabled={starting}
            title={tx("Değişikliği salt okunur denetlet: {who}", { who: targetLabel(target, agents) })}
            className="flex items-center gap-[5px] rounded-l-[6px] pr-[8px] pl-[9px] text-[11.5px] font-medium whitespace-nowrap text-fg-soft transition-colors hover:bg-hover-strong hover:text-fg-strong disabled:opacity-50"
          >
            {starting ? <Loader2 size={11} strokeWidth={2.4} className="animate-spin" /> : <ShieldCheck size={12} strokeWidth={2} />}
            {tx("Denetle")}
            <span className="max-w-[110px] truncate font-normal text-fg-subtle">· {targetLabel(target, agents)}</span>
          </button>
          <button
            onClick={toggleMenu}
            disabled={starting}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            aria-label={tx("İnceleyiciyi seç")}
            title={tx("İnceleyiciyi seç")}
            className="flex w-[22px] items-center justify-center rounded-r-[6px] border-l border-line text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg disabled:opacity-50"
          >
            <ChevronDown size={12} strokeWidth={2} />
          </button>
        </div>
      )}

      {menu && (
        <div ref={menuRef} role="menu" className="popover-card fixed z-50 flex max-h-[min(420px,70vh)] w-[300px] flex-col overflow-y-auto p-[4px]" style={menu}>
          <MenuItem
            selected={target.kind === "auto"}
            onClick={() => void run({ kind: "auto" })}
            title={tx("Otomatik")}
            hint={tx("Varsa farklı motordaki bir ajan, yoksa başka bir ajan ya da taze oturum")}
          />
          <GroupLabel>{tx("Projedeki ajanlar")}</GroupLabel>
          {others.length === 0 && <span className="px-[10px] py-[4px] text-[11.5px] text-fg-faint">{tx("Projede başka ajan yok")}</span>}
          {others.map((a) => {
            const ready = REVIEW_ENGINES.includes(a.cli) && engineReady(accounts, a.cli) !== false;
            const t: AiReviewerTarget = { kind: "agent", agentId: a.id };
            return (
              <MenuItem
                key={a.id}
                selected={sameTarget(target, t)}
                disabled={!ready}
                onClick={() => void run(t)}
                title={a.name}
                meta={sidebarModelLabel(a)}
                badge={!ready ? tx("Bağlı değil") : a.cli !== author.cli ? tx("Çapraz") : tx("Aynı motor")}
                badgeTone={!ready ? "off" : a.cli !== author.cli ? "info" : "plain"}
              />
            );
          })}
          <GroupLabel>{tx("Doğrudan motor (taze oturum)")}</GroupLabel>
          {REVIEW_ENGINES.map((cli) => {
            const ready = engineReady(accounts, cli) !== false;
            const t: AiReviewerTarget = { kind: "engine", cli };
            return (
              <MenuItem
                key={cli}
                selected={sameTarget(target, t)}
                disabled={!ready}
                onClick={() => void run(t)}
                title={cliLabel(cli)}
                badge={!ready ? tx("Bağlı değil") : cli !== author.cli ? tx("Çapraz") : tx("Aynı motor")}
                badgeTone={!ready ? "off" : cli !== author.cli ? "info" : "plain"}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return <span className="mt-[6px] px-[10px] pt-[4px] pb-[3px] text-[10.5px] font-medium tracking-[.04em] text-fg-faint uppercase">{children}</span>;
}

const BADGE_TONE = {
  info: "text-info shadow-[inset_0_0_0_1px_var(--color-info-line)] bg-info-tint",
  plain: "text-fg-subtle shadow-[inset_0_0_0_1px_var(--color-line)]",
  off: "text-fg-faint shadow-[inset_0_0_0_1px_var(--color-line-soft)]",
};

function MenuItem({
  title,
  hint,
  meta,
  badge,
  badgeTone = "plain",
  selected,
  disabled,
  onClick,
}: {
  title: string;
  hint?: string;
  meta?: string;
  badge?: string;
  badgeTone?: keyof typeof BADGE_TONE;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      role="menuitemradio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className="flex min-w-0 flex-none items-start gap-[8px] rounded-[5px] px-[8px] py-[6px] text-left transition-colors hover:bg-hover-strong disabled:cursor-default disabled:opacity-55 disabled:hover:bg-transparent"
    >
      <span className="mt-[2px] flex h-[12px] w-[12px] flex-none items-center justify-center text-accent">{selected && <Check size={12} strokeWidth={2.4} />}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <span className="flex min-w-0 items-center gap-[8px]">
          <span className="min-w-0 truncate text-[12px] font-medium text-fg">{title}</span>
          {meta && <span className="min-w-0 flex-[0_1_auto] truncate font-mono text-[10.5px] text-fg-subtle">{meta}</span>}
          <span className="flex-1" />
          {badge && <span className={`flex-none rounded-[4px] px-[5px] py-px text-[9.5px] font-semibold ${BADGE_TONE[badgeTone]}`}>{badge}</span>}
        </span>
        {hint && <span className="text-[11px] leading-[1.35] text-fg-subtle">{hint}</span>}
      </span>
    </button>
  );
}
