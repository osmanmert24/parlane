// Codex ve Gemini adaptörlerinin ortak parçaları.

// apply_patch metnindeki dosyalar ("*** Update File: a.ts" satırları).
function patchFiles(patch) {
  const files = [];
  let onlyAdds = true;
  for (const m of String(patch ?? "").matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$/gm)) {
    files.push(m[2].trim());
    if (m[1] !== "Add") onlyAdds = false;
  }
  return { files, onlyAdds: onlyAdds && files.length > 0 };
}

function fileList(files) {
  if (files.length === 0) return undefined;
  return files.length === 1 ? files[0] : `${files[0]} (+${files.length - 1})`;
}

// Takip panelindeki adımlar: Codex update_plan / Gemini write_todos →
// activity.js'in tanıdığı "PlanSteps" (Claude'da TaskCreate/TaskUpdate).
const STEP_STATUSES = new Set(["pending", "in_progress", "completed"]);
function planSteps(items, titleKey) {
  return {
    tool_name: "PlanSteps",
    tool_input: {
      steps: (Array.isArray(items) ? items : []).map((s) => ({
        title: String(s?.[titleKey] ?? ""),
        status: STEP_STATUSES.has(s?.status) ? s.status : s?.status === "cancelled" ? "completed" : "pending",
      })),
    },
  };
}

// AI kod denetiminin canlı izi (main/aireview.js):
// motorların stream-json/--json satırları. Bozuk ya da JSON olmayan satır
// (uyarı, ilerleme metni) sessizce atlanır.
function jsonLine(line) {
  const t = String(line ?? "").trim();
  if (!t.startsWith("{")) return null;
  try {
    const v = JSON.parse(t);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

// Claude'un okuma aracı adları → iz adımı ({ kind, target }; yol worktree'ye
// göreli hâle aireview.js'te gelir). Codex/Gemini önce kendi çevirisinden geçer.
function reviewTrace(name, input = {}) {
  if (name === "Read") return input.file_path ? { kind: "read", target: String(input.file_path) } : null;
  if (name === "Grep") return { kind: "search", target: input.pattern ? String(input.pattern) : undefined };
  if (name === "Glob") return { kind: "list", target: input.pattern ? String(input.pattern) : undefined };
  return null;
}

module.exports = { patchFiles, fileList, planSteps, jsonLine, reviewTrace };
