"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

// globals.css `--motion-slow` + `--motion-delay` ile eş tutulur: panel kapanış
// geçişi bitmeden içerik sökülmesin.
export const MOTION_MS = 510;
const EASE_SOFT = "cubic-bezier(0.22, 0.8, 0.24, 1)";

export type PresencePhase = "closed" | "entering" | "open" | "exiting";

/**
 * Açılıp kapanan panelin yaşam döngüsü: kapanırken içerik geçiş boyunca takılı
 * kalır, açılırken önce kapalı hâliyle çizilir ki geçiş gerçekten çalışsın.
 */
export function usePresence(open: boolean): { mounted: boolean; shown: boolean; phase: PresencePhase } {
  const [phase, setPhase] = useState<PresencePhase>(open ? "open" : "closed");
  // Render sırasında ayar: bir kare bile eski evrede boyanmasın.
  if (open && (phase === "closed" || phase === "exiting")) setPhase("entering");
  if (!open && (phase === "open" || phase === "entering")) setPhase("exiting");

  const [painted, setPainted] = useState(open);
  if (phase === "closed" && painted) setPainted(false);
  if (phase === "exiting" && painted) setPainted(false);

  useEffect(() => {
    if (phase === "entering") {
      let inner = 0;
      // İki kare: tarayıcı kapalı hâli çizmeden geçiş başlatılırsa animasyon olmaz.
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setPainted(true));
      });
      const timer = setTimeout(() => setPhase("open"), MOTION_MS);
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
        clearTimeout(timer);
      };
    }
    if (phase === "exiting") {
      const timer = setTimeout(() => setPhase("closed"), MOTION_MS);
      return () => clearTimeout(timer);
    }
  }, [phase]);

  return { mounted: phase !== "closed", shown: phase === "open" || (phase === "entering" && painted), phase };
}

/** Sırası korunan en uzun alt dizi: `seq` içinde bu diziye giren indeksler. */
function stableIndexes(seq: number[]): Set<number> {
  const tails: number[] = [];
  const prevOf: number[] = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prevOf[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prevOf[i]) keep.add(i);
  return keep;
}

/**
 * Sıra değişince (terminal takası, Takip kartlarının yeniden dizilmesi) öğeler
 * eski yerinden yenisine kayar. `data-flip="<id>"` taşıyan öğeler izlenir.
 * Konumlar her çizimden sonra kaydedilir, animasyon yalnız sıra anahtarı
 * değiştiğinde çalışır — boyutlandırmada öğeler kaymaz.
 *
 * `moved: "fade"` (Takip listesi, 2026-12-13): sırası gerçekten değişen öğe
 * (öbürlerinin üstünden atlayan ya da yeni gelen) kaymaz, yeni yerinde belirir;
 * yalnız aradaki öğeler kayar. Hepsi kayarken kartlar birbirinin içinden
 * geçiyor, yazılar yarım saniye üst üste biniyordu. Yeniden takılan öğe de
 * (aynı id, yeni düğüm: "Seni bekliyor"dan "Diğer ajanlar"a geçen kart) sıra
 * atlamış sayılır; eski yerinden kayınca bölüm başlığının üstünden geçiyordu.
 */
export function useFlip(rootRef: React.RefObject<HTMLElement | null>, orderKey: string, { moved = "slide" }: { moved?: "slide" | "fade" } = {}) {
  const rects = useRef(new Map<string, DOMRect>());
  const order = useRef<string[]>([]);
  const nodes = useRef(new Map<string, HTMLElement>());
  const lastKey = useRef(orderKey);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const reorder = lastKey.current !== orderKey;
    lastKey.current = orderKey;
    // Gizli öğenin (display:none) sıfır kutusu anlamlı bir konum değil.
    const els = [...root.querySelectorAll<HTMLElement>("[data-flip]")].filter((el) => el.offsetParent !== null);
    const ids = els.map((el) => el.dataset.flip as string);

    // Önceki sırayı koruyan en uzun grup kayar; geri kalanlar sıra atlamıştır.
    const jumped = new Set<string>();
    if (reorder && moved === "fade") {
      const before = new Map(order.current.map((id, i) => [id, i]));
      const known = ids.filter((id, i) => before.has(id) && nodes.current.get(id) === els[i]);
      const keep = stableIndexes(known.map((id) => before.get(id)!));
      const knownSet = new Set(known);
      ids.forEach((id) => !knownSet.has(id) && jumped.add(id));
      known.forEach((id, i) => !keep.has(i) && jumped.add(id));
    }

    const next = new Map<string, DOMRect>();
    els.forEach((el, i) => {
      const id = ids[i];
      const rect = el.getBoundingClientRect();
      next.set(id, rect);
      if (!reorder) return;
      if (jumped.has(id)) {
        // Kayanlar büyük ölçüde yerine oturunca belirir.
        el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], {
          duration: 300,
          delay: 160,
          easing: EASE_SOFT,
          fill: "backwards",
        });
        return;
      }
      const prev = rects.current.get(id);
      if (!prev) return;
      const dx = prev.left - rect.left;
      const dy = prev.top - rect.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 420, easing: EASE_SOFT });
    });
    rects.current = next;
    order.current = ids;
    nodes.current = new Map(els.map((el, i) => [ids[i], el]));
  });
}
