// ポートフォリオ（hisamikurita-portfoliosite-v2026 の components/avatar-3d/model.tsx）のアバターを、R3F を使わずに three.js だけで描く。
// このブログは React 18 で R3F 9 を入れられないので、Canvas とレンダーループを自前で持つ
import { type Bone, BufferAttribute, Color, type BufferGeometry, Group, LinearSRGBColorSpace, type Material, type MeshStandardMaterial, NoToneMapping, type Object3D, PerspectiveCamera, Quaternion, Scene, SkinnedMesh, SRGBColorSpace, Timer, Vector3 } from "three";
import { WebGPURenderer } from "three/webgpu";
import { uniform } from "three/tsl";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { createToonMaterial, createToonOutlineMaterial, createToonUniforms, OUTLINE_MASK_ATTRIBUTE } from "./toonMaterial";

const MODEL_PATH = "/models/avatar.glb";
const DRACO_PATH = "/draco/";

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);

/** モデルの大きさ。Charakuru で作ったモデルは身長が 1.55 あるので、ポートフォリオと同じく 1.2 まで縮める */
const MODEL_SCALE = 1.2 / 1.55;

/**
 * 顔と肩を映すカメラ。y は映す真ん中の高さ（縮めたあとの頭は y が 0.91〜1.20 にある）。
 * z を小さくすると顔が大きく映る。もとのプロフィール画像（me.png）と同じく、肩まで入る大きさにする
 */
const CAMERA = { position: [0, 1.02, 1.4] as const, fov: 20 };

/** 顔をマウスへ向ける角度の倍率。丸が小さいので、ポートフォリオの左上の丸と同じく大きめに向ける */
const LOOK_SCALE = 1.6;

/** T ポーズで書き出したモデルの腕を下ろす角度（ラジアン）。1.57 で真下だが、厚手の上着に腕が埋まるので少し開く */
const ARM_DOWN = 1.25;

// トゥーンの塗り分けと輪郭線（ポートフォリオと同じ値）
const TOON = {
  lightDirection: new Vector3(0.6, 0.9, 0.7).normalize(),
  threshold: -0.3,
  faceThreshold: -0.7,
  softness: 0.02,
  /** 影の側に掛ける色。ポートフォリオは水色の背景に合わせて青みを足していたが、このサイトは赤（primary）の背景なので赤みを足す */
  shadowColor: [0.92, 0.77, 0.79] as [number, number, number],
  rim: 0.12,
  rimPower: 4,
  outlineWidth: 0.0045,
  outlineColor: [0.12, 0.12, 0.14] as [number, number, number],
} as const;

/** トゥーンの塗り分けに重ねる、フォトリアルな質感の値（ポートフォリオの photo-look.ts と同じ値） */
const PHOTO = {
  photo: 0.66,
  softShade: 0.8,
  ambient: 0.6,
  sss: 0.9,
  sssWidth: 0.35,
  spec: 0.25,
  shininess: 140,
  sheen: 0.05,
  env: 0.45,
  /** 背景の色が影の側に移る色。丸の背景と同じ、このサイトの primary（tailwind.config.js） */
  envColor: "#D46666",
  fresnel: 0.2,
} as const;

/** 表情のモーフで動く量がこれを超える頂点を、目・眉・口とみなして輪郭線を消す */
const FACE_PART_MOVE = 0.0001;

/** 顔とその輪郭線を描く順。体や髪より後に、線、顔の順で描き、顔の中に入った線を顔で塗り消す */
const FACE_RENDER_ORDER = { outline: 1, mesh: 2 } as const;

// 前髪の揺れ
const BANGS = {
  stiffness: 60,
  damping: 7,
  turnFollow: 0.12,
  nodFollow: 0.25,
  maxSide: 0.12,
  maxFront: 0.15,
  tipBend: 0.6,
} as const;

/** こめかみの毛束は揺らさないよう、真ん中からこの範囲より外の頂点を前髪の骨から外す */
const BANGS_TEMPLE = { from: 0.04, to: 0.1 } as const;

