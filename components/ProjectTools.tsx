"use client";

import { useEffect, useRef, useState } from "react";
import { AppWindow, FileImage, FileText, Loader2 } from "lucide-react";
import type { DocRef, PreviewState } from "@/types";
import { docKindOf } from "@/lib/docs";
import { PREVIEW_DOT } from "@/components/terminals/WorkTabs";
import { tx } from "@/lib/i18n";

// Üst bardaki proje araçları (2026-11-20, kullanıcı seçimi): Önizleme ve
// Belgeler sekme şeridinin sağ ucundaydı; sekme değil projeye ait araç
// oldukları için üst bara taşındı. İkisi de sekme açar
// (WorkTabs). Önizleme kapalıysa açar (dev sunucusu başlar), açıksa sekmesine
// geçer; kapatma sekmenin ×'i. Durum noktası başka sekmedeyken de görünür.

interface ProjectToolsProps {
  previewOpen: boolean;
  previewStatus: PreviewState["status"];
  /** Önizleme / belge sekmesi o an seçili mi — düğme vurgusu. */
  previewActive: boolean;
  docActive: boolean;
  onShowPreview: () => void;
  /** Aktif proje — "Belgeler" listesi buradan; yoksa düğme yok. */
  workspacePath: string | null;
  onOpenDoc: (doc: DocRef) => void;
}

export function ProjectTools({ previewOpen, previewStatus, previewActive, docActive, onShowPreview, workspacePath, onOpenDoc }: ProjectToolsProps) {
  if (!workspacePath) return null;
  return (
    <div className="flex flex-none items-center gap-[2px]">
      <button
        onClick={onShowPreview}
        title={previewOpen ? tx("Önizleme sekmesine geç") : tx("Önizlemeyi aç (projenin dev sunucusu başlar)")}
        className={`${TOOL_BUTTON} ${previewActive ? "text-accent" : "text-fg-subtle"}`}
      >
        <AppWindow size={13} strokeWidth={1.8} />
        <span className="tool-label">{tx("Önizleme")}</span>
        {previewOpen && <span className="h-[6px] w-[6px] flex-none rounded-full" style={{ background: PREVIEW_DOT[previewStatus] }} />}
      </button>
      <DocsMenu key={workspacePath} workspacePath={workspacePath} active={docActive} onOpenDoc={onOpenDoc} />
    </div>
  );
}

const TOOL_BUTTON =
  "flex h-[26px] flex-none items-center gap-[6px] rounded-[5px] px-[8px] text-[11.5px] transition-colors hover:bg-hover hover:text-fg-soft";

const DOCS_MENU_WIDTH = 320;

// "Belgeler" — projedeki md/pdf/resim dosyaları (git'in bildiği + henüz
// eklenmemiş). Liste her açılışta main'den taze okunur. Ajanın henüz
// onaylanmamış belgeleri burada yok; onlar İncele penceresinden açılır.
function DocsMenu({ workspacePath, active, onOpenDoc }: { workspacePath: string; active: boolean; onOpenDoc: (doc: DocRef) => void }) {
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const [docs, setDocs] = useState<string[] | null>(null);
  const [filter, setFilter] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!anchor) return;
    function onPointer(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setAnchor(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setAnchor(null);
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [anchor]);

  function toggle() {
    if (anchor) {
      setAnchor(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setDocs(null);
    setFilter("");
    // Düğme şeridin sağ ucunda: menü pencereden taşmasın.
    setAnchor({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - DOCS_MENU_WIDTH - 8)) });
    window.api.invoke("docs:list", workspacePath).then(setDocs, () => setDocs([]));
  }

  const query = filter.trim().toLowerCase();
  const shown = docs?.filter((p) => !query || p.toLowerCase().includes(query));

  return (
    <div ref={wrapRef} className="flex flex-none items-center">
      <button
        ref={buttonRef}
        onClick={toggle}
        aria-expanded={!!anchor}
        title={tx("Belgeler (md, pdf, resim)")}
        className={`${TOOL_BUTTON} ${anchor || active ? "text-accent" : "text-fg-subtle"}`}
        style={anchor ? { background: "var(--color-accent-tint)" } : undefined}
      >
        <FileText size={13} strokeWidth={1.8} />
        <span className="tool-label">{tx("Belgeler")}</span>
      </button>

      {anchor && (
        <div className="popover-card fixed z-50 flex max-h-[420px] w-[320px] flex-col p-[4px]" style={{ top: anchor.top, left: anchor.left }}>
          <input
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown?.[0]) {
                setAnchor(null);
                onOpenDoc({ path: shown[0], workspacePath });
              }
            }}
            placeholder={tx("Belge ara…")}
            spellCheck={false}
            className="m-[2px] mb-[4px] rounded-[4px] border border-line-soft bg-field px-[8px] py-[4px] text-[12px] text-fg outline-none placeholder:text-fg-ghost focus:border-accent-line"
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {shown === undefined ? (
              <div className="flex items-center gap-[6px] px-[8px] py-[6px] text-[11.5px] text-fg-faint">
                <Loader2 size={11} strokeWidth={2} className="animate-spin" /> {tx("Yükleniyor…")}
              </div>
            ) : shown.length === 0 ? (
              <div className="px-[8px] py-[6px] text-[11.5px] leading-[1.5] text-fg-faint">
                {docs && docs.length > 0 ? tx("Eşleşen belge yok.") : tx("Bu projede md, pdf ya da resim bulunamadı (proje git deposu olmalı).")}
              </div>
            ) : (
              shown.map((p) => {
                const slash = p.lastIndexOf("/");
                return (
                  <button
                    key={p}
                    onClick={() => {
                      setAnchor(null);
                      onOpenDoc({ path: p, workspacePath });
                    }}
                    title={p}
                    className="flex h-[28px] w-full items-center gap-[8px] rounded-[4px] px-[8px] text-left text-[12px] text-fg-soft transition-colors hover:bg-hover-strong"
                  >
                    {docKindOf(p) === "image" ? (
                      <FileImage size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
                    ) : (
                      <FileText size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
                    )}
                    <span className="flex-none truncate">{p.slice(slash + 1)}</span>
                    {slash > 0 && <span className="min-w-0 truncate text-[10.5px] text-fg-faint">{p.slice(0, slash)}</span>}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
