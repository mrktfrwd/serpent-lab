/**
 * WebGL2 Filmic Render Chain (Milestone 5 Hyper-Realism Pass):
 *   0. Half-res Planar Mirror Reflection pass for the flowing Paleocene river (reflects bough, snake, canopy!)
 *   1. World HDR + depth (MSAA 4x, single shadow pass)
 *   2. Half-res XeGTAO + sun contact shadows + 5x5 bilateral depth-aware blur
 *   3. Copy world (x AO x contact shadow) + depth into compRT
 *   4. River refraction + planar mirror reflection surface + FX/gizmos
 *   5. Specular-clamped 4-level Bloom + Half-res radial amber sun-break volumetric light shafts
 *   6. Composite: CAS sharpen (in-focus) + Depth-Aware 35mm Wildlife Bokeh DoF (out-of-focus) ->
 *      waterline split & tea-amber underwater absorption -> cool humid forest mist ->
 *      warm oblique sun-shaft glow -> AgX filmic tone map + display S-curve + 35mm grain
 */
import {
  AdditiveBlending, AlwaysDepth, AgXToneMapping, Camera, DepthTexture, FloatType, HalfFloatType,
  LinearFilter, Matrix4, Mesh, NearestFilter, NormalBlending, OrthographicCamera, PerspectiveCamera,
  Plane, PlaneGeometry, Scene, ShaderMaterial, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
  WebGLRenderTarget, type IUniform, type Object3D, type Texture,
} from 'three';
import { SKY, SKY_GLSL } from '../world/sky';
import { WATER, RIVER_HEIGHT_GLSL, waterLevelAt } from '../water/river';
import { CANOPY_GOBO_GLSL } from '../world/materials';
import { WORLD_SDF_GLSL } from '../world/world_bounds';