// まばたき
const BLINK_MORPH = "EA_blink";
const BLINK = { interval: [2.5, 5] as const, duration: 0.16 };

const HAIR_MESH = "Hair";

const lerp = (from: number, to: number, alpha: number) => from + (to - from) * alpha;
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const v = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return v * v * (3 - 2 * v);
};

// モデルは一度だけ読み込み、置くところごとに骨ごと複製する（形とテクスチャは共有する）
let gltfPromise: Promise<GLTF> | null = null;
const loadAvatar = () => {
  if (!gltfPromise) {
    const draco = new DRACOLoader().setDecoderPath(DRACO_PATH);
    gltfPromise = new GLTFLoader().setDRACOLoader(draco).loadAsync(MODEL_PATH);
    gltfPromise.catch(() => {
      gltfPromise = null;
    });
  }
  return gltfPromise;
};

/** 顔の形に、輪郭線の太さに掛ける値（目・眉・口は 0、それ以外は 1）の属性を足す */
const addFaceOutlineMask = (geometry: BufferGeometry) => {
  if (geometry.getAttribute(OUTLINE_MASK_ATTRIBUTE)) return;
  const count = geometry.getAttribute("position").count;
  const mask = new Float32Array(count).fill(1);
  geometry.morphAttributes.position?.forEach((target) => {
    for (let i = 0; i < count; i++) {
      if (Math.hypot(target.getX(i), target.getY(i), target.getZ(i)) > FACE_PART_MOVE) mask[i] = 0;
    }
  });
  geometry.setAttribute(OUTLINE_MASK_ATTRIBUTE, new BufferAttribute(mask, 1));
};

/** こめかみの頂点に掛かっている前髪の骨の重みを動かない骨へ移し、前髪の真ん中だけが揺れるようにする */
const pinTempleHair = (mesh: SkinnedMesh) => {
  const { geometry, skeleton } = mesh;
  if (geometry.userData.isTemplePinned) return;
  geometry.userData.isTemplePinned = true;
  const isBang = skeleton.bones.map((bone) => bone.name.startsWith("Hair_Front"));
  const position = geometry.getAttribute("position");
  const skinIndex = geometry.getAttribute("skinIndex");
  const skinWeight = geometry.getAttribute("skinWeight");
  const toRaw = (i: number, slot: number) => Math.round(skinWeight.getComponent(i, slot) * 255);
  for (let i = 0; i < position.count; i++) {
    const pin = smoothstep(BANGS_TEMPLE.from, BANGS_TEMPLE.to, Math.abs(position.getX(i)));
    if (pin === 0) continue;
    let staticSlot = -1;
    for (let slot = 0; slot < 4; slot++) {
      if (toRaw(i, slot) > 0 && !isBang[skinIndex.getComponent(i, slot)]) {
        staticSlot = slot;
        break;
      }
    }
    if (staticSlot < 0) continue;
    let moved = 0;
    for (let slot = 0; slot < 4; slot++) {
      const raw = toRaw(i, slot);
      if (raw === 0 || !isBang[skinIndex.getComponent(i, slot)]) continue;
      const kept = Math.round(raw * (1 - pin));
      moved += raw - kept;
      skinWeight.setComponent(i, slot, kept / 255);
    }
    skinWeight.setComponent(i, staticSlot, (toRaw(i, staticSlot) + moved) / 255);
  }
  skinWeight.needsUpdate = true;
};

type BoneState = { bone: Bone; rest: Quaternion };

const parentQuat = new Quaternion();
const worldRot = new Quaternion();
const tmpQuat = new Quaternion();

/** ボーンを「アバターから見た軸」（X が左右、Y が上下、Z が前後）で回す。親の向きを打ち消してから回転を掛ける */
const rotateBone = ({ bone, rest }: BoneState, rotations: [Vector3, number][]) => {
  bone.parent?.getWorldQuaternion(parentQuat);
  worldRot.identity();
  for (const [axis, angle] of rotations) worldRot.premultiply(tmpQuat.setFromAxisAngle(axis, angle));
  bone.quaternion.copy(parentQuat).invert().multiply(worldRot).multiply(parentQuat).multiply(rest);
  bone.updateMatrixWorld(true);
};

