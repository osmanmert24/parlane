# Parlane

A desktop app that manages AI coding agents (Claude Code, Codex,
Gemini/Antigravity) as a team. Each agent works in parallel in its own git
worktree; no change reaches your main code without your approval.
Electron + Next.js (static export), macOS and Windows.

## Installing on macOS

Open `Parlane-<version>-arm64.dmg` and drag Parlane into `Applications`.
Packages are currently available for Apple Silicon (M1 and later) only.

The app is not signed by Apple (not notarized), so macOS blocks it on first
launch:

1. Try to open Parlane once, then close the warning.
2. System Settings → Privacy & Security → at the bottom, "Parlane was blocked"
   → **Open Anyway**.
3. If you see "Parlane is damaged and can't be opened. You should move it to
   the Trash", run this in Terminal:
   `xattr -cr /Applications/Parlane.app`

**Requirements:** Git (if missing, run `xcode-select --install` in Terminal),
Claude Code; optionally Codex and Antigravity (`agy`).

## Installing on Windows

Run `Parlane-Setup-<version>.exe`.

The installer is unsigned, so Windows shows a "Windows protected your PC"
warning: **More info → Run anyway**.

**Requirements:** Node.js, Git for Windows (Claude Code also needs Git Bash),
Claude Code; optionally Codex and Antigravity (`agy`).

## Where data is stored

| | macOS | Windows |
|---|---|---|
| Agents, settings (`app.db`) | `~/Library/Application Support/Parlane` | `%APPDATA%\Parlane` |
| Worktrees | `worktrees/` in the same folder | `%LOCALAPPDATA%\Parlane\worktrees` |

The development build (`npm run app`) uses a separate data folder, so it
doesn't mix with the installed app.

## Development

```bash
npm install
npm run app        # Next dev server + Electron
npx tsc --noEmit   # type check
npm run lint
```

## Packaging

```bash
npm run dist       # macOS .app (dist/mac-*), for local install
npm run dist:mac   # macOS distribution package (.dmg, arm64, ad-hoc signed)
npm run dist:win   # Windows installer (NSIS, x64) — can be built on macOS too
```

The "Kısıt #1…#8" (constraint) rules referenced in the code are described in
[`MIMARI.md`](MIMARI.md) (in Turkish).

## License

Copyright (C) 2026 Osman Mert

Parlane is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License, version 3 or (at your option) any
later version. It comes with no warranty. The full license text is in
[`LICENSE`](LICENSE).

The name "Parlane" and its logo are not covered by the license; do not
distribute modified versions under this name.
