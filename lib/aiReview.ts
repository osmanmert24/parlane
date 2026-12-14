import type { Agent, AgentAiReview, AiReviewTraceItem, AiReviewTraceKind, AiReviewerTarget, CliEngine, DiffFindingCounts, EngineAccount } from "@/types";
import { cliLabel, sidebarModelLabel } from "@/lib/agentOptions";
import { tx } from "@/lib/i18n";

// AI kod denetiminin arayüz yardımcıları (main/aireview.js ile aynı kurallar).

/** Denetim yapılabilen motorlar (main/aireview.js REVIEW_ENGINES). */
export const REVIEW_ENGINES: CliEngine[] = ["claude-code", "codex", "gemini"];

/** Motor bu bilgisayarda kurulu ve giriş yapılmış mı; hesaplar henüz okunmadıysa undefined. */
export function engineReady(accounts: EngineAccount[] | undefined, cli: CliEngine): boolean | undefined {
  const account = accounts?.find((a) => a.cli === cli);
  if (!account) return accounts ? false : undefined;
  return account.installed && account.loggedIn;
}

/** Bitmiş denetimin inceleyicisi: "Tekrar denetle" aynı profille koşsun. */
export function targetOfReview(review: AgentAiReview): AiReviewerTarget {
  return review.reviewerAgentId
    ? { kind: "agent", agentId: review.reviewerAgentId }
    : { kind: "engine", cli: review.reviewerCli, model: review.reviewerModel, effort: review.reviewerEffort };
}

/** Seçicideki kısa ad: "Otomatik", ajanın adı ya da motor. */
export function targetLabel(target: AiReviewerTarget, agents: Agent[]): string {
  if (target.kind === "auto") return tx("Otomatik");
  if (target.kind === "agent") return agents.find((a) => a.id === target.agentId)?.name ?? tx("Silinmiş ajan");
  return cliLabel(target.cli);
}

export function sameTarget(a: AiReviewerTarget, b: AiReviewerTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "agent" && b.kind === "agent") return a.agentId === b.agentId;
  if (a.kind === "engine" && b.kind === "engine") return a.cli === b.cli && (a.model ?? "") === (b.model ?? "");
  return true;
}

/** İnceleyicinin modeli ("Sonnet 5.5", "Codex"); ad motorun kendisiyse tekrar yazılmaz. */
export function reviewerModelText(review: AgentAiReview): string | undefined {
  const model = sidebarModelLabel({ cli: review.reviewerCli, model: review.reviewerModel });
  return model === review.reviewerLabel ? undefined : model;
}

/** Dosya listesindeki bulgu sayaçları (DiffExplorer). Bayat sonuçta gösterilmez. */
export function findingCountsOf(review: AgentAiReview | undefined): Record<string, DiffFindingCounts> | undefined {
  if (!review || review.status !== "done" || review.stale || review.findings.length === 0) return undefined;
  const counts: Record<string, DiffFindingCounts> = {};
  for (const f of review.findings) {
    counts[f.file] ??= { critical: 0, warning: 0, nit: 0 };
    counts[f.file][f.severity]++;
  }
  return counts;
}

/** Güncel sonuç birleştirmeyi durduruyor mu (main/aireview.js blocksMerge ile aynı). */
export function reviewBlocksMerge(review: AgentAiReview | undefined): boolean {
  if (!review || review.stale) return false;
  return review.status === "running" || review.status === "error" || (review.status === "done" && review.verdict === "request_changes");
}

/** İz adımının fiili; main yapılandırılmış kayıt verir, metin o anki dilde (dil değişince açık kart da çevrilir). */
export function traceVerb(kind: AiReviewTraceKind): string {
  switch (kind) {
    case "read":
      return tx("Okuyor");
    case "search":
      return tx("Arıyor");
    case "list":
      return tx("Listeliyor");
    case "thinking":
      return tx("Düşünüyor");
    default:
      return tx("İnceliyor");
  }
}

/** "Okuyor: main/review.js" — kartın canlı satırı ve Takip satırı. */
export function traceText(item: AiReviewTraceItem): string {
  return item.target ? `${traceVerb(item.kind)}: ${item.target}` : traceVerb(item.kind);
}

/** İnceleyicinin okuduğu, diff'te olmayan dosyalar ("ek dosya"). */
export function extraInspectedFiles(review: AgentAiReview): string[] {
  const diff = new Set(review.diffFiles ?? []);
  return (review.inspectedFiles ?? []).filter((f) => !diff.has(f));
}

/** Süre: "18 sn", "2 dk 05 sn". */
export function durationText(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return tx("{n} sn", { n: total });
  return tx("{m} dk {s} sn", { m: Math.floor(total / 60), s: String(total % 60).padStart(2, "0") });
}
