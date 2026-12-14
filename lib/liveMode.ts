import { useSyncExternalStore } from "react";
import type { LivePermissionMode, SessionId } from "@/types";

// Açık oturumda izin modunu değiştirmek (terminal panosundaki model çipi).
// Claude Code'un modu CLI içinden sadece Shift+Tab (ESC [ Z) ile gezilebiliyor;
// "şu an hangi moddayım" sorusunun okunabilir bir cevabı yok ve terminal
// çıktısını parse etmiyoruz (Kısıt #1). Bu yüzden oturumun başlangıç modu
// biliniyor ve yazılan/gönderilen her Shift+Tab bir adım ilerletiyor sayılıyor;
// terminalde elle basılanlar da (PtyTerminal onData) aynı sayaca girer.
//
// Döngü sırası claude v2.1.308 ile spike'la doğrulandı (2026-11-16, PTY'ye
// ESC[Z gönderilip alt çubuktaki mod yazısı okundu): auto → manual →
// accept edits → plan → auto. Sürüm değişirse sıra da değişebilir.
export const MODE_CYCLE: LivePermissionMode[] = ["auto", "manual", "acceptEdits", "plan"];
const SHIFT_TAB = "\x1b[Z";
// Ink her tuşu ayrı okusun diye adımlar arası kısa bekleme.
const STEP_GAP_MS = 150;

const modes = new Map<SessionId, LivePermissionMode>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function nextMode(mode: LivePermissionMode): LivePermissionMode {
  return MODE_CYCLE[(MODE_CYCLE.indexOf(mode) + 1) % MODE_CYCLE.length];
}

/** Oturum açılırken bilinen mod (ajanın ayarı ya da "Önce plan" görevi). "" = bilinmiyor. */
export function noteSessionStart(sessionId: SessionId, mode: LivePermissionMode | "" | undefined) {
  if (!mode || modes.has(sessionId)) return;
  modes.set(sessionId, mode);
  emit();
}

/** Kullanıcı terminalde Shift+Tab'a bastı. Başlangıç modu bilinmiyorsa sayılacak bir şey yok. */
export function noteShiftTab(sessionId: SessionId) {
  const current = modes.get(sessionId);
  if (!current) return;
  modes.set(sessionId, nextMode(current));
  emit();
}

/** Kullanıcı terminalin alt çubuğundaki modu elle bildirdi (bilinmiyorsa ya da kaymışsa). */
export function setLiveMode(sessionId: SessionId, mode: LivePermissionMode) {
  modes.set(sessionId, mode);
  emit();
}

/** İzlenen mevcut mod; başlangıcı bilinmeyen oturumda undefined. */
export function useLiveMode(sessionId: SessionId | undefined): LivePermissionMode | undefined {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => (sessionId ? modes.get(sessionId) : undefined),
    () => undefined
  );
}

/** Açık oturumu hedef moda getirir. Mevcut mod bilinmiyorsa dokunmaz ve false döner. */
export async function switchLiveMode(sessionId: SessionId, target: LivePermissionMode): Promise<boolean> {
  const from = modes.get(sessionId);
  if (!from) return false;
  const steps = (MODE_CYCLE.indexOf(target) - MODE_CYCLE.indexOf(from) + MODE_CYCLE.length) % MODE_CYCLE.length;
  for (let i = 0; i < steps; i++) {
    await window.api.invoke("session:input", sessionId, SHIFT_TAB);
    await new Promise((r) => setTimeout(r, STEP_GAP_MS));
  }
  modes.set(sessionId, target);
  emit();
  return true;
}
