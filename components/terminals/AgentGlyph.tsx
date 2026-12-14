import type { AgentVisualState } from "@/lib/status";

// Ajan ikonu: koyu terminal penceresi ve ">_" istemi (2026-12-02, kullanıcı
// isteği: "masaüstündeki terminal logosu gibi"). Durum şeklin üstüne binmez,
// çevresindeki halkada (globals.css `.agent-glyph[data-state]`); odaktaki
// panoda istem sarı. 2026-12-05: eski gri
// altıgen kalktı, Takip, Sohbet, model çipi ve modallar da bu ikonu çizer.
export function TerminalGlyph({ size = 18, state }: { size?: number; state?: AgentVisualState }) {
  return (
    <span className="agent-glyph" data-state={state} style={{ width: size, height: size }}>
      <svg
        width={Math.round(size * 0.72)}
        height={Math.round(size * 0.72)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M5.5 8.5l4.5 4-4.5 4" />
        <path d="M12.5 17h6" />
      </svg>
    </span>
  );
}

export function AgentGlyph({ size = 30, state }: { size?: number; state?: AgentVisualState }) {
  return <TerminalGlyph size={size} state={state} />;
}
