import type { AgentActivity, AgentStatus, AttentionKind, TaskColumn } from "@/types";
import { tx } from "@/lib/i18n";

export interface Chip {
  label: string;
  text: string;
  bg: string;
  border: string;
}

export const STATUS_DOT: Record<AgentStatus, string> = {
  working: "var(--color-accent)",
  awaiting_approval: "var(--color-ok)",
  error: "var(--color-danger)",
  idle: "var(--color-fg-ghost)",
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  get working() { return tx("çalışıyor"); },
  get awaiting_approval() { return tx("onay bekliyor"); },
  get error() { return tx("hata"); },
  get idle() { return tx("boşta"); },
};

export const STATUS_PROGRESS: Record<AgentStatus, number> = {
  working: 62,
  awaiting_approval: 88,
  error: 45,
  idle: 0,
};

export const COLUMN_META: Record<TaskColumn, { label: string; hue: string }> = {
  queued: { get label() { return tx("Yapılacak"); }, hue: "var(--color-fg-subtle)" },
  working: { get label() { return tx("Devam eden"); }, hue: "var(--color-accent)" },
  review: { get label() { return tx("İncelemede"); }, hue: "var(--color-info)" },
  done: { get label() { return tx("Bitti"); }, hue: "var(--color-ok)" },
};

export const COLUMN_ORDER: TaskColumn[] = ["queued", "working", "review", "done"];

/** Kolon/task durum rozeti (chip). "error" ekstra bir durum — column değil, agent hatasını yansıtır. */
export const CHIP: Record<TaskColumn | "error", Chip> = {
  queued: { get label() { return tx("Sırada"); }, text: "var(--color-fg-muted)", bg: "var(--color-raised)", border: "var(--color-line)" },
  working: { get label() { return tx("Çalışıyor"); }, text: "var(--color-ok-soft)", bg: "var(--color-ok-tint)", border: "var(--color-ok-line)" },
  review: { get label() { return tx("İncelemede"); }, text: "var(--color-accent-hover)", bg: "var(--color-accent-tint)", border: "var(--color-accent-line)" },
  done: { get label() { return tx("Bitti"); }, text: "var(--color-info)", bg: "var(--color-info-tint)", border: "var(--color-info-line)" },
  error: { get label() { return tx("Hata"); }, text: "var(--color-danger-soft)", bg: "var(--color-danger-tint)", border: "var(--color-danger-line)" },
};

/** Agent durum rozeti — task kolon etiketinden ayrı, kendi jargonunu kullanır. */
export const AGENT_BADGE: Record<AgentStatus, Chip> = {
  working: CHIP.working,
  awaiting_approval: CHIP.review,
  error: CHIP.error,
  idle: { get label() { return tx("Boşta"); }, text: "var(--color-fg-muted)", bg: "var(--color-raised)", border: "var(--color-line)" },
};

// Küçük tutarlar iki basamakta "$0.00"a yuvarlanıp ölçülmüş bir maliyeti
// sıfırmış gibi gösteriyordu (Kısıt #6'nın "sahte $0" yasağının ruhuna aykırı).
export function formatCost(v: number | undefined): string {
  if (v === undefined) return tx("fiyatsız");
  return `$${v.toFixed(v > 0 && v < 0.1 ? 3 : 2)}`;
}

export function initials(name: string): string {
  return name
    .split(" ")
    .map((p) => p[0])
    .join("");
}

/** Ajan ikonunun durum halkası (globals.css `.agent-glyph[data-state]`). */
export type AgentVisualState = "working" | "attention" | "error" | "live" | "offline";

/** Hook'lardan türeyen canlı durum → ikon halkası (Kısıt #1: terminalden okunmaz). */
export function visualStateOf(live: boolean, attention: AttentionKind | undefined, working: boolean): AgentVisualState {
  if (!live) return "offline";
  if (attention) return attention === "api_error" ? "error" : "attention";
  return working ? "working" : "live";
}

/**
 * Ajanın işi onaylanacak kadar bitti mi (2026-11-29, kullanıcı isteği: Onayla
 * ilk dosya değişince değil, iş bitince çıksın): turu bitmiş ve bir şey
 * sormuyor, ya da oturumu kapalı. Çalışırken değişiklik "değişiyor" sayılır.
 */
export function workSettled(act: AgentActivity | undefined): boolean {
  return !act?.live || (!act.current && !act.attention);
}