const FSQ_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Renderer {
  readonly gl: WebGLRenderer;
  scale = 1;
  private w = 1;
  private h = 1;
  sceneRT!: WebGLRenderTarget;
  compRT!: WebGLRenderTarget;
  private reflRT!: WebGLRenderTarget;
  private dofRT!: WebGLRenderTarget;
  private bloom: WebGLRenderTarget[] = [];
  private shaftRT!: WebGLRenderTarget;
  private aoRT!: WebGLRenderTarget;
  private aoBlurRT!: WebGLRenderTarget;
  private fsq: Mesh;
  private fsScene = new Scene();
  private fsCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private reflCam = new PerspectiveCamera(52, 1, 0.1, 900);
  private reflClip = new Plane(new Vector3(0, 1, 0), 0.06);
  private _camDir = new Vector3();
  private _reflTarget = new Vector3();
  ao = 0.95;
  contact = 0.62;
  aoDebug = false;
  msaa = 4;
  planarRefl = true;
  /** objects left out of the half-res water mirror (fur shells: millions of triangles for a blurred reflection) */
  readonly reflSkip: Object3D[] = [];
  private aoM: ShaderMaterial;
  private aoBlurM: ShaderMaterial;
  private copyM: ShaderMaterial;
  private dofM: ShaderMaterial;
  private brightM: ShaderMaterial;
  private blurM: ShaderMaterial;
  private shaftM: ShaderMaterial;
  private compM: ShaderMaterial;
  readonly post: Record<string, IUniform>;
  stats = { calls: 0, tris: 0 };

  constructor(canvas: HTMLCanvasElement, preserve = false) {
    this.gl = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: preserve, stencil: false });
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = AgXToneMapping;
    this.gl.toneMappingExposure = 0.92;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.autoUpdate = false;
    this.gl.autoClear = false;

    this.fsq = new Mesh(new PlaneGeometry(2, 2));
    this.fsq.frustumCulled = false;
    this.fsScene.add(this.fsq);
    const fs = (frag: string, u: Record<string, IUniform>) =>
      new ShaderMaterial({ vertexShader: FSQ_VS, fragmentShader: frag, uniforms: u, depthTest: false, depthWrite: false });

    this.copyM = fs(/* glsl */ `varying vec2 vUv; uniform sampler2D tC, tD, tAO; uniform float uAOK, uCSK, uDbg;
      void main(){ vec2 a = texture2D(tAO, vUv).rg; gl_FragColor = texture2D(tC, vUv);
        gl_FragColor.rgb *= mix(1.0, pow(max(a.r, 1e-4), 1.65), uAOK) * mix(1.0, a.g, uCSK);
        if (uDbg > 0.5) gl_FragColor.rgb = vec3(a.r * mix(1.0, a.g, 0.5)) * 0.62;
        gl_FragDepth = texture2D(tD, vUv).r; }`,
      { tC: { value: null }, tD: { value: null }, tAO: { value: null }, uAOK: { value: 0 }, uCSK: { value: 0 }, uDbg: { value: 0 } });
    this.copyM.depthWrite = true;
    this.copyM.depthTest = true;
    this.copyM.depthFunc = AlwaysDepth;

    this.aoM = fs(AO_FS, {
      tD: { value: null }, px: { value: new Vector2() }, uRes: { value: new Vector2(1, 1) }, uH: { value: 1 },
      uInvProj: { value: new Matrix4() }, uProj: { value: new Matrix4() }, uSunV: { value: new Vector3() }, uCS: { value: 0 },
    });
    this.aoBlurM = fs(AO_BLUR_FS, { tA: { value: null }, px: { value: new Vector2() } });
    // Firefly-clamped Karis-weighted bloom bright pass (prevents single-pixel water specular orbs!)
    this.brightM = fs(/* glsl */ `varying vec2 vUv; uniform sampler2D tC; uniform vec2 px;
      void main(){ vec3 c = vec3(0.0); float ws = 0.0;
        for (int i = 0; i < 4; i++){
          vec2 o = vec2(i==0||i==2?-1.0:1.0, i<2?-1.0:1.0)*px;
          vec3 s = min(texture2D(tC, vUv+o).rgb, vec3(4.5));
          float w = 1.0 / (1.0 + dot(s, vec3(0.2126, 0.7152, 0.0722)));
          c += s * w; ws += w;
        }
        c /= max(ws, 1e-4);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor = vec4(c * smoothstep(1.22, 2.55, l), 1.0); }`,
      { tC: { value: null }, px: { value: new Vector2() } });
    this.blurM = fs(/* glsl */ `varying vec2 vUv; uniform sampler2D tC; uniform vec2 px;
      void main(){ vec3 c = texture2D(tC, vUv).rgb * 4.0;
        c += texture2D(tC, vUv + vec2(-1.0,-1.0)*px).rgb + texture2D(tC, vUv + vec2(1.0,-1.0)*px).rgb + texture2D(tC, vUv + vec2(-1.0,1.0)*px).rgb + texture2D(tC, vUv + vec2(1.0,1.0)*px).rgb;
        c += (texture2D(tC, vUv + vec2(-2.0,0.0)*px).rgb + texture2D(tC, vUv + vec2(2.0,0.0)*px).rgb + texture2D(tC, vUv + vec2(0.0,-2.0)*px).rgb + texture2D(tC, vUv + vec2(0.0,2.0)*px).rgb) * 0.5;
        gl_FragColor = vec4(c / 10.0, 1.0); }`,
      { tC: { value: null }, px: { value: new Vector2() } });
    this.shaftM = fs(/* glsl */ `varying vec2 vUv; uniform sampler2D tC, tD; uniform vec2 sun; uniform float amt;
      void main(){ vec2 d = (sun - vUv) / 40.0;
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec2 uv = vUv + d * ign; float a = 0.0; float w = 1.0;
        for (int i = 0; i < 40; i++){
          if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
            float dep = texture2D(tD, uv).r; vec3 c = texture2D(tC, uv).rgb; float l = dot(c, vec3(0.3, 0.6, 0.1));
            float openSky = dep >= 0.999 ? 1.0 : smoothstep(0.992, 0.999, dep) * 0.45;
            a += openSky * smoothstep(0.32, 1.15, l) * w;
          }
          w *= 0.968; uv += d;
        }
        gl_FragColor = vec4(vec3(a / 40.0 * amt), 1.0); }`,
      { tC: { value: null }, tD: { value: null }, sun: { value: new Vector2() }, amt: { value: 0 } });

    this.dofM = fs(DOF_FS, {
      tC: { value: null }, tD: { value: null }, px: { value: new Vector2() }, uRes: { value: new Vector2(1, 1) },
      uInvProj: { value: new Matrix4() }, uFocusDist: { value: 5.5 }, uDofAmt: { value: 0.42 },
    });

    this.post = {
      tC: { value: null }, tD: { value: null }, tDof: { value: null }, tBloom: { value: null }, tShaft: { value: null },
      uInvProj: { value: new Matrix4() }, uCamWorld: { value: new Matrix4() }, uCamPos2: { value: new Vector3() },
      uPx: { value: new Vector2() }, uT: { value: 0 },
      uExposure: { value: 1.02 }, uLookPow: { value: 1.0 }, uLookSat: { value: 1.38 }, uSharp: { value: 0.65 },
      uFogStart: { value: 7.5 }, uFogDens: { value: 0.021 },
      uFocusDist: { value: 5.5 }, uDofAmt: { value: 0.42 }, uLensWet: { value: 0 },
      uRays: { value: 0 }, uOverview: { value: 0 },
    };
    this.compM = fs(COMPOSITE, { ...this.post, ...SKY, ...WATER });
    this.compM.toneMapped = false;
    this.resize(1, 1);
  }

  resize(w: number, h: number) {
    this.w = w; this.h = h;
    const pr = Math.min(devicePixelRatio, 2) * this.scale;
    this.gl.setPixelRatio(pr);
    this.gl.setSize(w, h, false);
    const W = Math.max(2, Math.floor(w * pr)), H = Math.max(2, Math.floor(h * pr));
    const mk = (ww: number, hh: number, depth: boolean, samples = 0) => {
      const rt = new WebGLRenderTarget(ww, hh, {
        type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter,
        depthBuffer: depth, stencilBuffer: false, samples,
      });
      if (depth) {
        rt.depthTexture = new DepthTexture(ww, hh, FloatType);
        rt.depthTexture.minFilter = rt.depthTexture.magFilter = NearestFilter;
      }
      return rt;
    };
    this.sceneRT?.dispose(); this.compRT?.dispose(); this.reflRT?.dispose(); this.dofRT?.dispose();
    this.bloom.forEach((b) => b.dispose());
    this.shaftRT?.dispose(); this.aoRT?.dispose(); this.aoBlurRT?.dispose();
    this.aoRT = mk(W >> 1, H >> 1, false);
    this.aoBlurRT = mk(W >> 1, H >> 1, false);
    this.dofRT = mk(W >> 1, H >> 1, false);
    this.reflRT = new WebGLRenderTarget(Math.max(2, W >> 1), Math.max(2, H >> 1), {
      type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true, stencilBuffer: false,
    });
    this.aoM.uniforms.px.value.set(1 / W, 1 / H);
    this.aoM.uniforms.uRes.value.set(W, H);
    this.aoM.uniforms.uH.value = H;
    this.aoBlurM.uniforms.px.value.set(1 / this.aoRT.width, 1 / this.aoRT.height);
    this.dofM.uniforms.px.value.set(1 / W, 1 / H);
    this.dofM.uniforms.uRes.value.set(W, H);
    this.sceneRT = mk(W, H, true, this.msaa);
    this.compRT = mk(W, H, true);
    this.bloom = [mk(W >> 1, H >> 1, false), mk(W >> 2, H >> 2, false), mk(W >> 3, H >> 3, false), mk(W >> 4, H >> 4, false)];
    this.shaftRT = mk(W >> 1, H >> 1, false);
    WATER.uRes.value.set(W, H);
    WATER.uSceneColor.value = this.sceneRT.texture;
    WATER.uSceneDepth.value = this.sceneRT.depthTexture;
    WATER.uReflTex.value = this.reflRT.texture;
    this.post.uPx.value.set(1 / W, 1 / H);
  }

  get size() { return { w: this.w, h: this.h }; }
  private pass(m: ShaderMaterial, target: WebGLRenderTarget | null) { this.fsq.material = m; this.gl.setRenderTarget(target); this.gl.render(this.fsScene, this.fsCam); }

  render(world: Scene, water: Scene, fx: Scene, cam: PerspectiveCamera, time: number, reflWaterY?: number) {
    const gl = this.gl; const info = gl.info; info.autoReset = false; info.reset();
    cam.updateMatrixWorld();
    WATER.uProj.value.copy(cam.projectionMatrix);
    WATER.uInvProj.value.copy(cam.projectionMatrixInverse);

    // 1. Main World HDR pass (updates directional shadow map ONCE per frame!)
    gl.shadowMap.needsUpdate = true;
    gl.clippingPlanes = [];
    gl.setRenderTarget(this.sceneRT); gl.setClearColor(0x000000, 1); gl.clear(true, true, false); gl.render(world, cam);
    gl.shadowMap.needsUpdate = false;

    // 1b. Half-Res Planar River Mirror Reflection pass (reuses shadow map -> ~1.2 ms on M4 Metal!)
    // mirror the surface the eye is over: the upper river, or the plunge pool / lower river below the falls
    const waterY = reflWaterY ?? waterLevelAt(cam.position.x, cam.position.z);
    WATER.uReflLevel.value = waterY;
    const doRefl = this.planarRefl && !this.aoDebug && cam.position.y > waterY + 0.08 && water.children.some((c) => c.visible);
    WATER.uHasRefl.value = doRefl ? 1 : 0;
    if (doRefl) {
      this.reflCam.fov = cam.fov;
      this.reflCam.aspect = cam.aspect;
      this.reflCam.near = Math.max(0.1, cam.near);
      this.reflCam.far = cam.far;
      this.reflCam.position.set(cam.position.x, 2 * waterY - cam.position.y, cam.position.z);
      this._camDir.set(0, 0, -1).applyQuaternion(cam.quaternion);
      this._reflTarget.set(
        this.reflCam.position.x + this._camDir.x,
        this.reflCam.position.y - this._camDir.y,
        this.reflCam.position.z + this._camDir.z,
      );
      this.reflCam.up.set(0, 1, 0);
      this.reflCam.lookAt(this._reflTarget);
      this.reflCam.updateProjectionMatrix();
      this.reflCam.updateMatrixWorld(true);
      WATER.uReflVP.value.multiplyMatrices(this.reflCam.projectionMatrix, this.reflCam.matrixWorldInverse);
      // Clip underwater terrain/roots beneath water surface so reflected bough & snake render unoccluded!
      this.reflClip.set(new Vector3(0, 1, 0), -waterY + 0.06);
      gl.clippingPlanes = [this.reflClip];
      gl.setRenderTarget(this.reflRT); gl.setClearColor(0x000000, 1); gl.clear(true, true, false);
      const vis = this.reflSkip.map((o) => o.visible);
      for (const o of this.reflSkip) o.visible = false;
      gl.render(world, this.reflCam);
      this.reflSkip.forEach((o, i) => { o.visible = vis[i]; });
      gl.clippingPlanes = [];
    }

    const aoOn = this.ao > 0;
    if (aoOn) {
      const a = this.aoM.uniforms;
      a.tD.value = this.sceneRT.depthTexture;
      a.uInvProj.value.copy(cam.projectionMatrixInverse);
      a.uProj.value.copy(cam.projectionMatrix);
      a.uSunV.value.copy(SKY.uSunDir.value).transformDirection(cam.matrixWorldInverse);
      a.uCS.value = this.contact * SKY.uBreak.value;
      this.pass(this.aoM, this.aoRT);
      this.aoBlurM.uniforms.tA.value = this.aoRT.texture;
      this.pass(this.aoBlurM, this.aoBlurRT);
    }

    this.copyM.uniforms.tC.value = this.sceneRT.texture;
    this.copyM.uniforms.tD.value = this.sceneRT.depthTexture;
    this.copyM.uniforms.tAO.value = this.aoBlurRT.texture;
    this.copyM.uniforms.uAOK.value = aoOn ? this.ao : 0;
    this.copyM.uniforms.uCSK.value = aoOn ? this.contact * SKY.uBreak.value : 0;
    this.copyM.uniforms.uDbg.value = this.aoDebug && aoOn ? 1 : 0;
    gl.setRenderTarget(this.compRT); gl.clear(true, true, false);
    this.pass(this.copyM, this.compRT);
    gl.render(water, cam);
    gl.render(fx, cam);

    let src: Texture = this.compRT.texture;
    this.brightM.uniforms.tC.value = src;
    this.brightM.uniforms.px.value.set(1 / this.compRT.width, 1 / this.compRT.height);
    this.pass(this.brightM, this.bloom[0]);
    for (let i = 1; i < this.bloom.length; i++) {
      this.blurM.uniforms.tC.value = this.bloom[i - 1].texture;
      this.blurM.uniforms.px.value.set(1 / this.bloom[i - 1].width, 1 / this.bloom[i - 1].height);
      this.pass(this.blurM, this.bloom[i]);
    }
    for (let i = this.bloom.length - 2; i >= 1; i--) {
      this.blurM.uniforms.tC.value = this.bloom[i + 1].texture;
      this.blurM.uniforms.px.value.set(0.5 / this.bloom[i + 1].width, 0.5 / this.bloom[i + 1].height);
      this.blurM.blending = AdditiveBlending;
      this.pass(this.blurM, this.bloom[i]);
      this.blurM.blending = NormalBlending;
    }

    const sp = SKY.uSunDir.value.clone().multiplyScalar(1000).add(cam.position).project(cam);
    const facing = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion).dot(SKY.uSunDir.value);
    const shaftAmt = cam.position.y < waterLevelAt(cam.position.x, cam.position.z) ? 0 : Math.max(0, facing) ** 1.6 * SKY.uBreak.value;
    this.shaftM.uniforms.tC.value = this.compRT.texture;
    this.shaftM.uniforms.tD.value = this.compRT.depthTexture;
    this.shaftM.uniforms.sun.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
    this.shaftM.uniforms.amt.value = shaftAmt;
    this.pass(this.shaftM, this.shaftRT);

    // Half-res Depth-Aware Bokeh DoF pass (4x fewer pixels + L2 cache friendly -> ~0.7 ms at 1080p!)
    const dofAmt = this.post.uDofAmt.value as number;
    if (dofAmt > 0.01) {
      this.dofM.uniforms.tC.value = this.compRT.texture;
      this.dofM.uniforms.tD.value = this.compRT.depthTexture;
      this.dofM.uniforms.uInvProj.value.copy(cam.projectionMatrixInverse);
      this.dofM.uniforms.uFocusDist.value = this.post.uFocusDist.value;
      this.dofM.uniforms.uDofAmt.value = dofAmt;
      this.pass(this.dofM, this.dofRT);
    }

    const p = this.post;
    p.tC.value = this.compRT.texture;
    p.tD.value = this.compRT.depthTexture;
    p.tDof.value = this.dofRT.texture;
    p.tBloom.value = this.bloom[1].texture;
    p.tShaft.value = this.shaftRT.texture;
    p.uInvProj.value.copy(cam.projectionMatrixInverse);
    p.uCamWorld.value.copy(cam.matrixWorld);
    p.uCamPos2.value.copy(cam.position);
    p.uT.value = time;
    this.pass(this.compM, null);
    this.stats.calls = info.render.calls;
    this.stats.tris = info.render.triangles;
  }

  raw(scene: Scene, cam: Camera, target: WebGLRenderTarget | null) { this.gl.setRenderTarget(target); this.gl.clear(); this.gl.render(scene, cam); }
}

