import type { DocKind, DocRef } from "@/types";

// Belge sekmesi yardımcıları. Uzantı listesi main/docs.js'teki DOC_TYPES ile
// aynı — main yine de kendisi kontrol ediyor, bu sadece düğmeyi göstermek için.
const DOC_KINDS: Record<string, DocKind> = {
  md: "markdown",
  markdown: "markdown",
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
};

export function docKindOf(path: string): DocKind | undefined {
  const ext = path.split("/").pop()?.split(".").pop()?.toLowerCase();
  return ext ? DOC_KINDS[ext] : undefined;
}

export function docKey(doc: DocRef): string {
  return `${doc.workspacePath}\0${doc.agentId ?? ""}\0${doc.path}`;
}

export function docName(path: string): string {
  return path.split("/").pop() ?? path;
}

// Belgenin içindeki göreli bağlantıyı (`../docs/plan.md`, `./img.png`) kökten
// göreli yola çevirir. Dış adres, sayfa içi çapa ya da kökün dışına çıkan yol
// undefined döner.
export function resolveDocLink(fromPath: string, href: string): string | undefined {
  if (!href || href.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return undefined;
  const clean = decodeURIComponent(href.split(/[?#]/)[0]);
  const parts = clean.startsWith("/") ? [] : fromPath.split("/").slice(0, -1);
  for (const part of clean.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length > 0 ? parts.join("/") : undefined;
}
