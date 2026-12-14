const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { findLatestSessionByAgent } = require("./sessions");

// Belge sekmesi (2026-11-06): ajanların ürettiği raporları/planları (md),
// PDF'leri ve resimleri uygulamanın içinde okumak için. Salt okunur — hiçbir
// şey yazılmaz. İki kaynak var: proje klasörü (onaylanmış iş) ve ajanın
// kopyası (henüz onaylanmamış iş, ana klasörde yok).

const DOC_TYPES = {
  ".md": { kind: "markdown", mime: "text/markdown" },
  ".markdown": { kind: "markdown", mime: "text/markdown" },
  ".pdf": { kind: "pdf", mime: "application/pdf" },
  ".png": { kind: "image", mime: "image/png" },
  ".jpg": { kind: "image", mime: "image/jpeg" },
  ".jpeg": { kind: "image", mime: "image/jpeg" },
  ".gif": { kind: "image", mime: "image/gif" },
  ".webp": { kind: "image", mime: "image/webp" },
  ".svg": { kind: "image", mime: "image/svg+xml" },
};

// IPC üzerinden tek seferde taşınan dosya için üst sınır — dev bir PDF
// arayüzü kilitlemesin. Teknik koruma, ürün ayarı değil.
const MAX_BYTES = 25 * 1024 * 1024;

// Worktree'ye bizim yazdığımız araç klasörleri (review.js'teki liste) —
// kullanıcının belgesi değiller.
const IGNORED_PREFIXES = [".claude/", ".agents/"];

function docType(relPath) {
  return DOC_TYPES[path.extname(relPath).toLowerCase()];
}

// Okunacak kök: ajan verildiyse ajanın son oturumunun kopyası, yoksa proje
// klasörü. Proje yolu renderer'dan geliyor — sadece açık workspace
// listesindeyse kabul edilir, rastgele bir klasör okunamaz.
function resolveRoot({ workspacePath, agentId }, knownWorkspaces) {
  if (agentId) {
    const session = findLatestSessionByAgent(agentId);
    if (!session || session.workspace_path !== workspacePath || !fs.existsSync(session.worktree_path)) {
      throw new Error("Ajanın kopyası bulunamadı — iş onaylandıysa ya da atıldıysa belgeyi proje belgelerinden aç.");
    }
    return session.worktree_path;
  }
  if (!knownWorkspaces.includes(workspacePath)) throw new Error("Bu proje açık projeler listesinde değil.");
  return workspacePath;
}

// Yol kökün dışına çıkamaz: `../` ve kök dışını gösteren symlink'ler
// realpath ile yakalanır.
function resolveInside(root, relPath) {
  const realRoot = fs.realpathSync(root);
  let real;
  try {
    real = fs.realpathSync(path.resolve(root, relPath));
  } catch {
    throw new Error(`Dosya bulunamadı: ${relPath}`);
  }
  if (!real.startsWith(realRoot + path.sep)) throw new Error("Proje klasörünün dışındaki dosyalar açılamaz.");
  return real;
}

// Projedeki görüntülenebilir belgeler: git'in bildiği + henüz eklenmemiş
// (ama .gitignore'da olmayan) dosyalar. node_modules, out gibi klasörler
// .gitignore sayesinde zaten gelmiyor. Git deposu değilse boş liste.
function listDocs(workspacePath, knownWorkspaces) {
  if (!knownWorkspaces.includes(workspacePath)) return [];
  let out;
  try {
    out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
      cwd: workspacePath,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
  } catch {
    return [];
  }
  return Array.from(new Set(out.split("\0")))
    .filter((p) => p && docType(p) && !IGNORED_PREFIXES.some((prefix) => p.startsWith(prefix)))
    .sort((a, b) => a.localeCompare(b));
}

function readDoc(ref, knownWorkspaces) {
  const type = docType(ref.path);
  if (!type) throw new Error("Bu dosya türü görüntülenemiyor.");
  const abs = resolveInside(resolveRoot(ref, knownWorkspaces), ref.path);
  const { size } = fs.statSync(abs);
  if (size > MAX_BYTES) throw new Error(`Dosya çok büyük (${Math.round(size / 1024 / 1024)} MB) — sınır ${MAX_BYTES / 1024 / 1024} MB.`);
  const raw = fs.readFileSync(abs);
  const file = { path: ref.path, kind: type.kind, mime: type.mime, size };
  // Markdown metin olarak, PDF/resim ham bayt olarak (renderer Blob'a çevirir).
  return type.kind === "markdown" ? { ...file, text: raw.toString("utf8") } : { ...file, bytes: new Uint8Array(raw) };
}

module.exports = { listDocs, readDoc };
