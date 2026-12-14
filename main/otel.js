const http = require("http");
const { getSession } = require("./sessions");
const { accumulateUsage } = require("./usage");
const { getTask, updateTaskProgress } = require("./tasks");
const { appendRunEvent } = require("./runlog");

// Gerçek `claude` CLI ile doğrulandı: OTEL_EXPORTER_OTLP_PROTOCOL=http/json
// seçilince /v1/metrics'e düz JSON POST'luyor (protobuf gerekmiyor).
//
// Port artık sabit 4318 değil: 4318 OTel'in STANDART portu, makinede bir OTel
// collector çalışıyorsa çakışıyordu. listen(0) ile OS boş port veriyor, adres
// spawn sırasında OTEL_EXPORTER_OTLP_ENDPOINT ile CLI'a geçiliyor.
let server = null;
let port = null;

function attr(dataPoint, key) {
  const found = (dataPoint?.attributes || []).find((a) => a.key === key);
  if (!found) return undefined;
  const v = found.value;
  return v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue;
}

function formatTokens(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

// Tek payload birden fazla oturumun verisini taşıyabilir (bu app aynı anda
// birden çok agent koşturuyor) — session.id'ye göre grupla.
//
// session.id artık doğrudan BİZİM sessionId'miz: spawn'da `--session-id` ile
// veriliyor (spike'ta hem hook'un session_id'si hem OTel'in session.id'si bu
// değerle birebir geldi). Eskiden claude'un kendi id'si ilk Stop hook'tan
// öğreniliyordu ve ondan ÖNCE gelen metrikler eşleşemeyip atılıyordu.
function handleMetricsPayload(payload) {
  const bySession = new Map();

  for (const rm of payload.resourceMetrics || []) {
    // 2026-12-04: /clear ve /resume sonrası session.id CLI'ın yeni id'si olur;
    // spawn'da verilen kaynak etiketi (main/engines/claude.js) bizimkinde kalır.
    const ours = attr(rm.resource, "agentorch.session_id");
    for (const sm of rm.scopeMetrics || []) {
      for (const m of sm.metrics || []) {
        if (m.name !== "claude_code.cost.usage" && m.name !== "claude_code.token.usage") continue;
        const dataPoints = m.sum?.dataPoints || m.gauge?.dataPoints || [];
        for (const dp of dataPoints) {
          const sessionId = ours ?? attr(dp, "session.id");
          if (!sessionId) continue;
          const value = dp.asDouble ?? dp.asInt ?? 0;
          const acc = bySession.get(sessionId) ?? { cost: 0, input: 0, output: 0, cacheRead: 0, cacheCreation: 0 };

          if (m.name === "claude_code.cost.usage") {
            acc.cost += value;
          } else {
            const type = attr(dp, "type");
            if (type === "input") acc.input += value;
            else if (type === "output") acc.output += value;
            else if (type === "cacheRead") acc.cacheRead += value;
            else if (type === "cacheCreation") acc.cacheCreation += value;
          }
          bySession.set(sessionId, acc);
        }
      }
    }
  }

  for (const [sessionId, acc] of bySession) {
    const session = getSession(sessionId);
    if (!session) continue; // bizim başlatmadığımız bir süreç

    const usage = accumulateUsage(session.id, {
      inputTokens: acc.input,
      outputTokens: acc.output,
      cacheReadTokens: acc.cacheRead,
      cacheCreationTokens: acc.cacheCreation,
      costUsd: acc.cost,
    });

    const totalTokens = usage.input_tokens + usage.output_tokens + usage.cache_read_tokens + usage.cache_creation_tokens;
    appendRunEvent(session.worktree_path, session.id, {
      type: "usage_update",
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_tokens,
      cacheCreationTokens: usage.cache_creation_tokens,
      totalTokens,
      costUsd: usage.cost_usd,
    });

    if (!session.task_id) continue;
    const task = getTask(session.task_id);
    if (!task) continue;
    updateTaskProgress(session.task_id, { tokens: formatTokens(totalTokens), costUsd: usage.cost_usd });
  }

  return bySession.size > 0;
}

function startOtelServer(onUpdate) {
  if (server) return Promise.resolve(port);
  server = http.createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/metrics") {
      res.writeHead(404);
      res.end();
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      // OTLP/HTTP spec'ine göre boş bir ExportMetricsServiceResponse yeterli.
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
      try {
        const changed = handleMetricsPayload(JSON.parse(body));
        if (changed) onUpdate?.();
      } catch (e) {
        console.error("otel payload parse hatası:", e.message);
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve(port);
    });
  });
}

function stopOtelServer() {
  server?.close();
  server = null;
  port = null;
}

function getOtelPort() {
  if (!port) throw new Error("OTel sunucusu başlamadan oturum açılamaz");
  return port;
}

module.exports = { startOtelServer, stopOtelServer, getOtelPort };
