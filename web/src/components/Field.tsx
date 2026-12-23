import { useEffect, useRef } from "react";
import { FIELD_LENGTH, FIELD_WIDTH, ball, mostOpen, nearestDefender, position, target, type Spot } from "../lib/geometry";
import type { Play, Player } from "../lib/types";

export type ViewMode = "broadcast" | "top";

interface Props {
  play?: Play;
  /** Fractional frame (1..n_frames) read on every animation frame, so motion is smooth between the 10 Hz samples. */
  getFrame: () => number;
  /** For rows with no tracking: where to put the lines. */
  card?: { los: number | null; firstDown: number | null };
  offColor: string;
  defColor: string;
  endzones: [string, string]; // [offense's own end zone, the end zone it is driving toward]
  mode: ViewMode;
}

const HASH = [23.58, 29.72];
const C = {
  turf: "#6f85aa",
  turf2: "#7489ad",
  endzone: "#63799f",
  line: "rgba(255, 255, 255, 0.32)",
  lineStrong: "rgba(255, 255, 255, 0.62)",
  numbers: "rgba(255, 255, 255, 0.5)",
  los: "#ffffff",
  first: "#f2b33d",
  ink: "#ffffff",
  chip: "rgba(26, 33, 48, 0.88)",
  ball: "#8a5a2b",
};

interface Projector {
  (x: number, y: number, z?: number): { sx: number; sy: number; k: number };
}

/** Broadcast camera: a pinhole camera high behind the near sideline, pitched down at mid-field, panning in x.
 *  Top: plain orthographic all-22 view of the whole field. */
function projector(mode: ViewMode, W: number, H: number, camX: number): Projector {
  if (mode === "top") {
    const s = Math.min(W / (FIELD_LENGTH + 2), H / (FIELD_WIDTH + 2));
    const ox = (W - FIELD_LENGTH * s) / 2;
    const oy = (H - FIELD_WIDTH * s) / 2;
    return (x, y, z = 0) => ({ sx: ox + x * s, sy: oy + (FIELD_WIDTH - y) * s - z * s * 0.5, k: s });
  }
  const camY = -34;
  const h = 26;
  const aimY = FIELD_WIDTH / 2;
  const d0 = Math.hypot(aimY - camY, h);
  const cos = (aimY - camY) / d0;
  const sin = h / d0;
  const focal = (W * d0) / 62; // about 62 yards across at mid-field
  const cy = H * 0.3;
  return (x, y, z = 0) => {
    const dx = x - camX;
    const dy = y - camY;
    const depth = dy * cos + (h - z) * sin;
    const up = dy * sin + (z - h) * cos;
    const k = focal / depth;
    return { sx: W / 2 + dx * k, sy: cy - up * k, k };
  };
}

function lerpSpot(p: Player, f: number, n: number): Spot | null {
  const f0 = Math.max(1, Math.min(n, Math.floor(f)));
  const a = position(p, f0);
  if (!a) return null;
  const b = position(p, Math.min(n, f0 + 1));
  if (!b || !a.live || !b.live) return a;
  const t = Math.max(0, Math.min(1, f - f0));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, live: true };
}

function quad(ctx: CanvasRenderingContext2D, P: Projector, x0: number, x1: number, y0: number, y1: number) {
  const a = P(x0, y0), b = P(x1, y0), c = P(x1, y1), d = P(x0, y1);
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.lineTo(b.sx, b.sy);
  ctx.lineTo(c.sx, c.sy);
  ctx.lineTo(d.sx, d.sy);
  ctx.closePath();
}

function line(ctx: CanvasRenderingContext2D, P: Projector, x0: number, y0: number, x1: number, y1: number) {
  const a = P(x0, y0), b = P(x1, y1);
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.lineTo(b.sx, b.sy);
  ctx.stroke();
}

function drawField(ctx: CanvasRenderingContext2D, P: Projector, endzones: [string, string]) {
  for (let x = 10; x < 110; x += 5) {
    ctx.fillStyle = (x / 5) % 2 ? C.turf : C.turf2;
    quad(ctx, P, x, x + 5, 0, FIELD_WIDTH);
    ctx.fill();
  }
  ctx.fillStyle = C.endzone;
  quad(ctx, P, 0, 10, 0, FIELD_WIDTH);
  ctx.fill();
  quad(ctx, P, 110, 120, 0, FIELD_WIDTH);
  ctx.fill();

  ctx.lineWidth = 1;
  for (let x = 10; x <= 110; x += 5) {
    ctx.strokeStyle = x % 10 === 0 ? C.lineStrong : C.line;
    line(ctx, P, x, 0, x, FIELD_WIDTH);
  }
  ctx.strokeStyle = C.line;
  for (let x = 11; x < 110; x++) {
    if (x % 5 === 0) continue;
    for (const hy of HASH) line(ctx, P, x, hy - 0.35, x, hy + 0.35);
    line(ctx, P, x, 0.3, x, 0.9);
    line(ctx, P, x, FIELD_WIDTH - 0.9, x, FIELD_WIDTH - 0.3);
  }
  ctx.strokeStyle = C.lineStrong;
  ctx.lineWidth = 1.5;
  quad(ctx, P, 0, FIELD_LENGTH, 0, FIELD_WIDTH);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let x = 20; x <= 100; x += 10) {
    const label = String(50 - Math.abs(60 - x));
    for (const y of [9, FIELD_WIDTH - 9]) {
      const p = P(x, y);
      ctx.fillStyle = C.numbers;
      ctx.font = `500 ${Math.max(8, Math.min(30, p.k * 1.7))}px "Inter Variable", "Inter", sans-serif`;
      ctx.fillText(label, p.sx, p.sy);
    }
  }
  endzones.forEach((name, i) => {
    const p = P(i === 0 ? 5 : 115, FIELD_WIDTH / 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.24)";
    ctx.font = `600 ${Math.max(10, p.k * 4.2)}px "Inter Variable", "Inter", sans-serif`;
    ctx.save();
    ctx.translate(p.sx, p.sy);
    ctx.rotate(i === 0 ? -Math.PI / 2 : Math.PI / 2);
    ctx.fillText(name, 0, 0);
    ctx.restore();
  });
}

