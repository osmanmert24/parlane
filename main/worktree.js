const { execFile, execFileSync } = require("child_process");
const { app } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { samePath, worktreesBase } = require("./platform");

// Kısıt #4: agent'lar asla ana workspace'in kendisinde çalışmaz. Worktree'ler
// repo'nun *dışında* açılıyor — repo içine açsaydık, worktree'nin kendi ".git"
// dosyası ana repoda "untracked embedded repo" gibi görünür, kullanıcının
// gitignore'unu değiştirmemiz gerekirdi.
//
// Kullanıcının kendi Desktop'ına `<repo>.worktrees` gibi görünür bir klasör
// açmak yerine (eski davranış — canlıya çıkınca uygulamanın kurulum dizinine
// yazmak da güvenilmez: /Applications salt-okunur/imzalı kabul edilir, her
// güncellemede sıfırlanır) uygulamanın zaten SQLite/pid dosyası için
// kullandığı `userData` dizinine yazılıyor (main.js'teki app.db ile aynı yer,
// platform farkını Electron kendi hallediyor; Windows'ta Roaming yerine Local
// AppData — platform.js worktreesBase). Aynı isimli iki farklı repo
// (farklı dizinlerde) çakışmasın diye repo'nun gerçek yoluna göre kısa bir
// hash ekleniyor.
//
// realpath şart: git worktree list her zaman symlink'i çözülmüş yolu
// raporluyor (macOS'ta /var -> /private/var gibi). realpath yapmazsak
// listWorktrees()'teki dirname karşılaştırması hiç eşleşmez.
function worktreesRoot(repoPath) {
  const real = fs.realpathSync(repoPath);
  const hash = crypto.createHash("sha1").update(real).digest("hex").slice(0, 8);
  return path.join(worktreesBase(app.getPath("userData")), `${path.basename(real)}-${hash}`);
}

// Worktree AGENT başına (2026-10-26'ya kadar rol başınaydı). Terminal grid'i
// aynı rolde birden fazla agent'a izin veriyor — rol başına worktree'de iki
// "Frontend Dev" aynı klasörü paylaşıp birbirinin işini ezerdi (Kısıt #4'ün
// asıl amacı tam olarak bunu önlemek).
function branchForAgent(agentId) {
  return `agent/${agentId}`;
}

function git(repoPath, args) {
  return execFileSync("git", args, { cwd: repoPath, encoding: "utf8", windowsHide: true });
}

// `git worktree list --porcelain` çıktısını parse eder:
// "worktree <path>\nHEAD <sha>\nbranch refs/heads/<name>\n\n" tekrarlı.
function parsePorcelain(output) {
  const entries = [];
  let current = null;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length) };
      entries.push(current);
    } else if (line.startsWith("branch refs/heads/") && current) {
      current.branch = line.slice("branch refs/heads/".length);
    }
  }
  return entries;
}

// Sadece bizim worktreesRoot() altında açtığımız agent worktree'lerini döner
// — ana repo'nun kendi çalışma dizini (ilk porcelain entry) hariç tutulur.
// Windows'ta git yolu `C:/Users/...` diye raporluyor, path.join `C:\Users\...`
// üretiyor: path.resolve platformun yazımına çeviriyor (createWorktree'nin
// döndürdüğüyle aynı), samePath harf farkını yok sayıyor. Eskiden eşleşmeyince
// var olan worktree bulunamıyor, createWorktree aynı klasöre tekrar
// `worktree add` deyip "already exists" ile patlıyordu (2026-11-18, ilk
// gerçek Windows denemesi). macOS'ta path.resolve yolu değiştirmez.
function listWorktrees(repoPath) {
  const root = worktreesRoot(repoPath);
  const all = parsePorcelain(git(repoPath, ["worktree", "list", "--porcelain"]));
  return all
    .map((w) => ({ ...w, path: path.resolve(w.path) }))
    .filter((w) => samePath(path.dirname(w.path), root))
    .map((w) => ({ agentId: path.basename(w.path), path: w.path, branch: w.branch }));
}

