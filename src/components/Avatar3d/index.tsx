import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { gsap } from "gsap";
import { CustomEase } from "gsap/dist/CustomEase";
import { cn } from "@/libs/tailwindMerge";

gsap.registerPlugin(CustomEase);

/** ポートフォリオ 2026 の EASING.transform と同じ、tailwind の ease-transform と同じ曲線 */
const EASE_TRANSFORM = CustomEase.create("avatarTransform", "M0,0 C0.43,0.05 0.17,1 1,1");

/**
 * 下からひょこっと出す動き。値は three.js の座標の長さ。
 * 沈めた位置から、行き過ぎずにそのまま決まった位置へ上がって止まる
 */
const PEEK = {
  /** 出す前に沈めておく量。頭のてっぺんまで丸の下へ隠れる深さにする。小さくすると、出す前から髪の先がのぞく */
  sink: 0.5,
  /** 出す時間（秒） */
  duration: 0.6,
  /** 丸がこの割合だけ画面に入ったら出す */
  threshold: 0.5,
} as const;

type Props = {
  className?: string;
  /**
   * true で、画面に入る前から three.js とモデルを読み込み、最初のコマを描いておく。
   * ヘッダーのように、あとから丸の中へ滑り込んでくる場所で、滑り込んだ瞬間に顔が映っているようにする
   */
  isPreloaded?: boolean;
  /** true で、丸が画面に入ったときに、アバターを下からひょこっと出す */
  hasPeek?: boolean;
};

/**
 * @description ポートフォリオ 2026 と同じ 3D のアバター。マウスの方へ顔を向ける。
 * three.js とモデル（3.5MB）は、画面に入ってから（isPreloaded のときはすぐに）読み込む。
 * 読み込むまでは地の色だけを見せ、描けなかったときは静止画（me.png）を見せる。画面の外にある間は描画を止める
 */
export const Avatar3d = ({ className, isPreloaded = false, hasPeek = false }: Props) => {
  const rootRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lookRef = useRef({ x: 0, y: 0 });
  const sinkRef = useRef(hasPeek ? PEEK.sink : 0);
  const [isReady, setIsReady] = useState(false);
  const [isFailed, setIsFailed] = useState(false);

  // 顔を向ける先を、丸の真ん中からマウスまでの向きで測る。画面の半分だけ離れると、いちばん大きく向く
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const handleMouseMove = (e: MouseEvent) => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return;
      const clamp = (v: number) => Math.min(Math.max(v, -1), 1);
      lookRef.current = {
        x: clamp((e.clientX - (rect.left + rect.width / 2)) / (window.innerWidth / 2)),
        y: clamp(-(e.clientY - (rect.top + rect.height / 2)) / (window.innerHeight / 2)),
      };
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  // three.js とモデルを読み込んで描き始め、画面の外にある間は描画を止める
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    let avatar: import("./scene").AvatarScene | null = null;
    let isVisible = false;
    let isCancelled = false;
    let isStarted = false;

    const start = async () => {
      if (isStarted) return;
      isStarted = true;
      try {
        const { createAvatarScene } = await import("./scene");
        if (isCancelled) return;
        const created = await createAvatarScene({ canvas, lookRef, sinkRef });
        if (isCancelled) {
          created.dispose();
          return;
        }
        avatar = created;
        avatar.setPaused(!isVisible);
        setIsReady(true);
      } catch {
        // WebGPU も WebGL2 も使えないときや、モデルを読み込めなかったときは、静止画を見せる
        if (!isCancelled) setIsFailed(true);
      }
    };

    // 先に読み込むときも、ページの表示を邪魔しないよう、ブラウザの手が空いてから始める
    let idleId: number | undefined;
    if (isPreloaded) {
      // Safari は requestIdleCallback を持たないので、少し待ってから始める
      idleId = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(start, { timeout: 2000 }) : window.setTimeout(start, 200);
    }

    const observer = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
      if (isVisible) start();
      avatar?.setPaused(!isVisible);
    });
    observer.observe(root);

    return () => {
      isCancelled = true;
      if (idleId !== undefined) {
        if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId);
        else window.clearTimeout(idleId);
      }
      observer.disconnect();
      avatar?.dispose();
      setIsReady(false);
    };
  }, [isPreloaded]);

  // 顔を読み込み終えて、丸が画面に入ったら、沈めておいたアバターを下からひょこっと出す。出すのはページを開いてから一度だけ
  useEffect(() => {
    const root = rootRef.current;
    if (!hasPeek || !isReady || !root) return;
    // 動きを減らす設定のときは沈めず、初めから決まった位置に置く
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      sinkRef.current = 0;
      return;
    }
    const sink = { value: sinkRef.current };
    let tween: gsap.core.Tween | null = null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry || entry.intersectionRatio < PEEK.threshold) return;
        observer.disconnect();
        tween = gsap.to(sink, {
          value: 0,
          duration: PEEK.duration,
          ease: EASE_TRANSFORM,
          onUpdate: () => {
            sinkRef.current = sink.value;
          },
        });
      },
      { threshold: PEEK.threshold },
    );
    observer.observe(root);
    return () => {
      observer.disconnect();
      tween?.kill();
    };
  }, [hasPeek, isReady]);

  return (
    <span ref={rootRef} className={cn("relative isolate block overflow-hidden rounded-full bg-primary", className)}>
      {/*
        地は primary のグラデーション。左上にオレンジがかった明るい色を差し、右下へ primary の赤に移す。
        グラデーションの板をゆっくり回したり縮めたりして、明るいところが丸の縁を行き来するようにする。
        板は丸と同じ大きさの正方形で、回しても丸の中は必ず覆う。動きを減らす設定のときは止める
      */}
      <span aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_left_top,#ffbf8f_5%,#f6926f_38%,#e06868_72%,#c9525a)] motion-safe:animate-avatar-bg" />
      {/* 静止画は背景が水色で、地の色と合わないので、3D を描けなかったときだけ見せる */}
      {isFailed && <Image src="/images/me.png" alt="" width={240} height={240} aria-hidden className="relative h-full w-full object-cover" />}
      {/* ひょこっと出すときは、アバターが丸の下に隠れているので、フェードせずにそのまま見せる */}
      <canvas ref={canvasRef} aria-hidden className={cn("absolute inset-0 h-full w-full", hasPeek ? (isReady ? "visible" : "invisible") : cn("opacity-0 transition-opacity duration-500", isReady && "opacity-100"))} />
    </span>
  );
};
