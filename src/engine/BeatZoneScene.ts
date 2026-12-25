import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  LANE_CONFIGS,
  type AudioAnalysisResult,
  type LaneIndex,
  type LiveAudioFrame,
  type RhythmNote,
  type VisualStyle,
} from '../types/rhythm';
import { buildProceduralTextures, type ProceduralTextures } from './textures';

const LANE_WIDTH = 1.72;
const HIGHWAY_WIDTH = LANE_WIDTH * 4;
const HIGHWAY_LENGTH = 115;
const HIT_Z = 4.6;
const SPAWN_Z = -96;
const TRAVEL_DISTANCE = HIT_Z - SPAWN_Z;

// Pre-allocated math helpers (zero GC inside animation loop)
const _vec3 = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _mat4 = new THREE.Matrix4();
const _color = new THREE.Color();
const _targetColor = new THREE.Color();

interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: THREE.Color;
}

interface PooledRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
}

interface PooledSpark {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  startSize: number;
}

interface ActiveNoteVisual {
  group: THREE.Group;
  coreMat: THREE.MeshStandardMaterial;
  glowSprite: THREE.Sprite;
  holdMesh: THREE.Mesh;
  holdMat: THREE.MeshBasicMaterial;
  holdCap: THREE.Mesh;
  holdCapMat: THREE.MeshBasicMaterial;
  inUse: boolean;
  noteId: number;
  lane: LaneIndex;
}

interface ReceptorVisual {
  group: THREE.Group;
  pad: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshStandardMaterial;
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  glow: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  pressAmount: number;
  hitFlash: number;
  holdActive: boolean;
}

export interface FrameCallbacks {
  onTick: (dt: number, elapsed: number) => {
    audio: LiveAudioFrame;
    analysis: AudioAnalysisResult | null;
    speedMultiplier: number;
    lanePressed: [boolean, boolean, boolean, boolean];
    isPlaying: boolean;
  };
}

