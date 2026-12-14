const { execFile, execFileSync } = require("child_process");
const { promisify } = require("util");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { findLatestSessionByTask, findLatestSessionByAgent } = require("./sessions");
const { removeWorktree } = require("./worktree");
const { moveTask, getTask, listTasks, setTaskMerge } = require("./tasks");
const { getAgent } = require("./agents");
const check = require("./check");

// Kısıt #1 sadece PTY/terminal çıktısının parse edilmesini yasaklıyor — bu
// dosya `git diff`'in kendi yapılandırılmış çıktısını okuyor (worktree.js'teki
// `git worktree list --porcelain` parse'ıyla aynı kategori), PTY'ye hiç girmiyor.
function git(cwd, args, env) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: env && { ...process.env, ...env }, windowsHide: true });
}

// T9 (2026-12-05): Takip'in sık tazelenen yolu (değişiklik sayısı, çakışma ön
// kontrolü, diff) main'i kilitlemesin diye async. Senkron `git` ajan başına
// 0.3–0.9 sn main'i durduruyordu — bu sürede PTY çıktısı ve klavye girdisi
// akmıyor, terminaller donuyordu. Birleştir/geri al gibi seyrek, kullanıcının
// başlattığı işler senkron kaldı. Hata biçimi farklı: çıkış kodu `e.code`
// (execFileSync'te `e.status`), stdout `e.stdout`.
const execFileAsync = promisify(execFile);
async function gitAsync(cwd, args, env) {
  const { stdout } = await execFileAsync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: env && { ...process.env, ...env }, windowsHide: true });
  return stdout;
}

const STATUS_MAP = { A: "added", M: "modified", D: "deleted", R: "renamed", C: "renamed" };

// Worktree'nin kendi kök dizinine bizim yazdığımız araç klasörleri
// (2026-12-08'e kadar rol skill'leri, main/hooks.js `writeStopHookConfig`,
// main/runlog.js, Gemini/Codex ayarları) — agent'ın gerçek değişikliği değiller, diff'te hiç
// görünmemeli. Worktree kullanıcının repo'suna hiç girmiyor (Kısıt #4), bu
// yüzden sadece uygulama tarafında filtrelemek yeterli, .gitignore'a
// dokunmaya gerek yok.
// `.gemini/settings.json`: Gemini ajanının hook/MCP ayarı (main/engines/gemini.js)
// — Gemini oturuma özel ayar dosyasını sadece proje klasöründen kabul ediyor.
// Bedeli: projenin kendi .gemini/settings.json'ındaki ajan değişikliği de
// ana koda taşınmaz (.claude/'daki gibi).
const IGNORED_PREFIXES = [".claude/", ".agents/", ".gemini/settings.json"];
// git pathspec karşılıkları (status/add) ve `clean -e` desenleri.
const TOOLING_PATHS = [".claude", ".agents", ".gemini/settings.json"];
const TOOLING_PATHSPECS = TOOLING_PATHS.map((p) => `:!${p}`);
const TOOLING_CLEAN_EXCLUDES = TOOLING_PATHS.flatMap((p) => ["-e", p]);
function isOwnTooling(p) {
  return IGNORED_PREFIXES.some((prefix) => p.startsWith(prefix));
}

// `add -A`, araç yolları hariç. git 2.39 (macOS'un git'i) `:!.claude` gibi bir
// dışlama projenin .gitignore'unda yok sayılan bir yolla eşleşince dosyaları
// ekliyor ama "paths are ignored" deyip exit 1 veriyor — onay, ana dalı alma
// ve çakışma ön kontrolü kırılıyordu (.gitignore'da `.claude/`, `.agents/`,
// `.gemini/`, `*.json` yaygın; `.agents/runs` her worktree'de var). Yok
// sayılan araç yolu dışlamadan çıkarılır: izlenmeyen içeriğini `add -A` zaten
// eklemez, zorla eklenmiş izlenen içeriği `reset` ile geri alınır — sonuç
// dışlamayla aynı. `--no-index`: içinde izlenen dosya olan klasörü de görür.
// check-ignore hiçbir yol yok sayılmıyorsa exit 1 verir.
const CHECK_IGNORE_ARGS = ["check-ignore", "--no-index", "--", ...TOOLING_PATHS];
function toolingAddSteps(ignoredOut) {
  const ignored = new Set(ignoredOut.split("\n").filter(Boolean));
  const kept = TOOLING_PATHS.filter((p) => !ignored.has(p));
  return {
    add: ["add", "-A", "--", ".", ...kept.map((p) => `:!${p}`)],
    reset: kept.length < TOOLING_PATHS.length ? ["reset", "-q", "--", ...TOOLING_PATHS.filter((p) => ignored.has(p))] : null,
  };
}
function addAllButTooling(wt, env) {
  let ignoredOut = "";
  try {
    ignoredOut = git(wt, CHECK_IGNORE_ARGS, env);
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  const steps = toolingAddSteps(ignoredOut);
  git(wt, steps.add, env);
  if (steps.reset) git(wt, steps.reset, env);
}
async function addAllButToolingAsync(wt, env) {
  let ignoredOut = "";
  try {
    ignoredOut = await gitAsync(wt, CHECK_IGNORE_ARGS, env);
  } catch (e) {
    if (e.code !== 1) throw e;
  }
  const steps = toolingAddSteps(ignoredOut);
  await gitAsync(wt, steps.add, env);
  if (steps.reset) await gitAsync(wt, steps.reset, env);
}

function parseNameStatus(output) {
  const map = new Map();
  for (const line of output.split("\n")) {
    if (!line) continue;
    const parts = line.split("\t");
    const code = parts[0][0];
    const status = STATUS_MAP[code] ?? "modified";
    if (code === "R" || code === "C") {
      map.set(parts[2], { status, oldPath: parts[1] });
    } else {
      map.set(parts[1], { status });
    }
  }
  return map;
}

function splitPatches(fullPatch) {
  const map = new Map();
  if (!fullPatch) return map;
  const chunks = fullPatch.split(/(?=^diff --git )/m).filter(Boolean);
  for (const chunk of chunks) {
    const m = chunk.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    if (!m) continue;
    map.set(m[2], chunk);
  }
  return map;
}

// `--numstat`'ın rename satırlarında yeni/eski yolu "{eski => yeni}" gibi
// ortak-önek kısaltmasıyla yazması (spike'ta bir hayalet dosya girdisi
// üretmişti) yüzünden sayaç için numstat hiç kullanılmıyor — patch metninde
// zaten tam, kısaltmasız yollar var (`diff --git a/<eski> b/<yeni>`), o yüzden
// +/- satırları oradan sayılıyor.
function countLines(patchChunk) {
  let additions = 0;
  let deletions = 0;
  for (const line of patchChunk.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) additions++;
    else if (line.startsWith("-")) deletions++;
  }
  return { additions, deletions };
}