/** トゥーンのマテリアルへ替え、同じ骨で動く輪郭線の殻を重ねる */
const applyToon = (scene: Object3D) => {
  const uniforms = createToonUniforms();
  uniforms.uLightDir.value.copy(TOON.lightDirection);
  uniforms.uThreshold.value = TOON.threshold;
  uniforms.uSoftness.value = TOON.softness;
  uniforms.uShadowColor.value.setRGB(...TOON.shadowColor);
  uniforms.uRim.value = TOON.rim;
  uniforms.uRimPower.value = TOON.rimPower;
  uniforms.uPhoto.value = PHOTO.photo;
  uniforms.uSoftShade.value = PHOTO.softShade;
  uniforms.uAmbient.value = PHOTO.ambient;
  uniforms.uSss.value = PHOTO.sss;
  uniforms.uSssWidth.value = PHOTO.sssWidth;
  uniforms.uSpec.value = PHOTO.spec;
  uniforms.uShininess.value = PHOTO.shininess;
  uniforms.uSheen.value = PHOTO.sheen;
  uniforms.uFresnel.value = PHOTO.fresnel;
  uniforms.uEnv.value = PHOTO.env;
  // シェーダーは sRGB のまま計算するので、three.js が線形に直した色を戻して渡す
  uniforms.uEnvColor.value.set(PHOTO.envColor).convertLinearToSRGB();
  uniforms.uFresnelColor.value.copy(uniforms.uEnvColor.value).lerp(new Color(1, 1, 1), 0.6);
  const faceUniforms = { ...uniforms, uThreshold: uniform(TOON.faceThreshold) };

  const outlineMaterial = createToonOutlineMaterial();
  const faceOutlineMaterial = createToonOutlineMaterial({ hasWidthMask: true });
  faceOutlineMaterial.depthWrite = false;
  const hairOutlineMaterial = createToonOutlineMaterial();
  hairOutlineMaterial.depthWrite = false;
  const outlineMaterials = [outlineMaterial, faceOutlineMaterial, hairOutlineMaterial];
  outlineMaterials.forEach(({ uniforms: outlineUniforms }) => {
    outlineUniforms.uWidth.value = TOON.outlineWidth;
    outlineUniforms.uColor.value.setRGB(...TOON.outlineColor);
  });

  const skinnedMeshes: SkinnedMesh[] = [];
  scene.traverse((obj) => {
    if (obj instanceof SkinnedMesh) skinnedMeshes.push(obj);
  });
  const toonMaterials: Material[] = [];
  for (const mesh of skinnedMeshes) {
    const map = (mesh.material as MeshStandardMaterial).map;
    if (!map) continue;
    map.colorSpace = SRGBColorSpace;
    const hasFaceMorphs = !!mesh.geometry.morphAttributes.position?.length;
    const isHair = mesh.name === HAIR_MESH;
    const toonMaterial = createToonMaterial(map, hasFaceMorphs ? faceUniforms : uniforms, { hasPhoto: true, hasGlint: !isHair });
    mesh.material = toonMaterial;
    toonMaterials.push(toonMaterial);
    if (hasFaceMorphs) addFaceOutlineMask(mesh.geometry);
    const outline = new SkinnedMesh(mesh.geometry, isHair ? hairOutlineMaterial : hasFaceMorphs ? faceOutlineMaterial : outlineMaterial);
    if (isHair) outline.renderOrder = -1;
    if (hasFaceMorphs) {
      outline.renderOrder = FACE_RENDER_ORDER.outline;
      mesh.renderOrder = FACE_RENDER_ORDER.mesh;
    }
    outline.bind(mesh.skeleton, mesh.bindMatrix);
    outline.position.copy(mesh.position);
    outline.quaternion.copy(mesh.quaternion);
    outline.scale.copy(mesh.scale);
    outline.frustumCulled = false;
    outline.morphTargetInfluences = mesh.morphTargetInfluences;
    outline.morphTargetDictionary = mesh.morphTargetDictionary;
    mesh.parent?.add(outline);
  }
  return () => [...toonMaterials, ...outlineMaterials].forEach((material) => material.dispose());
};

