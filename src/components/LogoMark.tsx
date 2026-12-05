import { useEffect, useRef } from "react";
import { cn } from "@/libs/tailwindMerge";

type Props = {
  className?: string;
  /** 描画するパーティクルの数。小さいサイズでは少なめにする */
  count?: number;
};

type Particle = {
  /** 周回半径 */
  radius: number;
  /** 周回面からの高さ */
  height: number;
  /** 周回面の傾き（rotateX） */
  tilt: number;
  /** 1周にかかる時間 (ms) */
  duration: number;
  /** 周回の開始位置 (ms) */
  offset: number;
  /** 明滅の周期 (ms) */
  blink: number;
  /** 粒ごとの大きさの倍率。小さい粒を多めにして、大小の差で奥行きと密度感を出す */
  sizeFactor: number;
};

// 元の CodePen と同じ単位（px）で計算し、描画時に canvas のサイズへ縮める
const PERSPECTIVE = 280;
// 奥側の粒は遠近で中央へ寄るので、そのぶん寄って見る。外側の粒は丸からはみ出して通り抜ける
const VIEW_SIZE = 700;
// 粒の大きさはシーンの縮尺とは別に、ロゴの直径に対する比率で決める
const PARTICLE_RATIO = 0.03;
const CONTAINER_ROTATE = (24 * Math.PI) / 180;
/** これより手前（視点寄り）に来た粒は描かない。視点に近づきすぎて巨大になるのを防ぐ */
const NEAR_LIMIT = PERSPECTIVE * 0.6;
/** NEAR_LIMIT の手前この距離を使って、粒を徐々に出し入れする */
const FADE_DEPTH = 80;

const createParticle = (): Particle => ({
  radius: 200 + Math.random() * 400,
  height: Math.random() * 500 - 250,
  tilt: (Math.random() * 45 * Math.PI) / 180,
  duration: 12000 + Math.random() * 28000,
  offset: Math.random() * 70000,
  blink: 3000 + Math.random() * 30000,
  sizeFactor: 0.35 + Math.random() ** 2 * 0.9,
});

/** いちばん奥（z = -600）での perspective。奥行きの割合を 0〜1 に直すのに使う */
const FAR_PERSPECTIVE = PERSPECTIVE / (PERSPECTIVE + 600);
/** 奥の粒が寄っていく色。背景のピンクになじむ色にする */
const FOG_COLOR = [244, 168, 178] as const;
/** 奥の粒をどれだけ大きくぼかすか（ぼけたぶん広がる） */
const FAR_BLUR_SCALE = 1.5;
/** 奥行きを何段階のスプライトで表すか。隣り合う 2 枚を混ぜて描くので、段差は見えない */
const DEPTH_LEVELS = 6;

/**
 * box-shadow の代わりに、光る粒を一度だけ描いて使い回す。
 * depth が 0 なら白くくっきり、1 なら霧の色でぼけた粒になる。
 */
const createSprite = (depth: number) => {
  const sprite = document.createElement("canvas");
  const s = 64;
  sprite.width = s;
  sprite.height = s;
  const ctx = sprite.getContext("2d");
  if (!ctx) return sprite;
  const [r, g, b] = [255, 255, 255].map((c, i) => Math.round(c + (FOG_COLOR[i] - c) * depth));
  // ぼけた粒ほど芯を小さくし、外側へなだらかに薄くする
  const core = 0.5 * (1 - depth) + 0.05 * depth;
  const gradient = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gradient.addColorStop(0, `rgba(${r},${g},${b},1)`);
  gradient.addColorStop(core, `rgba(${r},${g},${b},${1 - depth * 0.5})`);
  gradient.addColorStop(core + (1 - core) * 0.3, `rgba(${r},${g},${b},${0.7 - depth * 0.45})`);
  gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, s, s);
  return sprite;
};

/**
 * ロゴの丸。ピンクのグラデーションの中で、光る粒が傾いた縦軸のまわりを 3D で周回する。
 * サイズは className の width / height で決める。
 */
