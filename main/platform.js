const { execFile, execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const treeKill = require("tree-kill");

// Windows'a özel main kodu. Kısıt #5: platform dallanması diğer dosyalara
// dağılmaz, buradan çağrılır. macOS/Linux'ta buradaki her fonksiyon girdiyi olduğu gibi
// döndürür — davranış değişmez.
const IS_WINDOWS = process.platform === "win32";

// PATH'te bir komutun Windows'taki gerçek dosyası. PATHEXT sırasıyla
// (.COM;.EXE;.BAT;.CMD…) aranır; uzantılı verilirse olduğu gibi denenir.
function findOnPath(cmd, env) {
  const pathVar = env.Path ?? env.PATH ?? "";
  const exts = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const names = path.extname(cmd) ? [cmd] : exts.map((ext) => cmd + ext.toLowerCase());
  const dirs = path.isAbsolute(cmd) ? [""] : pathVar.split(";").filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const file = dir ? path.join(dir, name) : name;
      try {
        if (fs.statSync(file).isFile()) return file;
      } catch {
        // yok, sıradaki
      }
    }
  }
  return undefined;
}

// Komut çalıştırılabilir bir dosya olarak bulunuyor mu (mutlak yol ya da
// PATH). Kurulu olmayan CLI'da pty.spawn macOS'ta hata fırlatmıyor, çıktısız
// kod=1 ile kapanıyordu — sebep görünmüyordu; oturum açılmadan önce bakılır.
function commandExists(cmd, env = process.env) {
  if (IS_WINDOWS) return !!findOnPath(cmd, env);
  const dirs = path.isAbsolute(cmd) ? [""] : (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return dirs.some((dir) => {
    const file = dir ? path.join(dir, cmd) : cmd;
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

// git çalışıyor mu. macOS'ta /usr/bin/git, Komut Satırı Araçları kurulu
// değilken de var: çalıştırılınca hata verip kurulum penceresini açıyor. Bu
// kontrol pencere açmasın diye o durumda önce `xcode-select -p`'ye bakılır
// (araçlar yoksa pencere açmadan hata verir).
function gitInstalled(env = process.env) {
  const quiet = { env, timeout: 10_000, windowsHide: true, stdio: "ignore" };
  if (process.platform === "darwin") {
    const dir = (env.PATH ?? "").split(path.delimiter).find((d) => d && commandExists(path.join(d, "git"), env));
    if (!dir) return false;
    if (path.resolve(dir) === "/usr/bin") {
      try {
        execFileSync("/usr/bin/xcode-select", ["-p"], quiet);
      } catch {
        return false;
      }
    }
  }
  try {
    execFileSync("git", ["--version"], quiet);
    return true;
  } catch {
    return false;
  }
}

// npm'in Windows'ta yazdığı `codex.cmd` / `gemini.cmd` (cmd-shim) içindeki
// hedef betik: `"%dp0%\node_modules\...\gemini.js" %*`. .cmd'yi cmd.exe
// üzerinden açmak yerine betik doğrudan node'la çalıştırılır — cmd.exe'nin
// tırnak/`%`/`^` kuralları --settings ve -c ile verilen JSON/TOML
// argümanlarını bozardı.
function npmShimTarget(shimPath, env) {
  let text;
  try {
    text = fs.readFileSync(shimPath, "utf8");
  } catch {
    return undefined;
  }
  const m = text.match(/"%dp0%\\([^"]+)"\s+%\*/);
  if (!m) return undefined;
  const dir = path.dirname(shimPath);
  const script = path.join(dir, m[1]);
  if (!fs.existsSync(script)) return undefined;
  // Shim'in kendi kuralı: yanında node.exe varsa o, yoksa PATH'teki node.
  const localNode = path.join(dir, "node.exe");
  const node = fs.existsSync(localNode) ? localNode : findOnPath("node.exe", env);
  if (!node) return undefined;
  return { cmd: node, args: [script] };
}

// pty.spawn / execFile'a verilecek komut. Windows'ta CreateProcess PATH'te
// sadece .exe arıyor: npm ile kurulan Codex ve Gemini (ve npm'den kurulan
// Claude Code) bulunamıyordu. Çözülemezse komut olduğu gibi döner — hata
// eskisi gibi spawn'dan gelir.
function resolveCommand(cmd, args, env = process.env) {
  if (!IS_WINDOWS) return { cmd, args };
  const file = findOnPath(cmd, env);
  if (!file) return { cmd, args };
  const ext = path.extname(file).toLowerCase();
  if (ext === ".cmd" || ext === ".bat") {
    const target = npmShimTarget(file, env);
    if (target) return { cmd: target.cmd, args: [...target.args, ...args] };
    // npm shim'i değil: cmd.exe ile. Argümanlarda cmd özel karakteri varsa
    // bozulabilir — bilinen sınır.
    return { cmd: env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", file, ...args] };
  }
  return { cmd: file, args };
}

// Hook komutları. Kabuk motora göre değişiyor:
// - Claude Code: Windows'ta Git Bash, yoksa PowerShell (claude v2.1.308
//   hook şeması: "Defaults to bash (powershell on Windows without Git
//   Bash)"). İkisinde de çalışan yazım gerekiyor: `>/dev/null` ve
//   `|| true` PowerShell'de yok → çıktı curl'ün `-o NUL`'u ile atılır.
// - Codex: Windows'ta hangi kabuğu kullandığı bilinmiyor → cmd, PowerShell
//   ve bash'te aynı çalışan yazım (çift tırnak, `curl.exe` — PowerShell
//   5.1'de `curl` Invoke-WebRequest'in takma adı).
// - Gemini: Windows'ta her zaman PowerShell (gemini 0.67
//   getShellConfiguration) → saf PowerShell, aşağıda.
// `"@-"` tırnaklı: PowerShell'de çıplak `@` splatting sanılıyor.
function curlPost(url, timeoutS, { discardOutput = false } = {}) {
  const out = discardOutput ? " -o NUL" : "";
  return `curl.exe -s -m ${timeoutS}${out} -X POST -H "Content-Type: application/json" --data-binary "@-" ${url}`;
}

// Gemini'nin Windows hook komutu: stdin ve cevap ham bayt olarak taşınır.
// `$input | curl.exe` PowerShell 5.1'de metni ASCII'ye çevirip Türkçe
// karakterleri bozardı. Hata (uygulama kapalı, zaman aşımı) → "{}", karar
// yok — macOS'taki `|| echo '{}'` karşılığı. Adres ortam değişkeninden:
// komut metni oturumdan oturuma değişmesin (main/engines/gemini.js).
function geminiPowerShellHook(timeoutS) {
  return [
    "try {",
    "$i = New-Object IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($i);",
    `$r = Invoke-WebRequest -UseBasicParsing -TimeoutSec ${timeoutS} -Method Post -Uri $env:AGENTORCH_HOOK_URL -ContentType 'application/json' -Body $i.ToArray();`,
    "$b = $r.RawContentStream.ToArray(); [Console]::OpenStandardOutput().Write($b, 0, $b.Length)",
    "} catch { [Console]::Out.Write('{}') }",
  ].join(" ");
}

// İki yol aynı klasör mü. Windows'un dosya sistemi büyük/küçük harfe
// duyarsız (git `c:/...`, Electron `C:\...` verebiliyor); yollar önceden
// path.resolve'dan geçmiş olmalı.
function samePath(a, b) {
  return IS_WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// Pencere uygulaması Windows'ta konsol programı (git, taskkill…)
// `windowsHide: true` olmadan başlatırsa her biri için siyah bir konsol
// penceresi yanıp söner. main'deki execFile/spawn
// çağrıları bayrağı kendileri veriyor (macOS'ta etkisiz); tree-kill ise
// Windows'ta kendi `taskkill`'ini bayraksız açtığı için yerine bu kullanılır.
// taskkill sinyal tanımaz: her zaman ağacıyla, zorla (/T /F).
// callback(err) tree-kill'inkiyle aynı.
function system32(exe) {
  return path.join(process.env.SystemRoot || "C:\\Windows", "System32", exe);
}

function killTree(pid, signal, callback) {
  if (!IS_WINDOWS) return treeKill(pid, signal, callback);
  execFile(system32("taskkill.exe"), ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, (err) => callback?.(err ?? undefined));
}

// Bu numaradaki süreç hâlâ `image` adlı program mı.
// Windows PID'leri sık yeniden kullanır: önceki çalışmadan kalan bir numara
// artık kullanıcının ilgisiz bir programı olabilir. Ad `tasklist` CSV'sinden
// (ilk iki sütun dile göre değişmez); süreç yoksa ya da okunamazsa false.
// Diğer platformlarda kontrol yok — eskisi gibi true.
function isRunningAs(pid, image) {
  if (!IS_WINDOWS) return true;
  if (!image) return false;
  let out;
  try {
    out = execFileSync(system32("tasklist.exe"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", timeout: 5000, windowsHide: true });
  } catch {
    return false;
  }
  const m = out.match(/^"([^"]+)","(\d+)"/m);
  const bare = (name) => name.toLowerCase().replace(/\.exe$/, "");
  return !!m && Number(m[2]) === pid && bare(m[1]) === bare(image);
}

// Git for Windows'ta core.longpaths varsayılan kapalı. Worktree'ler AppData
// altında (~75–90 karakter) durduğu için derin klasörlü projelerde 260
// karakteri geçen dosyalar "Filename too long" ile düşüyordu
// Ayar ortam değişkeniyle (git ≥ 2.31,
// GIT_CONFIG_COUNT) main'in kendi ortamına yazılır: bizim git çağrılarımız
// ve ajan terminalleri (ortamı miras alıyor) görür, kullanıcının repo ya da
// genel git ayarına dokunulmaz. Kullanıcının kendi GIT_CONFIG_* çiftleri
// korunur, sonuna eklenir.
function enableGitLongPaths(env = process.env) {
  if (!IS_WINDOWS) return;
  const count = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10) || 0;
  for (let i = 0; i < count; i++) {
    if (env[`GIT_CONFIG_KEY_${i}`]?.toLowerCase() === "core.longpaths") return;
  }
  env[`GIT_CONFIG_KEY_${count}`] = "core.longpaths";
  env[`GIT_CONFIG_VALUE_${count}`] = "true";
  env.GIT_CONFIG_COUNT = String(count + 1);
}

// Worktree'lerin kök klasörü. Windows'ta userData Roaming'de; şirket
// bilgisayarlarında Roaming oturum açılıp kapanırken sunucuya eşitleniyor,
// GB'larca worktree (node_modules dahil) bunu kilitler.
// Bu yüzden Windows'ta Local AppData'ya (aynı klasör adıyla) açılır.
// userData altında worktrees zaten varsa (eski kurulum) orada kalınır:
// taşımak var olan ajanların klasörünü kaybettirirdi.
function worktreesBase(userData, env = process.env) {
  const legacy = path.join(userData, "worktrees");
  if (!IS_WINDOWS || !env.LOCALAPPDATA || fs.existsSync(legacy)) return legacy;
  return path.join(env.LOCALAPPDATA, path.basename(userData), "worktrees");
}

// Windows'ta komut satırı en fazla 32.767 karakter. İlk iş metni motorun
// argümanı olarak gidiyor (claude/codex konumsal, agy -i); yanında sabit
// argümanlar (hook ayarları, MCP adresi, araç listesi) birkaç bin karakter
// tutuyor ve tırnaklar Windows'ta kaçışla iki katına çıkabiliyor — uzun bir
// log yapıştırılınca ajan hiç açılmıyordu. Sınırı
// aşabilecek metin worktree'ye dosya olarak yazılır (`.agents/` diff'e ve
// birleştirmeye girmez, main/review.js), ajana o dosyayı okumasını söyleyen
// kısa bir mesaj gider — "Ajana gönder"deki kontrol çıktısıyla aynı yol.
// macOS'ta (~1 MB sınır) metin olduğu gibi döner.
const LONG_PROMPT_CHARS = 12000;

function fitPromptToCommandLine(prompt, worktreePath) {
  if (!IS_WINDOWS || !prompt || prompt.length <= LONG_PROMPT_CHARS) return prompt;
  fs.mkdirSync(path.join(worktreePath, ".agents"), { recursive: true });
  fs.writeFileSync(path.join(worktreePath, ".agents", "is-tanimi.md"), prompt);
  return `İş tanımı komut satırına sığmayacak kadar uzun (${prompt.length} karakter); tamamı .agents/is-tanimi.md dosyasında. Önce o dosyayı baştan sona oku, sonra oradaki işi yap.`;
}

module.exports = { IS_WINDOWS, resolveCommand, commandExists, gitInstalled, curlPost, geminiPowerShellHook, samePath, killTree, isRunningAs, enableGitLongPaths, worktreesBase, fitPromptToCommandLine };