// `git diff <tek-ref>` ile untracked (hiç `git add` edilmemiş) dosyalar hiç
// görünmez — git bunları tanımıyor bile. Agent'ın henüz commit/add etmediği
// yeni bir dosya (en yaygın durum) elle, gerçek dosya içeriğinden sentetik
// bir "added" patch'i olarak üretiliyor.
function untrackedFileDiff(worktreePath, relPath) {
  const abs = path.join(worktreePath, relPath);
  let raw;
  try {
    raw = fs.readFileSync(abs);
  } catch {
    return { path: relPath, status: "added", additions: 0, deletions: 0, patch: "" };
  }
  if (raw.includes(0)) {
    return { path: relPath, status: "added", additions: 0, deletions: 0, patch: `Binary files /dev/null and b/${relPath} differ\n` };
  }
  const text = raw.toString("utf8");
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  const body = lines.map((l) => "+" + l).join("\n");
  const patch = `diff --git a/${relPath} b/${relPath}\nnew file mode 100644\n--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n${body}\n`;
  return { path: relPath, status: "added", additions: lines.length, deletions: 0, patch };
}

// Worktree'nin ana workspace'ten ayrıldığı nokta. Onaydan sonra dal ana
// dala birleşmiş olur, merge-base dalın ucuna kayar — diff kendiliğinden boşalır.
async function mergeBaseOf(session) {
  const base = (await gitAsync(session.workspace_path, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  return (await gitAsync(session.worktree_path, ["merge-base", base, "HEAD"])).trim();
}

// Oturumun worktree'si hâlâ diskte mi (reddedilip silinmiş olabilir).
function usableSession(session) {
  return session && session.worktree_path && session.workspace_path && fs.existsSync(session.worktree_path) ? session : undefined;
}

// Oturumun worktree'sinde, merge-base'e karşı çalışma ağacının tamamını
// (commit edilmiş + edilmemiş + untracked) FileDiff[]'e çevirir. Hiçbir yerde
// SQLite'a cache'lenmez — her çağrı gerçek çalışma ağacını yansıtır (Kısıt #6).
//
// Bilinçli tercih: `git diff main...agent/<id>` SADECE commit edilmiş geçmişi karşılaştırır — agent'ın henüz commit
// etmediği (gerçek kullanımda en yaygın durum) değişiklikler hiç görünmezdi.
// Onun yerine merge-base'e karşı tek-ref `git diff` (çalışma ağacına karşı)
// kullanılıyor, bu commit edilmiş VE edilmemiş tracked değişiklikleri
// yakalıyor; untracked dosyalar ayrıca elle ekleniyor (yukarıya bkz).
async function diffForSession(session) {
  if (!usableSession(session)) return [];

  let mergeBase;
  try {
    mergeBase = await mergeBaseOf(session);
  } catch {
    return [];
  }

  let nameStatusOut, patchOut, untrackedOut;
  try {
    // Üçü birbirinden bağımsız, aynı anda.
    [nameStatusOut, patchOut, untrackedOut] = await Promise.all([
      gitAsync(session.worktree_path, ["diff", "--find-renames", mergeBase, "--name-status"]),
      gitAsync(session.worktree_path, ["diff", "--find-renames", mergeBase, "--patch"]),
      gitAsync(session.worktree_path, ["ls-files", "--others", "--exclude-standard"]),
    ]);
  } catch {
    // worktree silinmiş/merge-base bulunamıyor gibi beklenmedik bir durum —
    // boş dön, UI "değişiklik yok" gösterir, çökmez.
    return [];
  }

  const statuses = parseNameStatus(nameStatusOut);
  const patches = splitPatches(patchOut);

  const tracked = Array.from(statuses.entries())
    .filter(([p]) => !isOwnTooling(p))
    .map(([p, st]) => {
      const chunk = patches.get(p) ?? "";
      const { additions, deletions } = countLines(chunk);
      return { path: p, oldPath: st.oldPath, status: st.status, additions, deletions, patch: chunk };
    });

  const untracked = untrackedOut
    .split("\n")
    .filter(Boolean)
    .filter((p) => !isOwnTooling(p))
    .map((p) => untrackedFileDiff(session.worktree_path, p));

  return [...tracked, ...untracked];
}

function getTaskDiff(taskId) {
  return diffForSession(findLatestSessionByTask(taskId));
}

// Takip paneli (2026-10-28): inceleme/onay görev başına değil AJAN başına —
// terminalden doğrudan verilen işin bir görevi yok, ama değişiklikleri ajanın
// worktree'sinde duruyor ve ana koda ancak buradan girebiliyor.
function getAgentDiff(agentId) {
  return diffForSession(findLatestSessionByAgent(agentId));
}

// Worktree'nin şu anki hâli (commit edilmemiş + untracked dahil) bir commit
// olarak — ajanın dosyalarına ve index'ine dokunmadan: index'in kopyasıyla
// (GIT_INDEX_FILE) `add -A` + `write-tree` + `commit-tree`. Commit hiçbir
// dala bağlanmaz (git gc zamanla temizler). Temizse HEAD'in kendisi.
//
// Ajan `git merge <ana dal>` yapıp çakışmayı çözdü ama birleştirme commit'ini
// henüz atmadıysa MERGE_HEAD de ebeveyn olur — onaylayınca mergeSession'ın
// commit'i de öyle olur. Yoksa ön kontrol çözülmüş çakışmayı hâlâ çakışma
// sanıyordu (spike 2026-11-16: ön kontrol rc=1, gerçek birleştirme temiz).
async function mergeHeadOf(wt) {
  try {
    return (await gitAsync(wt, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).trim() || null;
  } catch {
    return null;
  }
}

// Geçici index adı benzersiz: async'te iki ajanın ön kontrolü aynı
// milisaniyede başlayabilir.
let snapshotSeq = 0;
async function worktreeSnapshot(wt) {
  const mergeHead = await mergeHeadOf(wt);
  const status = await gitAsync(wt, ["status", "--porcelain", "--", ".", ...TOOLING_PATHSPECS]);
  if (!status.trim() && !mergeHead) return (await gitAsync(wt, ["rev-parse", "HEAD"])).trim();
  const tmpIndex = path.join(os.tmpdir(), `parlane-index-${process.pid}-${Date.now()}-${++snapshotSeq}`);
  await fs.promises.copyFile(path.resolve(wt, (await gitAsync(wt, ["rev-parse", "--git-path", "index"])).trim()), tmpIndex);
  try {
    const env = { GIT_INDEX_FILE: tmpIndex };
    await addAllButToolingAsync(wt, env);
    const tree = (await gitAsync(wt, ["write-tree"], env)).trim();
    const parents = mergeHead ? ["-p", "HEAD", "-p", mergeHead] : ["-p", "HEAD"];
    return (await gitAsync(wt, ["commit-tree", tree, ...parents, "-m", "parlane: çakışma ön kontrolü"])).trim();
  } finally {
    await fs.promises.rm(tmpIndex, { force: true });
  }
}

// Ajanın kendi kopyasında yarım kalmış birleştirmenin henüz çözülmemiş
// dosyaları. Bunlar `add -A` ile işaretleriyle (<<<<<<<) sessizce "çözülmüş"
// sayılmamalı.
async function unmergedFiles(wt) {
  return (await gitAsync(wt, ["diff", "--name-only", "--diff-filter=U"])).split("\n").filter(Boolean);
}

// Çakışma ön kontrolü: ajanın işi şimdi onaylansa ana dalla hangi dosyalarda
// çakışır. `git merge-tree --write-tree` (git 2.38+) birleştirmeyi sadece
// nesne veritabanında yapar — ana koda ve worktree'ye dokunmaz. Çakışma
// varsa çıkış kodu 1, stdout: ilk satır ağaç, sonra çakışan dosyalar.
async function conflictFilesFor(session) {
  // Ajan çakışmayı çözüyor ama bitmedi: kalan dosyalar gerçekten çakışık.
  const unresolved = await unmergedFiles(session.worktree_path);
  if (unresolved.length) return unresolved;
  const [tip, head] = await Promise.all([worktreeSnapshot(session.worktree_path), headOf(session.workspace_path)]);
  try {
    await gitAsync(session.workspace_path, ["merge-tree", "--write-tree", "--name-only", "--no-messages", head, tip]);
    return [];
  } catch (e) {
    if (e.code !== 1) throw e;
    return String(e.stdout).split("\n").slice(1).filter(Boolean);
  }
}

async function headOf(repo) {
  return (await gitAsync(repo, ["rev-parse", "HEAD"])).trim();
}

// Çakışma ajana bir kez gönderildiyse (aynı ana dal ucu + aynı dosyalar)
// kart "gönderildi" der, Onayla'ya tekrar basmak mesajı yinelemez.
// agentId → { key, at } (at: kart "ajan denedi ama çözemedi"yi ayırt eder).
const sentConflicts = new Map();
const conflictKey = async (session, files) => `${await headOf(session.workspace_path)}:${files.join(",")}`;

// Paneldeki "Değişiklikler: 3 dosya +120 −8" satırı + ana dalla çakışan
// dosyalar (varsa kartta uyarı ve "Ajana gönder").
async function getAgentChanges(agentId) {
  const session = usableSession(findLatestSessionByAgent(agentId));
  const diffs = await diffForSession(session);
  let conflicts = [];
  if (diffs.length) {
    try {
      conflicts = await conflictFilesFor(session);
    } catch (e) {
      console.warn("çakışma ön kontrolü yapılamadı:", e.message);
    }
  }
  const sent = sentConflicts.get(agentId);
  const conflictSent = conflicts.length > 0 && sent?.key === (await conflictKey(session, conflicts));
  return {
    files: diffs.length,
    additions: diffs.reduce((s, d) => s + d.additions, 0),
    deletions: diffs.reduce((s, d) => s + d.deletions, 0),
    conflicts,
    conflictSent,
    conflictSentAt: conflictSent ? sent.at : undefined,
  };
}

// Takip'in toplu sorgusu: aynı anda en fazla CHANGES_CONCURRENCY ajan (her
// biri ~14 git süreci) — 16 ajanda yüzlerce git süreci birden açılmasın.
const CHANGES_CONCURRENCY = 4;
async function getAgentsChanges(agentIds) {
  const result = {};
  let next = 0;
  async function worker() {
    while (next < agentIds.length) {
      const id = agentIds[next++];
      result[id] = await getAgentChanges(id);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CHANGES_CONCURRENCY, agentIds.length) }, worker));
  return result;
}

// "Ajana gönder" (çakışma): ajan ana dalı kendi dalına alıp çakışmayı kendisi
// çözer — kullanıcının elle yaptığı iş (2026-11-06'da bu dalda yaşandı).
// Dosyalar verilmezse yeniden hesaplanır. Mesaj metnini döner; yazmayı
// çağıran yapar (main.js, oturum orada). Çakışma yoksa hata.
async function conflictMessage(agentId, files) {
  const session = usableSession(findLatestSessionByAgent(agentId));
  if (!session) throw new Error("Ajanın çalışma kopyası bulunamadı.");
  const list = files ?? (await conflictFilesFor(session));
  if (!list.length) throw new Error("Ana dalla çakışma kalmamış — tekrar onaylayabilirsin.");
  sentConflicts.set(agentId, { key: await conflictKey(session, list), at: new Date().toISOString() });
  const base = git(session.workspace_path, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const command = check.commandInfo(session.workspace_path).command;
  return (
    `[Çakışma] İşin ana koda (${base}) birleşemiyor, ${base} dalındaki başka işlerle şu dosyalarda çakışıyor: ${list.join(", ")}. Ana koda dokunulmadı. ` +
    `Kendi çalışma kopyanda: commit edilmemiş değişikliğin varsa commit et, \`git merge ${base}\` yap, çakışmaları iki tarafın da amacını koruyarak çöz (${base}'den gelen işi silme), ` +
    `${command ? `\`${command}\` ile ` : ""}kontrol edip birleştirme commit'ini at. Bitince söyle, kullanıcı tekrar onaylayacak.`
  );
}

function requireReviewSession(taskId, action) {
  const session = findLatestSessionByTask(taskId);
  if (!session || !session.workspace_path || !session.worktree_path) {
    throw new Error(`Bu task'a bağlı bir worktree/oturum bulunamadı, ${action}.`);
  }
  return session;
}

// Dal oturumda saklanıyor (worktree'ler 2026-10-26'dan beri agent başına).
// Daha eski oturumların dalı açılışta role_id'den dolduruldu (main/db.js).
function branchFor(session) {
  return session.branch;
}

// Kullanıcı kararı: onayla → ana workspace'e girer, worktree KALIR (ajan
// kaldığı yerden devam eder). Çakışırsa ana koda dokunulmaz, hata fırlatılır.
//
// Kritik nokta: birleştirme SADECE commit edilmiş geçmişi taşır. Ajanın
// commit etmediği/untracked değişiklikleri (en yaygın durum) önce commit
// edilmezse sessizce kaybolurdu (spike'ta yakalandı) — Onayla = işi bitmiş
// kabul etmek, o yüzden burada otomatik commit ediliyor. `.claude/`/`.agents/`
// (kendi araç klasörlerimiz) pathspec ile hariç.
//
// 2026-12-05 (kullanıcı: "GitHub'da gereksiz commit"): ana dala onay başına
// TEK commit girer — `merge --squash`, mesajı işin başlığı ya da ajanın
// isteği. Eskiden her onay "Merge agent/…" + "<ajan>: değişiklikler" ikilisi
// bırakıyordu. Ajanın ara commit'leri (ve ana dalı aldığı birleştirmeler)
// kendi dalında kalır. Aynı ajanın 1 saat içindeki onayları güvenliyse tek
// commit'te toplanır (amendableHead). Ajanın dalı onaydan sonra ana dala
// hizalanır (alignAgentBranch) — yoksa merge-base ilerlemez, onaylanan iş
// diff'te yeniden görünürdü.
//
// { head, mergeCommit, amended } döner (birleştirilecek bir şey yoksa null).
// mergeCommit "Geri al"ın hedefi: yeni commit'te kendisi; gruplanan onayda
// yalnız bu onayın değişikliğini taşıyan parça commit'i (onayParcasi).
async function mergeSession(session, commitMessage, agentId) {
  const branch = branchFor(session);
  const ws = session.workspace_path;

  // Yarım birleştirmede `add -A` çakışma işaretlerini de commit edip ana
  // koda taşırdı. Ajan zaten çözüyor — mesaj tekrar gönderilmesin diye
  // conflictFiles eklenmiyor, düz hata olarak gösterilir.
  const unresolved = await unmergedFiles(session.worktree_path);
  if (unresolved.length) {
    throw new Error(`Ajan ana dalı kendi dalına alıyor, şu dosyaları henüz çözmedi: ${unresolved.join(", ")}. Ana koda dokunulmadı — bitince tekrar onayla.`);
  }

  commitPending(session.worktree_path, commitSubject(commitMessage));

  // Birleştirilecek bir şey yoksa (ajan hiçbir şey değiştirmeden görevi
  // kapattı, dalında commit yok) commit atılmaz, sadece kapanır.
  const ahead = Number(git(ws, ["rev-list", "--count", `HEAD..${branch}`]).trim());
  if (ahead === 0) return null;
  try {
    git(ws, ["merge", "--squash", branch]);
  } catch (e) {
    // Çakışmada git kullanıcının ana reposunu yarım birleştirme + çakışma
    // işaretleriyle bırakıyordu. Geri sarılır (squash'ta MERGE_HEAD yok,
    // `reset --merge` ilgisiz yerel değişikliklere dokunmaz), iş dalda bekler.
    // Çakışan dosyalar hataya eklenir — main.js ajana gönderir.
    let conflictFiles = [];
    try {
      conflictFiles = git(ws, ["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
    } catch {
      // Birleştirme hiç başlamadıysa liste boş kalır.
    }
    try {
      git(ws, ["reset", "--merge"]);
    } catch {
      // Birleştirme hiç başlamadıysa (örn. kirli çalışma dizini) geri sarılacak bir şey yok.
    }
    dropSquashMessage(ws);
    const err = new Error(
      conflictFiles.length
        ? `Ana dalla çakışıyor, ana koda dokunulmadı: ${conflictFiles.join(", ")}`
        : `Birleştirilemedi, ana koda dokunulmadı: ${e.message}`
    );
    err.conflictFiles = conflictFiles;
    throw err;
  }
  // Ajanın işi ana dalda zaten varsa (squash boş) commit atılmaz; dalı yine hizalanır.
  if (!hasStaged(ws)) {
    dropSquashMessage(ws);
    return { head: null, mergeCommit: null, amended: false };
  }

  const base = git(ws, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const prev = agentId ? amendableHead(ws, base, branch, agentId) : null;
  if (!prev) {
    git(ws, ["commit", "-m", `${commitSubject(commitMessage)}${agentId ? `\n\n${APPROVAL_TRAILER}: ${agentId}` : ""}`]);
    const head = git(ws, ["rev-parse", "HEAD"]).trim();
    return { head, mergeCommit: head, amended: false };
  }
  // Gruplama: önceki onayın commit'i bu onayı da içerecek şekilde yeniden
  // yazılır (yazar tarihi ilk onayınki kalır — 1 saatlik pencere oradan).
  // Eski commit ve bu onayın parçası ref ile korunur: ikisinin "Geri al"ı
  // da çalışsın, git gc silmesin.
  const items = [...approvalItems(prev.message), commitSubject(commitMessage)];
  const message = `${items[0]} (+${items.length - 1})\n\n${items.map((t) => `- ${t}`).join("\n")}\n\n${APPROVAL_TRAILER}: ${agentId}`;
  git(ws, ["commit", "--amend", "-m", message]);
  const head = git(ws, ["rev-parse", "HEAD"]).trim();
  const tree = git(ws, ["rev-parse", `${head}^{tree}`]).trim();
  const piece = git(ws, ["commit-tree", tree, "-p", prev.sha, "-m", `${commitSubject(commitMessage)}\n\n${APPROVAL_TRAILER}: ${agentId}`]).trim();
  keepRef(ws, prev.sha);
  keepRef(ws, piece);
  return { head, mergeCommit: piece, amended: true };
}

// Onay commit'inin sahibi bu satırla bilinir (gruplama ve "Geri al" denetimi).
const APPROVAL_TRAILER = "Parlane-Agent";
// Aynı ajanın onayları bu süre içinde tek commit'te toplanır (ilk onaydan sayılır).
const GROUP_WINDOW_MS = 60 * 60 * 1000;

function commitSubject(text) {
  const line = String(text || "").trim().split("\n")[0].trim();
  return line.length > 72 ? `${line.slice(0, 71).trimEnd()}…` : line || "Ajanın işi";
}

// `merge --squash` commit atılmadan kalırsa git'in hazırladığı mesaj dosyası
// kullanıcının bir sonraki elle commit'ine sızardı.
function dropSquashMessage(repo) {
  fs.rmSync(path.resolve(repo, git(repo, ["rev-parse", "--git-path", "SQUASH_MSG"]).trim()), { force: true });
}

function hasStaged(repo) {
  try {
    git(repo, ["diff", "--cached", "--quiet"]);
    return false;
  } catch (e) {
    if (e.status === 1) return true;
    throw e;
  }
}

// Ajanın commit edilmemiş işi (araç klasörlerimiz hariç) dalına commit edilir.
function commitPending(wt, message) {
  const status = git(wt, ["status", "--porcelain", "--", ".", ...TOOLING_PATHSPECS]);
  if (!status.trim()) return false;
  addAllButTooling(wt);
  git(wt, ["commit", "-m", message]);
  return true;
}

function hasTrailer(message, agentId) {
  return message.split("\n").some((line) => line.trim() === `${APPROVAL_TRAILER}: ${agentId}`);
}

// Gruplanmış mesajın maddeleri; tek onaylık commit'te konu satırı.
function approvalItems(message) {
  const bullets = message.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  return bullets.length ? bullets : [message.split("\n")[0]];
}

// Ana daldaki son commit bu ajanın onayı ve içine eklenebilir mi. Güvenli
// değilse null — yeni commit atılır. Şartlar: tek ebeveynli, bu ajanın
// satırını taşıyor, ilk onayı 1 saatten yeni, push edilmemiş (hiçbir remote
// dalında yok) ve başka hiçbir dal onu içermiyor (başka ajana ileri sarmayla
// dağıtıldıysa yeniden yazmak onda sahte çakışma çıkarırdı). Ajanın kendi
// dalı hariç — onayından sonra ana dala hizalanmıştı.
function amendableHead(ws, base, agentBranch, agentId) {
  let raw;
  try {
    raw = git(ws, ["log", "-1", "--format=%H%x00%P%x00%at%x00%B", "HEAD"]);
  } catch {
    return null;
  }
  const [sha, parents, authorTime, message] = raw.split("\0");
  if (parents.trim().split(" ").length !== 1) return null;
  if (!hasTrailer(message, agentId)) return null;
  if (Date.now() - Number(authorTime) * 1000 > GROUP_WINDOW_MS) return null;
  const holders = git(ws, ["for-each-ref", "--contains", sha, "--format=%(refname)", "refs/heads", "refs/remotes"]).split("\n").filter(Boolean);
  if (holders.some((ref) => ref !== `refs/heads/${base}` && ref !== `refs/heads/${agentBranch}`)) return null;
  return { sha, message: message.trim() };
}

function keepRef(repo, sha) {
  git(repo, ["update-ref", `refs/parlane/onay/${sha}`, sha]);
}

// Onaydan sonra ajanın dalı ana dalın ucuna taşınır: işi squash commit'iyle
// ana dalda, dalın ara commit'leri artık gereksiz. `reset --keep` ajanın
// arada yazdığı commit edilmemiş değişikliklere dokunmaz; çakışırsa
// (değişiklik ana daldan gelen dosyada) ana dal normal birleştirmeyle alınır.
async function alignAgentBranch(session) {
  const wt = session.worktree_path;
  const target = await headOf(session.workspace_path);
  try {
    await gitAsync(wt, ["reset", "--keep", target]);
    return true;
  } catch {
    return (await syncWorktree(session)).synced;
  }
}

// İleri sarma (2026-12-05, kullanıcı: çakışmalar "ciddi zarar"): ana dala
// giren iş, boştaki ajanların kopyasına hemen alınır — eski kod üstünde
// çalışıp onayda çakışmasınlar. Ölçüm: worktree başına ~0.2 sn, ek disk ~0.
// Sadece çağıranın "boşta" dediği ajana
// (main.js: oturumu yok ya da turu bitmiş) — çalışan ajanın dosyaları
// altından değişmesin. Commit edilmemiş iş birleştirmeye engelse önce ajanın
// dalına commit edilir. Çakışma çıkarsa geri sarılır, hiçbir şey bozulmaz;
// çakışma ön kontrolü onu Takip'te gösterir, çözümü yine ajana gider.
async function syncWorktree(session) {
  const wt = session.worktree_path;
  if ((await unmergedFiles(wt)).length || (await mergeHeadOf(wt))) return { synced: false, reason: "busy" };
  const base = (await gitAsync(session.workspace_path, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const behind = Number((await gitAsync(wt, ["rev-list", "--count", `HEAD..${base}`])).trim());
  if (behind === 0) return { synced: true, reason: "current" };
  const merge = () => gitAsync(wt, ["merge", "--no-edit", "-m", `Parlane: ${base} alındı`, base]);
  try {
    await merge();
    return { synced: true };
  } catch (e) {
    const text = String(e.stderr || e.message);
    if (/would be overwritten/.test(text)) {
      commitPending(wt, "Parlane: kaydedilmemiş iş (ana dal alınmadan önce)");
      try {
        await merge();
        return { synced: true };
      } catch {
        // Aşağıda geri sarılır.
      }
    }
    try {
      await gitAsync(wt, ["merge", "--abort"]);
    } catch {
      // Birleştirme hiç başlamadıysa geri sarılacak bir şey yok.
    }
    return { synced: false, reason: "conflict" };
  }
}

// Ajanın kopyasını ana dalla eşitler (main.js: onaydan sonra boştaki
// ajanlar, tur bitince ajanın kendisi). Aynı projenin onaylarıyla sırayla.
function syncAgentWithBase(agentId) {
  const session = usableSession(findLatestSessionByAgent(agentId));
  if (!session) return Promise.resolve({ synced: false, reason: "no-session" });
  return inWorkspaceQueue(session.workspace_path, () => syncWorktree(session).catch((e) => ({ synced: false, reason: e.message })));
}

// Aynı projeye birleştirmeler sırayla: biri kontrol beklerken ikincisi ana
// dala girerse, ilkinin kırılan kontrolü geri alınamazdı (HEAD kaymış olur).
const workspaceQueues = new Map();
function inWorkspaceQueue(workspacePath, fn) {
  const next = (workspaceQueues.get(workspacePath) ?? Promise.resolve()).then(fn);
  workspaceQueues.set(workspacePath, next.catch(() => {}));
  return next;
}

// Onaydan önce kontrol (9.2): birleştir → projenin kontrol komutu → kırılırsa
// `reset --keep` ile birleştirmeden önceki commit'e dönülür. Spike
// (2026-11-06): --keep kullanıcının ana repodaki commit edilmemiş ve
// untracked dosyalarına dokunmaz; ajanın dalı önde kalır, merge-base
// değişmez — iş incelemede durur, yeniden onaylanabilir. Kontrol birleşen bir
// dosyayı değiştirdiyse (örn. lint --fix) --keep hiçbir şeye dokunmadan
// reddeder → "undo_failed": iş ana kodda kalır, kullanıcıya söylenir.
// { mergeCommit, checkFailed } döner; mergeCommit null ise ana koda bir şey girmedi.
function mergeAndCheck(session, message, agentId, { skipCheck = false } = {}) {
  const ws = session.workspace_path;
  return inWorkspaceQueue(ws, async () => {
    check.clearCheck(agentId);
    const before = git(ws, ["rev-parse", "HEAD"]).trim();
    const merged = await mergeSession(session, message, agentId);
    const mergeCommit = merged?.mergeCommit ?? null;
    const command = mergeCommit && !skipCheck && check.enabled() ? check.commandInfo(ws).command : undefined;
    // Ajanın dalı yalnız iş ana dalda kalınca hizalanır (kontrol kırılıp geri
    // alınırsa dal olduğu gibi durur, iş incelemede kalır).
    const done = async () => {
      if (merged) await alignAgentBranch(session).catch((e) => console.warn("ajanın dalı ana dala hizalanamadı:", e.message));
      return { mergeCommit, checkFailed: false };
    };
    if (!command) return done();

    const startedAt = new Date().toISOString();
    check.setCheck(agentId, { agentId, workspacePath: ws, command, status: "running", output: "", startedAt });
    const result = await check.runCheck(ws, command);
    if (result.ok) {
      check.clearCheck(agentId);
      return done();
    }

    let undoError;
    if (git(ws, ["rev-parse", "HEAD"]).trim() !== merged.head) {
      undoError = "Kontrol sürerken ana dala yeni bir commit girdi; birleştirme elle geri alınmalı.";
    } else {
      try {
        git(ws, ["reset", "--keep", before]);
      } catch (e) {
        const reason = String(e.stderr || e.message).trim().split("\n")[0];
        undoError = `Kontrol komutu birleşen dosyaları değiştirdi, git geri almayı reddetti (${reason}). Ana koddaki değişiklikleri elle düzelt ya da geri al.`;
      }
    }
    check.setCheck(agentId, {
      agentId,
      workspacePath: ws,
      command,
      status: undoError ? "undo_failed" : "failed",
      output: result.output,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      undoError,
      startedAt,
      finishedAt: new Date().toISOString(),
    });
    return { mergeCommit: undoError ? mergeCommit : null, checkFailed: true };
  });
}

// autoMerged: "otomatik birleştir" ayarı birleştirdiyse — panelde "Geri al"
// gösterilsin diye merge commit'iyle birlikte kaydedilir. Kontrol kırılıp
// birleştirme geri alındıysa görev incelemede kalır.
async function approveTask(taskId, { autoMerged = false, skipCheck = false } = {}) {
  const session = requireReviewSession(taskId, "merge edilemiyor");
  const task = getTask(taskId);
  const { mergeCommit, checkFailed } = await mergeAndCheck(session, task?.title || `Task ${taskId}`, task?.agentId, { skipCheck });
  if (checkFailed && !mergeCommit) return { task: getTask(taskId), checkFailed };
  setTaskMerge(taskId, { mergeCommit, autoMerged });
  return { task: moveTask(taskId, "done"), checkFailed };
}

// Ajanın incelemedeki görevleri — iş ajan başına onaylanınca onlar da kapanır.
function reviewTasksOf(agentId) {
  return listTasks().filter((t) => t.agentId === agentId && t.column === "review");
}

// Takip paneli "Onayla": ajanın worktree'sindeki her şey ana koda. Commit
// mesajı incelemedeki görevin başlığı (varsa), yoksa terminalden verilen iş
// için ajanın adı. İncelemedeki görevleri "done"a taşınır — kontrol kırılıp
// birleştirme geri alındıysa incelemede kalırlar. skipCheck: "Yine de onayla".
// summary: ajanın terminale yazılan son isteği (main.js, activity) — görev
// yoksa commit mesajı odur; o da yoksa ajanın adı.
async function approveAgent(agentId, { skipCheck = false, summary } = {}) {
  const session = usableSession(findLatestSessionByAgent(agentId));
  if (!session) throw new Error("Bu ajanın onaylanacak bir çalışma kopyası yok.");
  const pending = reviewTasksOf(agentId);
  const message = pending.length === 1 ? pending[0].title : summary || `${getAgent(agentId)?.name ?? "Ajan"}: değişiklikler`;
  const { mergeCommit, checkFailed } = await mergeAndCheck(session, message, agentId, { skipCheck });
  if (checkFailed && !mergeCommit) return { mergeCommit, checkFailed };
  for (const task of pending) {
    setTaskMerge(task.id, { mergeCommit, autoMerged: false });
    moveTask(task.id, "done");
  }
  return { mergeCommit, checkFailed };
}

// "Ajana gönder": kırılan kontrolün çıktısı ajanın worktree'sine dosya olarak
// yazılır (`.agents/` diff'e ve birleştirmeye girmez), terminaline tek
// satırlık bir mesaj gider (kullanıcı yazmış gibi — PTY'ye GİRDİ, Kısıt #1'e
// dokunmaz). Ana dalda ajanın görmediği değişiklikler olabilir (anlamsal
// çakışma tam da budur), o yüzden önce ana dalı kendi dalına alması söylenir.
// Mesaj metnini döner; yazmayı çağıran yapar (main.js, oturum orada).
function checkFailureMessage(agentId) {
  const failed = check.getCheck(agentId);
  if (!failed || failed.status === "running") throw new Error("Bu ajanın gönderilecek bir kontrol hatası yok.");
  const session = usableSession(findLatestSessionByAgent(agentId));
  if (!session) throw new Error("Ajanın çalışma kopyası bulunamadı.");
  const rel = ".agents/kontrol-ciktisi.txt";
  fs.mkdirSync(path.join(session.worktree_path, ".agents"), { recursive: true });
  fs.writeFileSync(path.join(session.worktree_path, rel), `$ ${failed.command}\n\n${failed.output}\n`);
  const base = git(session.workspace_path, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const why = failed.timedOut ? "zaman aşımına uğradı" : `başarısız oldu (çıkış kodu ${failed.exitCode})`;
  const undo = failed.status === "failed" ? "birleştirme geri alındı" : "birleştirme ana kodda kaldı";
  check.clearCheck(agentId);
  return (
    `[Kontrol] İşin ana koda (${base}) birleşince \`${failed.command}\` ${why}, ${undo}. Çıktı: ${rel} — ` +
    `${base} dalında senin görmediğin değişiklikler olabilir: önce \`git merge ${base}\` ile kendi dalına al, sonra hatayı düzelt ve kontrol komutunu kendin çalıştırıp geçtiğini gör.`
  );
}

// Takip paneli "Değişiklikleri at": worktree merge-base'e geri sarılır
// (commit edilmiş + edilmemiş + untracked). Worktree ve açık oturum KALIR —
// ajan aynı kopyada çalışmaya devam edebilir. Bizim araç klasörlerimiz
// (.claude/.agents) silinmez. İncelemedeki görevler sıraya döner.
async function discardAgent(agentId) {
  const session = usableSession(findLatestSessionByAgent(agentId));
  if (!session) throw new Error("Bu ajanın atılacak bir değişikliği yok.");
  git(session.worktree_path, ["reset", "--hard", await mergeBaseOf(session)]);
  git(session.worktree_path, ["clean", "-fd", ...TOOLING_CLEAN_EXCLUDES]);
  check.clearCheck(agentId);
  for (const task of reviewTasksOf(agentId)) moveTask(task.id, "queued");
}

// Geri al: onaylanmış (çoğunlukla otomatik birleştirilmiş) bir görevin merge
// commit'ini ana repoda `git revert` ile geri çevirir — geçmiş yeniden
// yazılmaz, yeni bir commit atılır. Sonra görev reddedilmiş gibi sıfırlanır:
// dal zaten birleşmiş sayıldığı için aynı dalı yeniden onaylamak hiçbir şey
// taşımazdı; worktree + dal silinir, görev "queued"a döner.
function revertTask(taskId, options) {
  const task = getTask(taskId);
  if (!task?.mergeCommit) throw new Error("Bu görevin geri alınacak bir birleştirmesi yok.");
  const session = requireReviewSession(taskId, "geri alınamıyor");
  git(session.workspace_path, ["revert", ...(isMergeCommit(session.workspace_path, task.mergeCommit) ? ["-m", "1"] : []), "--no-edit", task.mergeCommit]);
  setTaskMerge(taskId, { mergeCommit: null, autoMerged: false });
  return rejectTask(taskId, options);
}

// Takip "Geri al", terminalden verilen iş (2026-11-29, kullanıcı kararı):
// otomatik birleştirmenin merge commit'i ana repoda `git revert -m 1` ile
// geri çevrilir — geçmiş yeniden yazılmaz. Görev yok, oturum açık kalır;
// worktree silinmez (revertTask'tan farkı). Ana dalın yeni ucu ajanın dalına
// alınır: yoksa geri alınan kod ajanda kalır ama "birleşmiş" sayıldığı için
// diff'te görünmez, sonraki onayda da taşınmazdı. Ajanın commit edilmemiş işi
// buna engelse ana kod yine geri alınır, worktreeSynced false döner.
function revertAgentMerge(agentId, mergeCommit) {
  const session = usableSession(findLatestSessionByAgent(agentId));
  if (!session) throw new Error("Bu ajanın çalışma kopyası bulunamadı.");
  const ws = session.workspace_path;
  return inWorkspaceQueue(ws, async () => {
    // Renderer'dan gelen commit gerçekten bu ajanın ana dala girmiş birleştirmesi mi.
    const isAncestor = (cwd, a, b) => {
      try {
        git(cwd, ["merge-base", "--is-ancestor", a, b]);
        return true;
      } catch {
        return false;
      }
    };
    let legacy;
    try {
      legacy = isMergeCommit(ws, mergeCommit);
    } catch {
      throw new Error("Geri alınacak birleştirme bulunamadı.");
    }
    if (legacy) {
      // 2026-12-05 öncesi: "Merge agent/…" commit'i.
      const merged = git(ws, ["rev-parse", "--verify", `${mergeCommit}^2`]).trim();
      if (!isAncestor(ws, mergeCommit, "HEAD") || !isAncestor(ws, merged, branchFor(session))) {
        throw new Error("Bu birleştirme ana dalda değil ya da bu ajana ait değil.");
      }
    } else {
      // Squash onay commit'i ya da gruplanmış onayın parçası: bu ajanın satırını
      // taşımalı ve ana dalda (ya da korunan onay ref'lerinde) olmalı.
      const message = git(ws, ["log", "-1", "--format=%B", mergeCommit]);
      const kept = git(ws, ["for-each-ref", `refs/parlane/onay/${mergeCommit}`]).trim() !== "";
      if (!hasTrailer(message, agentId) || (!kept && !isAncestor(ws, mergeCommit, "HEAD"))) {
        throw new Error("Bu onay ana dalda değil ya da bu ajana ait değil.");
      }
    }
    try {
      git(ws, ["revert", ...(legacy ? ["-m", "1"] : []), "--no-edit", mergeCommit]);
    } catch (e) {
      // Sonradan giren işler aynı satırlara dokunduysa revert yarım kalır;
      // ana repo çakışma işaretleriyle bırakılmaz.
      try {
        git(ws, ["revert", "--abort"]);
      } catch {
        // Revert hiç başlamadıysa (kirli çalışma dizini) geri sarılacak bir şey yok.
      }
      const reason = String(e.stderr || e.message).trim().split("\n")[0];
      throw new Error(`Geri alınamadı, ana koda dokunulmadı: ${reason}`);
    }
    const revertCommit = git(ws, ["rev-parse", "HEAD"]).trim();
    let worktreeSynced = true;
    try {
      git(session.worktree_path, ["merge", "--no-edit", revertCommit]);
    } catch {
      worktreeSynced = false;
      try {
        git(session.worktree_path, ["merge", "--abort"]);
      } catch {
        // Merge hiç başlamadıysa geri sarılacak bir şey yok.
      }
    }
    return { revertCommit, worktreeSynced };
  });
}

function isMergeCommit(repo, sha) {
  return git(repo, ["rev-list", "--parents", "-n", "1", sha]).trim().split(" ").length > 2;
}

// Kullanıcı kararı: reddet → değişiklikler tamamen atılır (worktree + branch
// silinir), task "queued"a döner ki sıfırdan yeniden denenebilsin.
//
// closeSession(agentId): ajanın açık terminalini kapatır (main.js). Windows
// kullanımdaki klasörü silmez — terminal worktree'nin içindeyken `worktree
// remove` düşüyordu; Geri al'da revert ana koda girmiş, görev yarım kalıyordu
// Silmeden HEMEN önce çağrılır: revert başarısız
// olursa terminal açık kalsın.
async function rejectTask(taskId, { closeSession } = {}) {
  const session = requireReviewSession(taskId, "temizlenemiyor");
  const branch = branchFor(session);
  await closeSession?.(getTask(taskId).agentId);
  // Worktree klasörünün adı anahtarın kendisi (agent id, eski kayıtlarda rol id).
  removeWorktree(session.workspace_path, path.basename(session.worktree_path), true);
  try {
    git(session.workspace_path, ["branch", "-D", branch]);
  } catch {
    // Branch zaten silinmişse (örn. daha önce elle temizlenmiş) sorun değil.
  }
  return moveTask(taskId, "queued");
}

// T7: silinen ajanın worktree'si ve `agent/<id>` dalı diskte kalıyordu
// (2026-12-11 ölçümü: 5 yetim worktree, biri 1 GB node_modules ve build
// çıktısıyla). Ajan silinince ve açılışta (daha önce silinmişler için)
// çağrılır. Yalnız ana koda alınmamış HİÇBİR şey yoksa siler: merge-base'e
// karşı fark ve izlenmeyen dosya (araç klasörlerimiz hariç) sıfır olmalı —
// diffForSession'ın ölçtüğüyle aynı şey, ama herhangi bir git hatasında
// "iş var" sayılır ve dokunulmaz (diffForSession hatada boş döner). Ana repo
// worktree'nin kendisinden bulunur, workspace kaydı gerekmez. Async: büyük
// node_modules'un silinmesi main'i kilitlemesin. Döner: silindiyse true.
async function removeAbandonedWorktree(worktreePath) {
  if (!worktreePath || !fs.existsSync(worktreePath)) return false;
  const agentId = path.basename(worktreePath);
  let repo, branch;
  try {
    const commonDir = (await gitAsync(worktreePath, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    repo = path.dirname(commonDir);
    const base = (await gitAsync(repo, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    const mergeBase = (await gitAsync(worktreePath, ["merge-base", base, "HEAD"])).trim();
    const changed = (await gitAsync(worktreePath, ["diff", "--name-only", mergeBase, "--", ".", ...TOOLING_PATHSPECS])).trim();
    const untracked = (await gitAsync(worktreePath, ["ls-files", "--others", "--exclude-standard", "--", ".", ...TOOLING_PATHSPECS])).trim();
    if (changed || untracked) return false;
    branch = (await gitAsync(worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  } catch {
    return false;
  }
  await gitAsync(repo, ["worktree", "remove", "--force", worktreePath]);
  // Yalnız bizim adlandırdığımız dal (main/worktree.js branchForAgent).
  if (branch === `agent/${agentId}`) {
    try {
      await gitAsync(repo, ["branch", "-D", branch]);
    } catch {
      // dal zaten yok
    }
  }
  return true;
}

module.exports = { getTaskDiff, approveTask, rejectTask, revertTask, getAgentDiff, getAgentChanges, getAgentsChanges, syncAgentWithBase, approveAgent, revertAgentMerge, discardAgent, checkFailureMessage, conflictMessage, removeAbandonedWorktree };
