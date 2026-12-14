"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DockLayout, DockPanelId, DockSide, LanguageId, ThemeId } from "@/types";
import { setLanguage } from "@/lib/i18n";

// Yan panel yerleşimi, terminal sırası ve görünüm (2026-11-09). Kısıt #8:
// localStorage yok, kalıcı olan SQLite ayarlarında (main/settings.js);
// büyütülmüş panel kalıcı değil — uygulama hep çalışma düzeninde açılır.

const DEFAULT_LAYOUT: DockLayout = {
  columns: { left: [], right: ["track", "chat"] },
  widths: { left: 380, right: 420 },
  split: { left: 0.55, right: 0.55 },
  collapsed: { track: false, chat: false },
};

const THEMES: ThemeId[] = ["night", "graphite", "cream"];
// Sürüklerken her harekette SQLite'a yazılmasın.
const PERSIST_DELAY_MS = 400;

// Elle bozulmuş ya da eski biçimli kayıt uygulamayı düşürmesin; her panel
// tam bir sütunda değilse varsayılana dönülür.
function parseLayout(raw: string | undefined): DockLayout {
  if (!raw) return DEFAULT_LAYOUT;
  try {
    const parsed = JSON.parse(raw) as DockLayout;
    const placed = [...parsed.columns.left, ...parsed.columns.right].sort().join();
    if (placed !== "chat,track") return DEFAULT_LAYOUT;
    return {
      columns: parsed.columns,
      widths: { ...DEFAULT_LAYOUT.widths, ...parsed.widths },
      split: { ...DEFAULT_LAYOUT.split, ...parsed.split },
      collapsed: { ...DEFAULT_LAYOUT.collapsed, ...parsed.collapsed },
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function parseOrder(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Paneli sütuna taşır; `before` verilirse onun üstüne, yoksa sütunun sonuna. */
export function moveInColumns(columns: DockLayout["columns"], id: DockPanelId, side: DockSide, before: DockPanelId | null): DockLayout["columns"] {
  const without = (list: DockPanelId[]) => list.filter((p) => p !== id);
  const target = without(columns[side]);
  const index = before ? target.indexOf(before) : -1;
  target.splice(index < 0 ? target.length : index, 0, id);
  return { left: without(columns.left), right: without(columns.right), [side]: target };
}

export function useDockLayout() {
  const [layout, setLayout] = useState<DockLayout>(DEFAULT_LAYOUT);
  const [maximized, setMaximized] = useState<DockPanelId | null>(null);
  // Terminal panolarının kullanıcı sırası (ajan kimlikleri). Listede olmayan ajan sona.
  const [paneOrder, setPaneOrder] = useState<string[]>([]);
  const [theme, setThemeState] = useState<ThemeId>("night");
  const [language, setLanguageState] = useState<LanguageId>("en");
  const hydrated = useRef(false);

  // Açılışta settings:list sonucu ile bir kez.
  const hydrate = useCallback((settings: Record<string, string>) => {
    setLayout(parseLayout(settings.dockLayout));
    setPaneOrder(parseOrder(settings.paneOrder));
    if (THEMES.includes(settings.theme as ThemeId)) setThemeState(settings.theme as ThemeId);
    // Dil modül değişkenine state'ten önce yazılır: kökteki bu state değişince
    // ağaç yeniden çizilir ve her `tx()` yeni dili okur (lib/i18n.ts).
    const lang: LanguageId = settings.language === "tr" ? "tr" : "en";
    setLanguage(lang);
    setLanguageState(lang);
    hydrated.current = true;
  }, []);

  useEffect(() => {
    if (!hydrated.current) return;
    const timer = setTimeout(() => {
      window.api.invoke("settings:set", "dockLayout", JSON.stringify(layout));
    }, PERSIST_DELAY_MS);
    return () => clearTimeout(timer);
  }, [layout]);

  useEffect(() => {
    if (!hydrated.current) return;
    window.api.invoke("settings:set", "paneOrder", JSON.stringify(paneOrder));
  }, [paneOrder]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function changeTheme(value: ThemeId) {
    setThemeState(value);
    window.api.invoke("settings:set", "theme", value);
  }

  function changeLanguage(value: LanguageId) {
    setLanguage(value);
    setLanguageState(value);
    window.api.invoke("settings:set", "language", value);
  }

  function setDockWidth(side: DockSide, width: number) {
    setLayout((l) => ({ ...l, widths: { ...l.widths, [side]: width } }));
  }

  function setDockSplit(side: DockSide, share: number) {
    setLayout((l) => ({ ...l, split: { ...l.split, [side]: share } }));
  }

  function toggleCollapsed(id: DockPanelId) {
    setMaximized((m) => (m === id ? null : m));
    setLayout((l) => ({ ...l, collapsed: { ...l.collapsed, [id]: !l.collapsed[id] } }));
  }

  function toggleMaximized(id: DockPanelId) {
    setMaximized((m) => (m === id ? null : id));
    setLayout((l) => (l.collapsed[id] ? { ...l, collapsed: { ...l.collapsed, [id]: false } } : l));
  }

  function moveDockPanel(id: DockPanelId, side: DockSide, before: DockPanelId | null) {
    setLayout((l) => ({ ...l, columns: moveInColumns(l.columns, id, side, before) }));
  }

  /** İki panonun yerini değiştirir; `current` ekrandaki sıra. */
  function swapPanes(current: string[], a: string, b: string) {
    setPaneOrder(current.map((id) => (id === a ? b : id === b ? a : id)));
  }

  return {
    dock: layout,
    maximizedPanel: maximized,
    setMaximizedPanel: setMaximized,
    paneOrder,
    theme,
    language,
    hydrateDock: hydrate,
    changeTheme,
    changeLanguage,
    setDockWidth,
    setDockSplit,
    toggleDockCollapsed: toggleCollapsed,
    toggleDockMaximized: toggleMaximized,
    moveDockPanel,
    swapPanes,
  };
}
