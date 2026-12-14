const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const pty = require("node-pty");
const { createWorktree, removeLegacyRoleSkills } = require("./worktree");
const { GIT_MISSING, gitAvailable } = require("./workspace");
const { engineFor } = require("./engines");
const { recordSessionStart, endSession } = require("./sessions");
const { getAgent } = require("./agents");
const { appendRunEvent, pruneRunLogs } = require("./runlog");
const { IS_WINDOWS, resolveCommand, commandExists, killTree, isRunningAs, fitPromptToCommandLine } = require("./platform");

// PTY çıktısını olduğu gibi xterm.js'e taşır, hiç parse etmez (Kısıt #1).
// Durum/maliyet bilgisi bu dosyadan asla üretilmez — o hook kanalının işi.

const FLUSH_INTERVAL_MS = 16;

class SessionManager {
  constructor({ onData, onStart, onExit, pidFilePath }) {
    this.onData = onData;
    this.onStart = onStart;
    this.onExit = onExit;
    this.pidFilePath = pidFilePath;
    this.sessions = new Map();
  }

  // onStart: kayıt yazıldıktan hemen sonra çağrılır (main/activity.js canlı
  // durumu başlatsın diye) — ilk hook olayı ondan önce gelemesin.
  //
  // prompt: verilirse interaktif oturumun İLK mesajı olarak gider (claude
  // "<prompt>") — ajan hemen işe başlar ama terminal canlı kalır, kullanıcı
  // ne yaptığını görür ve istediği an araya girip yazabilir.
  //
  // Workspace çağırandan ALINMIYOR, ajanın kendisinden okunuyor: eskiden
  // renderer/orchestrator "o an aktif" workspace'i gönderiyordu ve A
  // projesinde verilen iş, kullanıcı B'ye geçtiyse B'de başlıyordu.
  //
  // permissionMode: sadece görev başına geçersiz kılma ("Önce plan" → "plan").
  // Verilmezse ajanın kendi ayarı, o da yoksa kullanıcının Claude Code ayarı.
  startSession({ agentId, mode, taskId, prompt, permissionMode }) {
    // crypto.randomUUID geçerli bir UUID — claude/gemini --session-id bunu şart koşuyor.
    const sessionId = crypto.randomUUID();
    const agent = getAgent(agentId);
    const workspacePath = agent?.workspacePath;
    const { cmd, args, cwd, worktreePath, branch, env, engine } = this._resolveSpawnTarget({ sessionId, agent, workspacePath, prompt, permissionMode });

    // Windows'ta npm'in .cmd dosyaları (codex, gemini) burada gerçek
    // programa çözülüyor (main/platform.js); macOS'ta komut değişmez.
    const target = resolveCommand(cmd, args, env);
    // PATH uygulama açılışında bir kez okunuyor (main/shellPath.js): CLI
    // sonradan kurulduysa Parlane yeniden açılınca görünür.
    if (!commandExists(target.cmd, env)) {
      throw new Error(`"${cmd}" komutu bulunamadı — bu motorun CLI'ı bilgisayarda kurulu mu? Kurduysan Parlane'i yeniden aç.`);
    }
    const proc = pty.spawn(target.cmd, target.args, {
      name: "xterm-256color",
      cols: 80,
      rows: 30,
      cwd,
      env,
    });

    const session = {
      id: sessionId,
      agentId,
      mode,
      taskId,
      worktreePath,
      proc,
      pid: proc.pid,
      // PID dosyası için kimlik (cleanupOrphans): numara yeniden kullanılmış mı.
      startedAt: Date.now(),
      image: path.basename(target.cmd),
      buffer: [],
      flushTimer: null,
    };
    this.sessions.set(sessionId, session);
    this._persistPids();
    // sessions tablosu: hook listener (main/hooks.js) bu satırı cwd → worktree
    // eşlemesiyle bulup task'a geri bağlayacak. worktreePath yoksa (generic
    // shell fallback) hiçbir hook zaten bu app'e POST atmaz — kayıt yine de
    // zararsız (worktree_path NULL, findSessionByCwd hiç eşleşmez).
    recordSessionStart({ id: sessionId, agentId, taskId, workspacePath, worktreePath, branch, pid: proc.pid });
    this.onStart?.(sessionId);
    pruneRunLogs(worktreePath);
    appendRunEvent(worktreePath, sessionId, { type: "session_start", agentId, taskId, workspacePath, pid: proc.pid });

    proc.onData((chunk) => {
      session.buffer.push(chunk);
      if (!session.flushTimer) {
        session.flushTimer = setTimeout(() => this._flush(session), FLUSH_INTERVAL_MS);
      }
    });

    proc.onExit(({ exitCode, signal }) => {
      this._flush(session);
      this.sessions.delete(sessionId);
      this._persistPids();
      const signalStr = signal ? String(signal) : null;
      endSession(sessionId, { exitCode, signal: signalStr });
      engine?.cleanup?.(sessionId);
      appendRunEvent(worktreePath, sessionId, { type: "session_end", exitCode, signal: signalStr });
      this.onExit({ sessionId, exitCode, signal: signalStr });
    });

    return sessionId;
  }

