import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { MovingProp, PhysicsWorld } from '../sim/world';
import type { Vehicle } from '../sim/vehicle';
import { PAD } from '../city/layout';
import { daylight } from '../city/materials';
import { groundTexture } from './materials';

const SHADOW_HALF = 11;
export const SUN_DIR = new THREE.Vector3(Math.cos(0.66) * Math.cos(2.4), Math.sin(0.66), Math.cos(0.66) * Math.sin(2.4)).normalize();

const clampFog = (d: number): number => Math.min(0.0024, Math.max(0.00028, 0.62 / d - 0.00004));

/** Aire d'essai de choc : bloc de béton et poteau d'acier (positions au sol, m). */
export const CRASH_SITE = { wall: { x: 62, z: -42 }, pole: { x: 62, z: -62 } };

/** Scène du monde : ciel, lumière, éclairage d'environnement, sol quadrillé immense, obstacles. */
export class GameScene {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  /** Lampe d'atelier portée par la caméra (vue technique) : débouche les faces à l'ombre du soleil. */
  private readonly lamp = new THREE.DirectionalLight(0xfff6ea, 0);
  private readonly sky: Sky;
  private readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private readonly hemi = new THREE.HemisphereLight(0xcfe3ff, 0x6b6e72, 0.35);
  private readonly nightSky: THREE.Mesh;
  /** Le lampadaire le plus proche éclaire la voiture. */
  readonly street = new THREE.PointLight(0xffb765, 0, 24, 1.6);
  private readonly beams: THREE.SpotLight[] = [];
  private studio = false;
  /** Mur et poteau d'essai : translucides dans la vue technique, pour voir la structure s'écraser contre eux. */
  private readonly site: THREE.MeshStandardMaterial[] = [];
  night = false;
  private readonly dynamicProps: { prop: MovingProp; mesh: THREE.Mesh }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.setSize(window.innerWidth, window.innerHeight);
    r.shadowMap.enabled = true;
    r.localClippingEnabled = true; // découpe du capot
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.72;
    this.renderer = r;
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.05, 9000);

    // ciel
    const sky = new Sky();
    sky.scale.setScalar(450000);
    const u = sky.material.uniforms;
    u['turbidity'].value = 3.5;
    u['rayleigh'].value = 1.4;
    u['mieCoefficient'].value = 0.004;
    u['mieDirectionalG'].value = 0.82;
    u['sunPosition'].value.copy(SUN_DIR);
    this.scene.add(sky);
    this.sky = sky;
    // nuit : ciel profond, étoiles, et la lueur de la ville sur l'horizon
    this.nightSky = new THREE.Mesh(
      new THREE.SphereGeometry(7000, 32, 20),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
        fragmentShader: `varying vec3 vP;
          float h(vec3 p){ p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          void main(){ vec3 d = normalize(vP); float y = max(d.y, 0.0);
            vec3 c = mix(vec3(0.055, 0.045, 0.062), vec3(0.006, 0.010, 0.026), pow(y, 0.38));
            c += vec3(0.075, 0.042, 0.018) * exp(-y * 9.0);
            vec3 q = floor(d * 210.0); float s = h(q); c += step(0.9972, s) * smoothstep(0.05, 0.35, y) * vec3(0.55, 0.6, 0.7) * fract(s * 811.0);
            gl_FragColor = vec4(c, 1.0); }`,
      }),
    );
    this.nightSky.frustumCulled = false;
    this.nightSky.renderOrder = -10;
    this.nightSky.visible = false;
    this.scene.add(this.nightSky, this.street);
    this.scene.fog = new THREE.FogExp2(0xb7c8dc, 0.00042);

    // éclairage d'environnement : dôme dégradé (ciel / horizon / sol) + disque solaire, filtré pour les reflets PBR
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(50, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uSun: { value: SUN_DIR.clone() } },
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: `varying vec3 vP; uniform vec3 uSun;
          void main(){
            float h = vP.y;
            vec3 zenith = vec3(0.16,0.34,0.74);
            vec3 horizon = vec3(0.70,0.78,0.88);
            vec3 ground = vec3(0.30,0.31,0.33);
            vec3 c = h > 0.0 ? mix(horizon, zenith, pow(clamp(h,0.0,1.0),0.55)) : mix(horizon*0.8, ground, clamp(-h*4.0,0.0,1.0));
            float s = pow(max(dot(normalize(vP), normalize(uSun)),0.0), 900.0) * 60.0;
            gl_FragColor = vec4(c*1.5 + vec3(1.0,0.93,0.82)*s, 1.0);
          }`,
      }),
    );
    const envScene = new THREE.Scene();
    envScene.add(dome);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    pmrem.dispose();

    // soleil + ombres suivant la voiture
    this.sun = new THREE.DirectionalLight(0xfff1dd, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    const sc = this.sun.shadow.camera;
    sc.left = -SHADOW_HALF;
    sc.right = SHADOW_HALF;
    sc.top = SHADOW_HALF;
    sc.bottom = -SHADOW_HALF;
    sc.near = 1;
    sc.far = 140;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.012;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun, this.sun.target, this.lamp, this.lamp.target);
    this.scene.add(this.hemi);

    // sol de l'aire d'essai : béton gris clair, quadrillage de 1 m, joints de 10 m
    const gt = groundTexture();
    const [w, d] = [PAD.x1 - PAD.x0, PAD.z1 - PAD.z0];
    gt.map.repeat.set(w / 10, d / 10);
    gt.normalMap.repeat.set(w / 10, d / 10);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: gt.map, normalMap: gt.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.93, metalness: 0 }));
    ground.material.onBeforeCompile = (sh) => daylight(sh, '0.52');
    ground.material.customProgramCacheKey = () => 'aire';
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((PAD.x0 + PAD.x1) / 2, 0, (PAD.z0 + PAD.z1) / 2);
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.ground = ground;
    gt.map.anisotropy = gt.normalMap.anisotropy = r.capabilities.getMaxAnisotropy();

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      r.setSize(window.innerWidth, window.innerHeight);
    });
  }

  /** Vue technique : sol assombri façon atelier, pour que les pièces ressortent. */
  setStudio(on: boolean): void {
    this.studio = on;
    this.light();
  }

  /** Brume : d'autant plus dense que la distance d'affichage est courte, pour que rien n'apparaisse d'un coup. */
  haze(distance: number): void {
    this.far = distance;
    this.light();
  }
  private far = 1400;

  /** Netteté de l'image : part de la définition de l'écran. */
  setSharpness(k: number): void {
    const r = Math.min(window.devicePixelRatio || 1, 2) * k;
    if (Math.abs(r - this.renderer.getPixelRatio()) > 0.01) this.renderer.setPixelRatio(r);
  }

  /** Ombres : 0 sans, 1 simples, 2 nettes, 3 très nettes. */
  setShadows(level: 0 | 1 | 2 | 3): void {
    this.sun.castShadow = level > 0;
    const n = [1024, 1536, 3072, 4096][level];
    if (this.sun.shadow.mapSize.x === n) return;
    this.sun.shadow.mapSize.set(n, n);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  setNight(on: boolean): void {
    this.night = on;
    this.light();
  }

  /** Règle ciel, soleil et ambiance selon la vue (atelier ou extérieur) et l'heure. */
  private light(): void {
    const on = this.studio;
    const dark = this.night && !on;
    this.ground.material.color.setHex(on ? 0x5b6470 : 0xffffff);
    this.lamp.intensity = on ? 1.5 : 0;
    this.sky.visible = !on && !dark;
    this.nightSky.visible = dark;
    for (const m of this.site) {
      if (m.transparent === on) continue; // changer ce réglage oblige à recompiler la matière
      m.transparent = on;
      m.opacity = on ? 0.2 : 1;
      m.depthWrite = !on;
      m.needsUpdate = true;
    }
    const back = on ? 0x232a34 : 0x171520;
    this.scene.background = on || dark ? new THREE.Color(back) : null;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.setHex(on || dark ? back : 0xb7c8dc);
    fog.density = on ? 0.012 : dark ? Math.max(0.0008, 1.1 / this.far) : clampFog(this.far);
    this.sun.intensity = dark ? 0.16 : 3.1;
    this.sun.color.setHex(dark ? 0x9db8ff : 0xfff1dd);
    this.hemi.intensity = dark ? 0.12 : 0.35;
    this.scene.environmentIntensity = dark ? 0.1 : 1;
    this.renderer.toneMappingExposure = dark ? 1.15 : 0.72;
  }

  /** Faisceaux des deux phares, portés par la voiture : leur lumière est le flux calculé de chaque ampoule. */
  addBeams(root: THREE.Object3D): void {
    for (const z of [-0.7, 0.7]) {
      const s = new THREE.SpotLight(0xffe9c6, 0, 90, 0.52, 1, 1.7);
      s.position.set(2.05, 0.2, z);
      s.target.position.set(20, -0.55, z * 1.6);
      root.add(s, s.target);
      this.beams.push(s);
    }
  }

  updateBeams(v: Vehicle): void {
    this.beams.forEach((s, i) => {
      const b = i ? v.harness.beamR : v.harness.beamL;
      s.intensity = (150 * b.flux) / 1500;
      // la lampe reste toujours déclarée : l'ajouter à l'allumage obligerait la carte graphique à recompiler tous les matériaux (saccade)
      if (s.intensity < 0.2) return;
      const z = i ? 0.7 : -0.7;
      const u = v.crash.dispAt(this.t1.set(1.85, 0.2, z), this.t2); // optique enfoncée : le faisceau part de travers
      s.position.set(2.05 + u.x, 0.2 + u.y, z + u.z);
      s.target.position.set(20, -0.55 + 14 * u.y - 6 * u.x, z * 1.6 + 30 * u.z);
    });
  }
  private readonly t1 = new THREE.Vector3();
  private readonly t2 = new THREE.Vector3();

  /** Place la lampe d'atelier juste au-dessus de la caméra. */
  followLamp(target: THREE.Vector3): void {
    this.lamp.position.copy(this.camera.position);
    this.lamp.position.y += 0.6;
    this.lamp.target.position.copy(target);
    this.lamp.target.updateMatrixWorld();
  }

  /** Obstacles de test (rampes, dos d'âne, caisses) : même géométrie côté physique et côté rendu. */
  addProps(physics: PhysicsWorld): void {
    const rampMat = new THREE.MeshStandardMaterial({ color: 0x8b8f95, roughness: 0.8 });
    const crateMat = new THREE.MeshStandardMaterial({ color: 0xc27a2c, roughness: 0.7 });
    const addStatic = (center: [number, number, number], half: [number, number, number], rotZ = 0, mat = rampMat): void => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotZ);
      physics.addStaticBox(center, half, { x: q.x, y: q.y, z: q.z, w: q.w });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(half[0] * 2, half[1] * 2, half[2] * 2), mat);
      mesh.position.set(...center);
      mesh.quaternion.copy(q);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
    };
    // rampes : arête basse affleurant le sol
    for (const [x, z, len, ang] of [
      [45, 0, 7, 0.17],
      [45, 28, 5, 0.3],
    ] as const) {
      const yc = len * Math.sin(ang) - 0.2 * Math.cos(ang);
      addStatic([x, yc, z], [len, 0.2, 2.6], ang);
      addStatic([x + len * 2 * Math.cos(ang) * 0.5 + 3.2, yc - len * Math.sin(ang) * 0.5 + 0.0, z], [3.2, 0.08, 2.6], 0);
    }
    // dos d'âne
    for (let i = 0; i < 5; i++) addStatic([-30 - i * 6, 0.0, 0], [0.5, 0.06, 4], 0.0, new THREE.MeshStandardMaterial({ color: 0xe9c53a, roughness: 0.7 }));
    // aire de choc : bloc de béton de 2 m de haut (bandes jaunes et noires) et poteau d'acier de 25 cm
    const stripes = document.createElement('canvas');
    stripes.width = stripes.height = 256;
    const g = stripes.getContext('2d')!;
    g.fillStyle = '#b9bcbf';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(${i % 2 ? '60,62,66' : '225,226,228'},.12)`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 5, 1 + Math.random() * 3);
    }
    g.save();
    g.beginPath();
    g.rect(0, 196, 256, 36);
    g.clip();
    for (let i = -2; i < 12; i++) {
      g.fillStyle = i % 2 ? '#1d1f22' : '#f0b81e';
      g.beginPath();
      g.moveTo(i * 32, 232);
      g.lineTo(i * 32 + 32, 232);
      g.lineTo(i * 32 + 68, 196);
      g.lineTo(i * 32 + 36, 196);
      g.fill();
    }
    g.restore();
    const st = new THREE.CanvasTexture(stripes);
    st.colorSpace = THREE.SRGBColorSpace;
    st.wrapS = THREE.RepeatWrapping;
    st.repeat.set(2, 1);
    const { wall, pole } = CRASH_SITE;
    const wallMat = new THREE.MeshStandardMaterial({ map: st, roughness: 0.92 });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe8b21c, roughness: 0.5, metalness: 0.3 });
    this.site.push(wallMat, poleMat);
    addStatic([wall.x, 1, wall.z], [1.2, 1, 1.7], 0, wallMat);
    const addPole = (x: number, z: number, r: number, height: number, mat: THREE.Material): void => {
      physics.addStaticPole(x, z, r, height);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r, height, 28), mat);
      p.position.set(x, height / 2, z);
      p.castShadow = p.receiveShadow = true;
      this.scene.add(p);
    };
    addPole(pole.x, pole.z, 0.127, 3.2, poleMat);
    // herse de police : pointes creuses qui percent les pneus (section d'une pointe : 7 mm²)
    const herse = { x: 0, z: 40, hx: 0.22, hz: 3.2 };
    physics.spikes.push({ ...herse, y: 0.05, mm2: 7 });
    const strip = new THREE.Mesh(new THREE.BoxGeometry(herse.hx * 2, 0.02, herse.hz * 2), new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.8 }));
    strip.position.set(herse.x, 0.01, herse.z);
    strip.receiveShadow = true;
    const n = 3 * 32;
    const nails = new THREE.InstancedMesh(new THREE.ConeGeometry(0.006, 0.055, 7).translate(0, 0.045, 0), new THREE.MeshStandardMaterial({ color: 0xd6dade, roughness: 0.25, metalness: 0.7 }), n);
    const nm = new THREE.Matrix4();
    for (let i = 0; i < n; i++) nails.setMatrixAt(i, nm.setPosition(herse.x - 0.13 + (i % 3) * 0.13, 0, herse.z - herse.hz + 0.1 + Math.floor(i / 3) * 0.2));
    nails.castShadow = true;
    for (const z of [-1, 1]) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.16), new THREE.MeshStandardMaterial({ color: 0xe0b030, roughness: 0.6 }));
      end.position.set(herse.x, 0.06, herse.z + z * (herse.hz + 0.09));
      this.scene.add(end);
    }
    this.scene.add(strip, nails);
    // bordure de trottoir et bornes
    addStatic([20, 0.07, -26], [14, 0.07, 1.4], 0, new THREE.MeshStandardMaterial({ color: 0xc4c7ca, roughness: 0.9 }));
    for (let i = 0; i < 4; i++) addPole(10 + i * 6, -25.4, 0.08, 1, new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.5, metalness: 0.4 }));
    // mur de caisses
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 6 - row; col++) {
        const half: [number, number, number] = [0.45, 0.45, 0.45];
        const p = physics.addDynamicBox([80 + row * 0.02, 0.46 + row * 0.92, -10 + col * 0.95 + row * 0.47], half, 28);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), crateMat);
        mesh.castShadow = mesh.receiveShadow = true;
        this.scene.add(mesh);
        this.dynamicProps.push({ prop: p, mesh });
      }
  }

  syncProps(): void {
    for (const { prop, mesh } of this.dynamicProps) {
      const t = prop.body.translation();
      const q = prop.body.rotation();
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(q.x, q.y, q.z, q.w);
    }
  }

  /**
   * Recentre le volume d'ombre sur la voiture. La cible est calée sur la grille de texels de la carte d'ombre (dans le repère de la
   * lumière) : sans cela l'ombre « nage » et se décale d'une image à l'autre.
   */
  followSun(target: THREE.Vector3): void {
    const texel = (2 * SHADOW_HALF) / this.sun.shadow.mapSize.x;
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
    const up = new THREE.Vector3().crossVectors(SUN_DIR, right).normalize();
    const tr = target.dot(right);
    const tu = target.dot(up);
    const snapped = target.clone().addScaledVector(right, Math.round(tr / texel) * texel - tr).addScaledVector(up, Math.round(tu / texel) * texel - tu);
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(SUN_DIR, 70);
    this.sun.target.updateMatrixWorld();
  }
}
