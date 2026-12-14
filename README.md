# Parlane

Yapay zekâ kodlama ajanlarını (Claude Code, Codex, Gemini/Antigravity) bir
ekip gibi yöneten masaüstü uygulaması. Her ajan kendi git çalışma kopyasında
(worktree) paralel çalışır; hiçbir değişiklik senin onayın olmadan ana koda
girmez. Electron + Next.js (statik dışa aktarım), macOS ve Windows.

## macOS'a kurulum

`Parlane-<sürüm>-arm64.dmg` dosyasını aç, Parlane'i `Applications` klasörüne
sürükle. Şimdilik yalnızca Apple Silicon (M1 ve sonrası) için paket var.

Uygulama Apple tarafından imzalanmadı (notarize değil), bu yüzden ilk açılışta
macOS engeller:

1. Parlane'i bir kez açmayı dene, uyarıyı kapat.
2. Sistem Ayarları → Gizlilik ve Güvenlik → en altta "Parlane engellendi" →
   **Yine de Aç**.
3. "Hasarlı, çöp kutusuna taşıyın" uyarısı çıkarsa Terminal'de:
   `xattr -cr /Applications/Parlane.app`

**Gerekenler:** Git (yoksa Terminal'de `xcode-select --install`), Claude Code;
isteğe bağlı Codex ve Antigravity (`agy`).

## Windows'a kurulum

`Parlane-Setup-<sürüm>.exe` dosyasını çalıştır.

Kurulum imzasız, bu yüzden Windows "Windows PC'nizi korudu" uyarısı gösterir:
**Ek bilgi → Yine de çalıştır**.

**Gerekenler:** Node.js, Git for Windows (Claude Code da Git Bash istiyor),
Claude Code; isteğe bağlı Codex ve Antigravity (`agy`).

## Veri nerede

| | macOS | Windows |
|---|---|---|
| Ajanlar, ayarlar (`app.db`) | `~/Library/Application Support/Parlane` | `%APPDATA%\Parlane` |
| Çalışma kopyaları | aynı klasörde `worktrees/` | `%LOCALAPPDATA%\Parlane\worktrees` |

Geliştirme sürümü (`npm run app`) ayrı bir veri klasörü kullanır, kurulu
sürümle karışmaz.

## Geliştirme

```bash
npm install
npm run app        # Next dev sunucusu + Electron
npx tsc --noEmit   # tip kontrolü
npm run lint
```

## Paket alma

```bash
npm run dist       # macOS .app (dist/mac-*), yerel kurulum için
npm run dist:mac   # macOS dağıtım paketi (.dmg, arm64, ad-hoc imzalı)
npm run dist:win   # Windows kurulumu (NSIS, x64) — macOS'tan da alınabilir
```

Kodda geçen "Kısıt #1…#8" kuralları [`MIMARI.md`](MIMARI.md) dosyasında.

## Lisans

Copyright (C) 2026 Osman Mert

Parlane özgür bir yazılımdır: GNU Genel Kamu Lisansı'nın (GPL) 3. sürümü ya da
(tercihine göre) daha sonraki bir sürümü şartlarıyla dağıtabilir ve
değiştirebilirsin. Hiçbir garanti verilmez. Lisans metninin tamamı
[`LICENSE`](LICENSE) dosyasında.

"Parlane" adı ve logosu lisansa dahil değildir; değiştirilmiş sürümleri bu
adla dağıtma.
