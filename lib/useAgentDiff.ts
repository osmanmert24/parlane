"use client";

import { useEffect, useRef, useState } from "react";
import type { FileDiff } from "@/types";

// Ajanın worktree'sindeki canlı diff (`review:agentDiff`, Kısıt #6: her
// çağrıda gerçek `git diff`, önbellek yok). DiffViewerModal açılışta bir kez,
// Takip ayrıntısındaki gömülü diff (2026-12-05)
// ajanın değişiklik özeti değiştikçe okur.
//
// refreshKey: değişince yeniden okunur (null: okunmaz, eldeki sonuç kalır).
// Art arda gelen değişiklikler `delayMs` içinde tek git çağrısında toplanır;
// geç dönen eski yanıt yenisinin üstüne yazmaz. Yenilenirken eski liste
// ekranda kalır — seçili dosya ve kaydırma sıfırlanmaz.
export function useAgentDiff(agentId: string, refreshKey: string | null, delayMs = 0) {
  const [diffs, setDiffs] = useState<FileDiff[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Yenile" düğmesi: anahtar aynı kalsa da yeniden okur.
  const [tick, setTick] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    if (refreshKey === null) return;
    const id = ++request.current;
    const timer = setTimeout(() => {
      setLoading(true);
      window.api
        .invoke("review:agentDiff", agentId)
        .then(
          (result) => {
            if (id !== request.current) return;
            setDiffs(result);
            setError(null);
          },
          (err: unknown) => {
            if (id !== request.current) return;
            setError(String(err instanceof Error ? err.message : err).replace(/^.*Error: /, ""));
          }
        )
        .finally(() => {
          if (id === request.current) setLoading(false);
        });
    }, delayMs);
    return () => clearTimeout(timer);
  }, [agentId, refreshKey, delayMs, tick]);

  return { diffs, loading, error, refresh: () => setTick((t) => t + 1) };
}
