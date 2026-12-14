"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronDown, Maximize2, RefreshCw } from "lucide-react";
import type { DiffFindingCounts, DiffLineTarget, FileChangeStatus, FileDiff } from "@/types";
import { parsePatchLines, toSplitRows, type DiffLine, type SplitRow } from "@/lib/diff";
import { highlightLine, syntaxLangOf, type Token, type TokenKind } from "@/lib/syntax";
import { docKindOf } from "@/lib/docs";
import { tx } from "@/lib/i18n";

export interface DiffExplorerProps {
  /** null: yükleniyor. */
  diffs: FileDiff[] | null;
  /** "modal": DiffViewerModal'ın tam yüksekliği. "inline": Takip ayrıntısına gömülü, sabit yükseklik. */
  variant: "modal" | "inline";
  /** Okuma hatası (diff hiç gelmediyse gövdede, eldeki diff varsa Yenile'nin üstünde). */
  error?: string | null;
  /** AI denetim bulgusu tıklanınca ilgili dosya ve satıra atlar. */
  jumpTo?: DiffLineTarget | null;
  /** Dosya listesinde dosyanın yanında bulgu sayısı. */
  findingCountsByFile?: Record<string, DiffFindingCounts>;
  /** md/pdf/resim dosyasını ajanın kopyasından Belge sekmesinde açar. */
  onOpenDoc?: (path: string) => void;
  /** Tam pencere DiffViewerModal'ı açar (gömülüyken). */
  onExpandModal?: () => void;
  /** Diff'i elle yeniler (gömülüyken). */
  onRefresh?: () => void;
  refreshing?: boolean;
}

const STATUS_BADGE: Record<FileChangeStatus, { label: string; text: string; bg: string; border: string }> = {
  added: { get label() { return tx("Eklendi"); }, text: "var(--color-ok-soft)", bg: "var(--color-ok-tint)", border: "var(--color-ok-line)" },
  modified: { get label() { return tx("Değişti"); }, text: "var(--color-accent-hover)", bg: "var(--color-accent-tint)", border: "var(--color-accent-line)" },
  deleted: { get label() { return tx("Silindi"); }, text: "var(--color-danger-soft)", bg: "var(--color-danger-tint)", border: "var(--color-danger-line)" },
  renamed: { get label() { return tx("Taşındı"); }, text: "var(--color-info)", bg: "var(--color-info-tint)", border: "var(--color-info-line)" },
};

type DiffMode = "unified" | "split";

const MODES: { id: DiffMode; label: () => string }[] = [
  { id: "unified", label: () => tx("Birleşik") },
  { id: "split", label: () => tx("Yan yana") },
];

// Renklendirilmiş satır: kod kısmı (+/-/boşluk işareti ayrı) jetonlara bölünmüş.
interface ViewLine extends DiffLine {
  tokens: Token[];
}

// Bundan uzun diff renklendirilmez (binlerce satırda pencere ağırlaşmasın).
const MAX_HIGHLIGHT_LINES = 4000;

// Bulgudan atlanan satırın vurgusu bu kadar kalır.
const FLASH_MS = 2000;

const SYNTAX_COLOR: Record<TokenKind, string | undefined> = {
  keyword: "var(--color-syn-keyword)",
  string: "var(--color-syn-string)",
  comment: "var(--color-syn-comment)",
  number: "var(--color-syn-number)",
  type: "var(--color-syn-type)",
  plain: undefined,
};

