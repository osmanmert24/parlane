import type { WorkView } from "@/types";
import { docKey } from "@/lib/docs";

/** Sekmenin kimliği: aynı görünüm iki yanda birden açılmasın diye karşılaştırılır. */
export function workViewKey(view: WorkView): string {
  if (view.kind === "agent" || view.kind === "chat") return `${view.kind}:${view.agentId}`;
  if (view.kind === "doc") return `doc:${docKey(view.doc)}`;
  return view.kind;
}

export function sameWorkView(a: WorkView | null | undefined, b: WorkView | null | undefined): boolean {
  return !!a && !!b && workViewKey(a) === workViewKey(b);
}

/**
 * Terminal ızgarası tek ve hep ana (sol) yanda: xterm'ler sökülmesin ve iki
 * yerde aynı oturum gösterilmesin. Ajanın terminali istenince ızgara orada açılır.
 */
export function isTerminalView(view: WorkView): boolean {
  return view.kind === "all" || view.kind === "agent";
}
