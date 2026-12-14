"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, Maximize2, Minimize2, RotateCw, SquareTerminal, X } from "lucide-react";
import type { PreviewState, WorkspaceInfo } from "@/types";
import { tx } from "@/lib/i18n";

interface PreviewPanelProps {
  workspace: WorkspaceInfo | null;
  state: PreviewState;
  onClose: () => void;
  onRestart: () => void;
  /** Boş string otomatik bulunan komuta döner. Sunucu yeni komutla yeniden başlar. */
  onChangeCommand: (command: string) => void;
}

// Canlı önizleme (2026-10-29, kullanıcı isteği: "projeyi
// yan tarafta ne durumda, nasıl görünüyor görebilmek"). Aktif projenin dev
// sunucusunu main/preview.js çalıştırır; panel adresini çerçevede gösterir.
// Yenileme A'da silinen "Browser preview" statik bir taslaktı — bu gerçek.
// Çerçevede allow-top-navigation ve allow-modals yok: önizlenen sayfa
// uygulamanın kendisini başka adrese götüremez, alert() ile arayüzü kilitleyemez.
// 2026-11-02'den beri yan panel değil, Code alanında "Önizleme" sekmesi
// (WorkTabs) — sekme değişince sökülmez, sadece gizlenir (sayfa yenilenmez).
const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads";

const STATUS: Record<PreviewState["status"], { label: string; color: string }> = {
  idle: { get label() { return tx("kapalı"); }, color: "var(--color-fg-ghost)" },
  starting: { get label() { return tx("başlatılıyor"); }, color: "var(--color-accent)" },
  running: { get label() { return tx("çalışıyor"); }, color: "var(--color-ok)" },
  exited: { get label() { return tx("kapandı"); }, color: "var(--color-danger)" },
};

const iconBtn = "flex h-[22px] w-[22px] flex-none items-center justify-center rounded-[4px] transition-colors hover:bg-hover-strong disabled:opacity-40";