function branchExists(repoPath, branch) {
  try {
    git(repoPath, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

// Taze `git init` edilmiş (henüz hiç commit'i olmayan) bir repoda HEAD "unborn"
// kalır — `git worktree add -b <branch> <path>` bu durumda başlangıç noktası
// bulamayıp "fatal: not a valid object name: 'HEAD'" ile patlar (spike'ta
// doğrulandı). Bu, tam da uygulamanın kendi "git init" düğmesiyle oluşan
// senaryo: kullanıcı yeni bir workspace seçip git init'liyor, hemen ardından
// ilk agent'ı ekliyor — commit yok, worktree hiç açılmıyor.
function hasCommits(repoPath) {
  try {
    git(repoPath, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

// Y4 (2026-12-05, kullanıcı: "node_modules'u her worktree'de indirmeyelim"):
// worktree'de git'e girmeyen bağımlılık klasörü yok, ajan test için
// `npm install` yapıyordu (her biri ~1 GB, dakikalar). Ana projenin
// node_modules'u APFS klonuyla (`cp -c`, clonefile) kopyalanır: dosyalar
// diskte paylaşılır, ajan bir şeyi değiştirince yalnız o kısım ayrı yer
// kaplar. Ölçüm (1 GB, 37.661 dosya): 9 sn, ek disk ~14 MB.
// Sadece macOS: başka dosya sisteminde klon
// yok, düz kopya GB'larca yer kaplardı — orada ajan eskisi gibi kurar.
// Python/Rust gibi diğer dillerin bağımlılıkları kopyalanmaz (kullanıcı
// kararı: onlar indirir).
//
// Arka planda: 9 sn main'i kilitlemesin. Önce worktree'nin DIŞINA (aynı
// diske) klonlanır, bitince yerine taşınır — worktree içinde yarım klasör
// görünse diff'e ve onaya on binlerce "yeni dosya" girerdi. Ajan bu arada
// kendisi kurduysa klon atılır.
const CLONED_DEPENDENCIES = ["node_modules"];
const cloning = new Set();

function cloneDependencies(repoPath, worktreePath) {
  if (process.platform !== "darwin") return;
  for (const name of CLONED_DEPENDENCIES) {
    const source = path.join(repoPath, name);
    const target = path.join(worktreePath, name);
    if (cloning.has(target) || fs.existsSync(target)) continue;
    let stat;
    try {
      stat = fs.lstatSync(source);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    // Repoda izlenen bir klasörse worktree'de zaten var; yalnız gitignore'dakiler.
    try {
      git(repoPath, ["check-ignore", "-q", name]);
    } catch {
      continue;
    }
    const temp = path.join(path.dirname(worktreePath), `.${path.basename(worktreePath)}-${name}.klon`);
    fs.rmSync(temp, { recursive: true, force: true });
    cloning.add(target);
    execFile("/bin/cp", ["-cR", source, temp], (err) => {
      cloning.delete(target);
      if (!err && !fs.existsSync(target)) {
        try {
          fs.renameSync(temp, target);
          return;
        } catch (e) {
          console.warn(`${name} worktree'ye taşınamadı:`, e.message);
        }
      } else if (err) {
        console.warn(`${name} klonlanamadı (APFS değil mi?):`, err.message);
      }
      fs.rm(temp, { recursive: true, force: true }, () => {});
    });
  }
}

// İdempotent: agent için worktree zaten varsa onu döner, yeniden oluşturmaz.
// Bağımlılık klonu her çağrıda denenir — eski worktree'ler de bir sonraki
// oturumda alır.
function createWorktree(repoPath, agentId) {
  const existing = listWorktrees(repoPath).find((w) => w.agentId === agentId);
  if (existing) {
    cloneDependencies(repoPath, existing.path);
    return existing;
  }

  // git worktree add'in dayanacağı bir başlangıç noktası olsun diye — kullanıcının
  // dosyalarına dokunmaz, boş bir commit objesi ekler (--orphan bu git sürümünde
  // yok, en taşınabilir çözüm bu).
  if (!hasCommits(repoPath)) {
    git(repoPath, ["commit", "--allow-empty", "-m", "chore: initial commit"]);
  }

  const branch = branchForAgent(agentId);
  const worktreePath = path.join(worktreesRoot(repoPath), agentId);

  if (branchExists(repoPath, branch)) {
    git(repoPath, ["worktree", "add", worktreePath, branch]);
  } else {
    git(repoPath, ["worktree", "add", "-b", branch, worktreePath]);
  }
  cloneDependencies(repoPath, worktreePath);
  return { agentId, path: worktreePath, branch };
}

// 2026-12-08'e kadar rol skill'leri her oturumda worktree'ye kopyalanıyordu
// (Claude: .claude/skills, Codex/Gemini: .agents/skills). Roller kalktı;
// eski ajanların worktree'sinde kalan kopyalar silinir — Codex ve agy
// klasördeki skill'leri kendiliğinden okuyor, eski rol talimatı geri gelirdi.
// Projenin kendi (git'te izlenen) aynı adlı skill'ine dokunulmaz.
const LEGACY_ROLE_SKILLS = ["frontend-dev", "kanitla-kapat"];

function removeLegacyRoleSkills(worktreePath) {
  const dirs = LEGACY_ROLE_SKILLS.flatMap((id) => [path.join(".claude", "skills", id), path.join(".agents", "skills", id)]).filter((rel) =>
    fs.existsSync(path.join(worktreePath, rel))
  );
  if (dirs.length === 0) return;
  let tracked;
  try {
    tracked = git(worktreePath, ["ls-files", "--", ...dirs]).split(/\r?\n/).filter(Boolean);
  } catch {
    return;
  }
  for (const rel of dirs) {
    const prefix = rel.split(path.sep).join("/") + "/";
    if (tracked.some((f) => f.startsWith(prefix))) continue;
    fs.rmSync(path.join(worktreePath, rel), { recursive: true, force: true });
  }
}

function removeWorktree(repoPath, agentId, force = false) {
  const worktreePath = path.join(worktreesRoot(repoPath), agentId);
  const args = ["worktree", "remove", worktreePath];
  if (force) args.push("--force");
  git(repoPath, args);
  git(repoPath, ["worktree", "prune"]);
}

module.exports = { listWorktrees, createWorktree, removeWorktree, removeLegacyRoleSkills, worktreesRoot, branchForAgent };
