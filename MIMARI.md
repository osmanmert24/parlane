# Mimari kurallar

Koddaki yorumlarda geçen "Kısıt #N" ifadeleri bu listeye işaret eder. Yeni kod
bu kurallara uymalı.

1. **Terminal çıktısı parse edilmez.** Durum, token ve maliyet bilgisi CLI'ın
   hook kanalından gelir. ANSI/spinner ayıklamaya çalışan kod yazılmaz.
2. **İki kanal ayrıdır.** PTY = görüntü (xterm.js'e ham bayt), hook = veri.
   Birbirine karıştırılmaz.
3. **Ajanın araçlarını `--tools` / `allowedTools` belirler**, system prompt
   değil. "Lütfen yapma" ile yasak konmaz (`main/engines/claude.js`).
4. **git worktree zorunlu.** Ajanlar asla aynı çalışma dizininde ya da ana
   projenin kendisinde çalışmaz; her ajanın kendi worktree'si vardır.
5. **Platforma özel mantık bir yerde toplanır.** Main tarafında
   `main/platform.js`, arayüzde `lib/platform.ts`. İstisna: pencere ayarları
   gibi Electron'a özgü küçük farklar (`main.js`).
6. **Ölçülemeyen gösterilmez.** `costUsd` bilinmiyorsa `undefined` kalır, UI
   "fiyatsız" der. Sahte `$0` veya uydurma yüzde yazılmaz.
7. **`types.ts` tek kaynaktır.** Orada tanımlı olmayan alan uydurulmaz; yeni
   alan gerekiyorsa önce tipe eklenir.
8. **localStorage / sessionStorage kullanılmaz.** Kalıcı veri SQLite'ta,
   geçici state React'te.
