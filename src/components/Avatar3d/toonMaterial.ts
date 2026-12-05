// ポートフォリオ（hisamikurita-portfoliosite-v2026 の shaders/toon/material.ts）から移植したトゥーンのマテリアル
import { BackSide, Color, Vector3, type Texture } from "three";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import { attribute, cameraPosition, dot, positionWorld, float, Fn, max, mix, normalLocal, normalView, normalWorld, positionLocal, pow, smoothstep, sRGBTransferOETF, texture, uniform, vec3, vec4 } from "three/tsl";

/**
 * @description トゥーンのマテリアルが使う uniform。値は使う側で書き換える
 */
export const createToonUniforms = () => ({
  /** 光の向き（ワールド座標、正規化しておく） */
  uLightDir: uniform(new Vector3(0, 1, 0)),
  /** 光が当たる側と影の側を分ける境目。法線と光の向きの内積がこれより大きいところを光の当たる側にする */
  uThreshold: uniform(0),
  /** 境目をぼかす幅。0 に近いほどくっきり分かれる */
  uSoftness: uniform(0),
  /** 0〜1 の sRGB。影の側に掛ける色。暗く、少し色味を付けると、塗り分けたアニメの影に見える */
  uShadowColor: uniform(new Color()),
  /** 0〜1 の sRGB。光の当たる側に掛ける色。白でテクスチャの色のまま。写真の中に置くときに、写真の日なたの色味へ寄せる */
  uLightColor: uniform(new Color(1, 1, 1)),
  /**
   * 0〜1 の sRGB。いちばん暗いところの色。黒（0）で何も変えず、上げると暗い色がここまで持ち上がる。
   * 写真の中に置くときに、写真のいちばん暗いところと黒の深さをそろえる
   */
  uBlackLevel: uniform(new Color(0, 0, 0)),
  /** 縁を明るくする強さ。輪郭の内側に細い光を入れて、背景から浮かせる */
  uRim: uniform(0),
  /** 縁の明るさの広がり。大きいほど縁の細いところだけが明るくなる */
  uRimPower: uniform(1),
  ...createToonPhotoUniforms(),
});

/**
 * @description トゥーンの 2 段の塗り分けを残したまま、フォトリアルな質感を重ねる層の uniform。
 * どれも 0 で今のトゥーンと同じ見た目になり、uPhoto で層をまとめて強めたり弱めたりする
 */
const createToonPhotoUniforms = () => ({
  /** フォトリアルの層をまとめて掛ける強さ（0〜1）。0 で今のトゥーンのまま */
  uPhoto: uniform(0),
  /** 光の当たる側の中に、なめらかな陰影のグラデーションを足す強さ。大きいほど丸みが出て、塗り分けの段が目立たなくなる */
  uSoftShade: uniform(0),
  /** 上からの環境光で、下を向いた面（あごの下、袖の下）をほんのり暗くする強さ */
  uAmbient: uniform(0),
  /** 0〜1 の sRGB。下を向いた面に掛ける色。青みを足すと、空の光が回り込んだ陰に見える */
  uGroundColor: uniform(new Color(0.8, 0.82, 0.95)),
  /** 肌が光を通す血色の強さ。光と影の境目に、赤みの帯を入れる */
  uSss: uniform(0),
  /** 血色の帯の幅。大きいほど境目から離れたところまで赤みが広がる */
  uSssWidth: uniform(0.35),
  /** 0〜1 の sRGB。血色の色 */
  uSssColor: uniform(new Color(1, 0.42, 0.38)),
  /** 鋭いハイライト（光の映り込み）の強さ。トゥーンらしく、ぼかさずにくっきり出す */
  uSpec: uniform(0),
  /** ハイライトの小ささ。大きいほど小さく鋭い点になる */
  uShininess: uniform(60),
  /** ハイライトのまわりに広がる、やわらかいつやの強さ */
  uSheen: uniform(0),
  /** 背景の色が人物に移る強さ。影の側ほど強く、背景から照り返した光が回り込んだように見せる */
  uEnv: uniform(0),
  /** 0〜1 の sRGB。背景の色。影の側と暗いところをこの色に寄せる */
  uEnvColor: uniform(new Color(0, 0.79, 1)),
  /** 斜めから見た縁に、空の色を映す強さ（フレネル） */
  uFresnel: uniform(0),
  /** 0〜1 の sRGB。縁に映す空の色 */
  uFresnelColor: uniform(new Color(0.75, 0.88, 1)),
});

