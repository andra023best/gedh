// Глобус покриття (UC-04, FR-06): обертається сам, його можна крутити, країна з даними — зелена.
// Обертання зупиняється при наведенні, кнопкою паузи й для тих, хто вимкнув анімації (NFR-24);
// текстова альтернатива — список країн поруч (AnalyticsPages). decorative — фон на екрані гостя, без даних.
import { geoCentroid, geoContains, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { t } from '../i18n';
import { useTheme } from '../lib/theme';
import { loadWorld, numericIndex, shortestTurn, type MapCountry, type Shape } from '../lib/world';

const SPEED = 0.006; // градусів за мілісекунду
const NONE: Record<string, MapCountry> = {};
type Tip = { name: string; count: number; x: number; y: number };

export default function Globe({
  countries = NONE,
  onSelect,
  focus = null,
  paused = false,
  decorative = false,
}: {
  countries?: Record<string, MapCountry>;
  onSelect?: (iso3: string | null, name: string) => void;
  focus?: string | null;
  paused?: boolean;
  decorative?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  const [shapes, setShapes] = useState<Shape[] | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const rot = useRef<[number, number]>([-24, -22]);
  const target = useRef<[number, number] | null>(null);
  const hover = useRef<string | null>(null);
  const inside = useRef(false);
  const dirty = useRef(true);
  const drag = useRef<{ x: number; y: number; rot: [number, number]; moved: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    void loadWorld().then((s) => alive && setShapes(s));
    return () => {
      alive = false;
    };
  }, []);

  const byNum = useMemo(() => numericIndex(countries), [countries]);

  // наведення чи фокус на назві у списку — глобус плавно повертається до країни
  useEffect(() => {
    if (!focus || !shapes) {
      target.current = null;
      hover.current = null;
      dirty.current = true;
      return;
    }
    const s = shapes.find((x) => byNum[x.id] === focus);
    if (!s) return;
    const [lon, lat] = geoCentroid(s.geo as never);
    target.current = [-lon, -lat * 0.8];
    hover.current = s.id;
    dirty.current = true;
  }, [focus, shapes, byNum]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !shapes) return;
    const css = getComputedStyle(document.documentElement);
    const color = (n: string) => css.getPropertyValue(n).trim();
    const c = { sea: color('--sea'), grid: color('--grid'), land: color('--land'), data: color('--data'), over: color('--data-2'), bg: color('--bg'), line: color('--line-2') };
    const graticule = geoGraticule10();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const projection = geoOrthographic().clipAngle(90).precision(0.4);
    const path = geoPath(projection, ctx);
    let frame = 0;
    let last = performance.now();
    let visible = true;

    function draw() {
      const px = Math.min(window.devicePixelRatio || 1, 2);
      const size = Math.round(canvas!.clientWidth * px);
      if (!size) return;
      if (canvas!.width !== size) {
        canvas!.width = size;
        canvas!.height = size;
      }
      projection
        .translate([size / 2, size / 2])
        .scale(size / 2 - px)
        .rotate([rot.current[0], rot.current[1]]);
      ctx!.clearRect(0, 0, size, size);
      ctx!.beginPath();
      path({ type: 'Sphere' });
      ctx!.fillStyle = c.sea;
      ctx!.fill();
      ctx!.beginPath();
      path(graticule);
      ctx!.strokeStyle = c.grid;
      ctx!.lineWidth = px;
      ctx!.stroke();
      const groups: [string, (s: Shape) => boolean][] = [
        [c.land, (s) => !countries[byNum[s.id] ?? '']],
        [c.data, (s) => !!countries[byNum[s.id] ?? ''] && hover.current !== s.id],
        [c.over, (s) => !!countries[byNum[s.id] ?? ''] && hover.current === s.id],
      ];
      ctx!.strokeStyle = c.bg;
      ctx!.lineWidth = px * 0.6;
      for (const [fill, test] of groups) {
        ctx!.beginPath();
        for (const s of shapes!) if (test(s)) path(s.geo);
        ctx!.fillStyle = fill;
        ctx!.fill();
        ctx!.stroke();
      }
      ctx!.beginPath();
      path({ type: 'Sphere' });
      ctx!.strokeStyle = c.line;
      ctx!.lineWidth = px;
      ctx!.stroke();
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(now - last, 100);
      last = now;
      if (!visible) return;
      if (target.current) {
        const dx = shortestTurn(rot.current[0], target.current[0]);
        const dy = target.current[1] - rot.current[1];
        const k = still.matches ? 1 : 1 - Math.exp(-dt / 220);
        rot.current = [rot.current[0] + dx * k, rot.current[1] + dy * k];
        if (Math.abs(dx) + Math.abs(dy) > 0.02) dirty.current = true;
      } else if (!paused && !still.matches && !drag.current && (decorative || !inside.current)) {
        rot.current = [rot.current[0] + dt * SPEED * (decorative ? 0.6 : 1), rot.current[1]];
        dirty.current = true;
      }
      if (dirty.current) {
        dirty.current = false;
        draw();
      }
    }
    dirty.current = true;
    frame = requestAnimationFrame(tick);
    const resize = new ResizeObserver(() => {
      dirty.current = true;
    });
    resize.observe(canvas);
    const seen = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      dirty.current = true;
    });
    seen.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
    };
  }, [shapes, countries, byNum, paused, decorative, theme]);

  function hit(e: PointerEvent<HTMLCanvasElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const r = box.width / 2;
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    if (!shapes || Math.hypot(x - r, y - r) > r) return { x, y, shape: null };
    const p = geoOrthographic().translate([r, r]).scale(r).rotate([rot.current[0], rot.current[1]]).invert?.([x, y]);
    return { x, y, shape: p ? (shapes.find((s) => geoContains(s.geo as never, p)) ?? null) : null };
  }
  const known = (s: Shape | null) => (s ? countries[byNum[s.id] ?? ''] : undefined);

  function move(e: PointerEvent<HTMLCanvasElement>) {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.hypot(dx, dy) > 4) d.moved = true;
      const k = 180 / (e.currentTarget.clientWidth || 1);
      rot.current = [d.rot[0] + dx * k, Math.max(-75, Math.min(75, d.rot[1] - dy * k))];
      target.current = null;
      dirty.current = true;
      setTip(null);
      return;
    }
    const h = hit(e);
    const c = known(h.shape);
    e.currentTarget.classList.toggle('over', !!c);
    hover.current = h.shape?.id ?? null;
    dirty.current = true;
    setTip(h.shape ? { name: c?.name ?? h.shape.name, count: c?.indicators ?? 0, x: h.x, y: h.y } : null);
  }

  if (decorative) return <canvas ref={ref} aria-hidden="true" />;
  return (
    <div className="globe">
      <canvas
        ref={ref}
        role="img"
        aria-label={t('Глобус покриття даними. Список країн — поруч.')}
        onPointerEnter={() => {
          inside.current = true;
        }}
        onPointerLeave={() => {
          inside.current = false;
          hover.current = null;
          dirty.current = true;
          setTip(null);
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.classList.add('dragging');
          drag.current = { x: e.clientX, y: e.clientY, rot: rot.current, moved: false };
        }}
        onPointerMove={move}
        onPointerCancel={(e) => {
          e.currentTarget.classList.remove('dragging');
          drag.current = null;
        }}
        onPointerUp={(e) => {
          e.currentTarget.classList.remove('dragging');
          const moved = drag.current?.moved;
          drag.current = null;
          if (moved) return;
          const { shape } = hit(e);
          const c = known(shape);
          if (shape) onSelect?.(c?.code ?? null, c?.name ?? shape.name);
        }}
      />
      {tip && (
        <div className="map-tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>
          <strong>{tip.name}</strong>
          <div>{tip.count ? t('показників: {n}', { n: tip.count }) : t('даних немає')}</div>
        </div>
      )}
    </div>
  );
}