export function PreviewPanel({ workspace, state: raw, onClose, onRestart, onChangeCommand }: PreviewPanelProps) {
  // Main tek sunucu tutuyor; proje değişiminin ilk anında hâlâ eski projenin
  // durumu gelebilir — başka projeninki gösterilmez.
  const state: PreviewState = raw.workspacePath === workspace?.path ? raw : { workspacePath: null, status: "starting", log: [] };
  const [editing, setEditing] = useState(false);
  // Adres çubuğundan elle girilen adres — sunucu yeni bir adres bildirince geçersiz olur.
  const [manual, setManual] = useState<{ base?: string; url: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Tam ekran (kullanıcı isteği, 2026-11-01: "önizleme çok küçük görünüyor"):
  // kart, orta alanı (TerminalsView'daki `dock-center`) kaplar. iframe DOM'da
  // taşınmadığı için sayfa yeniden yüklenmez. Sekme şeridi (WorkTabs) ve kenar
  // çubuğu açık kalır (2026-11-12): kart şeridin altından başlar, tam ekrandayken
  // de sekmeler arası geçiş yapılabilir.
  const [expanded, setExpanded] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded) return;
    // Odak terminaldeyken Esc ajana gider (claude'da işi durdurur) — sadece
    // odak paneldeyken ya da hiçbir yerde değilken küçült.
    const onKey = (e: KeyboardEvent) => {
      const active = document.activeElement;
      if (e.key === "Escape" && (active === document.body || cardRef.current?.contains(active))) setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const frameUrl = manual && manual.base === state.url ? manual.url : state.url;
  const noCommand = !!workspace && state.workspacePath !== null && state.status === "idle" && !state.command;
  const status = STATUS[state.status];

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div ref={cardRef} className={`panel-card view-in flex min-h-0 flex-1 flex-col ${
        expanded ? "absolute inset-x-0 bottom-0 top-[calc(var(--work-tabs-h)+var(--panel-gap))] z-20" : ""
      }`}>
        <div className="panel-head flex h-[34px] flex-none items-center gap-[8px] border-b border-edge px-[12px]">
          <span className="font-display text-[12px] font-semibold tracking-[.1em] text-fg-subtle uppercase">{tx("Önizleme")}</span>
          {workspace && (
            <span className="flex items-center gap-[5px] text-[11px] text-fg-faint">
              <span className="h-[6px] w-[6px] rounded-full" style={{ background: status.color }} />
              {status.label}
            </span>
          )}
          <span className="flex-1" />
          <button onClick={() => setReloadKey((k) => k + 1)} disabled={!frameUrl} title={tx("Sayfayı yenile")} className={iconBtn}>
            <RotateCw size={11} strokeWidth={2} className="text-fg-subtle" />
          </button>
          {/* window.open → main'in setWindowOpenHandler'ı varsayılan tarayıcıda açar. */}
          <button onClick={() => frameUrl && window.open(frameUrl)} disabled={!frameUrl} title={tx("Tarayıcıda aç")} className={iconBtn}>
            <ExternalLink size={11} strokeWidth={2} className="text-fg-subtle" />
          </button>
          <button
            onClick={() => setEditing((v) => !v)}
            disabled={!workspace}
            title={tx("Dev komutu")}
            aria-pressed={editing}
            className={iconBtn}
            style={editing ? { background: "var(--color-accent-tint)" } : undefined}
          >
            <SquareTerminal size={11} strokeWidth={2} style={{ color: editing ? "var(--color-accent)" : "var(--color-fg-subtle)" }} />
          </button>
          <button onClick={() => setExpanded((v) => !v)} title={expanded ? tx("Küçült (Esc)") : tx("Tam ekran")} className={iconBtn}>
            {expanded ? <Minimize2 size={11} strokeWidth={2} className="text-fg-subtle" /> : <Maximize2 size={11} strokeWidth={2} className="text-fg-subtle" />}
          </button>
          <button onClick={onClose} title={tx("Önizlemeyi kapat (sunucu durur)")} className={iconBtn}>
            <X size={11} strokeWidth={2.2} className="text-fg-subtle" />
          </button>
        </div>

        {workspace && (editing || noCommand) && (
          <CommandEditor
            key={state.customCommand ?? state.detectedCommand ?? ""}
            state={state}
            onSave={(command) => {
              setEditing(false);
              onChangeCommand(command);
            }}
          />
        )}

        {frameUrl && (
          <div className="flex flex-none items-center gap-[6px] border-b border-line-soft px-[8px] py-[5px]">
            <input
              key={frameUrl}
              defaultValue={frameUrl}
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                const value = e.currentTarget.value.trim();
                if (value) setManual({ base: state.url, url: /^https?:\/\//.test(value) ? value : `http://${value}` });
              }}
              className="min-w-0 flex-1 rounded-[4px] border border-line-soft bg-field px-[8px] py-[3px] font-mono text-[11px] text-fg-muted outline-none focus:border-accent-line"
            />
          </div>
        )}

        <div className="relative flex min-h-0 flex-1 flex-col bg-sunken">
          {!workspace ? (
            <Empty>{tx("Önce soldan bir proje seç.")}</Empty>
          ) : noCommand ? (
            <Empty>{tx("Bu projede package.json'da dev ya da start komutu bulunamadı. Projeyi çalıştıran komutu yukarıya yaz.")}</Empty>
          ) : frameUrl ? (
            <>
              <iframe key={`${frameUrl}#${reloadKey}`} src={frameUrl} sandbox={SANDBOX} title={tx("Önizleme")} className="min-h-0 flex-1 border-0 bg-white" />
              {state.status === "exited" && <ExitedBar state={state} onRestart={onRestart} />}
            </>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-none items-center gap-[8px] px-[12px] pt-[12px] text-[11.5px] text-fg-muted">
                {state.status === "exited" ? (
                  <>
                    <span>
                      {tx("Dev sunucusu kapandı")}
                      {state.exitCode != null ? ` (${tx("kod {code}", { code: state.exitCode })})` : ""}.
                    </span>
                    <button onClick={onRestart} className="rounded-[4px] border border-line px-[8px] py-[2px] text-[11px] text-fg-muted transition-colors hover:border-accent hover:text-accent-soft">
                      {tx("Yeniden başlat")}
                    </button>
                  </>
                ) : (
                  <>
                    <Loader2 size={12} className="animate-spin text-accent" />
                    <span>{tx("Dev sunucusu başlatılıyor, adres bekleniyor…")}</span>
                  </>
                )}
              </div>
              <Log lines={state.log} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center px-[20px] text-center text-[11.5px] leading-[1.5] text-fg-faint">{children}</div>;
}

function Log({ lines }: { lines: string[] }) {
  return (
    <pre className="selectable min-h-0 flex-1 overflow-auto px-[12px] py-[10px] font-mono text-[10.5px] leading-[1.55] whitespace-pre-wrap text-fg-subtle">
      {lines.join("\n")}
    </pre>
  );
}

// Sayfa çerçevede kalır (son hali), altta kapanma bilgisi.
function ExitedBar({ state, onRestart }: { state: PreviewState; onRestart: () => void }) {
  return (
    <div className="flex flex-none items-center gap-[8px] border-t border-danger-line bg-danger-tint px-[12px] py-[6px] text-[11px] text-danger-soft">
      <span className="min-w-0 flex-1 truncate">
        {tx("Dev sunucusu kapandı")}
        {state.exitCode != null ? ` (${tx("kod {code}", { code: state.exitCode })})` : ""} — {state.log.at(-1) ?? ""}
      </span>
      <button onClick={onRestart} className="flex-none rounded-[4px] border border-danger-line px-[8px] py-[2px] transition-colors hover:border-danger">
        {tx("Yeniden başlat")}
      </button>
    </div>
  );
}

function CommandEditor({ state, onSave }: { state: PreviewState; onSave: (command: string) => void }) {
  const [value, setValue] = useState(state.customCommand ?? state.detectedCommand ?? "");
  const hint = state.detectedCommand ? tx("Otomatik bulunan: {cmd}", { cmd: state.detectedCommand }) : tx("package.json'da dev/start bulunamadı");
  return (
    <div className="flex flex-none flex-col gap-[6px] border-b border-line-soft px-[10px] py-[8px]">
      <div className="flex items-center gap-[6px]">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && value.trim() && onSave(value)}
          placeholder="npm run dev"
          spellCheck={false}
          autoFocus
          className="min-w-0 flex-1 rounded-[4px] border border-line-soft bg-field px-[8px] py-[4px] font-mono text-[11px] text-fg outline-none focus:border-accent-line"
        />
        <button
          onClick={() => onSave(value)}
          disabled={!value.trim()}
          className="flex-none rounded-[4px] bg-accent px-[9px] py-[4px] text-[11px] font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-40"
        >
          {tx("Kaydet ve başlat")}
        </button>
      </div>
      <div className="flex items-center gap-[8px] text-[10.5px] text-fg-faint">
        <span className="min-w-0 flex-1 truncate">{hint}</span>
        {state.customCommand && state.detectedCommand && (
          <button onClick={() => onSave("")} className="flex-none text-fg-subtle underline-offset-2 hover:text-accent-soft hover:underline">
            {tx("Otomatiğe dön")}
          </button>
        )}
      </div>
    </div>
  );
}