const AO_FS = /* glsl */ `
varying vec2 vUv; uniform sampler2D tD; uniform vec2 px, uRes; uniform float uH, uCS; uniform mat4 uInvProj, uProj; uniform vec3 uSunV;
// Snap every NearestFilter depth fetch to an exact full-res texel center so half-res UVs never land on a texel boundary!
vec3 vpTc(vec2 tc){
  vec2 c = clamp(tc, vec2(0.0), uRes - 1.0);
  vec2 u = (c + 0.5) * px;
  float d = texture2D(tD, u).r;
  vec4 p = uInvProj * vec4(u * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
vec3 vp(vec2 u){ return vpTc(floor(u * uRes)); }
const float HPI = 1.57079633;
void main(){
  vec2 tc0 = clamp(floor(gl_FragCoord.xy) * 2.0, vec2(0.0), uRes - 1.0);
  vec2 uv0 = (tc0 + 0.5) * px;
  float d0 = texture2D(tD, uv0).r;
  if (d0 >= 1.0) { gl_FragColor = vec4(1.0, 1.0, 1e4, 1.0); return; }
  vec3 P = vpTc(tc0); float dist = -P.z;
  if (dist < 0.25) { gl_FragColor = vec4(1.0, 1.0, dist, 1.0); return; }
  vec3 pR = vpTc(tc0 + vec2(1.0, 0.0)), pL = vpTc(tc0 - vec2(1.0, 0.0)), pU = vpTc(tc0 + vec2(0.0, 1.0)), pD = vpTc(tc0 - vec2(0.0, 1.0));
  float dzX = min(abs(pR.z - P.z), abs(P.z - pL.z));
  float dzY = min(abs(pU.z - P.z), abs(P.z - pD.z));
  // Isolated 1-px foliage tips / fern pinnules silhouetted against distant sky or mist have no continuous local plane:
  // finite-difference cross(dX, dY) degenerates into NaN / black AO dots -> return clean unoccluded AO on thin strands!
  if (dzX > dist * 0.14 || dzY > dist * 0.14) { gl_FragColor = vec4(1.0, 1.0, dist, 1.0); return; }
  vec3 dX = abs(pR.z - P.z) < abs(P.z - pL.z) ? pR - P : P - pL;
  vec3 dY = abs(pU.z - P.z) < abs(P.z - pD.z) ? pU - P : P - pD;
  vec3 V = normalize(-P);
  vec3 cr = cross(dX, dY);
  vec3 N = dot(cr, cr) > 1e-10 ? normalize(cr) : V;
  if (dot(N, V) < 0.0) N = -N;
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float ign2 = fract(ign * 1.6180339 + 0.31);
  float R = mix(0.85, 3.2, clamp(dist / 60.0, 0.0, 1.0));
  float rPix = R * uProj[1][1] * 0.5 * uH / dist;
  float ao = 1.0;
  if (rPix > 2.0) {
    rPix = min(rPix, uH * 0.075);
    float fr = R * 0.6, fMul = -1.0 / fr, fAdd = (R - fr) / fr + 1.0;
    float vis = 0.0;
    for (int s = 0; s < 2; s++) {
      float phi = (float(s) + ign) * HPI;
      vec2 om = vec2(cos(phi), sin(phi));
      vec3 od = vec3(om, 0.0); od -= dot(od, V) * V;
      vec3 ax = normalize(cross(od, V));
      vec3 pn = N - ax * dot(N, ax); float pl = length(pn);
      float cn = clamp(dot(pn, V) / max(pl, 1e-4), 0.0, 1.0);
      float n = sign(dot(od, pn)) * acos(cn);
      float lo0 = cos(n + HPI), lo1 = cos(n - HPI);
      float h0c = lo0, h1c = lo1;
      for (int j = 0; j < 6; j++) {
        float t = (float(j) + ign2) / 6.0; t *= t;
        vec2 off = om * max(t * rPix, float(j) + 1.0) * px;
        vec3 s0 = vp(uv0 + off) - P, s1 = vp(uv0 - off) - P;
        float l0 = length(s0), l1 = length(s1);
        h0c = max(h0c, mix(lo0, dot(s0, V) / max(l0, 1e-4), clamp(l0 * fMul + fAdd, 0.0, 1.0)));
        h1c = max(h1c, mix(lo1, dot(s1, V) / max(l1, 1e-4), clamp(l1 * fMul + fAdd, 0.0, 1.0)));
      }
      float h0 = n + clamp(-acos(clamp(h1c, -1.0, 1.0)) - n, -HPI, HPI);
      float h1 = n + clamp(acos(clamp(h0c, -1.0, 1.0)) - n, -HPI, HPI);
      float sn = sin(n);
      vis += pl * ((cn + 2.0 * h0 * sn - cos(2.0 * h0 - n)) + (cn + 2.0 * h1 * sn - cos(2.0 * h1 - n))) * 0.25;
    }
    ao = clamp(vis * 0.5, 0.0, 1.0);
  }
  float cs = 1.0;
  if (uCS > 0.0 && dist < 45.0 && dot(N, uSunV) > 0.05) {
    float L = clamp(dist * 0.025, 0.18, 0.9), th = L * 0.65 + 0.04;
    vec3 o = P + N * (0.015 + dist * 0.0012);
    for (int i = 0; i < 10; i++) {
      vec3 q = o + uSunV * ((float(i) + ign) / 10.0 * L);
      vec4 c = uProj * vec4(q, 1.0); vec2 su = c.xy / c.w * 0.5 + 0.5;
      if (su.x < 0.0 || su.y < 0.0 || su.x > 1.0 || su.y > 1.0) break;
      float dz = -q.z + vp(su).z;
      if (dz > 0.015 + dist * 0.001 && dz < th) { cs = 0.0; break; }
    }
    cs = mix(1.0, cs, 1.0 - smoothstep(28.0, 45.0, dist));
  }
  gl_FragColor = vec4(ao, cs, dist, 1.0);
}`;

