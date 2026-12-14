// Board MCP için stdio → HTTP köprüsü (Antigravity CLI, 2026-12-01).
// agy MCP sunucusunu sadece genel ya da eklenti mcp_config.json'undan okuyor
// ve `url` içinde ortam değişkeni açmıyor; stdio sunucusu ise agy'nin ortamını
// miras alıyor. Oturuma özel adres AGENTORCH_MCP_URL'den okunur, satır satır
// gelen JSON-RPC mesajları oraya POST edilir. Board sunucusu durumsuz ve JSON
// cevap veriyor (main/boardmcp.js enableJsonResponse), SSE yok.
// Electron'un Node'unda çalışır (ELECTRON_RUN_AS_NODE=1, main/engines/gemini.js).
const url = process.env.AGENTORCH_MCP_URL;

function write(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

async function forward(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const isRequest = message && message.id !== undefined && message.method;
  try {
    if (!url) throw new Error("AGENTORCH_MCP_URL yok");
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify(message),
    });
    const text = await res.text();
    if (!text.trim()) return;
    const body = JSON.parse(text);
    for (const m of Array.isArray(body) ? body : [body]) write(m);
  } catch (err) {
    if (isRequest) write({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: `Parlane board: ${err.message}` } });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, i).trim();
    buffer = buffer.slice(i + 1);
    if (line) forward(line);
  }
});
process.stdin.on("end", () => process.exit(0));
