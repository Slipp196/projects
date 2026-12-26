import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { SPECTRUM_BANDS } from '../audio/beatEngine';

export interface LiveAudioRefs {
  sub: number;
  kick: number;
  mid: number;
  high: number;
  energy: number;
  kickCount: number;
  spectrum: Float32Array;
}

interface BlackFabricCanvasProps {
  liveAudioRef: MutableRefObject<LiveAudioRefs>;
  pulseOriginRef: MutableRefObject<[number, number]>;
  accentTintRef: MutableRefObject<[number, number, number]>;
  bannerUrl: string | null;
  bannerVisibility: number; // 0.1..1
}

const VERTEX_SHADER = /* glsl */ `
  uniform sampler2D uHeightMap;
  uniform sampler2D uSpectrumTex;
  uniform float uTime;
  uniform float uSub;
  uniform float uKick;
  uniform float uMid;
  uniform float uHigh;
  uniform vec2 uPulseOrigin;
  uniform float uScrollNorm;
  uniform vec2 uAspectScale;

  varying vec2 vUv;
  varying vec2 vFabricUv;
  varying vec3 vWorldPos;
  varying vec3 vDrapeNormal;
  varying float vSimHeight;
  varying float vStretch;
  varying float vSpecCrest;

  float drapeField(vec2 p, float t) {
    float f = 0.0;
    f += sin(p.x * 2.0 + p.y * 1.35 + t * 0.20) * 0.34;
    f += sin(p.x * 3.7 - p.y * 2.5 - t * 0.14 + 1.3) * 0.16;
    f += cos(p.x * 1.2 - p.y * 3.0 + t * 0.17) * 0.21;
    f += sin((p.x + p.y) * 5.0 + t * 0.10) * 0.055;
    float subSwell = uSub * 0.34 * sin(p.x * 2.8 - p.y * 2.1 - t * 2.8);
    float midRipple = uMid * 0.18 * sin(p.x * 6.5 + p.y * 4.8 + t * 3.6);
    return (f + subSwell + midRipple) * 0.17;
  }

  void main() {
    vUv = uv;
    vFabricUv = (uv - 0.5) * uAspectScale + 0.5;

    vec4 sim = texture2D(uHeightMap, uv);
    float simH = (sim.b - 0.5) * 2.0;
    vec2 simSlope = (sim.rg - 0.5) * 2.0;
    float simStretch = sim.a;

    vec2 originOnScreen = vec2(uPulseOrigin.x, uPulseOrigin.y + uScrollNorm);
    vec2 originUv = (originOnScreen - 0.5) / 1.18 + 0.5;
    vec2 dp = (uv - originUv) * uAspectScale;
    float dist = length(dp);
    float ang = atan(dp.y, dp.x);
    float symFreq = clamp(abs(ang) / 3.14159265, 0.01, 0.99);
    float bandAmp = texture2D(uSpectrumTex, vec2(symFreq, 0.5)).r;

    float horizFreq = clamp(abs((uv.x - 0.5) * 1.18) * 2.0, 0.01, 0.99);
    float horizAmp = texture2D(uSpectrumTex, vec2(horizFreq, 0.5)).r;

    float crestPos = 0.22 + bandAmp * 0.32 + uSub * 0.08;
    float crestRidge = exp(-pow(dist - crestPos, 2.0) * 26.0) * (0.28 + bandAmp * 0.85);
    float fullCurtainWave = sin(dist * 10.0 - uTime * (2.6 + uSub * 2.0)) * exp(-dist * 1.45) * (uSub * 0.22 + uKick * 0.16);
    float freqCurtain = horizAmp * sin(uv.y * 9.0 + uTime * 2.4) * 0.11;

    float audioZ = crestRidge * 0.28 + fullCurtainWave + freqCurtain;

    float eps = 0.016;
    float d0 = drapeField(vFabricUv, uTime);
    float dx = drapeField(vFabricUv + vec2(eps, 0.0), uTime) - d0;
    float dy = drapeField(vFabricUv + vec2(0.0, eps), uTime) - d0;

    vec3 displaced = position;
    displaced.x -= simSlope.x * 0.055 + dx * 0.20;
    displaced.y -= simSlope.y * 0.055 + dy * 0.20;
    displaced.z += d0 * 1.05 + simH * 0.58 + audioZ;

    vSimHeight = simH + audioZ * 1.25;
    vStretch = simStretch;
    vSpecCrest = crestRidge * bandAmp;
    vDrapeNormal = normalize(vec3(-(dx / eps) * 0.38, -(dy / eps) * 0.38, 1.0));

    vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uHeightMap;
  uniform sampler2D uSpectrumTex;
  uniform sampler2D uBannerTex;
  uniform float uHasBanner;
  uniform float uBannerAspect;
  uniform float uBannerVisibility;
  uniform float uTime;
  uniform float uSub;
  uniform float uKick;
  uniform float uMid;
  uniform float uHigh;
  uniform float uEnergy;
  uniform float uRingA;
  uniform float uRingB;
  uniform float uRingC;
  uniform vec2 uPulseOrigin;
  uniform float uScrollNorm;
  uniform vec2 uPointer;
  uniform vec2 uDrawingSize;
  uniform vec2 uAspectScale;
  uniform vec3 uBackTint;

  varying vec2 vUv;
  varying vec2 vFabricUv;
  varying vec3 vWorldPos;
  varying vec3 vDrapeNormal;
  varying float vSimHeight;
  varying float vStretch;
  varying float vSpecCrest;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = m * p * 2.03;
      a *= 0.5;
    }
    return v;
  }

  vec2 staticCoverUv(vec2 screenUv, float screenAspect, float imgAspect) {
    vec2 res = screenUv - 0.5;
    if (screenAspect > imgAspect) {
      res.y *= imgAspect / max(screenAspect, 0.001);
    } else {
      res.x *= screenAspect / max(imgAspect, 0.001);
    }
    return clamp(res + 0.5, 0.0, 1.0);
  }

  vec3 studioBackdrop(vec2 screenUv) {
    vec2 orb1 = vec2(0.32, 0.44);
    vec2 orb2 = vec2(0.72, 0.58);
    float d1 = exp(-dot(screenUv - orb1, screenUv - orb1) * 4.8);
    float d2 = exp(-dot(screenUv - orb2, screenUv - orb2) * 5.6);

    float shaftCoord = (screenUv.x - 0.5) * 0.78 + (screenUv.y - 0.5) * 0.62;
    float shaft = exp(-shaftCoord * shaftCoord * 13.0);
    float mist = fbm(screenUv * 2.6);

    vec3 col = vec3(0.022, 0.024, 0.030);
    col += vec3(0.82, 0.85, 0.92) * d1 * 0.56;
    col += vec3(0.90, 0.86, 0.82) * d2 * 0.42;
    col += vec3(0.88, 0.90, 0.96) * shaft * (0.26 + mist * 0.24);
    return col;
  }

  void main() {
    vec2 screenUv = clamp(gl_FragCoord.xy / max(uDrawingSize, vec2(1.0)), 0.0, 1.0);
    float screenAspect = uDrawingSize.x / max(uDrawingSize.y, 1.0);

    vec3 underLayer;
    if (uHasBanner > 0.5) {
      vec2 bUv = staticCoverUv(screenUv, screenAspect, max(uBannerAspect, 0.1));
      vec3 imgCol = texture2D(uBannerTex, bUv).rgb;
      underLayer = imgCol * mix(0.42, 0.96, uBannerVisibility);
    } else {
      underLayer = studioBackdrop(screenUv);
    }

    vec4 sim = texture2D(uHeightMap, vUv);
    vec2 simGrad = (sim.rg - 0.5) * 2.0;
    float stretch = clamp(sim.a, 0.0, 1.0);

    vec2 warpedUv = vFabricUv - simGrad * 0.025;
    float weaveFreq = 215.0;
    vec2 wCoord = warpedUv * weaveFreq;

    float warpJitter = (vnoise(vec2(wCoord.x * 0.08, wCoord.y * 0.015)) - 0.5) * 0.28;
    float weftJitter = (vnoise(vec2(wCoord.x * 0.015, wCoord.y * 0.08)) - 0.5) * 0.28;

    vec2 cell = fract(wCoord + vec2(warpJitter, weftJitter) * 0.08);
    vec2 cellId = floor(wCoord);

    float checker = mod(cellId.x + cellId.y, 2.0);
    float threadThick = mix(0.44, 0.36, stretch * 0.6);
    float dx = abs(cell.x - 0.5) / threadThick;
    float dy = abs(cell.y - 0.5) / threadThick;

    float warpProfile = sqrt(max(0.0, 1.0 - dx * dx));
    float weftProfile = sqrt(max(0.0, 1.0 - dy * dy));

    float overWarp = 0.70 + 0.30 * sin(wCoord.y * 3.14159265 + checker * 3.14159265);
    float overWeft = 0.70 + 0.30 * sin(wCoord.x * 3.14159265 + (1.0 - checker) * 3.14159265);

    float warpH = warpProfile * overWarp;
    float weftH = weftProfile * overWeft;

    float isWarp = step(weftH, warpH);
    float threadMask = max(warpProfile, weftProfile);
    float yarnHeight = max(warpH, weftH);

    float grainNoise = vnoise(warpedUv * 56.0) * 0.5 + vnoise(warpedUv * 130.0) * 0.5;

    // Visualizer is attached 1:1 to the player page position (scrolls up with the player)
    vec2 originOnScreen = vec2(uPulseOrigin.x, uPulseOrigin.y + uScrollNorm);
    vec2 dp = (screenUv - originOnScreen) * uAspectScale;
    float r = length(dp);
    float ang = atan(dp.y, dp.x);
    float symFreq = clamp(abs(ang) / 3.14159265, 0.008, 0.992);
    float bandVal = texture2D(uSpectrumTex, vec2(symFreq, 0.5)).r;
    float bandNearL = texture2D(uSpectrumTex, vec2(clamp(symFreq - 0.025, 0.0, 1.0), 0.5)).r;
    float bandNearR = texture2D(uSpectrumTex, vec2(clamp(symFreq + 0.025, 0.0, 1.0), 0.5)).r;
    float bandSlope = (bandNearR - bandNearL) * 4.2;

    vec2 dirRadial = r > 0.001 ? dp / r : vec2(1.0, 0.0);
    vec2 dirTangent = vec2(-dirRadial.y, dirRadial.x);

    float innerEdge = 0.20 + uSub * 0.055 + uKick * 0.032;
    float waveHeight = bandVal * 0.34 + pow(bandVal, 1.6) * 0.16;
    float outerContour = innerEdge + waveHeight;

    float dOuter = r - outerContour;
    float leadLine = exp(-dOuter * dOuter * 1150.0) * (0.28 + bandVal * 1.15);
    float leadGlow = exp(-dOuter * dOuter * 55.0) * (0.14 + bandVal * 0.72);

    float inFan = smoothstep(innerEdge - 0.03, innerEdge + 0.02, r) * (1.0 - smoothstep(outerContour - 0.006, outerContour + 0.014, r));
    float fanShade = inFan * (0.12 + bandVal * 0.58) * smoothstep(innerEdge, outerContour, r + 0.04);

    float ribPattern = 0.65 + 0.35 * sin(abs(ang) * 64.0);
    float ribLine = inFan * ribPattern * pow(bandVal, 0.9) * 0.42;

    float freq2 = clamp(symFreq * 0.86 + 0.08, 0.008, 0.992);
    float band2 = texture2D(uSpectrumTex, vec2(freq2, 0.5)).r;
    float contour2 = innerEdge + 0.05 + band2 * 0.42;
    float d2 = r - contour2;
    float trailLine = exp(-d2 * d2 * 780.0) * band2 * 0.72;

    // Seamless full-viewport bottom frequency ribbon (no hard cutoff when scrolling)
    float xFreq = clamp(abs(screenUv.x - 0.5) * 2.0, 0.008, 0.992);
    float xBand = texture2D(uSpectrumTex, vec2(xFreq, 0.5)).r;
    float scrollSoft = mix(1.0, 0.62, smoothstep(0.0, 1.0, uScrollNorm));
    float botWaveY = 0.032 + xBand * mix(0.16, 0.11, smoothstep(0.0, 1.0, uScrollNorm));
    float dBot = abs(screenUv.y - botWaveY);
    float botRibbon = exp(-dBot * dBot * 920.0) * xBand * 0.60 * scrollSoft;
    float botFill = (1.0 - smoothstep(0.0, botWaveY + 0.045, screenUv.y)) * xBand * 0.26 * scrollSoft;

    // Gentle full-page silk sheen waves reacting smoothly to the spectrum everywhere
    float pageFreq = clamp(abs(screenUv.x - 0.5) * 1.85 + 0.04, 0.008, 0.992);
    float pageBand = texture2D(uSpectrumTex, vec2(pageFreq, 0.5)).r;
    float flowWaveA = sin(screenUv.y * 5.2 - uTime * 1.15 + screenUv.x * 3.4) * 0.5 + 0.5;
    float flowWaveB = sin(screenUv.y * 3.4 + uTime * 0.8 - screenUv.x * 2.8) * 0.5 + 0.5;
    float fullPageBreath = (flowWaveA * 0.58 + flowWaveB * 0.42) * (pageBand * 0.22 + uSub * 0.12) * smoothstep(0.0, 0.95, uScrollNorm);

    float rA = exp(-pow(r - uRingA * 1.25, 2.0) * 62.0) * (1.0 - uRingA) * step(0.002, uRingA) * step(uRingA, 0.998);
    float rB = exp(-pow(r - uRingB * 1.25, 2.0) * 68.0) * (1.0 - uRingB) * step(0.002, uRingB) * step(uRingB, 0.998);
    float rC = exp(-pow(r - uRingC * 1.25, 2.0) * 76.0) * (1.0 - uRingC) * step(0.002, uRingC) * step(uRingC, 0.998);

    vec2 audioNormal = (dirRadial * exp(-dOuter * dOuter * 90.0) * (-dOuter * 18.0) + dirTangent * bandSlope * exp(-dOuter * dOuter * 65.0)) * 0.45 * uEnergy;

    vec2 warpNorm = vec2((cell.x - 0.5) / max(threadThick, 0.1) * 1.45, cos(wCoord.y * 3.14159265 + checker * 3.14159265) * 0.45);
    vec2 weftNorm = vec2(cos(wCoord.x * 3.14159265 + (1.0 - checker) * 3.14159265) * 0.45, (cell.y - 0.5) / max(threadThick, 0.1) * 1.45);
    vec2 microGrad = mix(weftNorm, warpNorm, isWarp) * 0.22 * threadMask;

    vec3 N = normalize(vDrapeNormal + vec3(-simGrad.x * 1.75 - audioNormal.x, -simGrad.y * 1.75 - audioNormal.y, 0.0) + vec3(microGrad, 0.0));
    vec3 V = normalize(cameraPosition - vWorldPos);

    float NdotV = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - NdotV, 2.8);

    vec3 L1 = normalize(vec3(-0.52 + (uPointer.x - 0.5) * 0.62, 0.68 - (uPointer.y - 0.5) * 0.50, 0.78));
    vec3 L2 = normalize(vec3(0.65, -0.35, 0.65));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    vec3 T = normalize(mix(vec3(1.0, 0.0, -N.x / max(N.z, 0.25)), vec3(0.0, 1.0, -N.y / max(N.z, 0.25)), isWarp));
    float TdotH1 = dot(T, H1);
    float aniso1 = pow(sqrt(max(0.0, 1.0 - TdotH1 * TdotH1)), 18.0) * max(dot(N, L1), 0.0);

    float spec1 = pow(max(dot(N, H1), 0.0), 44.0);
    float spec2 = pow(max(dot(N, H2), 0.0), 30.0);
    float diffuse1 = max(dot(N, L1), 0.0);
    float diffuse2 = max(dot(N, L2), 0.0);

    float invR = 1.0 / 0.40;
    float sin2h = max(0.001, 1.0 - NdotV * NdotV);
    float charlieSheen = clamp(((2.0 + invR) * pow(sin2h, invR * 0.5) / 6.283185) * 0.14, 0.0, 0.60);

    float foldOcclusion = clamp(0.56 + vSimHeight * 0.66 + (diffuse1 * 0.38 + diffuse2 * 0.18), 0.18, 1.28);
    vec3 baseBlack = vec3(0.005, 0.006, 0.008) * foldOcclusion;
    vec3 yarnTint = vec3(0.026, 0.028, 0.036) * (0.64 + yarnHeight * 0.58) * (0.88 + grainNoise * 0.24);

    vec3 silkColor = baseBlack + yarnTint * (diffuse1 * 0.92 + diffuse2 * 0.54);
    silkColor += vec3(0.76, 0.79, 0.86) * (aniso1 * 0.28 + spec1 * 0.26 + spec2 * 0.11);
    silkColor += vec3(0.62, 0.65, 0.72) * (fresnel * 0.40 + charlieSheen * 0.34);

    float creaseEdge = clamp(length(simGrad) * 0.86, 0.0, 1.0);
    silkColor += vec3(0.86, 0.88, 0.94) * creaseEdge * (0.14 + 0.28 * max(dot(N, L1), 0.0));

    // Full-page hi-hat silk thread sparkles with no horizontal seam
    float sparkleHash = hash21(cellId + floor(uTime * 18.0));
    float hiSparkle = step(0.968, sparkleHash) * pow(uHigh, 1.2) * yarnHeight * (0.42 + 0.58 * fresnel) * mix(1.0, 0.62, smoothstep(0.0, 1.0, uScrollNorm));
    silkColor += vec3(0.90, 0.93, 1.0) * hiSparkle * 0.78;

    float ptrDist2 = dot((screenUv - uPointer) * uAspectScale, (screenUv - uPointer) * uAspectScale);
    silkColor += vec3(0.80, 0.82, 0.88) * exp(-ptrDist2 * 11.5) * (0.04 + 0.12 * yarnHeight);

    float activeMask = smoothstep(0.015, 0.09, uEnergy + bandVal * 0.9 + xBand * 0.6);
    vec3 tintSoft = mix(vec3(0.90, 0.92, 0.98), uBackTint, 0.72);
    vec3 crestBright = mix(tintSoft, vec3(1.0), 0.45);
    float fiberCatch = 0.52 + yarnHeight * 0.48;

    vec3 waveLight = vec3(0.0);
    waveLight += crestBright * (leadLine * 0.95 + trailLine * 0.55 + botRibbon * 0.62);
    waveLight += tintSoft * (leadGlow * 0.36 + fanShade * 0.42 + ribLine * 0.52 + botFill * 0.32 + vSpecCrest * 0.45 + fullPageBreath);
    waveLight += tintSoft * (rA + rB + rC) * (0.28 + uKick * 0.42 + uSub * 0.24);

    silkColor += waveLight * fiberCatch * activeMask;

    float openPore = 1.0 - smoothstep(0.14, 0.88, threadMask);
    float revealAmt = uHasBanner > 0.5 ? mix(0.06, 0.34, uBannerVisibility) : 0.18;
    float fabricAlpha = clamp(
      0.93 - (openPore * 0.22 + revealAmt * 0.52 + stretch * 0.08),
      0.56,
      0.95
    );

    vec3 finalColor = mix(underLayer, silkColor, fabricAlpha) + max(vec3(0.0), silkColor - baseBlack) * 0.44;

    vec2 vigUv = screenUv - 0.5;
    float vig = 1.0 - dot(vigUv, vigUv) * 0.36;
    finalColor *= clamp(vig, 0.72, 1.0);

    float dither = (hash21(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) * 0.008;
    finalColor = max(vec3(0.0), finalColor + dither);

    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

export function BlackFabricCanvas({
  liveAudioRef,
  pulseOriginRef,
  accentTintRef,
  bannerUrl,
  bannerVisibility,
}: BlackFabricCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFallback, setWebglFallback] = useState(false);

  const bannerTextureRef = useRef<THREE.Texture | null>(null);
  const materialRef = useRef<THREE.ShaderMaterial | null>(null);
  const bannerVisibilityRef = useRef<number>(bannerVisibility);

  useEffect(() => {
    bannerVisibilityRef.current = bannerVisibility;
  }, [bannerVisibility]);

  useEffect(() => {
    const material = materialRef.current;
    if (!material) return;

    const disposeCurrent = () => {
      if (bannerTextureRef.current) {
        bannerTextureRef.current.dispose();
        bannerTextureRef.current = null;
      }
    };

    if (!bannerUrl) {
      disposeCurrent();
      material.uniforms.uHasBanner.value = 0;
      return;
    }

    let cancelled = false;
    const img = new Image();
    if (!bannerUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (cancelled || !materialRef.current) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;

      disposeCurrent();
      bannerTextureRef.current = tex;
      materialRef.current.uniforms.uBannerTex.value = tex;
      materialRef.current.uniforms.uBannerAspect.value = img.naturalWidth / Math.max(1, img.naturalHeight);
      materialRef.current.uniforms.uHasBanner.value = 1;
    };
    img.onerror = () => {
      if (cancelled || !materialRef.current) return;
      materialRef.current.uniforms.uHasBanner.value = 0;
    };
    img.src = bannerUrl;

    return () => {
      cancelled = true;
    };
  }, [bannerUrl]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || '');
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFallback(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x030304, 1);

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      42,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      20,
    );
    camera.position.set(0, 0, 3.15);

    const gridW = isSoftwareGl ? 76 : 112;
    const gridH = isSoftwareGl ? 50 : 76;
    const size = gridW * gridH;

    const currH = new Float32Array(size);
    const prevH = new Float32Array(size);
    const nextH = new Float32Array(size);
    const stretchField = new Float32Array(size);
    const texBytes = new Uint8Array(size * 4);

    for (let i = 0; i < size; i++) {
      const idx = i * 4;
      texBytes[idx] = 128;
      texBytes[idx + 1] = 128;
      texBytes[idx + 2] = 128;
      texBytes[idx + 3] = 0;
    }

    const heightTex = new THREE.DataTexture(texBytes, gridW, gridH, THREE.RGBAFormat);
    heightTex.minFilter = THREE.LinearFilter;
    heightTex.magFilter = THREE.LinearFilter;
    heightTex.wrapS = THREE.ClampToEdgeWrapping;
    heightTex.wrapT = THREE.ClampToEdgeWrapping;
    heightTex.needsUpdate = true;

    const spectrumBytes = new Uint8Array(SPECTRUM_BANDS * 4);
    const spectrumTex = new THREE.DataTexture(
      spectrumBytes,
      SPECTRUM_BANDS,
      1,
      THREE.RGBAFormat,
    );
    spectrumTex.minFilter = THREE.LinearFilter;
    spectrumTex.magFilter = THREE.LinearFilter;
    spectrumTex.wrapS = THREE.ClampToEdgeWrapping;
    spectrumTex.wrapT = THREE.ClampToEdgeWrapping;
    spectrumTex.needsUpdate = true;

    const emptyTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    emptyTex.needsUpdate = true;

    const drawingSize = new THREE.Vector2();
    renderer.getDrawingBufferSize(drawingSize);

    const getVisibleSize = () => {
      const vHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.position.z;
      const vWidth = vHeight * camera.aspect;
      return { w: vWidth * 1.18, h: vHeight * 1.18 };
    };

    const aspectScale = new THREE.Vector2(
      Math.max(1, window.innerWidth / Math.max(1, window.innerHeight)),
      Math.max(1, window.innerHeight / Math.max(1, window.innerWidth)),
    );

    const uniforms = {
      uHeightMap: { value: heightTex },
      uSpectrumTex: { value: spectrumTex },
      uBannerTex: { value: emptyTex },
      uHasBanner: { value: 0 },
      uBannerAspect: { value: 16 / 9 },
      uBannerVisibility: { value: bannerVisibilityRef.current },
      uTime: { value: 0 },
      uSub: { value: 0 },
      uKick: { value: 0 },
      uMid: { value: 0 },
      uHigh: { value: 0 },
      uEnergy: { value: 0 },
      uRingA: { value: 1.0 },
      uRingB: { value: 1.0 },
      uRingC: { value: 1.0 },
      uPulseOrigin: { value: new THREE.Vector2(0.32, 0.54) },
      uScrollNorm: { value: window.scrollY / Math.max(1, window.innerHeight) },
      uPointer: { value: new THREE.Vector2(0.5, 0.5) },
      uDrawingSize: { value: drawingSize },
      uAspectScale: { value: aspectScale },
      uBackTint: { value: new THREE.Vector3(0.84, 0.86, 0.92) },
    };

    const vis = getVisibleSize();
    const segX = isSoftwareGl ? 72 : 128;
    const segY = isSoftwareGl ? 48 : 88;
    let geometry = new THREE.PlaneGeometry(vis.w, vis.h, segX, segY);

    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms,
      side: THREE.FrontSide,
    });
    materialRef.current = material;

    if (bannerUrl) {
      const img = new Image();
      if (!bannerUrl.startsWith('data:')) img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        if (!materialRef.current) return;
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        if (bannerTextureRef.current) bannerTextureRef.current.dispose();
        bannerTextureRef.current = tex;
        materialRef.current.uniforms.uBannerTex.value = tex;
        materialRef.current.uniforms.uBannerAspect.value = img.naturalWidth / Math.max(1, img.naturalHeight);
        materialRef.current.uniforms.uHasBanner.value = 1;
      };
      img.src = bannerUrl;
    }

    const clothMesh = new THREE.Mesh(geometry, material);
    scene.add(clothMesh);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const stampImpulse = (
      uvX: number,
      uvY: number,
      radiusCells: number,
      strength: number,
      velX: number,
      velY: number,
    ) => {
      const cx = uvX * (gridW - 1);
      const cy = uvY * (gridH - 1);
      const r = Math.max(2, radiusCells);
      const rInt = Math.ceil(r * 1.6);
      const speed = Math.hypot(velX, velY);
      const dirX = speed > 0.0001 ? velX / speed : 0;
      const dirY = speed > 0.0001 ? velY / speed : 0;

      const x0 = Math.max(1, Math.floor(cx - rInt));
      const x1 = Math.min(gridW - 2, Math.ceil(cx + rInt));
      const y0 = Math.max(1, Math.floor(cy - rInt));
      const y1 = Math.min(gridH - 2, Math.ceil(cy + rInt));

      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const d2 = dx * dx + dy * dy;
          const r2 = r * r;
          if (d2 > r2 * 2.4) continue;

          const falloff = Math.exp(-d2 / (r2 * 0.72));
          const ahead = (dx * dirX + dy * dirY) / r;
          const ridge = speed > 0.0008 ? Math.sin(ahead * 2.2) * falloff * Math.min(speed * 16, 1.2) : 0;

          const idx = y * gridW + x;
          currH[idx] = Math.max(-1.6, Math.min(1.6, currH[idx] + strength * falloff + ridge * 0.28));
          stretchField[idx] = Math.min(1.0, stretchField[idx] + Math.abs(strength) * falloff * 1.45);
        }
      }
    };

    stampImpulse(0.36, 0.56, 7.5, -0.46, 0.02, -0.01);
    stampImpulse(0.68, 0.42, 6.0, 0.34, -0.015, 0.01);

    const pointerTarget = { x: 0.5, y: 0.5 };
    const pointerSmooth = { x: 0.5, y: 0.5 };
    let lastPtrX = 0.5;
    let lastPtrY = 0.5;
    let hasMoved = false;
    let pointerDown = false;
    let contextLost = false;

    const handlePointerMove = (e: PointerEvent) => {
      if (prefersReducedMotion) return;
      const nx = THREE.MathUtils.clamp(e.clientX / Math.max(1, window.innerWidth), 0, 1);
      const ny = THREE.MathUtils.clamp(1.0 - e.clientY / Math.max(1, window.innerHeight), 0, 1);
      pointerTarget.x = nx;
      pointerTarget.y = ny;

      if (!hasMoved) {
        hasMoved = true;
        lastPtrX = nx;
        lastPtrY = ny;
        return;
      }

      const vx = nx - lastPtrX;
      const vy = ny - lastPtrY;
      const dist = Math.hypot(vx, vy);
      if (dist > 0.0012) {
        const steps = Math.min(6, Math.max(1, Math.ceil(dist / 0.018)));
        const force = pointerDown ? -0.34 : -0.17 * Math.min(1.4, dist * 32 + 0.55);
        const radius = pointerDown ? 5.6 : 4.2;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          stampImpulse(lastPtrX + vx * t, lastPtrY + vy * t, radius, force / steps, vx, vy);
        }
        lastPtrX = nx;
        lastPtrY = ny;
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (prefersReducedMotion) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.closest('input'))) return;
      pointerDown = true;
      const nx = THREE.MathUtils.clamp(e.clientX / Math.max(1, window.innerWidth), 0, 1);
      const ny = THREE.MathUtils.clamp(1.0 - e.clientY / Math.max(1, window.innerHeight), 0, 1);
      pointerTarget.x = nx;
      pointerTarget.y = ny;
      lastPtrX = nx;
      lastPtrY = ny;
      stampImpulse(nx, ny, 6.2, -0.92, 0, 0);
      stampImpulse(nx + 0.025, ny - 0.015, 3.8, 0.28, 0.01, -0.005);
    };

    const handlePointerUp = () => {
      pointerDown = false;
    };

    let lastScrollY = window.scrollY;
    const handleScroll = () => {
      if (prefersReducedMotion) return;
      const currentY = window.scrollY;
      const dyPx = currentY - lastScrollY;
      lastScrollY = currentY;
      if (Math.abs(dyPx) < 0.8) return;

      const normDy = THREE.MathUtils.clamp(dyPx / Math.max(1, window.innerHeight), -0.14, 0.14);
      const sx = hasMoved ? pointerTarget.x : 0.5;
      const sy = hasMoved ? pointerTarget.y : 0.5;
      const scrollSign = dyPx > 0 ? 1 : -1;
      const mag = Math.min(1, Math.abs(normDy) * 18);

      // Slide silk directly beneath the cursor as the page scrolls under it
      const steps = Math.min(4, Math.max(1, Math.ceil(Math.abs(dyPx) / 28)));
      const strength = (-0.22 * mag) / steps;
      const offsetStep = THREE.MathUtils.clamp(normDy * 0.45, -0.05, 0.05);
      for (let s = 0; s < steps; s++) {
        const py = THREE.MathUtils.clamp(sy + offsetStep * (s / steps - 0.5), 0.03, 0.97);
        stampImpulse(sx, py, 4.8, strength, 0, scrollSign * Math.abs(normDy) * 0.9);
      }
      // Subtle ambient sheen tug across the edge direction so scroll feels alive even before mouse moves
      if (!hasMoved) {
        stampImpulse(0.28, THREE.MathUtils.clamp(0.5 + scrollSign * 0.12, 0.1, 0.9), 6.2, strength * 0.55, 0, scrollSign * 0.02);
        stampImpulse(0.72, THREE.MathUtils.clamp(0.5 - scrollSign * 0.1, 0.1, 0.9), 6.2, strength * 0.45, 0, scrollSign * 0.02);
      }
    };

    const handleResize = () => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.getDrawingBufferSize(uniforms.uDrawingSize.value);
      uniforms.uAspectScale.value.set(Math.max(1, w / h), Math.max(1, h / w));

      const nextVis = getVisibleSize();
      const nextGeom = new THREE.PlaneGeometry(nextVis.w, nextVis.h, segX, segY);
      clothMesh.geometry = nextGeom;
      geometry.dispose();
      geometry = nextGeom;
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
    };

    const onContextRestored = () => {
      contextLost = false;
      heightTex.needsUpdate = true;
      spectrumTex.needsUpdate = true;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('pointerup', handlePointerUp, { passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);

    const stepPhysics = (dt: number) => {
      const damping = Math.pow(0.954, dt * 60);
      const stretchDecay = Math.pow(0.924, dt * 60);
      const stiffnessAxis = 0.21;
      const stiffnessDiag = 0.065;

      for (let y = 1; y < gridH - 1; y++) {
        const row = y * gridW;
        for (let x = 1; x < gridW - 1; x++) {
          const i = row + x;
          const axial = currH[i - 1] + currH[i + 1] + currH[i - gridW] + currH[i + gridW];
          const diag =
            currH[i - gridW - 1] +
            currH[i - gridW + 1] +
            currH[i + gridW - 1] +
            currH[i + gridW + 1];

          const neighborAvg = axial * stiffnessAxis + diag * stiffnessDiag;
          const rest = currH[i] * (4 * stiffnessAxis + 4 * stiffnessDiag);
          const h = (2 * currH[i] - prevH[i] + (neighborAvg - rest) * 0.92 - currH[i] * 0.012) * damping;
          nextH[i] = Math.max(-1.8, Math.min(1.8, h));
        }
      }

      for (let i = 0; i < size; i++) {
        prevH[i] = currH[i];
        currH[i] = nextH[i];
        stretchField[i] *= stretchDecay;
      }

      for (let y = 0; y < gridH; y++) {
        const yUp = Math.min(gridH - 1, y + 1);
        const yDn = Math.max(0, y - 1);
        for (let x = 0; x < gridW; x++) {
          const xLt = Math.max(0, x - 1);
          const xRt = Math.min(gridW - 1, x + 1);
          const i = y * gridW + x;
          const dhx = (currH[y * gridW + xRt] - currH[y * gridW + xLt]) * 2.2;
          const dhy = (currH[yUp * gridW + x] - currH[yDn * gridW + x]) * 2.2;

          const p = i * 4;
          texBytes[p] = Math.max(0, Math.min(255, Math.round(128 + dhx * 96)));
          texBytes[p + 1] = Math.max(0, Math.min(255, Math.round(128 + dhy * 96)));
          texBytes[p + 2] = Math.max(0, Math.min(255, Math.round(128 + currH[i] * 92)));
          texBytes[p + 3] = Math.max(0, Math.min(255, Math.round(stretchField[i] * 255)));
        }
      }
      heightTex.needsUpdate = true;
    };

    const clock = new THREE.Clock();
    const _targetTint = new THREE.Vector3(0.84, 0.86, 0.92);
    const _targetOrigin = new THREE.Vector2(0.32, 0.54);
    let frameId = 0;
    let disposed = false;
    let seenKickCount = liveAudioRef.current.kickCount;
    let ringA = 1.0;
    let ringB = 1.0;
    let ringC = 1.0;
    let nextRing = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;

      const delta = Math.min(0.05, Math.max(0.008, clock.getDelta()));
      const elapsed = clock.getElapsedTime();

      if (!contextLost) {
        const pLerp = 1 - Math.exp(-6.5 * delta);
        pointerSmooth.x += (pointerTarget.x - pointerSmooth.x) * pLerp;
        pointerSmooth.y += (pointerTarget.y - pointerSmooth.y) * pLerp;
        uniforms.uPointer.value.set(pointerSmooth.x, pointerSmooth.y);

        const audio = liveAudioRef.current;
        uniforms.uSub.value = audio.sub;
        uniforms.uKick.value = audio.kick;
        uniforms.uMid.value = audio.mid;
        uniforms.uHigh.value = audio.high;
        uniforms.uEnergy.value = audio.energy;

        const spec = audio.spectrum;
        for (let b = 0; b < SPECTRUM_BANDS; b++) {
          const v = Math.max(0, Math.min(255, Math.round((spec[b] || 0) * 255)));
          const p = b * 4;
          spectrumBytes[p] = v;
          spectrumBytes[p + 1] = v;
          spectrumBytes[p + 2] = v;
          spectrumBytes[p + 3] = 255;
        }
        spectrumTex.needsUpdate = true;

        const [ox, oy] = pulseOriginRef.current;
        _targetOrigin.set(ox, oy);
        uniforms.uPulseOrigin.value.lerp(_targetOrigin, 1 - Math.exp(-9 * delta));

        // Exact 1:1 scroll coupling so the visualizer moves with the player immediately
        const scrollNorm = window.scrollY / Math.max(1, window.innerHeight);
        uniforms.uScrollNorm.value = scrollNorm;

        const [tr, tg, tb] = accentTintRef.current;
        _targetTint.set(tr, tg, tb);
        uniforms.uBackTint.value.lerp(_targetTint, 1 - Math.exp(-2.6 * delta));

        uniforms.uBannerVisibility.value +=
          (bannerVisibilityRef.current - uniforms.uBannerVisibility.value) * (1 - Math.exp(-8 * delta));

        if (!prefersReducedMotion && audio.kickCount !== seenKickCount) {
          seenKickCount = audio.kickCount;
          if (nextRing === 0) ringA = 0.01;
          else if (nextRing === 1) ringB = 0.01;
          else ringC = 0.01;
          nextRing = (nextRing + 1) % 3;

          const originScreenY = oy + scrollNorm;
          if (originScreenY > -0.25 && originScreenY < 1.25) {
            const originUvX = (ox - 0.5) / 1.18 + 0.5;
            const originUvY = (originScreenY - 0.5) / 1.18 + 0.5;
            const strength = Math.min(0.85, 0.34 + audio.kick * 0.48 + audio.sub * 0.25);
            stampImpulse(originUvX, originUvY, 8.2, -strength, 0, 0);
          }
        }

        const ringSpeed = 0.56 + audio.sub * 0.26;
        if (ringA < 1.0) ringA = Math.min(1.0, ringA + delta * ringSpeed);
        if (ringB < 1.0) ringB = Math.min(1.0, ringB + delta * ringSpeed);
        if (ringC < 1.0) ringC = Math.min(1.0, ringC + delta * ringSpeed);
        uniforms.uRingA.value = ringA;
        uniforms.uRingB.value = ringB;
        uniforms.uRingC.value = ringC;

        if (!prefersReducedMotion) {
          uniforms.uTime.value = elapsed;
          stepPhysics(delta);
        }

        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      geometry.dispose();
      material.dispose();
      heightTex.dispose();
      spectrumTex.dispose();
      emptyTex.dispose();
      if (bannerTextureRef.current) {
        bannerTextureRef.current.dispose();
        bannerTextureRef.current = null;
      }
      renderer.dispose();
      materialRef.current = null;
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveAudioRef, pulseOriginRef, accentTintRef]);

  return (
    <div
      className="fixed inset-0 z-0 overflow-hidden bg-[#030304] select-none"
      aria-hidden="true"
    >
      {webglFallback ? (
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{
            backgroundImage: bannerUrl
              ? `linear-gradient(rgba(3,3,4,0.82), rgba(3,3,4,0.88)), url(${bannerUrl})`
              : 'radial-gradient(circle at 32% 42%, rgba(210,218,235,0.22), transparent 52%), radial-gradient(circle at 72% 60%, rgba(225,212,195,0.16), transparent 54%), linear-gradient(160deg, #060608 0%, #020203 100%)',
          }}
        />
      ) : (
        <div ref={mountRef} className="absolute inset-0" />
      )}
    </div>
  );
}
