const { execFileSync } = require("child_process");
const os = require("os");
const { IS_WINDOWS } = require("./platform");

// Finder'dan / Dock'tan açılan macOS uygulaması terminalin PATH'ini görmez
// (sadece /usr/bin:/bin:/usr/sbin:/sbin) — `claude`, `node`, `npm` gibi
// Homebrew / ~/.local altındaki komutlar bulunamaz. Kullanıcının login
// shell'i bir kez çalıştırılıp onun PATH'i alınır. İşaretler arasında
// okunuyor çünkü -i ile shell'in açılış dosyaları ekrana bir şey basabilir.
function loadShellPath() {
  if (IS_WINDOWS) return;
  const shell = os.userInfo().shell || process.env.SHELL || "/bin/zsh";
  try {
    const out = execFileSync(shell, ["-ilc", 'printf "__AO_PATH__%s__AO_PATH__" "$PATH"'], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const match = out.match(/__AO_PATH__(.*)__AO_PATH__/);
    if (match && match[1]) process.env.PATH = match[1];
  } catch {
    // Shell açılmadıysa mevcut PATH'le devam edilir; ajan başlatılırken
    // "claude bulunamadı" hatası yine görünür.
  }
}

module.exports = { loadShellPath };