export function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class BeatZoneScene {
  private container: HTMLElement;
  public readonly canvas: HTMLCanvasElement;
  public readonly isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: ProceduralTextures;
  private clock = new THREE.Clock();

  private visualStyle: VisualStyle = 'cyber';
  private baseFov = 62;
  private camPulse = 0;
  private bassShake = 0;
  private snareShake = 0;
  private snareFlash = 0;
  private hihatSpark = 0;
  private dropWave = 0;
  private scrollOffset = 0;

  // Dynamic lights
  private keyLight!: THREE.DirectionalLight;
  private rimCyan!: THREE.PointLight;
  private rimMagenta!: THREE.PointLight;
  private horizonLight!: THREE.PointLight;

  // Environment groups per style
  private cyberGroup = new THREE.Group();
  private tunnelGroup = new THREE.Group();
  private nebulaGroup = new THREE.Group();

  // Animated environment pieces
  private highwayMat!: THREE.MeshStandardMaterial;
  private railMats: THREE.MeshBasicMaterial[] = [];
  private dividerGlowMats: THREE.MeshBasicMaterial[] = [];
  private hitLineMat!: THREE.MeshBasicMaterial;
  private hitLineHalo!: THREE.Sprite;
  private horizonCore!: THREE.Sprite;
  private horizonInnerRing!: THREE.Mesh;
  private horizonOuterRing!: THREE.Mesh;
  private skyMesh!: THREE.Mesh;
  private hexPlaneMat!: THREE.MeshBasicMaterial;
  private beatBarPool: THREE.Mesh[] = [];
  private beatBarMats: THREE.MeshBasicMaterial[] = [];

  // Equalizer towers (16 pairs = 32 bars each side)
  private eqBarsLeft: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; baseH: number }[] = [];
  private eqBarsRight: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; baseH: number }[] = [];
  private cyberArches: { group: THREE.Group; mat: THREE.MeshBasicMaterial; z: number }[] = [];
  private tunnelRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; z: number; idx: number }[] = [];

  // Warp star streaks instanced mesh
  private streakMesh!: THREE.InstancedMesh;
  private streakData: { x: number; y: number; z: number; speed: number; len: number; color: THREE.Color }[] = [];
  private readonly streakCount = 140;

  // Receptors
  private receptors: ReceptorVisual[] = [];

  // Full-lane glow flash strips & edge flashes
  private laneFlashMats: THREE.MeshBasicMaterial[] = [];
  private laneFlashValues: [number, number, number, number] = [0, 0, 0, 0];
  private laneFlashTexture: THREE.CanvasTexture | null = null;

  // Note visual pool
  private notePool: ActiveNoteVisual[] = [];
  private readonly notePoolSize = 84;
  private noteGeoCache: {
    chassis: THREE.ExtrudeGeometry;
    core: THREE.BoxGeometry;
    chevron: THREE.ExtrudeGeometry;
    trim: THREE.EdgesGeometry;
    holdPlane: THREE.PlaneGeometry;
    holdCap: THREE.CircleGeometry;
  };

  // Particle burst system (InstancedMesh diamond shards)
  private particleMesh!: THREE.InstancedMesh;
  private particles: PooledParticle[] = [];
  private readonly maxParticles = 420;

  // Star sparkle explosion sprites
  private sparks: PooledSpark[] = [];
  private readonly maxSparks = 44;

  // Shockwave rings pool
  private rings: PooledRing[] = [];
  private readonly maxRings = 28;

  // Loop management
  private frameId = 0;
  private disposed = false;
  private callbacks: FrameCallbacks;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: FrameCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04050e);
    this.scene.fog = new THREE.FogExp2(0x06061a, 0.0115);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(this.baseFov, w / h, 0.2, 220);
    // Fixed central perspective calibrated for vertical 9:16 framing
    this.camera.position.set(0, 6.1, 15.8);
    this.camera.lookAt(0, -1.7, -15);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // Required for crisp 1080x1920 frame capture
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.canvas = this.renderer.domElement;
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    container.appendChild(this.canvas);

    // WebGL context loss safety
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.stopLoop();
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      if (!this.disposed) this.startLoop();
    });

    // Studio environment reflections (PMREM) on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = buildProceduralTextures(maxAniso);

    // Post-processing bloom on GPU only
    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.56, 0.42, 0.62);
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    // Build shared composite note geometries
    this.noteGeoCache = this.createNoteGeometries();

    // Build scene layers
    this.setupLighting();
    this.buildSkyAndHorizon();
    this.buildHighway();
    this.buildReceptors();
    this.buildCyberArena();
    this.buildHyperspaceTunnel();
    this.buildNebulaGrid();
    this.buildStarStreaks();
    this.buildNotePool();
    this.buildParticleSystem();
    this.buildRingPool();

    this.setVisualStyle('cyber');

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);

    this.startLoop();
  }

  private laneX(lane: number): number {
    return (lane - 1.5) * LANE_WIDTH;
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0x7c8cff, 0x160928, 1.15);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight(0xeef4ff, 1.65);
    this.keyLight.position.set(4, 16, 14);
    this.scene.add(this.keyLight);

    this.rimCyan = new THREE.PointLight(0x00e5ff, 34, 48, 1.5);
    this.rimCyan.position.set(-7.5, 4.5, 2);
    this.scene.add(this.rimCyan);

    this.rimMagenta = new THREE.PointLight(0xff2a9d, 34, 48, 1.5);
    this.rimMagenta.position.set(7.5, 4.5, 2);
    this.scene.add(this.rimMagenta);

    this.horizonLight = new THREE.PointLight(0x9d4edd, 80, 120, 1.2);
    this.horizonLight.position.set(0, 8, -82);
    this.scene.add(this.horizonLight);
  }

  private createNoteGeometries() {
    // Beveled octagonal/arcade-tile chassis
    const shape = new THREE.Shape();
    const hw = 0.64;
    const hd = 0.36;
    const ch = 0.14;
    shape.moveTo(-hw + ch, -hd);
    shape.lineTo(hw - ch, -hd);
    shape.lineTo(hw, -hd + ch);
    shape.lineTo(hw, hd - ch);
    shape.lineTo(hw - ch, hd);
    shape.lineTo(-hw + ch, hd);
    shape.lineTo(-hw, hd - ch);
    shape.lineTo(-hw, -hd + ch);
    shape.closePath();

    const chassis = new THREE.ExtrudeGeometry(shape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 2,
    });
    chassis.rotateX(Math.PI / 2);
    chassis.center();

    const core = new THREE.BoxGeometry(0.98, 0.12, 0.44);

    // Raised forward chevron accent
    const chev = new THREE.Shape();
    chev.moveTo(-0.28, -0.09);
    chev.lineTo(0, 0.12);
    chev.lineTo(0.28, -0.09);
    chev.lineTo(0.20, -0.15);
    chev.lineTo(0, 0.01);
    chev.lineTo(-0.20, -0.15);
    chev.closePath();
    const chevron = new THREE.ExtrudeGeometry(chev, {
      depth: 0.06,
      bevelEnabled: false,
    });
    chevron.rotateX(-Math.PI / 2);
    chevron.center();

    const trim = new THREE.EdgesGeometry(chassis);
    const holdPlane = new THREE.PlaneGeometry(0.84, 1);
    holdPlane.rotateX(-Math.PI / 2);
    const holdCap = new THREE.CircleGeometry(0.42, 20);
    holdCap.rotateX(-Math.PI / 2);

    return { chassis, core, chevron, trim, holdPlane, holdCap };
  }

  private buildSkyAndHorizon(): void {
    // Deep cosmic backdrop sphere
    const skyGeo = new THREE.PlaneGeometry(180, 140);
    const skyMat = new THREE.MeshBasicMaterial({
      map: this.textures.nebulaSky,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.position.set(0, 26, -118);
    this.scene.add(this.skyMesh);

    // Luminous horizon core star
    const flareMat = new THREE.SpriteMaterial({
      map: this.textures.horizonFlare,
      color: 0xdff8ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.horizonCore = new THREE.Sprite(flareMat);
    this.horizonCore.position.set(0, 2.8, -96);
    this.horizonCore.scale.set(42, 21, 1);
    this.scene.add(this.horizonCore);

    // Twin rotating geometric horizon portals
    const innerGeo = new THREE.TorusGeometry(4.2, 0.14, 10, 48);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.horizonInnerRing = new THREE.Mesh(innerGeo, innerMat);
    this.horizonInnerRing.position.set(0, 2.8, -94);
    this.scene.add(this.horizonInnerRing);

    const outerGeo = new THREE.TorusGeometry(6.8, 0.1, 10, 6);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff2a9d,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.horizonOuterRing = new THREE.Mesh(outerGeo, outerMat);
    this.horizonOuterRing.position.set(0, 2.8, -95);
    this.scene.add(this.horizonOuterRing);
  }

  private buildHighway(): void {
    // Primary obsidian reflective highway deck
    const deckGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH, HIGHWAY_LENGTH);
    deckGeo.rotateX(-Math.PI / 2);
    this.highwayMat = new THREE.MeshStandardMaterial({
      map: this.textures.highwayAlbedo,
      roughnessMap: this.textures.highwayRoughness,
      metalness: 0.86,
      roughness: 0.28,
      color: 0x1e2246,
      emissive: 0x0b0e28,
      emissiveIntensity: 0.75,
    });
    const deck = new THREE.Mesh(deckGeo, this.highwayMat);
    deck.position.set(0, 0, (HIT_Z + SPAWN_Z) * 0.5 + 4);
    this.scene.add(deck);

    // Structural metallic base apron underneath deck so sides look thick & futuristic
    const apronGeo = new THREE.BoxGeometry(HIGHWAY_WIDTH + 0.9, 0.42, HIGHWAY_LENGTH + 8);
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x090b1b,
      metalness: 0.9,
      roughness: 0.35,
    });
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.position.set(0, -0.24, (HIT_Z + SPAWN_Z) * 0.5 + 4);
    this.scene.add(apron);

    // Glowing outer highway rails (Electric Blue left, Neon Magenta right)
    const railGeo = new THREE.BoxGeometry(0.18, 0.24, HIGHWAY_LENGTH + 6);
    const railColors = [0x00e5ff, 0xff2a9d];
    for (let s = 0; s < 2; s++) {
      const mat = new THREE.MeshBasicMaterial({
        color: railColors[s],
        toneMapped: false,
      });
      this.railMats.push(mat);
      const rail = new THREE.Mesh(railGeo, mat);
      rail.position.set(
        s === 0 ? -HIGHWAY_WIDTH / 2 - 0.14 : HIGHWAY_WIDTH / 2 + 0.14,
        0.1,
        (HIT_Z + SPAWN_Z) * 0.5 + 4
      );
      this.scene.add(rail);

      // Subtle vertical rail fin for 3D silhouette depth
      const finGeo = new THREE.BoxGeometry(0.06, 0.08, HIGHWAY_LENGTH + 6);
      const finMat = new THREE.MeshBasicMaterial({
        color: railColors[s],
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
      });
      const fin = new THREE.Mesh(finGeo, finMat);
      fin.position.set(
        s === 0 ? -HIGHWAY_WIDTH / 2 - 0.38 : HIGHWAY_WIDTH / 2 + 0.38,
        0.26,
        (HIT_Z + SPAWN_Z) * 0.5 + 4
      );
      this.scene.add(fin);
    }

    // 3 interior glowing lane dividers
    const divGeo = new THREE.BoxGeometry(0.055, 0.04, HIGHWAY_LENGTH + 4);
    const divColors = [0x5ce1ff, 0xa855f7, 0xff5ec4];
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: divColors[i],
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
      });
      this.dividerGlowMats.push(mat);
      const div = new THREE.Mesh(divGeo, mat);
      div.position.set((i - 1) * LANE_WIDTH, 0.03, (HIT_Z + SPAWN_Z) * 0.5 + 4);
      this.scene.add(div);
    }

    // Bright foreground hit line bar
    const hitGeo = new THREE.BoxGeometry(HIGHWAY_WIDTH + 0.9, 0.075, 0.18);
    this.hitLineMat = new THREE.MeshBasicMaterial({
      color: 0xe6fbff,
      toneMapped: false,
    });
    const hitBar = new THREE.Mesh(hitGeo, this.hitLineMat);
    hitBar.position.set(0, 0.055, HIT_Z);
    this.scene.add(hitBar);

    const haloMat = new THREE.SpriteMaterial({
      map: this.textures.horizonFlare,
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.hitLineHalo = new THREE.Sprite(haloMat);
    this.hitLineHalo.position.set(0, 0.14, HIT_Z);
    this.hitLineHalo.scale.set(HIGHWAY_WIDTH + 6, 1.5, 1);
    this.scene.add(this.hitLineHalo);

    // Beat bar pool (syncs strictly to BPM grid markers on the highway)
    const beatGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH - 0.12, 0.14);
    beatGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x8b5cf6,
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const bar = new THREE.Mesh(beatGeo, mat);
      bar.visible = false;
      this.scene.add(bar);
      this.beatBarPool.push(bar);
      this.beatBarMats.push(mat);
    }

    // Full-lane glow flash strips (bright foreground gradient fading cleanly toward horizon)
    const flCanvas = document.createElement('canvas');
    flCanvas.width = 64;
    flCanvas.height = 256;
    const flCtx = flCanvas.getContext('2d')!;
    const vertGrad = flCtx.createLinearGradient(0, 256, 0, 0);
    vertGrad.addColorStop(0, 'rgba(255,255,255,0.95)');
    vertGrad.addColorStop(0.28, 'rgba(255,255,255,0.52)');
    vertGrad.addColorStop(0.62, 'rgba(255,255,255,0.16)');
    vertGrad.addColorStop(1, 'rgba(255,255,255,0.0)');
    flCtx.fillStyle = vertGrad;
    flCtx.fillRect(0, 0, 64, 256);

    // Side-edge boost inside each lane flash so lane walls light up crisply
    const edgeGrad = flCtx.createLinearGradient(0, 0, 64, 0);
    edgeGrad.addColorStop(0, 'rgba(255,255,255,0.65)');
    edgeGrad.addColorStop(0.16, 'rgba(255,255,255,0.08)');
    edgeGrad.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    edgeGrad.addColorStop(0.84, 'rgba(255,255,255,0.08)');
    edgeGrad.addColorStop(1, 'rgba(255,255,255,0.65)');
    flCtx.globalCompositeOperation = 'source-atop';
    flCtx.fillStyle = edgeGrad;
    flCtx.fillRect(0, 0, 64, 256);

    this.laneFlashTexture = new THREE.CanvasTexture(flCanvas);
    this.laneFlashTexture.colorSpace = THREE.SRGBColorSpace;

    const flashLen = 58;
    const flashGeo = new THREE.PlaneGeometry(LANE_WIDTH - 0.08, flashLen);
    flashGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.laneFlashTexture,
        color: LANE_CONFIGS[i].glowHex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        toneMapped: false,
      });
      const strip = new THREE.Mesh(flashGeo, mat);
      strip.position.set(this.laneX(i), 0.036, HIT_Z - flashLen * 0.5 + 0.5);
      this.scene.add(strip);
      this.laneFlashMats.push(mat);
    }
  }

  private buildReceptors(): void {
    const outerGeo = new THREE.ExtrudeGeometry(
      (() => {
        const s = new THREE.Shape();
        const hw = 0.7;
        const hd = 0.44;
        const c = 0.16;
        s.moveTo(-hw + c, -hd);
        s.lineTo(hw - c, -hd);
        s.lineTo(hw, -hd + c);
        s.lineTo(hw, hd - c);
        s.lineTo(hw - c, hd);
        s.lineTo(-hw + c, hd);
        s.lineTo(-hw, hd - c);
        s.lineTo(-hw, -hd + c);
        s.closePath();
        return s;
      })(),
      { depth: 0.14, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 }
    );
    outerGeo.rotateX(Math.PI / 2);
    outerGeo.center();

    const frameGeo = new THREE.RingGeometry(0.46, 0.58, 6);
    frameGeo.rotateX(-Math.PI / 2);

    const beamGeo = new THREE.CylinderGeometry(0.68, 0.52, 9.5, 16, 1, true);
    beamGeo.translate(0, 4.75, 0);

    for (let i = 0; i < 4; i++) {
      const cfg = LANE_CONFIGS[i];
      const group = new THREE.Group();
      group.position.set(this.laneX(i), 0.04, HIT_Z);

      const pad = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x0b0e20,
        metalness: 0.92,
        roughness: 0.22,
      });
      const body = new THREE.Mesh(outerGeo, bodyMat);
      pad.add(body);

      const coreMat = new THREE.MeshStandardMaterial({
        color: cfg.hex,
        emissive: cfg.emissiveHex,
        emissiveIntensity: 0.55,
        metalness: 0.35,
        roughness: 0.35,
      });
      const coreMesh = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.08, 0.44), coreMat);
      coreMesh.position.y = 0.06;
      pad.add(coreMesh);

      const ringMat = new THREE.MeshBasicMaterial({
        color: cfg.glowHex,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const ring = new THREE.Mesh(frameGeo, ringMat);
      ring.position.y = 0.11;
      pad.add(ring);

      group.add(pad);

      // Vertical impact beam
      const beamMat = new THREE.MeshBasicMaterial({
        color: cfg.hex,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 0.1;
      group.add(beam);

      // Additive floor glow sprite
      const glowMat = new THREE.SpriteMaterial({
        map: this.textures.glowSprite,
        color: cfg.hex,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glow = new THREE.Sprite(glowMat);
      glow.position.y = 0.28;
      glow.scale.set(2.4, 1.8, 1);
      group.add(glow);

      this.scene.add(group);
      this.receptors.push({
        group,
        pad,
        ringMat,
        coreMat,
        beam,
        beamMat,
        glow,
        glowMat,
        pressAmount: 0,
        hitFlash: 0,
        holdActive: false,
      });
    }
  }

  private buildCyberArena(): void {
    // 16 pairs of glowing 3D equalizer towers flanking the highway (inspired by reference screenshot 2)
    const barGeo = new THREE.BoxGeometry(0.65, 1, 0.9);
    barGeo.translate(0, 0.5, 0);

    for (let i = 0; i < 16; i++) {
      const z = -6 - i * 5.2;
      const xOffset = HIGHWAY_WIDTH / 2 + 1.65 + (i % 3) * 0.55;
      const t = i / 15;
      const leftColor = new THREE.Color().setHSL(0.52 + t * 0.22, 0.95, 0.58);
      const rightColor = new THREE.Color().setHSL(0.86 - t * 0.14, 0.95, 0.6);

      const matL = new THREE.MeshStandardMaterial({
        color: leftColor,
        emissive: leftColor,
        emissiveIntensity: 1.45,
        metalness: 0.3,
        roughness: 0.25,
        toneMapped: false,
      });
      const meshL = new THREE.Mesh(barGeo, matL);
      meshL.position.set(-xOffset, 0, z);
      this.cyberGroup.add(meshL);
      this.eqBarsLeft.push({ mesh: meshL, mat: matL, baseH: 1.2 + Math.sin(i * 0.7) * 0.5 });

      const matR = new THREE.MeshStandardMaterial({
        color: rightColor,
        emissive: rightColor,
        emissiveIntensity: 1.45,
        metalness: 0.3,
        roughness: 0.25,
        toneMapped: false,
      });
      const meshR = new THREE.Mesh(barGeo, matR);
      meshR.position.set(xOffset, 0, z);
      this.cyberGroup.add(meshR);
      this.eqBarsRight.push({ mesh: meshR, mat: matR, baseH: 1.2 + Math.cos(i * 0.65) * 0.5 });
    }

    // Overhead angled futuristic neon arches marching forward with BPM
    const archShape = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-8.4, 0, 0),
      new THREE.Vector3(-6.2, 7.6, 0),
      new THREE.Vector3(0, 10.6, 0),
      new THREE.Vector3(6.2, 7.6, 0),
      new THREE.Vector3(8.4, 0, 0),
    ]);
    const archGeo = new THREE.TubeGeometry(archShape, 36, 0.095, 8, false);

    for (let i = 0; i < 8; i++) {
      const z = -90 + i * 12.5;
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x00e5ff : 0xff2a9d,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(archGeo, mat);
      g.add(mesh);
      g.position.z = z;
      this.cyberGroup.add(g);
      this.cyberArches.push({ group: g, mat, z });
    }

    // Subtle reflective outer floor grid wings
    const wingGeo = new THREE.PlaneGeometry(58, HIGHWAY_LENGTH + 10);
    wingGeo.rotateX(-Math.PI / 2);
    this.hexPlaneMat = new THREE.MeshBasicMaterial({
      map: this.textures.hexGrid,
      color: 0x7c4dff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const wing = new THREE.Mesh(wingGeo, this.hexPlaneMat);
    wing.position.set(0, -0.35, (HIT_Z + SPAWN_Z) * 0.5);
    this.cyberGroup.add(wing);

    this.scene.add(this.cyberGroup);
  }

  private buildHyperspaceTunnel(): void {
    // Inspired directly by reference screenshot 4: concentric circular neon tunnel rings
    const ringGeo = new THREE.TorusGeometry(9.6, 0.075, 8, 64);
    const ringCount = 26;
    for (let i = 0; i < ringCount; i++) {
      const col = new THREE.Color().setHSL(0.56 + (i % 5) * 0.075, 0.95, 0.62);
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      const z = -98 + i * 4.2;
      mesh.position.set(0, 2.2, z);
      this.tunnelGroup.add(mesh);
      this.tunnelRings.push({ mesh, mat, z, idx: i });
    }

    // Outer dashed speed-ring ribs
    const outerGeo = new THREE.TorusGeometry(13.2, 0.045, 6, 48);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xa855f7 : 0x00e5ff,
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(outerGeo, mat);
      mesh.position.set(0, 2.2, -92 + i * 9);
      this.tunnelGroup.add(mesh);
    }

    this.scene.add(this.tunnelGroup);
  }

  private buildNebulaGrid(): void {
    // Inspired by reference screenshot 5: luminous outer hex floor + radiant violet aurora wings
    const wingGeo = new THREE.PlaneGeometry(76, HIGHWAY_LENGTH + 20);
    wingGeo.rotateX(-Math.PI / 2);
    const wingMat = new THREE.MeshBasicMaterial({
      map: this.textures.hexGrid,
      color: 0x00f0b5,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const wing = new THREE.Mesh(wingGeo, wingMat);
    wing.position.set(0, -0.32, (HIT_Z + SPAWN_Z) * 0.5);
    this.nebulaGroup.add(wing);

    // Floating side laser monolith arcs
    const monoGeo = new THREE.BoxGeometry(0.18, 12, 0.18);
    for (let i = 0; i < 10; i++) {
      const z = -12 - i * 8.5;
      const matL = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x00e5ff : 0xa855f7,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
      });
      const mL = new THREE.Mesh(monoGeo, matL);
      mL.position.set(-10.5 - (i % 2) * 1.4, 5, z);
      mL.rotation.z = -0.26;
      this.nebulaGroup.add(mL);

      const matR = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xff2a9d : 0x3b82f6,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
      });
      const mR = new THREE.Mesh(monoGeo, matR);
      mR.position.set(10.5 + (i % 2) * 1.4, 5, z);
      mR.rotation.z = 0.26;
      this.nebulaGroup.add(mR);
    }

    this.scene.add(this.nebulaGroup);
  }

  private buildStarStreaks(): void {
    const geo = new THREE.BoxGeometry(0.055, 0.055, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.streakMesh = new THREE.InstancedMesh(geo, mat, this.streakCount);
    this.streakMesh.frustumCulled = false;

    const palette = [0x00e5ff, 0xa855f7, 0xff2a9d, 0x60a5fa, 0xffffff];
    for (let i = 0; i < this.streakCount; i++) {
      const angle = Math.random() * Math.PI * 1.15 - Math.PI * 0.075;
      const radius = 5.5 + Math.random() * 18;
      const x = Math.cos(angle) * radius;
      const y = Math.max(0.5, Math.sin(angle) * radius * 0.72 + 1.5);
      const z = -98 + Math.random() * 108;
      const speed = 26 + Math.random() * 44;
      const len = 1.6 + Math.random() * 4.2;
      const color = new THREE.Color(palette[i % palette.length]);
      this.streakData.push({ x, y, z, speed, len, color });
      this.streakMesh.setColorAt(i, color);
    }
    this.streakMesh.instanceColor!.needsUpdate = true;
    this.scene.add(this.streakMesh);
  }

  private buildNotePool(): void {
    const chassisMatShared = new THREE.MeshStandardMaterial({
      color: 0x0b0e22,
      metalness: 0.9,
      roughness: 0.2,
    });
    const chevMatShared = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });

    for (let i = 0; i < this.notePoolSize; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const chassis = new THREE.Mesh(this.noteGeoCache.chassis, chassisMatShared);
      group.add(chassis);

      const coreMat = new THREE.MeshStandardMaterial({
        color: 0x00e5ff,
        emissive: 0x00e5ff,
        emissiveIntensity: 1.55,
        metalness: 0.2,
        roughness: 0.22,
        toneMapped: false,
      });
      const core = new THREE.Mesh(this.noteGeoCache.core, coreMat);
      core.position.y = 0.13;
      group.add(core);

      const chev = new THREE.Mesh(this.noteGeoCache.chevron, chevMatShared);
      chev.position.y = 0.2;
      group.add(chev);

      const trimMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78 });
      const trim = new THREE.LineSegments(this.noteGeoCache.trim, trimMat);
      group.add(trim);

      const spriteMat = new THREE.SpriteMaterial({
        map: this.textures.glowSprite,
        color: 0x00e5ff,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glowSprite = new THREE.Sprite(spriteMat);
      glowSprite.position.y = 0.16;
      glowSprite.scale.set(2.35, 1.35, 1);
      group.add(glowSprite);

      // Sustain ribbon attached in scene space (updated directly behind head)
      const holdMat = new THREE.MeshBasicMaterial({
        map: this.textures.sustainChevron,
        color: 0x00e5ff,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const holdMesh = new THREE.Mesh(this.noteGeoCache.holdPlane, holdMat);
      holdMesh.visible = false;
      this.scene.add(holdMesh);

      const holdCapMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const holdCap = new THREE.Mesh(this.noteGeoCache.holdCap, holdCapMat);
      holdCap.visible = false;
      this.scene.add(holdCap);

      this.scene.add(group);
      this.notePool.push({
        group,
        coreMat,
        glowSprite,
        holdMesh,
        holdMat,
        holdCap,
        holdCapMat,
        inUse: false,
        noteId: -1,
        lane: 0,
      });
    }
  }

  private buildParticleSystem(): void {
    const geo = new THREE.OctahedronGeometry(0.11, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.particleMesh = new THREE.InstancedMesh(geo, mat, this.maxParticles);
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 0.001,
        color: new THREE.Color(0xffffff),
      });
      _mat4.makeTranslation(0, -50, 0);
      this.particleMesh.setMatrixAt(i, _mat4);
      this.particleMesh.setColorAt(i, this.particles[i].color);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.particleMesh.instanceColor!.needsUpdate = true;
    this.scene.add(this.particleMesh);
  }

  private buildRingPool(): void {
    const geo = new THREE.PlaneGeometry(2.0, 2.0);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < this.maxRings; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.textures.ringShockwave,
        color: 0x00e5ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.rings.push({
        mesh,
        mat,
        active: false,
        life: 0,
        maxLife: 0.42,
        startScale: 0.7,
        endScale: 3.1,
      });
    }

    // Star-sparkle explosion sprite pool for crisp additive hit bursts
    for (let i = 0; i < this.maxSparks; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.sparkle,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.sparks.push({
        sprite,
        mat,
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.36,
        startSize: 0.9,
      });
    }
  }

  public setVisualStyle(style: VisualStyle): void {
    this.visualStyle = style;
    this.cyberGroup.visible = style === 'cyber';
    this.tunnelGroup.visible = style === 'tunnel';
    this.nebulaGroup.visible = style === 'nebula';

    if (style === 'tunnel') {
      this.scene.fog = new THREE.FogExp2(0x040314, 0.0102);
      this.skyMesh.visible = false;
    } else if (style === 'nebula') {
      this.scene.fog = new THREE.FogExp2(0x0f0728, 0.0086);
      this.skyMesh.visible = true;
    } else {
      this.scene.fog = new THREE.FogExp2(0x06061a, 0.0112);
      this.skyMesh.visible = true;
    }
  }

  /** Trigger explosive beat-synced burst on note strike */
  public triggerHitBurst(lane: LaneIndex, intensity = 1, isDrop = false): void {
    const cfg = LANE_CONFIGS[lane];
    const rec = this.receptors[lane];
    rec.hitFlash = Math.min(1.65, rec.hitFlash + 1.05 + intensity * 0.45);
    rec.pressAmount = 1;

    // Ignite full-lane glow flash ribbon
    this.laneFlashValues[lane] = Math.min(1.0, Math.max(this.laneFlashValues[lane], 0.85 + intensity * 0.25));

    this.camPulse = Math.min(1.35, this.camPulse + (isDrop ? 0.62 : 0.28) * intensity);
    this.bassShake = Math.min(1.0, this.bassShake + (isDrop ? 0.55 : 0.22) * intensity);

    const x = this.laneX(lane);
    // Primary + staggered secondary shockwave rings
    this.spawnRing(x, 0.09, HIT_Z, cfg.hex, isDrop ? 4.4 : 3.2, 0.38);
    if (isDrop || intensity > 0.95) {
      this.spawnRing(x, 0.14, HIT_Z, cfg.glowHex, isDrop ? 5.2 : 3.9, 0.48);
    }
    this.spawnParticles(x, 0.28, HIT_Z, cfg.hex, isDrop ? 30 : 20, isDrop ? 1.5 : 1.15);
    this.spawnSparkles(x, 0.38, HIT_Z, cfg.glowHex, isDrop ? 7 : 4, isDrop ? 1.4 : 1.0);
  }

  public triggerBassShake(strength = 0.65): void {
    this.bassShake = Math.min(1.15, Math.max(this.bassShake, strength));
    this.camPulse = Math.min(1.35, Math.max(this.camPulse, strength * 0.72));
  }

  public triggerSnareFlash(): void {
    this.snareFlash = 1.0;
    this.snareShake = Math.min(1.0, Math.max(this.snareShake, 0.88));
  }

  public triggerHihatSpark(): void {
    this.hihatSpark = 1.0;
    const side = Math.random() > 0.5 ? 1 : -1;
    this.spawnParticles(side * (HIGHWAY_WIDTH / 2 + 0.4), 0.65, HIT_Z - 1.5, 0x93c5fd, 7, 0.85);
    this.spawnSparkles(side * (HIGHWAY_WIDTH / 2 + 0.3), 0.75, HIT_Z - 1.2, 0xe0f2fe, 1, 0.7);
  }

  public triggerDropWave(): void {
    this.dropWave = 1.0;
    this.camPulse = 1.4;
    this.bassShake = 1.15;
    this.snareShake = 1.0;
    this.snareFlash = 1.0;
    for (let i = 0; i < 4; i++) {
      this.laneFlashValues[i] = 1.0;
      this.spawnRing(this.laneX(i), 0.14, HIT_Z, LANE_CONFIGS[i].hex, 4.9, 0.55);
      this.spawnParticles(this.laneX(i), 0.4, HIT_Z, LANE_CONFIGS[i].glowHex, 18, 1.55);
      this.spawnSparkles(this.laneX(i), 0.45, HIT_Z, LANE_CONFIGS[i].glowHex, 4, 1.35);
    }
  }

  private spawnRing(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    endScale: number,
    maxLife: number
  ): void {
    const slot = this.rings.find((r) => !r.active) ?? this.rings[0];
    slot.active = true;
    slot.life = 0;
    slot.maxLife = maxLife;
    slot.startScale = 0.55;
    slot.endScale = endScale;
    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = 1;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.set(slot.startScale, slot.startScale, slot.startScale);
    slot.mesh.visible = true;
  }

  private spawnParticles(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number,
    power: number
  ): void {
    let spawned = 0;
    for (let i = 0; i < this.particles.length && spawned < count; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.85;
      p.y = y + Math.random() * 0.25;
      p.z = z + (Math.random() - 0.5) * 0.45;
      const angle = Math.random() * Math.PI * 2;
      const spread = (1.6 + Math.random() * 4.5) * power;
      p.vx = Math.cos(angle) * spread * 0.72;
      p.vy = (3.4 + Math.random() * 6.8) * power;
      p.vz = Math.sin(angle) * spread * 0.65 - 1.5;
      p.life = 0;
      p.maxLife = 0.34 + Math.random() * 0.32;
      p.size = (0.7 + Math.random() * 1.15) * (power > 1.2 ? 1.25 : 1);
      p.color.setHex(colorHex);
      if (spawned % 3 === 0) p.color.lerp(_targetColor.setHex(0xffffff), 0.62);
      spawned++;
    }
  }

  private spawnSparkles(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number,
    power: number
  ): void {
    let spawned = 0;
    for (let i = 0; i < this.sparks.length && spawned < count; i++) {
      const s = this.sparks[i];
      if (s.active) continue;
      s.active = true;
      s.x = x + (Math.random() - 0.5) * 0.75;
      s.y = y + Math.random() * 0.2;
      s.z = z + (Math.random() - 0.5) * 0.35;
      const angle = Math.random() * Math.PI * 2;
      const spread = (1.4 + Math.random() * 3.2) * power;
      s.vx = Math.cos(angle) * spread * 0.78;
      s.vy = (2.8 + Math.random() * 5.2) * power;
      s.vz = Math.sin(angle) * spread * 0.5 - 0.9;
      s.life = 0;
      s.maxLife = 0.26 + Math.random() * 0.24;
      s.startSize = (0.75 + Math.random() * 0.85) * power;
      s.mat.color.setHex(spawned % 2 === 0 ? 0xffffff : colorHex);
      s.mat.opacity = 1;
      s.sprite.position.set(s.x, s.y, s.z);
      s.sprite.scale.set(s.startSize, s.startSize, 1);
      s.sprite.visible = true;
      spawned++;
    }
  }

  public resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
      this.bloomPass?.resolution.set(w, h);
    }
  }

  private renderOnce(): void {
    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, this.clock.getDelta()));
      const elapsed = this.clock.getElapsedTime();

      const state = this.callbacks.onTick(dt, elapsed);
      this.updateScene(
        dt,
        elapsed,
        state.audio,
        state.analysis,
        state.speedMultiplier,
        state.lanePressed,
        state.isPlaying
      );

      this.renderOnce();

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };
    tick();
  }

  private stopLoop(): void {
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
  }

  private updateScene(
    dt: number,
    elapsed: number,
    audio: LiveAudioFrame,
    analysis: AudioAnalysisResult | null,
    speedMultiplier: number,
    lanePressed: [boolean, boolean, boolean, boolean],
    isPlaying: boolean
  ): void {
    const bpm = analysis?.bpm || 120;
    // Travel time strictly linked to the track's actual BPM (4 beats from horizon to hit line scaled by speed)
    const baseApproachSec = THREE.MathUtils.clamp((240 / Math.max(70, bpm)) * 1.15, 1.45, 2.85);
    const approachSec = baseApproachSec / Math.max(0.65, Math.min(1.65, speedMultiplier));
    const unitsPerSec = TRAVEL_DISTANCE / approachSec;

    // Decay transient triggers smoothly
    this.camPulse = Math.max(0, this.camPulse - dt * 3.8);
    this.bassShake = Math.max(0, this.bassShake - dt * 4.9);
    this.snareShake = Math.max(0, this.snareShake - dt * 6.8);
    this.snareFlash = Math.max(0, this.snareFlash - dt * 4.2);
    this.hihatSpark = Math.max(0, this.hihatSpark - dt * 6.5);
    this.dropWave = Math.max(0, this.dropWave - dt * 1.15);

    const bassForce = Math.max(audio.kick, audio.bass * 0.85);
    const dropBoost = audio.dropIntensity;

    // Subtle fixed-central-perspective camera shake & pulse synced to bass & snare hits
    const bassShakeAmt = isPlaying ? Math.max(this.bassShake, Math.max(0, audio.kick - 0.52) * 1.1) : 0;
    const snareShakeAmt = isPlaying ? Math.max(this.snareShake, Math.max(0, audio.snare - 0.58) * 0.9) : 0;
    const shakeX =
      Math.sin(elapsed * 54) * snareShakeAmt * 0.14 +
      Math.sin(elapsed * 33) * bassShakeAmt * 0.045;
    const shakeY =
      Math.cos(elapsed * 42) * bassShakeAmt * 0.13 +
      Math.sin(elapsed * 64) * snareShakeAmt * 0.055;
    const shakeRoll = Math.sin(elapsed * 48) * snareShakeAmt * 0.011;

    const targetFov = this.baseFov + bassForce * 2.6 + this.camPulse * 1.85 + dropBoost * 1.6;
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 14, dt);
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, shakeX, 24, dt);
    this.camera.position.y = THREE.MathUtils.damp(
      this.camera.position.y,
      6.1 - bassForce * 0.14 + shakeY,
      20,
      dt
    );
    this.camera.position.z = THREE.MathUtils.damp(
      this.camera.position.z,
      15.8 - this.camPulse * 0.36 - bassShakeAmt * 0.16,
      18,
      dt
    );
    this.camera.lookAt(shakeX * 0.25, -1.7 + shakeY * 0.25, -15);
    this.camera.rotation.z += shakeRoll;
    this.camera.updateProjectionMatrix();

    // Highway scrolling texture strictly locked to BPM speed (gentle idle cruise when paused)
    const activeSpeed = isPlaying ? unitsPerSec : unitsPerSec * 0.22;
    this.scrollOffset += activeSpeed * dt;
    this.textures.highwayAlbedo.offset.y = (this.scrollOffset * 0.06) % 1;
    this.textures.highwayRoughness.offset.y = (this.scrollOffset * 0.06) % 1;
    this.textures.sustainChevron.offset.y = (elapsed * 3.8 * speedMultiplier) % 1;
    this.textures.hexGrid.offset.y = (this.scrollOffset * 0.04) % 1;

    // Dynamic lighting response to kick, snare, and drops
    this.highwayMat.emissiveIntensity = 0.65 + bassForce * 0.55 + this.snareFlash * 0.45 + dropBoost * 0.4;
    this.rimCyan.intensity = 28 + bassForce * 28 + dropBoost * 18;
    this.rimMagenta.intensity = 28 + audio.snare * 32 + dropBoost * 20;
    this.horizonLight.intensity = 65 + bassForce * 75 + dropBoost * 60 + this.snareFlash * 45;
    this.keyLight.intensity = 1.45 + this.snareFlash * 0.95 + dropBoost * 0.35;

    // Rail & hit line energy flares
    this.railMats[0].color.setHex(0x00e5ff).lerp(_targetColor.setHex(0xffffff), Math.min(0.65, bassForce * 0.4 + this.snareFlash * 0.35));
    this.railMats[1].color.setHex(0xff2a9d).lerp(_targetColor.setHex(0xffffff), Math.min(0.65, audio.snare * 0.4 + this.snareFlash * 0.35));
    this.hitLineHalo.scale.set(
      HIGHWAY_WIDTH + 6 + bassForce * 3.5,
      1.35 + bassForce * 1.15 + this.snareFlash * 0.65,
      1
    );
    (this.hitLineHalo.material as THREE.SpriteMaterial).opacity = 0.48 + bassForce * 0.35 + this.dropWave * 0.25;

    // Horizon portal scale & spin
    const coreScale = 38 + bassForce * 16 + dropBoost * 14 + this.dropWave * 18;
    this.horizonCore.scale.set(coreScale, coreScale * 0.52, 1);
    this.horizonInnerRing.rotation.z += dt * (0.45 + dropBoost * 1.2);
    this.horizonOuterRing.rotation.z -= dt * (0.28 + dropBoost * 0.85);
    const ringScale = 1 + bassForce * 0.28 + dropBoost * 0.16;
    this.horizonInnerRing.scale.set(ringScale, ringScale, 1);
    this.horizonOuterRing.scale.set(1 + audio.snare * 0.22, 1 + audio.snare * 0.22, 1);

    // Equalizer towers (real-time FFT bins)
    if (this.visualStyle === 'cyber') {
      for (let i = 0; i < 16; i++) {
        const bin = audio.bins[i * 2] || 0;
        const binR = audio.bins[Math.min(31, i * 2 + 1)] || 0;
        const idle = isPlaying ? 0 : 0.28 + 0.14 * Math.sin(elapsed * 2.4 + i * 0.6);
        const hL = Math.max(0.45, this.eqBarsLeft[i].baseH + (bin + idle) * (6.2 + dropBoost * 3.2));
        const hR = Math.max(0.45, this.eqBarsRight[i].baseH + (binR + idle) * (6.2 + dropBoost * 3.2));
        this.eqBarsLeft[i].mesh.scale.y = THREE.MathUtils.damp(this.eqBarsLeft[i].mesh.scale.y, hL, 18, dt);
        this.eqBarsRight[i].mesh.scale.y = THREE.MathUtils.damp(this.eqBarsRight[i].mesh.scale.y, hR, 18, dt);
        this.eqBarsLeft[i].mat.emissiveIntensity = 1.0 + bin * 1.9 + this.snareFlash * 0.6;
        this.eqBarsRight[i].mat.emissiveIntensity = 1.0 + binR * 1.9 + this.snareFlash * 0.6;
      }

      // March neon arches forward
      for (let i = 0; i < this.cyberArches.length; i++) {
        const arch = this.cyberArches[i];
        arch.z += activeSpeed * dt;
        if (arch.z > 14) arch.z -= 100;
        arch.group.position.z = arch.z;
        const archScale = 1 + bassForce * 0.045;
        arch.group.scale.set(archScale, archScale, 1);
        arch.mat.opacity = 0.35 + bassForce * 0.35 + this.snareFlash * 0.3 + dropBoost * 0.2;
      }
      this.hexPlaneMat.opacity = 0.28 + dropBoost * 0.28 + this.snareFlash * 0.18;
    }

    // Hyperspace tunnel ring scrolling
    if (this.visualStyle === 'tunnel') {
      for (let i = 0; i < this.tunnelRings.length; i++) {
        const tr = this.tunnelRings[i];
        tr.z += activeSpeed * 0.92 * dt;
        if (tr.z > 12) tr.z -= 109.2;
        tr.mesh.position.z = tr.z;
        const pulse = 1 + bassForce * 0.14 + Math.sin(elapsed * 3 + tr.idx * 0.4) * 0.03;
        tr.mesh.scale.set(pulse, pulse, 1);
        tr.mat.opacity = 0.45 + audio.energy * 0.35 + dropBoost * 0.22 + this.snareFlash * 0.2;
      }
    }

    // Warp star streaks
    for (let i = 0; i < this.streakCount; i++) {
      const s = this.streakData[i];
      const spd = s.speed * (isPlaying ? 0.8 + audio.energy * 1.1 + dropBoost * 1.25 : 0.35);
      s.z += spd * dt;
      if (s.z > 14) {
        s.z = -98;
      }
      const lenZ = s.len * (1 + bassForce * 0.65 + dropBoost * 0.85);
      _vec3.set(s.x, s.y, s.z);
      _scale.set(1, 1, lenZ);
      _mat4.compose(_vec3, _quat, _scale);
      this.streakMesh.setMatrixAt(i, _mat4);
    }
    this.streakMesh.instanceMatrix.needsUpdate = true;

    // Beat grid bars mapped precisely to track's detected beat timestamps
    let beatUsed = 0;
    if (analysis) {
      const songTime = audio.time;
      const minT = songTime - 0.15;
      const maxT = songTime + approachSec * 1.05;
      for (let i = 0; i < analysis.beats.length && beatUsed < this.beatBarPool.length; i++) {
        const bt = analysis.beats[i];
        if (bt.time < minT) continue;
        if (bt.time > maxT) break;
        const tNorm = (bt.time - songTime) / approachSec;
        const z = HIT_Z - tNorm * TRAVEL_DISTANCE;
        const mesh = this.beatBarPool[beatUsed];
        const mat = this.beatBarMats[beatUsed];
        mesh.position.set(0, 0.025, z);
        mesh.scale.set(1, bt.isDownbeat ? 1.8 : 0.9, 1);
        mat.color.setHex(bt.isDownbeat ? 0x00e5ff : 0x7c3aed);
        mat.opacity = (bt.isDownbeat ? 0.55 : 0.25) * (1 - Math.max(0, tNorm - 0.82) * 4);
        mesh.visible = true;
        beatUsed++;
      }
    }
    for (let i = beatUsed; i < this.beatBarPool.length; i++) {
      this.beatBarPool[i].visible = false;
    }

    // Update receptor press/glow states
    for (let i = 0; i < 4; i++) {
      const rec = this.receptors[i];
      const pressed = lanePressed[i] || rec.holdActive;
      const targetPress = pressed ? 1 : 0;
      rec.pressAmount = THREE.MathUtils.damp(rec.pressAmount, targetPress, 24, dt);
      rec.hitFlash = Math.max(0, rec.hitFlash - dt * 5.2);

      rec.pad.position.y = -rec.pressAmount * 0.08;
      const sc = 1 + rec.hitFlash * 0.09;
      rec.pad.scale.set(sc, 1, sc);
      rec.coreMat.emissiveIntensity = 0.55 + (pressed ? 1.4 : 0) + rec.hitFlash * 1.9;
      rec.ringMat.opacity = 0.72 + (pressed ? 0.28 : 0) + rec.hitFlash * 0.5;
      rec.beamMat.opacity = THREE.MathUtils.clamp((rec.holdActive ? 0.52 : 0) + rec.hitFlash * 0.48, 0, 0.95);
      rec.beam.scale.set(0.75 + rec.hitFlash * 0.55, 0.6 + rec.hitFlash * 0.65, 0.75 + rec.hitFlash * 0.55);
      rec.glowMat.opacity = 0.28 + (pressed ? 0.45 : 0) + rec.hitFlash * 0.55;
      rec.glow.scale.set(2.3 + rec.hitFlash * 1.15, 1.8 + rec.hitFlash * 0.85, 1);

      // Smoothly decay full-lane glow flash strips (brightest while holding/pressing)
      const holdFloor = rec.holdActive ? 0.56 : lanePressed[i] ? 0.34 : 0;
      this.laneFlashValues[i] = Math.max(holdFloor, this.laneFlashValues[i] - dt * 3.4);
      if (this.laneFlashMats[i]) {
        this.laneFlashMats[i].opacity = THREE.MathUtils.clamp(
          this.laneFlashValues[i] * (0.72 + dropBoost * 0.18),
          0,
          0.88
        );
      }
      rec.holdActive = false;
    }

    // Update 3D geometric notes & sustain ribbons
    for (let i = 0; i < this.notePool.length; i++) {
      const nv = this.notePool[i];
      nv.inUse = false;
      nv.group.visible = false;
      nv.holdMesh.visible = false;
      nv.holdCap.visible = false;
    }

    if (analysis) {
      const songTime = audio.time;
      const minVis = songTime - 0.35;
      const maxVis = songTime + approachSec * 1.04;
      let slotIdx = 0;

      for (let i = 0; i < analysis.notes.length && slotIdx < this.notePool.length; i++) {
        const note: RhythmNote = analysis.notes[i];
        const endTime = note.time + note.duration;
        if (endTime < minVis) continue;
        if (note.time > maxVis) break;
        if (note.hit && note.duration <= 0) continue;
        if (note.holdCompleted) continue;

        const nv = this.notePool[slotIdx++];
        nv.inUse = true;
        nv.noteId = note.id;
        nv.lane = note.lane;

        const cfg = LANE_CONFIGS[note.lane];
        const x = this.laneX(note.lane);
        const headT = (note.time - songTime) / approachSec;
        let headZ = HIT_Z - headT * TRAVEL_DISTANCE;

        // If actively holding, lock note head onto hit line while ribbon drains into receptor
        const isHolding = Boolean(note.holding && note.duration > 0 && songTime >= note.time);
        if (isHolding) {
          headZ = HIT_Z;
          this.receptors[note.lane].holdActive = true;
        }

        // Show 3D beveled note head
        if (!note.hit || isHolding) {
          nv.group.position.set(x, 0.26, headZ);
          const popScale = note.isDrop || note.isChord ? 1.12 + bassForce * 0.08 : 1.0;
          nv.group.scale.set(popScale, 1, popScale);
          const fadeIn = THREE.MathUtils.clamp((1.04 - headT) * 5.2, 0, 1);
          nv.coreMat.color.setHex(note.isDrop ? cfg.glowHex : cfg.hex);
          nv.coreMat.emissive.setHex(cfg.hex);
          nv.coreMat.emissiveIntensity = (isHolding ? 2.4 : note.isDrop ? 2.0 : 1.5) * fadeIn;
          (nv.glowSprite.material as THREE.SpriteMaterial).color.setHex(cfg.hex);
          (nv.glowSprite.material as THREE.SpriteMaterial).opacity = (isHolding ? 0.92 : 0.62) * fadeIn;
          nv.group.visible = headZ <= HIT_Z + 5.5 && headZ >= SPAWN_Z - 4;
        }

        // Render sustain hold laser ribbon
        if (note.duration > 0) {
          const tailT = (endTime - songTime) / approachSec;
          const tailZ = Math.max(SPAWN_Z, HIT_Z - tailT * TRAVEL_DISTANCE);
          const clampHeadZ = Math.min(HIT_Z, headZ);
          const segLen = clampHeadZ - tailZ;
          if (segLen > 0.25) {
            nv.holdMesh.visible = true;
            nv.holdMesh.position.set(x, 0.14, tailZ + segLen * 0.5);
            nv.holdMesh.scale.set(isHolding ? 1.14 : 0.96, 1, segLen);
            nv.holdMat.color.setHex(isHolding ? cfg.glowHex : cfg.hex);
            nv.holdMat.opacity = isHolding ? 0.96 : 0.78;

            nv.holdCap.visible = tailZ > SPAWN_Z + 0.5;
            nv.holdCap.position.set(x, 0.16, tailZ);
            nv.holdCapMat.color.setHex(cfg.glowHex);
          }
          if (isHolding && Math.random() < 0.55) {
            this.spawnParticles(x, 0.25, HIT_Z, cfg.glowHex, 1, 0.75);
          }
        }
      }
    }

    // Update pooled particles
    let anyActive = false;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyActive = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _vec3.set(0, -50, 0);
        _scale.set(0.001, 0.001, 0.001);
        _mat4.compose(_vec3, _quat, _scale);
        this.particleMesh.setMatrixAt(i, _mat4);
        continue;
      }
      const prog = p.life / p.maxLife;
      p.vy -= 14.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const sc = p.size * (1 - prog * 0.85);
      _vec3.set(p.x, p.y, p.z);
      _scale.set(sc, sc, sc);
      _euler.set(p.life * 7, p.life * 9, p.life * 4);
      _quat.setFromEuler(_euler);
      _mat4.compose(_vec3, _quat, _scale);
      this.particleMesh.setMatrixAt(i, _mat4);
      _color.copy(p.color).multiplyScalar(1 - prog * 0.35);
      this.particleMesh.setColorAt(i, _color);
    }
    if (anyActive) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }

    // Update additive star sparkle burst sprites
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        s.sprite.visible = false;
        continue;
      }
      const prog = s.life / s.maxLife;
      s.vy -= 9.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.sprite.position.set(s.x, s.y, s.z);
      const sz = s.startSize * (1 - prog * 0.72);
      s.sprite.scale.set(sz, sz, 1);
      s.mat.opacity = Math.pow(1 - prog, 1.25);
    }

    // Update shockwave rings
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.life += dt;
      if (r.life >= r.maxLife) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const prog = r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - prog, 3);
      const sc = THREE.MathUtils.lerp(r.startScale, r.endScale, eased);
      r.mesh.scale.set(sc, sc, sc);
      r.mat.opacity = 1 - prog;
    }

    // Adjust bloom dynamically with beat & drops
    if (this.bloomPass) {
      this.bloomPass.strength = 0.50 + bassForce * 0.24 + dropBoost * 0.16 + this.snareFlash * 0.14;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver.disconnect();
    this.textures.dispose();
    this.laneFlashTexture?.dispose();
    this.noteGeoCache.chassis.dispose();
    this.noteGeoCache.core.dispose();
    this.noteGeoCache.chevron.dispose();
    this.noteGeoCache.trim.dispose();
    this.noteGeoCache.holdPlane.dispose();
    this.noteGeoCache.holdCap.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
