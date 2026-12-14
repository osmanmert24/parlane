const { dialog } = require("electron");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { gitInstalled } = require("./platform");

// Git yoksa ajan başlatma ve "git init" bu mesajla durur (lib/mainText.ts'te
// İngilizcesi var). PATH açılışta bir kez okunuyor (main/shellPath.js), bu
// yüzden yeniden açma şart.
const GIT_MISSING = "Git bulunamadı — ajanlar kendi git çalışma kopyasında çalışır, git olmadan başlatılamaz. Git'i kurup Parlane'i yeniden aç.";

// Sonuç sadece "var"sa saklanır: yoksa her soruda yeniden bakılır (macOS'ta
// Komut Satırı Araçları yeniden açmadan da kurulabiliyor).
let gitFound = false;
function gitAvailable() {
  if (!gitFound) gitFound = gitInstalled();
  return gitFound;
}

function readBranch(dirPath) {
  try {
    return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dirPath, encoding: "utf8", windowsHide: true }).trim();
  } catch {
    // Commit'siz taze bir repoda HEAD henüz yok ("fatal: ambiguous argument
    // 'HEAD'") — sahte bir branch adı uydurmak yerine undefined bırakılır.
    return undefined;
  }
}

// git worktree'lerin türeyeceği ana depo. Sadece burada .git var mı diye
// bakıyoruz (üst klasörlerde arama yapmıyoruz) — kullanıcının seçtiği
// klasörün kendisi repo kökü olmalı, worktree'ler bundan türeyecek.
function checkWorkspace(dirPath) {
  const isGitRepo = fs.existsSync(path.join(dirPath, ".git"));
  return {
    path: dirPath,
    name: path.basename(dirPath),
    isGitRepo,
    branch: isGitRepo ? readBranch(dirPath) : undefined,
  };
}

async function selectWorkspace(win) {
  const result = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
  if (result.canceled || result.filePaths.length === 0) return null;
  return checkWorkspace(result.filePaths[0]);
}

function initGit(dirPath) {
  if (!gitAvailable()) throw new Error(GIT_MISSING);
  execFileSync("git", ["init"], { cwd: dirPath, windowsHide: true });
  return checkWorkspace(dirPath);
}

// Uygulama açılışında son seçilen workspace'i (settings.workspacePath) geri
// yüklemek için — klasör taşınmış/silinmişse null döner, sahte bir
// WorkspaceInfo uydurulmaz, renderer workspace'siz açılışa düşer.
function reopenWorkspace(dirPath) {
  if (!fs.existsSync(dirPath)) return null;
  return checkWorkspace(dirPath);
}

// ---------------------------------------------------------------------------
// Çoklu workspace (kullanıcı kararı, 2026-09-09).
//
// Açık workspace listesi settings'te bir JSON dizisi (`workspacePaths`).
// `workspacePath` (tekil) AKTİF olanı tutmaya devam ediyor — main/orchestrator.js
// otomatik task tetiklerken hâlâ onu okuyor, bu yüzden geriye dönük uyumlu.
//
// 2026-10-26: her ajan TEK bir workspace'e ait (agents.workspace_path). İlk
// karar ("agent'lar ortak, workspace seçimi anlık") iki proje açıkken ajanları
// ve görevleri birbirine karıştırdı. Aktif workspace artık sadece UI'ın hangi
// projeyi gösterdiği; arka plandaki projelerin ajanları çalışmaya devam eder.
// ---------------------------------------------------------------------------

function readWorkspacePaths(getSetting) {
  try {
    const raw = getSetting("workspacePaths");
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p === "string") : [];
  } catch {
    // Bozuk JSON: sessizce boş listeye düş — kullanıcı yeniden ekleyebilir,
    // açılışı engellemeye değmez.
    return [];
  }
}

// Kayıtlı yolların hepsini doğrular. Taşınmış/silinmiş klasörler listeden
// düşer (sahte WorkspaceInfo uydurulmaz, Kısıt #6).
function listWorkspaces(getSetting) {
  return readWorkspacePaths(getSetting)
    .filter((p) => fs.existsSync(p))
    .map(checkWorkspace);
}

module.exports = { GIT_MISSING, gitAvailable, checkWorkspace, selectWorkspace, initGit, reopenWorkspace, readWorkspacePaths, listWorkspaces };