// Dosya listesi + satır numaralı, renkli diff (2026-12-05):
// DiffViewerModal'dan çıkarıldı, Takip ayrıntısında da
// modal açmadan aynı görünüm. Geniş kapta solda dosya listesi; dar kapta
// (bölmenin yarısı, < 680px) liste üstteki dosya seçicisine iner — globals.css
// `.diff-explorer` kap sorgusu. Diff yenilenince seçili dosya listede hâlâ
// varsa seçili kalır, kaydırma sıfırlanmaz.
export function DiffExplorer({ diffs, variant, error, jumpTo, findingCountsByFile, onOpenDoc, onExpandModal, onRefresh, refreshing }: DiffExplorerProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [mode, setMode] = useState<DiffMode>("unified");
  // Dar kapta dosya seçicisinin listesi.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [flash, setFlash] = useState<{ file: string; line: number; seq: number } | null>(null);
  const [handledJump, setHandledJump] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Bulgudan atlama: yeni bir hedef gelince dosya seçilir, satır vurgulanır.
  // Effect yerine çizim sırasında (önceki sayaçla karşılaştırarak) — diff
  // henüz yüklenmediyse yüklenince uygulanır; diff'te olmayan dosya yok sayılır.
  if (jumpTo && diffs && jumpTo.seq !== handledJump) {
    setHandledJump(jumpTo.seq);
    if (diffs.some((d) => d.path === jumpTo.file)) {
      setSelectedPath(jumpTo.file);
      setPickerOpen(false);
      setFlash(jumpTo.line !== undefined ? { file: jumpTo.file, line: jumpTo.line, seq: jumpTo.seq } : null);
    }
  }

  const selected = diffs?.find((d) => d.path === selectedPath) ?? diffs?.[0];
  const lines = useMemo(() => (selected ? viewLines(selected) : []), [selected]);
  const splitRows = useMemo(() => (mode === "split" ? toSplitRows(lines) : []), [lines, mode]);
  // Kenar sütununun genişliği en büyük satır numarasına göre.
  const digits = String(lines.reduce((m, l) => Math.max(m, l.oldNo ?? 0, l.newNo ?? 0), 0)).length;

  // Bulgunun satırı diff'te görünmüyorsa (değişmemiş bir yer) en yakın satıra
  // kaydırılır; vurgu yalnız tam eşleşmede.
  const target = flash && selected && flash.file === selected.path ? nearestNewLine(lines, flash.line) : null;
  const targetNo = target?.newNo ?? null;
  const flashNo = target?.exact ? target.newNo : null;

  useEffect(() => {
    if (!flash || targetNo === null) return;
    const row = scrollRef.current?.querySelector(`[data-new-line="${targetNo}"]`);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  }, [flash, targetNo]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  function select(path: string) {
    setSelectedPath(path);
    setPickerOpen(false);
  }

  let body: React.ReactNode;
  if (diffs === null) {
    body = <BodyNote text={error ?? tx("Yükleniyor…")} danger={!!error} onRetry={error ? onRefresh : undefined} />;
  } else if (diffs.length === 0 || !selected) {
    body = <BodyNote text={tx("Değişiklik bulunamadı.")} />;
  } else {
    const index = diffs.indexOf(selected);
    body = (
      <>
        <div className={`diff-files flex flex-none flex-col gap-[2px] overflow-y-auto border-r border-line-soft p-[8px] ${variant === "modal" ? "w-[264px]" : "w-[228px]"}`}>
          {diffs.map((d) => (
            <FileItem key={d.path} diff={d} on={d === selected} counts={findingCountsByFile?.[d.path]} onSelect={select} />
          ))}
        </div>

        <div className="flex min-w-0 flex-1 flex-col bg-sunken">
          {/* Çok darda düğmeler alt satıra iner (taşmaz); yol hiçbir zaman satır kırdırmaz, kısalır. */}
          <div className="flex min-h-[36px] flex-none flex-wrap items-center gap-x-[8px] gap-y-[4px] border-b border-line-soft bg-surface py-[5px] pr-[8px] pl-[12px]">
            {/* Dar kapta dosya listesinin yerine: seçili dosya + sırası, tıklayınca liste açılır. */}
            <button
              onClick={() => setPickerOpen((o) => !o)}
              aria-expanded={pickerOpen}
              title={selected.oldPath ? `${selected.oldPath} → ${selected.path}` : selected.path}
              className="diff-picker h-[26px] min-w-0 flex-1 basis-[160px] items-center gap-[7px] overflow-hidden rounded-control px-[6px] text-left transition-colors hover:bg-hover-strong"
            >
              <StatusBadge status={selected.status} />
              <span className="min-w-0 truncate text-[12px] font-medium text-fg-strong">{fileName(selected.path)}</span>
              <span className="flex-none font-mono text-[10.5px] text-fg-faint tabular-nums">
                {index + 1}/{diffs.length}
              </span>
              <ChevronDown size={12} strokeWidth={2} className={`flex-none text-fg-subtle transition-transform ${pickerOpen ? "rotate-180" : ""}`} />
            </button>
            <span className="diff-path selectable min-w-0 flex-1 basis-0 truncate font-mono text-[11px] text-fg-muted">
              {selected.oldPath ? `${selected.oldPath} → ${selected.path}` : selected.path}
            </span>
            {onOpenDoc && selected.status !== "deleted" && docKindOf(selected.path) && (
              <button
                onClick={() => onOpenDoc(selected.path)}
                title={tx("Ajanın kopyasından Belge sekmesinde açar — onaylamak gerekmez")}
                aria-label={tx("Belge olarak oku")}
                className="flex h-[24px] flex-none items-center gap-[6px] rounded-control border border-accent-line bg-accent-tint px-[8px] text-[11px] font-medium text-accent-soft transition-colors hover:text-accent-hover"
              >
                <BookOpen size={11} strokeWidth={2} />
                <span className="diff-doc-label">{tx("Belge olarak oku")}</span>
              </button>
            )}
            <div className="flex flex-none items-center rounded-control border border-line bg-field p-[2px]">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setMode(m.id)}
                  aria-pressed={mode === m.id}
                  className={`h-[20px] rounded-[3px] px-[9px] text-[11px] transition-colors ${
                    mode === m.id ? "bg-raised font-medium text-fg-strong shadow-[inset_0_0_0_1px_var(--color-line-soft)]" : "text-fg-subtle hover:text-fg-soft"
                  }`}
                >
                  {m.label()}
                </button>
              ))}
            </div>
            {onRefresh && (
              <ToolButton
                onClick={onRefresh}
                disabled={refreshing}
                label={error ? tx("Yenilenemedi: {error}", { error }) : tx("Yenile")}
                danger={!!error}
              >
                <RefreshCw size={12} strokeWidth={2} className={refreshing ? "animate-spin" : ""} />
              </ToolButton>
            )}
            {onExpandModal && (
              <ToolButton onClick={onExpandModal} label={tx("Tam pencerede aç")}>
                <Maximize2 size={12} strokeWidth={2} />
              </ToolButton>
            )}
          </div>
          {pickerOpen && (
            <div className="diff-picker-list max-h-[50%] flex-none flex-col gap-[2px] overflow-y-auto border-b border-line-soft bg-surface p-[6px]">
              {diffs.map((d) => (
                <FileItem key={d.path} diff={d} on={d === selected} counts={findingCountsByFile?.[d.path]} onSelect={select} />
              ))}
            </div>
          )}
          {/* Dosya değişince kaydırma başa döner (key); yenilemede aynı dosya kalırsa yerinde. */}
          <div key={selected.path} ref={scrollRef} className="selectable min-h-0 flex-1 overflow-auto py-[4px]">
            {lines.length === 0 ? (
              <div className="p-[16px] text-[12px] text-fg-faint italic">{tx("İçerik değişmedi.")}</div>
            ) : mode === "unified" ? (
              // w-max: uzun satırda yatay kayar, satır zeminleri en uzun satır kadar uzar.
              <div className="w-max min-w-full">
                {lines.map((line, i) => (
                  <UnifiedRow key={i} line={line} digits={digits} flash={flashNo !== null && line.newNo === flashNo} />
                ))}
              </div>
            ) : (
              splitRows.map((row, i) => (
                <SplitRowView key={i} row={row} digits={digits} flash={flashNo !== null && row.kind === "pair" && row.right?.newNo === flashNo} />
              ))
            )}
          </div>
        </div>
      </>
    );
  }

  return (
    <div className={`diff-explorer ${variant === "modal" ? "flex min-h-0 flex-1 flex-col" : ""}`} data-variant={variant}>
      <div className="diff-body flex min-h-0 min-w-0 flex-1">{body}</div>
    </div>
  );
}

