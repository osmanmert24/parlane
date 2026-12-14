export type DiffLineKind = "add" | "del" | "hunk" | "context";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** Eski dosyadaki satır numarası (del/context); hunk başlığında ve "\ No newline" notunda yok. */
  oldNo?: number;
  /** Yeni dosyadaki satır numarası (add/context). */
  newNo?: number;
}

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

// FileDiff.patch ham `git diff --patch` çıktısı — "diff --git", "index",
// "mode" gibi plumbing satırları dosya listesinde zaten gösterilen bilgiyi
// tekrarlıyor, ilk hunk başlığından (@@) itibaren gösteriliyor.
// 2026-12-04: satır numaraları hunk başlığından sayılır (DiffViewerModal kenar
// sütunu, yan yana görünüm). "\ No newline at end of file" bağlam satırı kalır
// ama numara almaz — sayacı kaydırmasın.
export function parsePatchLines(patch: string): DiffLine[] {
  if (!patch) return [];
  const lines = patch.split("\n");
  const firstHunk = lines.findIndex((l) => l.startsWith("@@"));
  if (firstHunk === -1) {
    const binary = lines.find((l) => l.startsWith("Binary files"));
    return binary ? [{ kind: "context", text: binary }] : [];
  }
  let oldNo = 0;
  let newNo = 0;
  return lines
    .slice(firstHunk)
    .filter((l, i, arr) => !(i === arr.length - 1 && l === ""))
    .map((l): DiffLine => {
      if (l.startsWith("@@")) {
        const m = HUNK_RE.exec(l);
        if (m) {
          oldNo = Number(m[1]);
          newNo = Number(m[2]);
        }
        return { kind: "hunk", text: l };
      }
      if (l.startsWith("+")) return { kind: "add", text: l, newNo: newNo++ };
      if (l.startsWith("-")) return { kind: "del", text: l, oldNo: oldNo++ };
      if (l.startsWith("\\")) return { kind: "context", text: l };
      return { kind: "context", text: l, oldNo: oldNo++, newNo: newNo++ };
    });
}

/** Yan yana görünümün bir satırı: hunk başlığı tam genişlik, diğerleri sol (eski) / sağ (yeni) çift. */
export type SplitRow<L extends DiffLine = DiffLine> = { kind: "hunk"; text: string } | { kind: "pair"; left?: L; right?: L };

// Birleşik satırları yan yana çiftlere çevirir (2026-12-04):
// bağlam iki yanda aynı satır; art arda silinen + eklenen blok
// sırayla eşleşir (ilk silinen ↔ ilk eklenen), fazlası karşısı boş kalır.
export function toSplitRows<L extends DiffLine>(lines: L[]): SplitRow<L>[] {
  const rows: SplitRow<L>[] = [];
  let dels: L[] = [];
  let adds: L[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) rows.push({ kind: "pair", left: dels[i], right: adds[i] });
    dels = [];
    adds = [];
  };
  for (const line of lines) {
    if (line.kind === "del") {
      // Ekleme bloğundan sonra gelen silme yeni bir blok başlatır.
      if (adds.length > 0) flush();
      dels.push(line);
    } else if (line.kind === "add") {
      adds.push(line);
    } else {
      flush();
      rows.push(line.kind === "hunk" ? { kind: "hunk", text: line.text } : { kind: "pair", left: line, right: line });
    }
  }
  flush();
  return rows;
}