export type AvatarSceneOptions = {
  canvas: HTMLCanvasElement;
  /** 顔を向ける先（-1〜1、右と上が正）。毎フレーム読む */
  lookRef: { current: { x: number; y: number } };
  /** 顔を下へ沈める量（three.js の座標の長さ）。毎フレーム読み、その分だけカメラを上げる。下からひょこっと出す動きに使う */
  sinkRef?: { current: number };
};

export type AvatarScene = {
  /** 描画を止めたり再開したりする。画面の外にある間は止める */
  setPaused: (isPaused: boolean) => void;
  dispose: () => void;
};

/**
 * @description canvas にアバターの顔と肩を描き、マウスの方へ顔を向け、まばたきさせる。
 * WebGPU に対応していないブラウザでは、three.js が自動で WebGL2 に切り替える
 */
export const createAvatarScene = async ({ canvas, lookRef, sinkRef }: AvatarSceneOptions): Promise<AvatarScene> => {
  const renderer = new WebGPURenderer({ canvas, alpha: true, antialias: true });
  // シェーダーが sRGB のまま色を出すので、変換もトーンマッピングもしない
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const [gltf] = await Promise.all([loadAvatar(), renderer.init()]);

  const scene = new Scene();
  const camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 10);
  camera.position.set(...CAMERA.position);

  const avatar = cloneSkinned(gltf.scene);
  avatar.traverse((obj) => {
    obj.frustumCulled = false;
    if (obj instanceof SkinnedMesh && obj.name === HAIR_MESH) pinTempleHair(obj);
  });
  const root = new Group();
  root.scale.setScalar(MODEL_SCALE);
  root.add(avatar);
  scene.add(root);
  root.updateMatrixWorld(true);
  const disposeToon = applyToon(avatar);

  const find = (name: string): BoneState | undefined => {
    const bone = avatar.getObjectByName(name) as Bone | undefined;
    return bone ? { bone, rest: bone.quaternion.clone() } : undefined;
  };
  const bones = {
    head: find("head"),
    neck: find("neck"),
    spine: find("spine"),
    leftArm: find("upper_armL"),
    rightArm: find("upper_armR"),
    bangs: (["L", "R"] as const).flatMap((side) => {
      const bangRoot = find(`Hair_Front${side}_1`);
      const tip = find(`Hair_Front${side}_2`);
      return bangRoot && tip ? [{ root: bangRoot, tip }] : [];
    }),
  };
  const faces: SkinnedMesh[] = [];
  avatar.traverse((obj) => {
    if (obj instanceof SkinnedMesh && obj.morphTargetDictionary?.[BLINK_MORPH] !== undefined) faces.push(obj);
  });

  const resize = () => {
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth === 0 || clientHeight === 0) return;
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
  };
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);

  const look = { x: lookRef.current.x, y: lookRef.current.y };
  const bangs = { side: 0, sideVelocity: 0, front: 0, frontVelocity: 0, prev: null as { yaw: number; pitch: number } | null };
  let nextBlink: number = BLINK.interval[0];

  /** 前髪を、マウスを追って動く顔に遅れてついてくるばねで揺らす */
  const swayBangs = (delta: number, yaw: number, pitch: number) => {
    const dt = Math.min(delta, 1 / 30);
    const prev = bangs.prev ?? { yaw, pitch };
    const yawRate = dt > 0 ? (yaw - prev.yaw) / dt : 0;
    const nodRate = dt > 0 ? (pitch - prev.pitch) / dt : 0;
    bangs.prev = { yaw, pitch };
    const sideTarget = Math.max(-BANGS.maxSide, Math.min(BANGS.maxSide, -yawRate * BANGS.turnFollow));
    const frontTarget = Math.max(0, Math.min(BANGS.maxFront, nodRate * BANGS.nodFollow));
    bangs.sideVelocity += (BANGS.stiffness * (sideTarget - bangs.side) - BANGS.damping * bangs.sideVelocity) * dt;
    bangs.side += bangs.sideVelocity * dt;
    bangs.frontVelocity += (BANGS.stiffness * (frontTarget - bangs.front) - BANGS.damping * bangs.frontVelocity) * dt;
    bangs.front = Math.max(0, bangs.front + bangs.frontVelocity * dt);
    for (const { root: bangRoot, tip } of bones.bangs) {
      rotateBone(bangRoot, [
        [AXIS_Z, bangs.side],
        [AXIS_X, -bangs.front],
      ]);
      rotateBone(tip, [
        [AXIS_Z, bangs.side * BANGS.tipBend],
        [AXIS_X, -bangs.front * BANGS.tipBend],
      ]);
    }
  };

  const timer = new Timer();
  // タブが隠れている間の時間を飛ばす
  timer.connect(document);
  const update = () => {
    timer.update();
    const t = timer.getElapsed();
    const delta = timer.getDelta();

    // まばたき
    if (t > nextBlink + BLINK.duration) {
      const [min, max] = BLINK.interval;
      nextBlink = t + min + Math.random() * (max - min);
    }
    const blinkPhase = (t - nextBlink) / BLINK.duration;
    const blink = blinkPhase >= 0 && blinkPhase <= 1 ? Math.sin(blinkPhase * Math.PI) : 0;
    for (const face of faces) face.morphTargetInfluences![face.morphTargetDictionary![BLINK_MORPH]] = blink;

    // 腕は T ポーズから下ろす（左腕は +X 側に伸びているので Z 軸の負の向き、右腕はその逆）
    if (bones.leftArm) rotateBone(bones.leftArm, [[AXIS_Z, -ARM_DOWN]]);
    if (bones.rightArm) rotateBone(bones.rightArm, [[AXIS_Z, ARM_DOWN]]);

    // 顔がマウスを追いかける（背骨・首・頭で分担）
    const alpha = 1 - Math.exp(-3 * delta);
    look.x = lerp(look.x, lookRef.current.x, alpha);
    look.y = lerp(look.y, lookRef.current.y, alpha);
    const yaw = look.x * 0.3 * LOOK_SCALE;
    const pitch = -look.y * 0.15 * LOOK_SCALE;
    if (bones.spine) rotateBone(bones.spine, [[AXIS_Y, yaw * 0.2]]);
    if (bones.neck)
      rotateBone(bones.neck, [
        [AXIS_Y, yaw * 0.3],
        [AXIS_X, pitch * 0.4],
      ]);
    if (bones.head)
      rotateBone(bones.head, [
        [AXIS_Y, yaw * 0.5],
        [AXIS_X, pitch * 0.6],
      ]);
    if (bones.bangs.length > 0) swayBangs(delta, yaw, pitch);

    camera.position.y = CAMERA.position[1] + (sinkRef?.current ?? 0);
    renderer.render(scene, camera);
  };

  let isDisposed = false;
  const setPaused = (isPaused: boolean) => {
    if (isDisposed) return;
    if (isPaused) {
      renderer.setAnimationLoop(null);
    } else {
      timer.reset();
      renderer.setAnimationLoop(update);
    }
  };
  // 最初のコマを描いてから返し、見えた瞬間に空の Canvas が映らないようにする
  update();
  setPaused(false);

  return {
    setPaused,
    dispose: () => {
      isDisposed = true;
      renderer.setAnimationLoop(null);
      resizeObserver.disconnect();
      timer.dispose();
      disposeToon();
      renderer.dispose();
    },
  };
};