  // Ajanın bir workspace'i varsa motorunu (agent.cli — Codex, Gemini…)
  // ajanın worktree'sinde spawn eder (Kısıt #4); argümanları motorun
  // adaptörü kurar (main/engines). Aksi halde (ajan yok, workspace
  // seçilmemiş) generic shell'e düşer. Adaptörü olmayan
  // motor açık hatayla reddedilir. 2026-12-08'e kadar oturum bir de rol
  // kaydıyla (roles.json) açılıyordu; roller kalktı, her ajan aynı.
  _resolveSpawnTarget({ sessionId, agent, workspacePath, prompt, permissionMode }) {
    if (agent && workspacePath) {
      const engine = engineFor(agent.cli);
      if (!engine) throw new Error(`"${agent.cli}" motoru henüz desteklenmiyor.`);
      if (!gitAvailable()) throw new Error(GIT_MISSING);
      const worktree = createWorktree(workspacePath, agent.id);
      removeLegacyRoleSkills(worktree.path);
      const firstPrompt = fitPromptToCommandLine(prompt, worktree.path);
      const { cmd, args, env } = engine.buildSpawn({ sessionId, agent, worktree, prompt: firstPrompt, permissionMode });
      return { cmd, args, cwd: worktree.path, worktreePath: worktree.path, branch: worktree.branch, env, engine };
    }

    const shell = IS_WINDOWS ? "powershell.exe" : process.env.SHELL || "/bin/bash";
    return { cmd: shell, args: [], cwd: os.homedir(), worktreePath: null, branch: null, env: process.env };
  }

  _flush(session) {
    if (session.flushTimer) {
      clearTimeout(session.flushTimer);
      session.flushTimer = null;
    }
    if (session.buffer.length === 0) return;
    const chunk = session.buffer.join("");
    session.buffer = [];
    this.onData({ sessionId: session.id, chunk });
  }

  // Bir agent'ın canlı oturumu var mı? Otomatik task tetikleyicisi
  // (main/orchestrator.js) aynı agent için ikinci bir süreç açmasın diye —
  // ajan başına tek "working" task kuralının (main/tasks.js moveTask) süreç
  // tarafındaki karşılığı.
  findSessionByAgent(agentId) {
    for (const session of this.sessions.values()) {
      if (session.agentId === agentId) return session;
    }
    return undefined;
  }

  writeInput(sessionId, data) {
    this.sessions.get(sessionId)?.proc.write(data);
  }

  resize(sessionId, cols, rows) {
    this.sessions.get(sessionId)?.proc.resize(cols, rows);
  }

  // Kısıt #5: platform bilgisi main/platform.js'ten.
  killSession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return Promise.resolve();
    const { pid } = session.proc;

