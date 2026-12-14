// Parlane amblemi (2026-12-04): Parallel +
// Lane — yan yana akan üç eğik şerit, her ajan kendi şeridinde; sonuncusu
// yolda (iş sürüyor). PNG yerine SVG: Retina'da keskin. Rengi `currentColor`
// — varsayılan `text-accent`, krem temada globals.css'teki kural onu koyu
// altına çeker (sarı açık zeminde okunmuyor). Şeffaflık kademesi denendi,
// 20px'te bulanık duruyordu; üçü de dolu.
export function BrandMark({ size = 20, className = "text-accent" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={`flex-none ${className}`} aria-hidden>
      <path d="M1.5 20.5h4.4L12 3.5H7.6z" />
      <path d="M8.3 20.5h4.4l6.1-17h-4.4z" />
      <path d="M15.1 20.5h4.4l3.5-9.8h-4.4z" />
    </svg>
  );
}