function BodyNote({ text, danger, onRetry }: { text: string; danger?: boolean; onRetry?: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-[10px] px-[16px] text-center text-[12.5px]">
      <span className={danger ? "text-danger-soft" : "text-fg-faint"}>{text}</span>
      {onRetry && (
        <button
          onClick={onRetry}
          className="flex h-[26px] items-center rounded-control px-[10px] text-[11.5px] text-fg-soft shadow-[inset_0_0_0_1px_var(--color-line)] transition-colors hover:bg-hover-strong hover:text-fg-strong"
        >
          {tx("Tekrar dene")}
        </button>
      )}
    </div>
  );
}

function ToolButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`flex h-[24px] w-[24px] flex-none items-center justify-center rounded-control transition-colors hover:bg-hover-strong disabled:opacity-60 ${
        danger ? "text-danger-soft" : "text-fg-subtle hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function StatusBadge({ status }: { status: FileChangeStatus }) {
  const badge = STATUS_BADGE[status];
  return (
    <span
      className="flex-none rounded-[4px] px-[5px] py-px text-[9.5px] font-semibold"
      style={{ color: badge.text, background: badge.bg, boxShadow: `inset 0 0 0 1px ${badge.border}` }}
    >
      {badge.label}
    </span>
  );
}

// Dosya satırı: ad üstte (+/− ve varsa bulgu sayısı sağda), durum rozeti ve klasör altta.
function FileItem({ diff: d, on, counts, onSelect }: { diff: FileDiff; on: boolean; counts?: DiffFindingCounts; onSelect: (path: string) => void }) {
  const slash = d.path.lastIndexOf("/");
  const dir = slash > 0 ? d.path.slice(0, slash) : "";
  return (
    <button
      onClick={() => onSelect(d.path)}
      title={d.oldPath ? `${d.oldPath} → ${d.path}` : d.path}
      aria-current={on || undefined}
      className="flex flex-none flex-col gap-[4px] rounded-control px-[10px] py-[7px] text-left transition-colors hover:bg-raised"
      style={{ background: on ? "var(--color-raised)" : "transparent" }}
    >
      <span className="flex w-full min-w-0 items-baseline gap-[8px]">
        <span className={`min-w-0 flex-1 truncate text-[12px] font-medium ${on ? "text-fg-strong" : "text-fg"}`}>{fileName(d.path)}</span>
        {counts && <FindingCount counts={counts} />}
        {(d.additions > 0 || d.deletions > 0) && (
          <span className="flex-none font-mono text-[10px]">
            <span className="text-ok-soft">+{d.additions}</span> <span className="text-danger-soft">−{d.deletions}</span>
          </span>
        )}
      </span>
      <span className="flex w-full min-w-0 items-center gap-[6px]">
        <StatusBadge status={d.status} />
        {/* Uzun klasör yolu baştan kısalır: dosyaya yakın kısım görünür kalsın. */}
        {dir && (
          <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-fg-faint" style={{ direction: "rtl", textAlign: "left" }}>
            <bdi>{dir}</bdi>
          </span>
        )}
      </span>
    </button>
  );
}

// Dosyadaki bulgu sayısı: nokta en ağır şiddetin renginde, sayı ve ipucu
// metinle de söyler (durum yalnız renkle anlatılmaz).
function FindingCount({ counts }: { counts: DiffFindingCounts }) {
  const total = counts.critical + counts.warning + counts.nit;
  if (total === 0) return null;
  const color = counts.critical > 0 ? "var(--color-danger-soft)" : counts.warning > 0 ? "var(--color-accent)" : "var(--color-fg-faint)";
  return (
    <span
      className="flex flex-none items-center gap-[3px] font-mono text-[10px] text-fg-muted tabular-nums"
      title={tx("{critical} kritik · {warning} uyarı · {nit} not", { critical: counts.critical, warning: counts.warning, nit: counts.nit })}
    >
      <i className="h-[6px] w-[6px] rounded-full" style={{ background: color }} aria-hidden />
      {total}
    </span>
  );
}

// Satırın kodu (+/-/boşluk işareti hariç) renklendirilir. Numarasız bağlam
// satırı (ikili dosya notu, "\ No newline") olduğu gibi, soluk yazılır.
function viewLines(file: FileDiff): ViewLine[] {
  const lines = parsePatchLines(file.patch);
  const lang = lines.length <= MAX_HIGHLIGHT_LINES ? syntaxLangOf(file.path) : null;
  return lines.map((l) => {
    const meta = isMeta(l);
    const code = meta ? l.text : l.text.slice(1);
    return { ...l, tokens: !meta && lang ? highlightLine(code, lang) : [{ kind: "plain", text: code }] };
  });
}

function nearestNewLine(lines: DiffLine[], wanted: number): { newNo: number; exact: boolean } | null {
  let best: number | undefined;
  for (const l of lines) {
    if (l.newNo === undefined) continue;
    if (best === undefined || Math.abs(l.newNo - wanted) < Math.abs(best - wanted)) best = l.newNo;
  }
  return best === undefined ? null : { newNo: best, exact: best === wanted };
}

const ROW_BG: Partial<Record<DiffLine["kind"], string>> = {
  add: "var(--color-ok-tint)",
  del: "var(--color-danger-tint)",
  hunk: "var(--color-info-tint)",
};
const SIGN: Record<DiffLine["kind"], { char: string; color?: string }> = {
  add: { char: "+", color: "var(--color-ok-soft)" },
  del: { char: "−", color: "var(--color-danger-soft)" },
  context: { char: "" },
  hunk: { char: "" },
};

// Bulgudan atlanan satır: vurgu tonu ve solda ince vurgu çizgisi.
const FLASH_STYLE: React.CSSProperties = { background: "var(--color-accent-tint)", boxShadow: "inset 2px 0 0 var(--color-accent)" };

function isMeta(line: DiffLine): boolean {
  return line.kind === "hunk" || (line.oldNo === undefined && line.newNo === undefined);
}

function Code({ line }: { line: ViewLine }) {
  if (isMeta(line)) return <span className="text-fg-faint italic">{line.text || " "}</span>;
  if (line.tokens.length === 1 && !line.tokens[0].text) return <span> </span>;
  return (
    <>
      {line.tokens.map((t, i) => (
        <span key={i} style={{ color: SYNTAX_COLOR[t.kind], fontStyle: t.kind === "comment" ? "italic" : undefined }}>
          {t.text}
        </span>
      ))}
    </>
  );
}

function Gutter({ n, digits }: { n?: number; digits: number }) {
  return (
    <span className="flex-none pr-[8px] pl-[10px] text-right text-fg-ghost select-none" style={{ width: `calc(${digits}ch + 18px)` }}>
      {n ?? ""}
    </span>
  );
}

function Sign({ line }: { line: DiffLine }) {
  const sign = SIGN[line.kind];
  return (
    <span className="w-[16px] flex-none text-center select-none" style={{ color: sign.color }}>
      {sign.char}
    </span>
  );
}

// Satırlar memo: vurgu açılıp kapanınca binlerce satır yeniden çizilmesin.
const UnifiedRow = memo(function UnifiedRow({ line, digits, flash }: { line: ViewLine; digits: number; flash: boolean }) {
  if (line.kind === "hunk") {
    return (
      <div className="px-[16px] font-mono text-[11px] leading-[1.9] whitespace-pre text-info" style={{ background: ROW_BG.hunk }}>
        {line.text}
      </div>
    );
  }
  return (
    <div
      data-new-line={line.newNo}
      className="flex font-mono text-[11.5px] leading-[1.65] text-fg-soft"
      style={flash ? FLASH_STYLE : { background: ROW_BG[line.kind] }}
    >
      <Gutter n={line.oldNo} digits={digits} />
      <Gutter n={line.newNo} digits={digits} />
      <Sign line={line} />
      <span className="pr-[16px] whitespace-pre">
        <Code line={line} />
      </span>
    </div>
  );
});

// Yan yana: iki yarı eşit, uzun satır kendi yarısında kırılır — satır çiftleri
// aynı yükseklikte kalır. Karşılığı olmayan yan hafif dolgulu boşluk.
const SplitRowView = memo(function SplitRowView({ row, digits, flash }: { row: SplitRow<ViewLine>; digits: number; flash: boolean }) {
  if (row.kind === "hunk") {
    return (
      <div className="px-[16px] font-mono text-[11px] leading-[1.9] whitespace-pre-wrap text-info [overflow-wrap:anywhere]" style={{ background: ROW_BG.hunk }}>
        {row.text}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 font-mono text-[11.5px] leading-[1.65] text-fg-soft">
      <SplitHalf line={row.left} side="old" digits={digits} />
      <SplitHalf line={row.right} side="new" digits={digits} flash={flash} />
    </div>
  );
});

function SplitHalf({ line, side, digits, flash }: { line?: ViewLine; side: "old" | "new"; digits: number; flash?: boolean }) {
  const edge = side === "new" ? "border-l border-line-soft" : "";
  if (!line) return <div className={edge} style={{ background: "color-mix(in srgb, var(--color-fg-ghost) 7%, transparent)" }} />;
  return (
    <div
      data-new-line={side === "new" ? line.newNo : undefined}
      className={`flex min-w-0 ${edge}`}
      style={flash ? FLASH_STYLE : { background: ROW_BG[line.kind] }}
    >
      <Gutter n={side === "old" ? line.oldNo : line.newNo} digits={digits} />
      <Sign line={line} />
      <span className="min-w-0 flex-1 pr-[12px] whitespace-pre-wrap [overflow-wrap:anywhere]">
        <Code line={line} />
      </span>
    </div>
  );
}
