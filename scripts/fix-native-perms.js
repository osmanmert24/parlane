// node-pty'nin prebuilt spawn-helper ikili dosyası npm paketinden çıkarılırken
// bazı ortamlarda çalıştırma izni (+x) kaybediyor — posix_spawnp bu yüzden
// "permission denied" ile başarısız oluyor. install sonrası burada düzeltiyoruz.
const fs = require("fs");
const path = require("path");

if (process.platform === "win32") process.exit(0);

const prebuildsDir = path.join(__dirname, "..", "node_modules", "node-pty", "prebuilds");
if (!fs.existsSync(prebuildsDir)) process.exit(0);

for (const arch of fs.readdirSync(prebuildsDir)) {
  const helper = path.join(prebuildsDir, arch, "spawn-helper");
  if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
}
