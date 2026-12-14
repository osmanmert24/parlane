// `npm run app` — Next.js dev server'ı başlatır, http://localhost:3000 hazır
// olana kadar bekler, sonra Electron'u açar. Electron kapanınca (veya Ctrl+C
// ile kesilince) dev server'ı da öldürür — arkada süreç kalmaz.
const { spawn } = require("child_process");
const http = require("http");

const URL = "http://localhost:3000";

function waitForServer() {
  return new Promise((resolve) => {
    const tryOnce = () => {
      http
        .get(URL, (res) => {
          res.resume();
          resolve();
        })
        .on("error", () => setTimeout(tryOnce, 300));
    };
    tryOnce();
  });
}

const next = spawn("npx", ["next", "dev"], { stdio: "inherit" });

let electron = null;
let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (electron) electron.kill();
  next.kill();
}

next.on("exit", (code) => {
  if (!shuttingDown) {
    console.error(`next dev beklenmedik şekilde kapandı (kod ${code})`);
    shutdown();
    process.exit(code ?? 1);
  }
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

waitForServer().then(() => {
  electron = spawn("npx", ["electron", "."], { stdio: "inherit" });
  electron.on("exit", (code) => {
    shutdown();
    process.exit(code ?? 0);
  });
});