    return new Promise((resolve) => {
      if (IS_WINDOWS) {
        // Windows'ta killTree sinyali yok sayıp taskkill /F /T çalıştırır —
        // tek adımda kesin sonuç, escalation'a gerek yok. taskkill
        // başarısızsa (süreç zaten bitmiş, erişim yok) node-pty'nin kendi
        // kill'i ConPTY'yi kapatır.
        killTree(pid, "SIGKILL", (err) => {
          if (err) {
            try {
              session.proc.kill();
            } catch {
              // zaten kapanmış
            }
          }
          resolve();
        });
        return;
      }

      // POSIX — spike bulgusu: SIGTERM, foreground job'lu interactive bash'i
      // öldürmüyor. Önce SIGHUP dene, 500ms bekle, hâlâ yaşıyorsa SIGKILL.
      killTree(pid, "SIGHUP", () => {
        setTimeout(() => {
          let alive = true;
          try {
            process.kill(pid, 0);
          } catch {
            alive = false;
          }
          if (alive) {
            killTree(pid, "SIGKILL", () => resolve());
          } else {
            resolve();
          }
        }, 500);
      });
    });
  }

  killAll() {
    return Array.from(this.sessions.keys()).map((id) => this.killSession(id));
  }

  // Windows oturumu kapanıyor (kapat / yeniden başlat / oturumu kapat):
  // before-quit gelmez, ajanları sistem kendisi kapatır. PID dosyası şimdi
  // boşaltılır ve bir daha yazılmaz — yoksa süreçler tek tek kapanırken
  // onExit kalanları yeniden yazar, sonraki açılış o numaraları (artık başka
  // programların olabilir) öldürürdü.
  releasePidFile() {
    this.pidFileReleased = true;
    try {
      fs.writeFileSync(this.pidFilePath, "[]", "utf8");
    } catch {
      // yazılamazsa cleanupOrphans'ın kimlik kontrolü yine korur
    }
  }

  _persistPids() {
    if (this.pidFileReleased) return;
    const entries = Array.from(this.sessions.values()).map((s) => ({
      sessionId: s.id,
      pid: s.pid,
      agentId: s.agentId,
      startedAt: s.startedAt,
      image: s.image,
    }));
    try {
      fs.writeFileSync(this.pidFilePath, JSON.stringify(entries), "utf8");
    } catch {
      // Diske yazılamıyorsa çökme temizliği bir sonraki açılışta çalışmaz —
      // sessiz geç, oturum yönetimini engellemeye değmez.
    }
  }
}

// Önceki çalıştırmadan kalan yetim süreçleri temizler. before-quit normal
// kapanışta zaten devreye giriyor; bu sadece force-quit/çökme durumunu
// kapatır (before-quit çökmede hiç çalışmaz).
//
// Dosyadaki numara bizim başlattığımız süreç olmayabilir:
// bilgisayar yeniden başladıysa ya da numara başka programa geçtiyse
// ilgisiz bir program ağacıyla kapanırdı. Öldürmeden önce iki kontrol:
// - Süreç bu açılıştan (boot) önce başladıysa artık yaşıyor olamaz.
// - Windows'ta numaradaki programın adı başlattığımızla aynı olmalı
//   (platform.js isRunningAs). Adı olmayan eski kayıtlara Windows'ta dokunulmaz.
// Pay: saat ayarı kayarsa bu açılışın süreçleri "önceki" sanılmasın.
const BOOT_SLACK_MS = 60_000;

function isOurLeftover({ pid, startedAt, image }, bootedAt) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (startedAt && startedAt < bootedAt - BOOT_SLACK_MS) return false;
  return isRunningAs(pid, image);
}

function cleanupOrphans(pidFilePath) {
  let entries = [];
  try {
    entries = JSON.parse(fs.readFileSync(pidFilePath, "utf8"));
  } catch {
    return;
  }
  const bootedAt = Date.now() - os.uptime() * 1000;
  for (const entry of entries) {
    if (!isOurLeftover(entry, bootedAt)) continue;
    try {
      killTree(entry.pid, "SIGKILL");
    } catch {
      // Süreç zaten yoksa (normal kapanmıştı ama dosya silinmemişti) sorun değil.
    }
  }
  try {
    fs.writeFileSync(pidFilePath, "[]", "utf8");
  } catch {
    // yazılamazsa bir sonraki açılışta tekrar denenir
  }
}

module.exports = { SessionManager, cleanupOrphans };
