// Глобус покриття (UC-04, FR-06): велика куля на всю ширину сторінки, видно верхню частину (S-58).
// Обертається, поки курсор не на кулі й країну не вибрано. Наведена у списку країна повертається до глядача, вибрана — ще й
// наближається. Для тих, хто вимкнув анімації, нічого само не рухається (NFR-24); текстова альтернатива — список країн.
// decorative — фон на екрані гостя: уся куля, без даних.
import { geoBounds, geoCentroid, geoContains, geoDistance, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { t, useLang } from '../i18n';
import { countryName } from '../lib/countryNames';
import { useTheme } from '../lib/theme';
import { globeBox, loadWorld, numericIndex, shortestTurn, zoomFor, type MapCountry, type Shape } from '../lib/world';

const SPEED = 0.006; // градусів за мілісекунду
const HOME_LAT = 24; // широта, яку видно посередині, коли нічого не вибрано
const NONE: Record<string, MapCountry> = {};
type Tip = { name: string; count: number; x: number; y: number; left: boolean };

export default function Globe({
  countries = NONE,
  onSelect,
  onClear,
  focus = null,
  selected = null,
  decorative = false,
}: {
  countries?: Record<string, MapCountry>;
  onSelect?: (iso3: string | null, name: string) => void;
  /** Натиснули на море, повз кулю або вдруге на ту саму країну. */
  onClear?: () => void;
  /** Країна, на яку навели у списку. */
  focus?: string | null;
  /** Вибрана країна: глобус наближено до неї. */
  selected?: string | null;
  decorative?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  useLang(); // назва в підказці — обраною мовою
  const [shapes, setShapes] = useState<Shape[] | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const detail = useRef<Shape[] | null>(null); // докладні контури: лише для нерухомого наближення
  const rot = useRef<[number, number]>([-24, 0]);
  const zoom = useRef(1);
  const target = useRef<{ center: [number, number] | null; zoom: number }>({ center: null, zoom: 1 });
  const home = useRef(true); // повертати нахил до звичайного
  const hover = useRef<string | null>(null);
  const lit = useRef<string | null>(null); // підсвічена зі списку або вибрана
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

  useEffect(() => {
    const find = (code: string | null) => (code ? shapes?.find((x) => byNum[x.id] === code) : undefined);
    const near = find(selected);
    const to = find(focus) ?? near;
    lit.current = to?.id ?? null;
    dirty.current = true;
    if (!to) {
      target.current = { center: null, zoom: 1 };
      home.current = true;
      return;
    }
    home.current = false;
    const center = geoCentroid(to.geo as never);
    const [[w, s], [e, n]] = geoBounds(to.geo as never);
    const radius = Math.max(geoDistance(center, [w, s]), geoDistance(center, [e, n]));
    // вибрано — ближче; лише навели у списку — глобус повертається, наближення не змінюється
    target.current = { center, zoom: to === near ? zoomFor(radius) : near ? target.current.zoom : 1 };
    if (near && !detail.current)
      void loadWorld('50m').then((x) => {
        detail.current = x;
        dirty.current = true;
      });
  }, [focus, selected, shapes, byNum]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !shapes) return;
    const css = getComputedStyle(document.documentElement);
    const color = (n: string) => css.getPropertyValue(n).trim();
    const c = { sea: color('--sea'), grid: color('--grid'), land: color('--land'), data: color('--data'), over: color('--data-2'), bg: color('--bg'), line: color('--line-2'), halo: color('--halo') };
    const graticule = geoGraticule10();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const projection = geoOrthographic().clipAngle(90).precision(0.4);
    const path = geoPath(projection, ctx);
    let frame = 0;
    let last = performance.now();
    let visible = true;
    let moving = false;

    function draw() {
      const px = Math.min(window.devicePixelRatio || 1, canvas!.clientWidth > 900 ? 1.5 : 2);
      const w = Math.round(canvas!.clientWidth * px);
      const h = Math.round(canvas!.clientHeight * px);
      if (!w || !h) return;
      if (canvas!.width !== w || canvas!.height !== h) {
        canvas!.width = w;
        canvas!.height = h;
      }
      const { x, y, r } = globeBox(w, h, zoom.current, decorative);
      projection.translate([x, y]).scale(r).rotate([rot.current[0], rot.current[1]]).clipExtent([[-2, -2], [w + 2, h + 2]]);
      ctx!.clearRect(0, 0, w, h);
      // тонке сяйво навколо кулі — замість різкого краю
      const halo = ctx!.createRadialGradient(x, y, r * 0.98, x, y, r * 1.07);
      halo.addColorStop(0, `rgba(${c.halo}, 0.15)`);
      halo.addColorStop(1, `rgba(${c.halo}, 0)`);
      ctx!.fillStyle = halo;
      ctx!.fillRect(0, 0, w, h);
      ctx!.beginPath();
      ctx!.arc(x, y, r, 0, Math.PI * 2);
      ctx!.fillStyle = c.sea;
      ctx!.fill();
      ctx!.beginPath();
      path(graticule);
      ctx!.strokeStyle = c.grid;
      ctx!.lineWidth = px;
      ctx!.stroke();
      const list = !moving && zoom.current > 1.15 && detail.current ? detail.current : shapes!;
      const over = (s: Shape) => hover.current === s.id || lit.current === s.id;
      const groups: [string, (s: Shape) => boolean][] = [
        [c.land, (s) => !countries[byNum[s.id] ?? '']],
        [c.data, (s) => !!countries[byNum[s.id] ?? ''] && !over(s)],
        [c.over, (s) => !!countries[byNum[s.id] ?? ''] && over(s)],
      ];
      ctx!.strokeStyle = c.bg;
      ctx!.lineWidth = px * 0.7;
      for (const [fill, test] of groups) {
        ctx!.beginPath();
        for (const s of list) if (test(s)) path(s.geo);
        ctx!.fillStyle = fill;
        ctx!.fill();
        ctx!.stroke();
      }
      ctx!.beginPath();
      ctx!.arc(x, y, r, 0, Math.PI * 2);
      ctx!.strokeStyle = c.line;
      ctx!.lineWidth = px;
      ctx!.stroke();
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(now - last, 100);
      last = now;
      if (!visible) return;
      const ease = still.matches ? 1 : 1 - Math.exp(-dt / 280);
      const { tilt } = globeBox(canvas!.clientWidth, canvas!.clientHeight, 1, decorative);
      const to = target.current;
      const was = moving;
      moving = Boolean(drag.current?.moved);
      const dz = to.zoom - zoom.current;
      if (Math.abs(dz) > 0.002) {
        zoom.current += dz * ease;
        moving = true;
      } else zoom.current = to.zoom;
      if (to.center && !drag.current) {
        const dx = shortestTurn(rot.current[0], -to.center[0]);
        const dy = -(to.center[1] - tilt) - rot.current[1];
        if (Math.abs(dx) + Math.abs(dy) > 0.03) {
          rot.current = [rot.current[0] + dx * ease, rot.current[1] + dy * ease];
          moving = true;
        }
      } else if (!drag.current) {
        const dy = -(HOME_LAT - tilt) - rot.current[1];
        if (home.current && Math.abs(dy) > 0.03) {
          rot.current = [rot.current[0], rot.current[1] + dy * ease];
          moving = true;
        }
        if (!still.matches && (decorative || (!lit.current && !inside.current))) {
          rot.current = [rot.current[0] + dt * SPEED * (decorative ? 0.6 : 1), rot.current[1]];
          moving = true;
        }
      }
      // зупинились — ще один кадр, уже з докладними контурами
      if (dirty.current || moving || was) {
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
  }, [shapes, countries, byNum, decorative, theme]);

  function hit(e: PointerEvent<HTMLCanvasElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const g = globeBox(box.width, box.height, zoom.current, decorative);
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const on = Math.hypot(x - g.x, y - g.y) <= g.r;
    const p = on
      ? geoOrthographic().translate([g.x, g.y]).scale(g.r).rotate([rot.current[0], rot.current[1]]).invert?.([x, y])
      : null;
    return { x, y, on, g, left: x > box.width - 240, shape: p && shapes ? (shapes.find((s) => geoContains(s.geo as never, p)) ?? null) : null };
  }
  const known = (s: Shape | null) => (s ? countries[byNum[s.id] ?? ''] : undefined);

  function move(e: PointerEvent<HTMLCanvasElement>) {
    const d = drag.current;
    const h = hit(e);
    inside.current = h.on;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.hypot(dx, dy) > 4) d.moved = true;
      if (!d.moved) return;
      const k = 180 / (Math.PI * h.g.r); // точка лишається під курсором
      rot.current = [d.rot[0] + dx * k, Math.max(-85, Math.min(100, d.rot[1] - dy * k))];
      target.current = { ...target.current, center: null };
      home.current = false;
      dirty.current = true;
      setTip(null);
      return;
    }
    const c = known(h.shape);
    e.currentTarget.classList.toggle('over', !!c);
    const id = h.shape?.id ?? null;
    if (id !== hover.current) {
      hover.current = id;
      dirty.current = true;
    }
    setTip(h.shape ? { name: c?.name ?? countryName(h.shape.id, h.shape.name), count: c?.indicators ?? 0, x: h.x, y: h.y, left: h.left } : null);
  }
  const leave = () => {
    inside.current = false;
    hover.current = null;
    dirty.current = true;
    setTip(null);
  };

  if (decorative) return <canvas ref={ref} aria-hidden="true" />;
  return (
    <div className="globe">
      <canvas
        ref={ref}
        role="img"
        aria-label={t('Глобус покриття даними. Список країн — у панелі «Країни».')}
        onPointerLeave={leave}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.classList.add('dragging');
          drag.current = { x: e.clientX, y: e.clientY, rot: rot.current, moved: false };
        }}
        onPointerMove={move}
        onPointerCancel={(e) => {
          e.currentTarget.classList.remove('dragging');
          drag.current = null;
          leave();
        }}
        onPointerUp={(e) => {
          e.currentTarget.classList.remove('dragging');
          const moved = drag.current?.moved;
          drag.current = null;
          if (e.pointerType !== 'mouse') leave(); // палець прибрали — курсора на кулі немає
          if (moved) return;
          const { shape } = hit(e);
          const c = known(shape);
          if (!shape || (c && c.code === selected)) onClear?.();
          else onSelect?.(c?.code ?? null, c?.name ?? countryName(shape.id, shape.name));
        }}
      />
      {tip && (
        <div className={tip.left ? 'map-tip left' : 'map-tip'} style={{ left: tip.x + (tip.left ? -14 : 14), top: tip.y + 14 }}>
          <strong>{tip.name}</strong>
          <div>{tip.count ? t('показників: {n}', { n: tip.count }) : t('даних немає')}</div>
        </div>
      )}
    </div>
  );
}
