const http = require("http");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { z } = require("zod");
const { getSession } = require("./sessions");
const { getTask, setTaskReport, updateTaskProgress, moveTask } = require("./tasks");

// Ajanların board'u kendilerinin yönettiği yerel MCP sunucusu (2026-10-26).
//
// Hook'lar (main/activity.js) ajanın NE YAPTIĞINI dışarıdan gözler; bu sunucu
// ise ajanın board'a BİLİNÇLİ olarak yazmasını sağlar: görevini kanıtla
// kapatır. İki katman bilerek ayrı: ajan "bitti" dese bile hook'tan gelen
// gerçek hata/onay sinyali board'da görünmeye devam eder.
//
// 2026-12-08: roller ve Lider tamamen kalktı (kullanıcı kararı). Liderin
// araçları (ajanlari_listele, gorev_olustur, gorevleri_listele,
// gorev_degisiklikleri, hedefi_tamamla) ve alt görev zinciri silindi; her
// ajanda yalnız gorevi_tamamla var.
//
// MCP motordan bağımsız: spike'ta hem claude hem codex bu sunucuya bağlandı
// (codex'te araç çağrısı, makinede codex girişi olmadığı için test edilemedi).
// Çağıran oturum URL'den anlaşılır: /mcp/<sessionId> — header desteğine
// bağlı kalmadan her motorda çalışsın diye.
//
// Sunucu durumsuz (stateless): her istek için yeni bir McpServer kurulur.
// Durum zaten SQLite'ta; MCP oturumu tutmaya gerek yok.

const SERVER_NAME = "agentboard";

let server = null;
let port = null;

function text(value) {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}

function fail(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}

function registerTools(mcp, session, deps) {
  mcp.registerTool(
    "gorevi_tamamla",
    {
      description:
        "Görevini bitirdiğinde çağır: görev incelemeye geçer. Kanıt olarak BU oturumda gerçekten çalıştırdığın kontrol komutlarını ve çıktılarını aynen ver (test, typecheck, build). 'Çalışıyor' gibi bir cümle kanıt değildir.",
      inputSchema: {
        ozet: z.string().describe("Ne yapıldı, sade dille"),
        kanit: z
          .array(z.object({ komut: z.string(), cikti: z.string() }))
          .min(1)
          .describe("Çalıştırılan kontrol komutları ve gerçek çıktıları (kısaltılabilir ama hata gizlenemez)"),
        riskler: z.string().optional().describe("Neyin bozulabileceği, neyin kontrol edilmediği"),
        acik_sorular: z.string().optional().describe("Tek başına karar veremediğin noktalar"),
      },
    },
    async ({ ozet, kanit, riskler, acik_sorular }) => {
      const task = session.task_id ? getTask(session.task_id) : undefined;
      if (!task) return fail("Bu oturuma bağlı bir görev yok — kullanıcıyla serbest sohbettesin, kapatılacak bir görev yok.");
      if (task.column !== "working") return fail(`Görev zaten "${task.column}" durumunda.`);
      setTaskReport(task.id, {
        summary: ozet,
        evidence: kanit.map((k) => ({ command: k.komut, output: k.cikti })),
        risks: riskler,
        openQuestions: acik_sorular,
      });
      updateTaskProgress(task.id, { lastStep: ozet.slice(0, 400) });
      moveTask(task.id, "review");
      deps.onTaskClosed(getTask(task.id));
      return text("Görev incelemeye alındı. Kullanıcı onaylayınca ana koda birleşecek.");
    }
  );
}

function buildMcpServer(session, deps) {
  const mcp = new McpServer({ name: SERVER_NAME, version: "1.0.0" });
  registerTools(mcp, session, deps);
  return mcp;
}

function startBoardServer(deps) {
  if (server) return Promise.resolve(port);
  server = http.createServer(async (req, res) => {
    const match = req.url.match(/^\/mcp\/([0-9a-f-]{36})$/);
    const session = match ? getSession(match[1]) : undefined;
    if (!session) {
      res.writeHead(404);
      res.end();
      return;
    }
    // Durumsuz sunucu: SSE akışı (GET) ve oturum sonlandırma (DELETE) yok.
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const mcp = buildMcpServer(session, deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      mcp.close();
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (e) {
      console.error("board MCP isteği işlenemedi:", e.message);
      if (!res.headersSent) {
        res.writeHead(500);
        res.end();
      }
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve(port);
    });
  });
}

function stopBoardServer() {
  server?.close();
  server = null;
  port = null;
}

// `claude --mcp-config '<json>'` ile verilecek blok — oturuma özel URL.
function buildMcpConfig(sessionId) {
  if (!port) throw new Error("board MCP sunucusu başlamadan oturum açılamaz");
  return { mcpServers: { [SERVER_NAME]: { type: "http", url: `http://127.0.0.1:${port}/mcp/${sessionId}` } } };
}

// Ajanın izin listesine eklenecek MCP araç adları (claude izin kuralı biçiminde).
const BOARD_MCP_TOOLS = ["gorevi_tamamla"].map((t) => `mcp__${SERVER_NAME}__${t}`);

module.exports = { startBoardServer, stopBoardServer, buildMcpConfig, BOARD_MCP_TOOLS };