type PhotoLayerInput = {
  /** 地の色（sRGB） */
  base: Node<"vec3">;
  /** 2 段に塗り分けたトゥーンの色 */
  toon: Node<"vec3">;
  /** 法線と光の向きの内積 */
  ndl: Node<"float">;
  /** 光の当たる側を 1、影の側を 0 にした値 */
  light: Node<"float">;
  /** false で、くっきりした光の点を入れない。髪に入れると、白い斑点が浮いて見えるため */
  hasGlint: boolean;
  uniforms: ReturnType<typeof createToonUniforms>;
};

/**
 * @description トゥーンの 2 段の塗り分けを残したまま、フォトリアルな質感を重ねる。
 * なめらかな陰影、上からの環境光の陰、肌の血色、光の映り込み、縁に映る空の色の順に重ねる
 */
const addPhotoLayers = ({ base, toon, ndl, light, hasGlint, uniforms }: PhotoLayerInput) => {
  const { uLightDir, uThreshold, uPhoto, uSoftShade, uAmbient, uGroundColor, uSss, uSssWidth, uSssColor, uSpec, uShininess, uSheen, uFresnel, uFresnelColor, uEnv, uEnvColor } = uniforms;
  // 光の当たる側の中に、なめらかな陰影を足して丸みを出す
  const soft = mix(float(0.8), float(1.06), smoothstep(-0.6, 1, ndl));
  let shaded: Node<"vec3"> = toon.mul(mix(float(1), soft, uSoftShade.mul(uPhoto)));
  // 上からの環境光。下を向いた面ほど uGroundColor に寄せて、接しているところの陰にする
  const sky = normalWorld.y.mul(0.5).add(0.5);
  shaded = shaded.mul(mix(vec3(1), mix(uGroundColor, vec3(1), sky), uAmbient.mul(uPhoto)));
  // 肌が光を通す血色。光と影の境目のまわりだけに、赤みを足す。
  // 肌だけに入れたいので、地の色が明るく赤みのある（肌色の）ところだけにかける
  const band = float(1).sub(smoothstep(0, uSssWidth, ndl.sub(uThreshold).abs()));
  const skin = smoothstep(0.04, 0.16, base.r.sub(base.b)).mul(smoothstep(0.55, 0.8, base.r));
  shaded = shaded.add(base.mul(uSssColor).mul(band).mul(skin).mul(uSss).mul(uPhoto).mul(0.5));

  // 背景の色の照り返し。影の側を背景の色に寄せ（掛け合わせて、地の色の濃さは保つ）、
  // 髪のような暗いところは背景の色で少し持ち上げて、黒がつぶれずに空気の色が乗って見えるようにする
  const env = uEnv.mul(uPhoto);
  const envTint = uEnvColor.mul(0.5).add(0.55);
  // 光の当たる側の肌は暖かい色のままにしたいので、照り返しはほとんど影の側だけに入れる
  const shadowSide = float(1).sub(light.mul(0.9));
  shaded = mix(shaded, shaded.mul(envTint), shadowSide.mul(env));
  const darkness = float(1).sub(smoothstep(0, 0.5, dot(shaded, vec3(0.299, 0.587, 0.114))));
  shaded = shaded.add(uEnvColor.mul(0.12).mul(darkness).mul(env));

  // 見る向き。光の映り込みと、縁に映る空の色に使う
  const view = cameraPosition.sub(positionWorld).normalize();
  const nv = max(dot(normalWorld, view), 0);

  // 光の映り込み。くっきりした点と、まわりのやわらかいつやの 2 つ。光の当たる側だけに入れる。
  // 肌は濡れて見えないよう、映り込みを弱めてさらっとさせる
  const half = uLightDir.add(view).normalize();
  const spec = pow(max(dot(normalWorld, half), 0), uShininess);
  const sheen = spec.mul(uSheen);
  const gloss = hasGlint ? smoothstep(0.45, 0.5, spec).mul(uSpec).add(sheen) : sheen;
  const matte = float(1).sub(skin.mul(0.85));
  shaded = shaded.add(gloss.mul(light).mul(matte).mul(uPhoto));

  // 斜めから見た縁に、空の色を映す
  const fresnel = pow(float(1).sub(nv), 3).mul(uFresnel).mul(uPhoto);
  shaded = mix(shaded, uFresnelColor, fresnel.mul(0.5));

  return shaded;
};

