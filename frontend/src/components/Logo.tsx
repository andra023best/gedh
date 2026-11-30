// Знак DataPale: глобус із п'яти меридіанів, розбитих на відрізки й точки (дані в русі).
// Перемальовано з ескізу команди: симетрично, однією товщиною; колір бере з теми (currentColor).
type Span = [number, number]; // частка довжини меридіана від екватора; [x, x] — точка

const MERIDIANS: { k: number; spans: Span[] }[] = [
  { k: 0, spans: [[0, 0.13], [0.28, 0.28], [0.43, 0.64], [0.8, 0.8], [0.97, 0.97]] },
  { k: 0.5, spans: [[0, 0], [0.13, 0.31], [0.44, 0.44], [0.57, 0.74], [0.86, 0.86]] },
  { k: 1, spans: [[0, 0.1], [0.21, 0.21], [0.32, 0.45], [0.56, 0.56], [0.67, 0.8]] },
];
const R = 40;

function point(k: number, s: number): string {
  const a = (s * Math.PI) / 2; // від екватора до полюса
  const y = k === 0 ? R * s : R * Math.sin(a);
  return `${(50 + k * R * Math.cos(a)).toFixed(2)} ${(50 + y).toFixed(2)}`;
}
function path(k: number, [a, b]: Span, sign: 1 | -1): string {
  if (a === b) return `M${point(k, a * sign)}h.01`;
  const pts = Array.from({ length: 9 }, (_, i) => point(k, (a + ((b - a) * i) / 8) * sign));
  return `M${pts.join('L')}`;
}
const D = MERIDIANS.flatMap(({ k, spans }) =>
  (k ? [k, -k] : [0]).flatMap((kk) => spans.flatMap((s) => [path(kk, s, 1), path(kk, s, -1)])),
).join('');

export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg viewBox="4 4 92 92" width={size} height={size} aria-hidden="true" className="logo-mark">
      <path d={D} fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      <span>
        <b>DataPale</b>
        <small>Global Economic Data Hub</small>
      </span>
    </span>
  );
}