function chip(ctx: CanvasRenderingContext2D, text: string, sx: number, sy: number, accent?: string) {
  ctx.font = `500 12px "Inter Variable", "Inter", sans-serif`;
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = C.chip;
  ctx.fillRect(sx - w / 2, sy - 9, w, 18);
  if (accent) {
    ctx.fillStyle = accent;
    ctx.fillRect(sx - w / 2, sy - 9, 3, 18);
  }
  ctx.fillStyle = C.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, sx + (accent ? 1.5 : 0), sy + 0.5);
}

const short = (name: string) => {
  const parts = name.split(" ");
  return parts.length > 1 ? `${parts[0][0]}.${parts.slice(1).join(" ")}` : name;
};

function cameraTarget(play: Play | undefined, f: number, card?: Props["card"]): number {
  if (!play) return card?.los != null ? card.los + 8 : 60;
  if (f <= play.n_pre) return play.los + 7;
  const b = ball(play, f);
  return b ? Math.max(play.los + 4, b.x - 2) : play.land[0];
}

export function Field({ play, getFrame, card, offColor, defColor, endzones, mode }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cam = useRef({ x: 60, key: "" });
  const props = useRef({ play, card, offColor, defColor, endzones, mode, getFrame });
  props.current = { play, card, offColor, defColor, endzones, mode, getFrame };

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const el = canvas.current;
      const box = wrap.current;
      if (!el || !box) return;
      const { play, card, offColor, defColor, endzones, mode, getFrame } = props.current;
      const W = box.clientWidth;
      const H = Math.round(W * 0.47);
      const dpr = window.devicePixelRatio || 1;
      if (el.width !== W * dpr || el.height !== H * dpr) {
        el.width = W * dpr;
        el.height = H * dpr;
        el.style.height = `${H}px`;
      }
      const ctx = el.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // beyond the sidelines in the broadcast view: the same muted blue, a shade darker, so the card has no pale band
      ctx.fillStyle = C.endzone;
      ctx.fillRect(0, 0, W, H);

      const f = play ? Math.max(1, Math.min(play.n_frames, getFrame())) : 1;
      const key = play ? `${play.game_id}-${play.play_id}` : `card-${card?.los}`;
      const want = Math.max(22, Math.min(98, cameraTarget(play, f, card)));
      const dt = now - last;
      last = now;
      if (cam.current.key !== key || reduce) cam.current = { x: want, key };
      else cam.current.x += (want - cam.current.x) * (1 - Math.exp(-dt / 260));
      const P = projector(mode, W, H, cam.current.x);

      drawField(ctx, P, endzones);
      const los = play ? play.los : card?.los ?? null;
      const first = play ? play.los + play.ydstogo : card?.firstDown ?? null;
      ctx.lineWidth = 2.5;
      if (first != null && first < 110) {
        ctx.strokeStyle = C.first;
        line(ctx, P, first, 0, first, FIELD_WIDTH);
      }
      if (los != null && (play || card?.firstDown != null)) {
        ctx.strokeStyle = C.los;
        line(ctx, P, los, 0, los, FIELD_WIDTH);
      }
      if (!play) return;

      const thrown = f > play.n_pre;
      const tgt = target(play);
      const spots = play.players
        .map((p) => ({ p, s: lerpSpot(p, f, play.n_frames) }))
        .filter((d): d is { p: Player; s: Spot } => d.s != null);

      // landing spot, once the ball is out
      if (thrown) {
        const L = P(play.land[0], play.land[1]);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(L.sx, L.sy, 1.1 * L.k, 1.1 * L.k * (mode === "top" ? 1 : 0.42), 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // trail of the targeted receiver and the nearest defender, after the throw
      const near = thrown && tgt ? nearestDefender(play, tgt, Math.floor(f)) : null;
      if (thrown && tgt) {
        for (const [who, color] of [[tgt, "rgba(255,255,255,0.7)"], [near?.player, defColor]] as const) {
          if (!who) continue;
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 2;
          ctx.beginPath();
          let started = false;
          for (let k = Math.max(1, play.n_pre - 8); k <= f; k += 1) {
            const s = position(who, Math.min(Math.floor(k), play.n_frames));
            if (!s || !s.live) continue;
            const q = P(s.x, s.y);
            if (started) ctx.lineTo(q.sx, q.sy);
            else ctx.moveTo(q.sx, q.sy);
            started = true;
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }

      // separation line: receiver to nearest defender
      if (near && tgt) {
        const a = spots.find((d) => d.p === tgt)?.s;
        const b = spots.find((d) => d.p === near.player)?.s;
        if (a && b) {
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = C.ink;
          ctx.lineWidth = 1.5;
          line(ctx, P, a.x, a.y, b.x, b.y);
          ctx.setLineDash([]);
        }
      }

      // players, far to near so near ones overlap
      spots.sort((a, b) => b.s.y - a.s.y);
      for (const { p, s } of spots) {
        const g = P(s.x, s.y);
        const r = Math.max(4, 0.8 * g.k);
        const color = p.side === "off" ? offColor : defColor;
        if (mode === "broadcast") {
          ctx.fillStyle = "rgba(20, 30, 50, 0.22)";
          ctx.beginPath();
          ctx.ellipse(g.sx, g.sy, r, r * 0.4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        const c = mode === "broadcast" ? P(s.x, s.y, 0.9) : g;
        // tracked now: solid; holding its spot at the throw (not tracked in the air): hollow ring
        ctx.globalAlpha = 1;
        ctx.fillStyle = s.live ? color : "rgba(255, 255, 255, 0.35)";
        ctx.strokeStyle = !s.live ? color : thrown && p === tgt ? "#f2b33d" : "#ffffff";
        ctx.lineWidth = !s.live ? 2 : thrown && p === tgt ? 2.5 : 1.5;
        ctx.beginPath();
        if (p.role === "Passer") {
          ctx.moveTo(c.sx, c.sy - r * 1.15);
          ctx.lineTo(c.sx + r * 1.15, c.sy);
          ctx.lineTo(c.sx, c.sy + r * 1.15);
          ctx.lineTo(c.sx - r * 1.15, c.sy);
          ctx.closePath();
        } else ctx.arc(c.sx, c.sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // ball: not tracked, drawn from the release to the landing spot (see lib/geometry.ts)
      const b = ball(play, f);
      if (b) {
        if (thrown) {
          const qb = play.players.find((p) => p.role === "Passer");
          const rel = qb ? position(qb, play.n_pre) : null;
          if (rel) {
            ctx.setLineDash([2, 5]);
            ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
            ctx.lineWidth = 1.5;
            line(ctx, P, rel.x, rel.y, play.land[0], play.land[1]);
            ctx.setLineDash([]);
          }
        }
        const arc = Math.min(3.5, 1 + 0.06 * Math.hypot(play.land[0] - play.los, 1));
        const z = 1.4 + b.height * arc;
        const sh = P(b.x, b.y);
        const bp = P(b.x, b.y, mode === "top" ? b.height * 3 : z);
        if (thrown) {
          ctx.fillStyle = "rgba(20, 30, 50, 0.3)";
          ctx.beginPath();
          ctx.ellipse(sh.sx, sh.sy, Math.max(3, 0.35 * sh.k), Math.max(1.5, 0.14 * sh.k), 0, 0, Math.PI * 2);
          ctx.fill();
        }
        const br = Math.max(4, 0.36 * bp.k);
        ctx.fillStyle = C.ball;
        ctx.strokeStyle = "#fff4e6";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(bp.sx, bp.sy, br * 1.55, br, -0.45, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // labels
      const lift = (s: Spot) => P(s.x, s.y, mode === "broadcast" ? 3.2 : 0);
      if (!thrown) {
        const open = mostOpen(play, Math.floor(f), play.los);
        const s = open ? spots.find((d) => d.p === open.player)?.s : undefined;
        if (open && s) {
          const q = lift(s);
          chip(ctx, `Most open  ${open.yards.toFixed(1)} yd`, q.sx, q.sy - (mode === "top" ? 16 : 6), C.first);
        }
      } else if (tgt) {
        const s = spots.find((d) => d.p === tgt)?.s;
        if (s) {
          const q = lift(s);
          chip(ctx, short(tgt.name), q.sx, q.sy - (mode === "top" ? 16 : 6), offColor);
        }
        if (near) {
          const d = spots.find((x) => x.p === near.player)?.s;
          if (d) {
            const q = lift(d);
            chip(ctx, `${short(near.player.name)}  ${near.yards.toFixed(1)} yd`, q.sx, q.sy + (mode === "top" ? 18 : 30), defColor);
          }
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div ref={wrap} role="img" aria-label={play ? `Tracking view: ${play.description}` : "Field"}>
      <canvas ref={canvas} />
    </div>
  );
}