/**
 * @description キャラクターを、光が当たる側と影の側の 2 段にくっきり塗り分けるトゥーンのマテリアル。
 * ライトは使わず、法線と uLightDir から塗り分けるので、照明を置かなくても同じ見え方になる。
 * テクスチャの色はそのまま地の色に使い、sRGB のまま計算して出す（<Canvas> に flat と linear を付けて使う）
 * @param map 地の色のテクスチャ。色空間は SRGBColorSpace にしておく
 * @param options.hasPhoto true で、フォトリアルの質感を重ねる層（addPhotoLayers）をシェーダーに入れる
 * @param options.hasGlint false で、フォトリアルの層のうち、くっきりした光の点だけを入れない
 */
export const createToonMaterial = (map: Texture, uniforms = createToonUniforms(), { hasPhoto = false, hasGlint = true } = {}) => {
  const { uLightDir, uThreshold, uSoftness, uShadowColor, uLightColor, uBlackLevel, uRim, uRimPower } = uniforms;
  const material = new MeshBasicNodeMaterial();

  material.colorNode = Fn(() => {
    // three.js がテクスチャを線形に直して読むので、ほかの色と同じ sRGB に戻す
    const base = sRGBTransferOETF(texture(map).rgb) as Node<"vec3">;
    const ndl = dot(normalWorld, uLightDir);
    const light = smoothstep(uThreshold.sub(uSoftness), uThreshold.add(uSoftness), ndl);
    const toon = mix(base.mul(uShadowColor), base.mul(uLightColor), light);

    // フォトリアルの層は、使うときだけシェーダーに入れる。使わないときは今のトゥーンと同じ計算だけにする
    const shaded = hasPhoto ? addPhotoLayers({ base, toon, ndl, light, hasGlint, uniforms }) : toon;

    // 正面から外れた縁ほど明るくする。影の側には入れず、光の当たる側の縁だけを光らせる
    const rim = pow(float(1).sub(max(normalView.z, 0)), uRimPower)
      .mul(uRim)
      .mul(light);
    // 白はそのままに、黒だけを uBlackLevel まで持ち上げる
    return vec4(mix(uBlackLevel, vec3(1), shaded.add(rim)), 1);
  })();

  return Object.assign(material, { uniforms });
};

/** 輪郭線の太さに掛ける、頂点ごとの値の属性の名前 */
export const OUTLINE_MASK_ATTRIBUTE = "outlineMask";

/**
 * @description トゥーンの輪郭線のマテリアル。同じ形を法線の向きに少し膨らませて裏側だけを描き、まわりに線として見せる。
 * 骨で動かしたあとの位置と法線を膨らませるので、腕や首を動かしても線がついてくる。
 * hasWidthMask を付けると、形の `outlineMask` 属性（頂点ごとに 0〜1）を太さに掛ける。
 * 0 の頂点は膨らまずに表面と重なり、裏側しか描かないので線が出ない（顔のパーツの縁に線を出さないのに使う）
 */
export const createToonOutlineMaterial = ({ hasWidthMask = false } = {}) => {
  const uniforms = {
    /** 0〜1 の sRGB。線の色 */
    uColor: uniform(new Color()),
    /** 線の太さ（モデルの座標の長さ）。大きいほど太い */
    uWidth: uniform(0),
  };
  const material = new MeshBasicNodeMaterial({ side: BackSide });
  const width = hasWidthMask ? uniforms.uWidth.mul(attribute(OUTLINE_MASK_ATTRIBUTE, "float")) : uniforms.uWidth;
  material.positionNode = positionLocal.add(normalLocal.mul(width));
  material.colorNode = vec4(uniforms.uColor, 1);
  return Object.assign(material, { uniforms });
};