export const LogoMark = ({ className, count = 60 }: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const particles = Array.from({ length: count }, createParticle);
    const sprites = Array.from({ length: DEPTH_LEVELS }, (_, i) => createSprite(i / (DEPTH_LEVELS - 1)));
    const cosC = Math.cos(CONTAINER_ROTATE);
    const sinC = Math.sin(CONTAINER_ROTATE);
    let size = 0;
    let rafId = 0;
    let isVisible = true;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      size = canvas.clientWidth;
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (time: number) => {
      ctx.clearRect(0, 0, size, size);
      // 重なった粒どうしが明るく足し合わさるようにして、光っている感じを強める
      ctx.globalCompositeOperation = "lighter";
      const scale = size / VIEW_SIZE;
      // 小さいサイズでも粒が消えないよう、最低限の大きさを保つ
      const baseRadius = Math.max(size * PARTICLE_RATIO, 0.8);
      const center = size / 2;

      for (const p of particles) {
        // rotateY(θ) · rotateX(tilt) · translate(radius, height)
        const theta = (((time + p.offset) % p.duration) / p.duration) * Math.PI * 2;
        const y = p.height * Math.cos(p.tilt);
        const z0 = p.height * Math.sin(p.tilt);
        const x = p.radius * Math.cos(theta) + z0 * Math.sin(theta);
        const z = -p.radius * Math.sin(theta) + z0 * Math.cos(theta);

        // 視点に近づきすぎた粒は描かない
        if (z >= NEAR_LIMIT) continue;
        const perspective = PERSPECTIVE / (PERSPECTIVE - z);

        // コンテナの rotate(24deg)
        const px = (x * cosC - y * sinC) * perspective;
        const py = (x * sinC + y * cosC) * perspective;

        const blink = ((time + p.offset) % p.blink) / p.blink;
        // 境目で急に現れたり消えたりしないよう、境目に近いほど透明にする
        const fade = Math.min((NEAR_LIMIT - z) / FADE_DEPTH, 1);
        const easedFade = fade * fade * (3 - 2 * fade);
        // 奥にある粒ほど暗くして、奥行きを感じやすくする（perspective は奥ほど小さく、手前では 1 を超える）
        const depthAlpha = Math.min(0.25 + 0.75 * perspective, 1);
        const alpha = (0.8 + 0.2 * Math.cos(blink * Math.PI * 2)) * easedFade * depthAlpha;

        // 奥行きの割合（手前〜中心が 0、いちばん奥が 1）。奥ほどぼかし、霧の色に寄せる
        const depth = Math.min(Math.max((1 - perspective) / (1 - FAR_PERSPECTIVE), 0), 1);
        // スプライトは中心の不透明部分が半径の半分なので 2 倍で描く。ぼけた粒はそのぶん広げる
        const r = baseRadius * p.sizeFactor * perspective * 2 * (1 + (FAR_BLUR_SCALE - 1) * depth);

        // 粒そのものも縦軸まわりに回転させる（CodePen の .particle の rotateY 0→180deg）。
        // 周回の角度と合わせた向きで、円盤が横につぶれて見える。真横を向いても消えきらないよう下限を置く
        const spin = blink * Math.PI;
        const flatten = Math.max(Math.abs(Math.cos(theta + spin)), 0.4);
        ctx.save();
        ctx.translate(center + px * scale, center + py * scale);
        ctx.rotate(CONTAINER_ROTATE);
        ctx.scale(flatten, 1);

        // 隣り合う 2 段階のスプライトを混ぜて、段差なく変化させる
        const level = depth * (DEPTH_LEVELS - 1);
        const lower = Math.floor(level);
        const mix = level - lower;
        ctx.globalAlpha = alpha * (1 - mix);
        ctx.drawImage(sprites[lower], -r, -r, r * 2, r * 2);
        if (mix > 0) {
          ctx.globalAlpha = alpha * mix;
          ctx.drawImage(sprites[lower + 1], -r, -r, r * 2, r * 2);
        }
        ctx.restore();
      }
    };

    const tick = (time: number) => {
      draw(time);
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      cancelAnimationFrame(rafId);
      if (!reduceMotion && isVisible) rafId = requestAnimationFrame(tick);
    };

    resize();
    draw(0);
    start();

    const resizeObserver = new ResizeObserver(() => {
      resize();
      draw(performance.now());
    });
    resizeObserver.observe(canvas);

    // 画面外にあるときは止める
    const intersectionObserver = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
      if (isVisible) start();
      else cancelAnimationFrame(rafId);
    });
    intersectionObserver.observe(canvas);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
    };
  }, [count]);

  return (
    <span aria-hidden className={cn("relative block overflow-hidden rounded-full bg-[radial-gradient(ellipse_at_left_top,#fdb7b9_20%,#de5d6f_50%,#b1414d)]", className)}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {/* 左上のハイライトと右下の陰で、粒が球の中を回っているように見せる */}
      <span className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle_at_30%_25%,rgba(255,255,255,0.2),rgba(255,255,255,0)_40%),radial-gradient(circle_at_40%_35%,rgba(120,20,40,0)_55%,rgba(120,20,40,0.3))]" />
    </span>
  );
};