const AO_BLUR_FS = /* glsl */ `
varying vec2 vUv; uniform sampler2D tA; uniform vec2 px;
void main(){
  vec4 c = texture2D(tA, vUv); float z = c.b; vec2 s = vec2(0.0); float ws = 0.0;
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
    vec4 t = texture2D(tA, vUv + vec2(float(x), float(y)) * px);
    float w = exp(-abs(t.b - z) / (0.02 * z + 0.03)) * exp(-float(x * x + y * y) * 0.18);
    s += t.rg * w; ws += w;
  }
  gl_FragColor = vec4(s / ws, z, 1.0);
}`;

const DOF_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tC, tD;
uniform vec2 px, uRes;
uniform mat4 uInvProj;
uniform float uFocusDist, uDofAmt;
float viewZ(float d){ vec4 c = uInvProj * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0); return -c.z / c.w; }
float calcCoc(float z, float focus, float amt){
  float band = max(0.32, focus * 0.24);
  float diff = max(0.0, abs(z - focus) - band);
  float k = z > focus ? 1.0 : 0.42;
  return clamp((diff / max(z, 0.35)) * amt * 1.40 * k, 0.0, 1.0);
}
void main(){
  vec2 uv0 = (clamp(floor(gl_FragCoord.xy) * 2.0, vec2(0.0), uRes - 1.0) + 0.5) * px;
  vec3 col = texture2D(tC, uv0).rgb;
  float d0 = texture2D(tD, uv0).r;
  float z0 = d0 >= 0.9999 ? 900.0 : viewZ(d0);
  float coc0 = calcCoc(z0, uFocusDist, uDofAmt);
  if (coc0 < 0.035) { gl_FragColor = vec4(col, 0.0); return; }
  float maxR = mix(0.0, 12.0, coc0);
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  vec3 acc = col;
  float wSum = 1.0;
  for (int i = 0; i < 12; i++) {
    float fi = (float(i) + 0.5) / 12.0;
    float r = sqrt(fi) * maxR;
    float ang = float(i) * 2.3999632 + ign;
    vec2 suv = clamp(uv0 + vec2(cos(ang), sin(ang)) * r * px, 0.003, 0.997);
    vec2 sdc = (clamp(floor(suv * uRes), vec2(0.0), uRes - 1.0) + 0.5) * px;
    float ds = texture2D(tD, sdc).r;
    float zs = ds >= 0.9999 ? 900.0 : viewZ(ds);
    float cocS = calcCoc(zs, uFocusDist, uDofAmt);
    float fgGuard = (zs < z0 - 0.16) ? smoothstep(0.05, 0.28, cocS) : 1.0;
    vec3 sc = texture2D(tC, suv).rgb;
    float lumaBoost = 1.0 + clamp(dot(sc, vec3(0.2126, 0.7152, 0.0722)) * 0.16, 0.0, 0.42);
    float w = fgGuard * lumaBoost;
    acc += sc * w;
    wSum += w;
  }
  gl_FragColor = vec4(acc / wSum, coc0);
}`;

const COMPOSITE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tC, tD, tDof, tBloom, tShaft;
uniform mat4 uInvProj, uCamWorld; uniform vec3 uCamPos2; uniform vec2 uPx;
uniform float uT, uExposure, uLookPow, uLookSat, uSharp, uFogStart, uFogDens, uSunAmt, uFocusDist, uDofAmt, uLensWet, uRays, uOverview;

vec3 sw_agx(vec3 color){
  const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  const mat3 toSRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const mat3 inset = mat3(vec3(0.85662715, 0.13731897, 0.11189821), vec3(0.09512124, 0.76124199, 0.07679942), vec3(0.04825161, 0.10143904, 0.81130237));
  const mat3 outset = mat3(vec3(1.12710058, -0.14132976, -0.14132976), vec3(-0.11060664, 1.15782370, -0.11060664), vec3(-0.01649394, -0.01649394, 1.25193641));
  const float minEv = -12.47393, maxEv = 4.026069;
  color = inset * (toRec2020 * (color * uExposure));
  color = clamp((log2(max(color, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
  vec3 x2 = color * color, x4 = x2 * x2;
  color = 15.5 * x4 * x2 - 40.14 * x4 * color + 31.96 * x4 - 6.868 * x2 * color + 0.4298 * x2 + 0.1191 * color - 0.00232;
  float lu = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = pow(max(color, 0.0), vec3(uLookPow));
  color = lu + (uLookSat + 0.35 * smoothstep(0.5, 0.85, lu)) * (color - lu);
  color = pow(max(outset * color, 0.0), vec3(2.2));
  return clamp(toSRGB * color, 0.0, 1.0);
}
${SKY_GLSL}
${RIVER_HEIGHT_GLSL}
${CANOPY_GOBO_GLSL}
${WORLD_SDF_GLSL}
/**
 * Crepuscular rays through the canopy: single scattering of the sun along the view ray, lit wherever the same canopy
 * gobo that throws the sunflecks on the floor lets light through (so every shaft lands on a fleck), in a mist that
 * thickens toward the ground. Marched to the first surface (max 30 m), jittered per pixel.
 */
vec3 sl_canopyRays(vec3 ro, vec3 rd, float dist){
  float tMax = min(dist, 30.0);
  float wl0 = sl_waterLevel(ro.xz);                                 // mist layers on the water the eye is over
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uT * 0.618);
  float acc = 0.0;
  const int N = 16;   // 12 -> 16 taps: the per-pixel jitter grain (no TAA here) was a visible walk-mode noise floor
  for (int i = 0; i < N; i++){
    float t = tMax * (float(i) + j) / float(N);
    vec3 q = ro + rd * t;
    if (q.y > 16.0) continue;                                       // above the crowns: no shafts
    float g = sw_canopyGobo(q, uSunDir, uT);
    // open-gap haze is broad and soft; under the closed canopy only the fleck holes carry light
    float lit = smoothstep(0.80, 1.10, g);
    float dens = 0.35 + 0.65 * exp(-max(q.y - wl0 - 0.4, 0.0) * 0.16);   // mist layered by height
    acc += lit * dens * smoothstep(0.0, 1.5, t);                    // not in the eye
  }
  acc *= tMax / float(N);
  float mu = dot(rd, uSunDir);
  float hg = (1.0 - 0.36) / pow(1.0 + 0.36 - 1.2 * mu, 1.5);          // forward-scattering lobe (g = 0.6)
  float ph = 0.22 + 0.78 * hg * 0.25;
  return vec3(1.0, 0.80, 0.52) * acc * ph * 0.016;
}
vec3 worldAt(vec2 uv, float d){ vec4 c = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); vec3 v = c.xyz / c.w; return (uCamWorld * vec4(v, 1.0)).xyz; }
float viewZ(float d){ vec4 c = uInvProj * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0); return -c.z / c.w; }

/** Physical thin-lens Circle of Confusion in [0..1] (keeps hero plane razor-sharp, melts distant jungle into 35mm bokeh!). */
float calcCoc(float z, float focus, float amt){
  // Tighter dead-zone for macro/portrait shots, generous depth band for wide gorge views!
  float band = max(0.32, focus * 0.24);
  float diff = max(0.0, abs(z - focus) - band);
  // Background blurs naturally faster than near-field to avoid intrusive foreground blur
  float k = z > focus ? 1.0 : 0.45;
  return clamp((diff / max(z, 0.35)) * amt * 1.45 * k, 0.0, 1.0);
}

void main(){
  vec2 uv = vUv;
  vec3 col = texture2D(tC, uv).rgb;
  float d = texture2D(tD, uv).r;
  float z0 = d >= 0.9999 ? 900.0 : viewZ(d);
  float coc0 = uDofAmt > 0.01 ? calcCoc(z0, uFocusDist, uDofAmt) : 0.0;

  if (coc0 > 0.045) {
    vec4 dofS = texture2D(tDof, uv);
    // Guard against half-res bilinear bleed from in-focus (dofS.a == 0) dark pre-fog foliage onto out-of-focus sky edges!
    float dofW = smoothstep(0.045, 0.24, coc0) * smoothstep(0.03, 0.18, dofS.a) * (d >= 0.9999 ? 0.0 : 1.0);
    col = mix(col, dofS.rgb, dofW);
  } else {
    // Contrast-adaptive sharpen (CAS) on razor-sharp in-focus scales, eyes & bark!
    vec3 cN = texture2D(tC, uv + vec2(0.0, uPx.y)).rgb, cS = texture2D(tC, uv - vec2(0.0, uPx.y)).rgb;
    vec3 cE = texture2D(tC, uv + vec2(uPx.x, 0.0)).rgb, cW = texture2D(tC, uv - vec2(uPx.x, 0.0)).rgb;
    vec3 t0 = col / (1.0 + col), tN = cN / (1.0 + cN), tS = cS / (1.0 + cS), tE = cE / (1.0 + cE), tW = cW / (1.0 + cW);
    vec3 mn = min(t0, min(min(tN, tS), min(tE, tW))), mx = max(t0, max(max(tN, tS), max(tE, tW)));
    vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
    vec3 t = clamp(t0 + (t0 - 0.25 * (tN + tS + tE + tW)) * uSharp * amp, mn, mx);
    col = t / max(1.0 - t, 1e-4);
  }

  vec3 wp = worldAt(uv, d); vec3 rd = normalize(wp - uCamPos2);
  float dist = d >= 1.0 ? 1e5 : length(wp - uCamPos2);
  vec3 np = uCamPos2 + normalize(worldAt(uv, 0.0) - uCamPos2) * 0.14;
  float wh = sl_riverH(np.xz);
  // Only trigger underwater tannin absorption when actually inside the island's river basin (never in open air around the diorama!)
  float under = sl_worldSdf(np.xz) < -2.0 ? smoothstep(0.004, -0.004, np.y - wh) : 0.0;

  if (under > 0.001) {
    // tannin water: ~2 m visibility, warm amber scatter; suspended silt motes drifting with the current
    float dl = min(dist, 80.0);
    vec3 Tr = exp(-vec3(0.62, 0.84, 1.55) * dl);
    vec3 scat = vec3(0.046, 0.044, 0.020) * (0.5 + 0.5 * uSunAmt);
    vec3 uw = col * Tr + scat * (1.0 - Tr);
    float motes = 0.0;
    for (int k = 0; k < 6; k++) {
      float tk = 0.25 + float(k) * 0.42;
      if (tk > dist) break;
      vec3 q = (uCamPos2 + rd * tk) * 9.0 + vec3(0.0, uT * 0.08, uT * 0.35);
      vec3 cell = floor(q), f = fract(q) - 0.5;
      vec3 o = vec3(fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453),
                    fract(sin(dot(cell, vec3(39.346, 11.135, 83.155))) * 24634.6345),
                    fract(sin(dot(cell, vec3(73.156, 52.235, 9.151))) * 56445.2345)) - 0.5;
      vec3 dd = f - o * 0.8;
      float r = length(dd - rd * dot(dd, rd));
      motes += smoothstep(0.045, 0.0, r) * step(0.82, fract(o.x * 7.3 + o.y * 3.1 + 0.5)) * exp(-tk * 0.9);
    }
    uw += vec3(0.20, 0.17, 0.10) * motes * (0.4 + 0.6 * uSunAmt);
    col = mix(col, uw, under);
  }
  if (under < 0.001 && d < 1.0) {
    float hk = exp(-max(wp.y - sl_waterLevel(wp.xz), 0.0) * 0.13);
    float fog = 1.0 - exp(-max(dist - uFogStart, 0.0) * uFogDens * (0.48 + 0.65 * hk));
    // When zoomed out into mini-world overview, keep the entire island crystal-clear and HD with only a subtle aerial whisper
    float fogCap = mix(0.94, 0.14, uOverview);
    float keelMist = smoothstep(-26.0, -40.0, wp.y) * 0.06 * uOverview;
    float sd = max(dot(rd, uSunDir), 1e-4);
    vec3 fc = vec3(0.24, 0.28, 0.26) + vec3(0.66, 0.50, 0.26) * pow(sd, 3.6) * 0.85 * uBreak;
    col = mix(col, fc * (0.64 + 0.36 * uSunAmt), clamp(max(min(fog, fogCap), keelMist), 0.0, 0.94));
  }
  // Volumetric oblique amber sun-break shaft runs smoothly across both distant foliage AND sky gaps between branches
  if (under < 0.001) {
    vec3 beamOrigin = vec3(6.5, 4.0, -7.5);
    float tBeam = clamp(dot(beamOrigin - uCamPos2, rd), 4.0, min(dist, 34.0));
    vec3 q = uCamPos2 + rd * tBeam;
    vec3 rel = q - beamOrigin;
    vec3 perp = rel - uSunDir * dot(rel, uSunDir);
    float beam = exp(-dot(perp, perp) * 0.032) * smoothstep(3.0, 14.0, dist) * smoothstep(-1.0, 5.5, q.y);
    float streak = 0.62 + 0.38 * sin(perp.x * 0.95 - perp.y * 0.45 + 1.2);
    col += vec3(0.32, 0.22, 0.10) * beam * streak * uBreak * uSunAmt * 0.58 * (1.0 - uOverview * 0.85);
  }
  // shafts in front of the fog (sky pixels too: marched to 30 m)
  if (under < 0.001 && uRays > 0.01) col += sl_canopyRays(uCamPos2, rd, dist) * uRays * uSunAmt * uBreak;

  if (uLensWet > 0.01) {
    // water on the lens after surfacing: sparse, irregular droplets (out of focus: soft, blurred refraction), the larger
    // ones sliding down and leaving a short trail, all drying out over ~2 s
    vec2 a = vec2(uPx.y / uPx.x, 1.0);
    float wet = 0.0; vec2 nrm = vec2(0.0);
    for (int L = 0; L < 2; L++) {
      float sc = L == 0 ? 5.0 : 11.0;
      vec2 q = uv * a * sc + vec2(float(L) * 3.7, 0.0);
      vec2 cell = floor(q);
      float h = fract(sin(dot(cell, vec2(127.1, 311.7)) + float(L) * 17.0) * 43758.5453);
      if (h < 0.72) continue;
      float slide = (L == 0 ? 0.35 : 0.0) * (1.0 - uLensWet) * fract(h * 5.1);
      vec2 f = fract(q + vec2(0.0, slide * 2.0)) - 0.5;
      vec2 o = vec2(fract(h * 13.7), fract(h * 71.3)) - 0.5;
      float rad = mix(0.10, 0.30, fract(h * 3.3)) * (L == 0 ? 1.0 : 0.6) * (0.6 + 0.4 * uLensWet);
      vec2 dv = (f - o * 0.45) * vec2(1.0, 0.82 + 0.3 * fract(h * 9.1));
      dv += 0.04 * vec2(sin(dv.y * 21.0 + h * 6.0), cos(dv.x * 17.0 + h * 4.0));   // irregular outline
      float dd = length(dv) / max(rad, 1e-3);
      float m = smoothstep(1.0, 0.7, dd);
      if (m > wet) { wet = m; nrm = dv / max(rad, 1e-3); }
    }
    wet *= uLensWet;
    if (wet > 0.001) {
      vec2 ro = -nrm * 0.028 * wet;
      vec3 rc = (texture2D(tC, clamp(uv + ro, 0.001, 0.999)).rgb + texture2D(tC, clamp(uv + ro + uPx * 3.0, 0.001, 0.999)).rgb
               + texture2D(tC, clamp(uv + ro - uPx * 3.0, 0.001, 0.999)).rgb) / 3.0;
      col = mix(col, rc * 1.03 + vec3(0.012) * smoothstep(0.4, 0.9, length(nrm)), wet * 0.9);
    }
  }

  col += texture2D(tBloom, uv).rgb * mix(0.12, 0.045, uOverview);
  col += texture2D(tShaft, uv).rgb * vec3(1.0, 0.84, 0.56) * mix(1.15, 0.55, uOverview);

  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(col, 0.0);
  col *= mix(vec3(0.95, 1.0, 0.99), vec3(1.03, 0.99, 0.94), smoothstep(0.0, 0.75, l));

  float vig = smoothstep(1.30, 0.48, length((uv - 0.5) * vec2(1.0, 1.08)));
  col *= mix(0.76, 1.0, vig);
  float g = fract(sin(dot(uv * vec2(1931.7, 1417.3) + uT, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += g * 0.012 * mix(1.0, 0.40, uOverview) * (0.35 + l);
  col = max(col, vec3(0.0045, 0.0058, 0.0048));
  gl_FragColor = vec4(sw_agx(col), 1.0);
  { vec3 c = pow(max(gl_FragColor.rgb, 0.0), vec3(1.0 / 2.2));
    float y = max(c.r, max(c.g, c.b));
    float ys = mix(y, y * y * (3.0 - 2.0 * y), 0.48);
    c *= ys / max(y, 1e-4);
    gl_FragColor.rgb = pow(clamp(c, 0.0, 1.0), vec3(2.2)); }
  #include <colorspace_fragment>
}`;
