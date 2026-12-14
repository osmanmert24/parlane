"use client";

import { useEffect, useState } from "react";
import type { CliEngine, EngineModel } from "@/types";
import { engineFeatures } from "./agentOptions";

// Codex/Gemini'nin model listesi CLI'ın kendisinden (main "engines:models").
// Model adı uydurulmuyor: liste boş gelirse (CLI kurulu değil, giriş yok)
// sadece "Varsayılan" seçilebilir. Claude'un listesi sabit, burada istenmez.
// `refresh` değişince liste yeniden istenir (model çipi her açıldığında):
// açık duran bir pano, CLI güncellendikten sonra eski listede kalmasın
// (2026-11-30). Yeni liste gelene kadar eldeki gösterilir, boşa düşmez.
export function useEngineModels(cli: CliEngine, refresh?: unknown): EngineModel[] {
  const [loaded, setLoaded] = useState<{ cli: CliEngine; models: EngineModel[] }>({ cli, models: [] });
  const wanted = engineFeatures(cli).models === "cli";

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    window.api
      .invoke("engines:models", cli)
      .then((models) => {
        if (!cancelled) setLoaded({ cli, models });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cli, wanted, refresh]);

  return wanted && loaded.cli === cli ? loaded.models : [];
}
