import * as THREE from 'three';
import { AIR_READ, Air } from './air';
import { Atmosphere, SKY_READ } from './atmosphere';
import type { CityShadow } from './cityShadow';
import { Clouds, DOME_UV } from './clouds';
import { Gloss } from './gloss';
import { EXPOSURE, TO_SCENE, sceneColor } from './hdr';
import type { Pipeline } from './pipeline';
import type { GameScene } from './scene';
import { HOURS, Weather, type Hour, type WeatherName } from './weather';

/** Éclairement du soleil hors de l'atmosphère, dans l'unité des lumières de la scène. */
const SOLAR = 4.4;
const ORIGIN = new THREE.Vector3();
/** Le ciel est rendu un peu plus lumineux que nature : l'œil, lui, s'ouvre quand il regarde l'ombre. */
const SKY = 2.3;

const DOME_VERT = 'varying vec3 vP; void main(){ vP = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }';
const DOME_FRAG = /* glsl */ `
varying vec3 vP;
uniform sampler2D uDomeA, uDomeB; uniform float uDomeMix, uNightSky, uFlash; uniform vec3 uDisc, uGroundL;
${DOME_UV}
#ifdef ENV
${AIR_READ}
#else
${SKY_READ}
#endif
${TO_SCENE}
float h31(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(vP), u = normalize(vec3(d.x, max(d.y, 0.002), d.z)), c = skyAt(u);
  if (uNightSky > 0.0) {
    // lueur de la ville sur l'horizon, puis les étoiles
    c += uNightSky * (vec3(0.017, 0.0135, 0.018) + vec3(0.05, 0.026, 0.011) * exp(-u.y * 8.0));
    #ifndef ENV
      vec3 q = d * 260.0, i = floor(q), f = fract(q) - 0.5; float s = h31(i), r = length(f - 0.6 * (vec3(h31(i + 3.1), h31(i + 5.7), h31(i + 9.2)) - 0.5));
      c += uNightSky * step(0.9965, s) * smoothstep(0.02, 0.3, u.y) * smoothstep(0.32, 0.0, r) * vec3(0.8, 0.88, 1.0) * (0.12 + 2.2 * pow(fract(s * 811.0), 5.0));
    #endif
  }
  #ifndef ENV
    float r = length(cross(d, uSunDir)) / 0.0052 + (dot(d, uSunDir) < 0.0 ? 9.0 : 0.0);
    c += uDisc * (1.0 - smoothstep(0.9, 1.05, r)) * (0.4 + 0.6 * sqrt(max(1.0 - r * r, 0.0)));
  #endif
  // quatre lectures décalées : efface le grain du calcul
  vec4 k = vec4(0.0); vec2 w = domeUv(u), e = 0.5 / vec2(textureSize(uDomeA, 0));
  for (int i = 0; i < 4; i++) { vec2 q = w + (i == 0 ? e : i == 1 ? -e : i == 2 ? vec2(e.x, -e.y) : vec2(-e.x, e.y)); k += 0.25 * mix(textureLod(uDomeA, q, 0.0), textureLod(uDomeB, q, 0.0), uDomeMix); }
  c = c * k.a + k.rgb * (1.0 + uFlash * (1.0 - k.a) * 5.0) + uFlash * vec3(0.3, 0.34, 0.45) * (1.0 - k.a);
  #ifdef ENV
    // autour de la voiture, l'horizon est caché par des murs et des arbres : le bas du ciel s'assombrit, et les façades renvoient une lumière moins bleue
    c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.22);
    c = mix(c, uGroundL * 1.25 + c * 0.22, 0.75 * smoothstep(0.17, 0.05, d.y));
    c = mix(c, uGroundL, smoothstep(0.02, -0.03, d.y));
    vec4 a = airTo(u, 30000.0, true); c = c * a.a + a.rgb;
  #endif
  gl_FragColor = vec4(c, 1.0);
}`;

/** Ciel, soleil, nuages, brume et temps qu'il fait : tout ce qui éclaire la scène part d'ici. */
export class Skies {
  readonly weather = new Weather();
  readonly atmosphere: Atmosphere;
  readonly clouds: Clouds;
  readonly air: Air;
  readonly dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  hour: Hour = 'jour';
  private night = false;
  private studio = false;
  private far = 1400;
  private readonly env = new THREE.Scene();
  /** Lumière du ciel, refaite une face à la fois quand le temps change. */
  private readonly gloss: Gloss;
  private face = 0;
  private baked = false;
  private readonly u;
  /** Secondes avant la prochaine reprise de l'éclairage d'ambiance ; négatif : rien à refaire. */
  private due = 0;
  private settle = 0;
  private hemi = 0.25;
  private dust = -1;
  /** Vent au sol (m/s). */
  readonly wind = new THREE.Vector3(1, 0, 0);
  private readonly aloft = new THREE.Vector2();
  /** Lumière du soleil au sol, sans nuage. */
  private readonly sunLight = new THREE.Vector3();
  readonly sun: THREE.Vector3;

  constructor(private readonly gs: GameScene, private readonly shadow: CityShadow, pipe: Pipeline) {
    const r = gs.renderer;
    this.sun = gs.sunDir;
    this.atmosphere = new Atmosphere(r);
    this.air = new Air(pipe, this.atmosphere, shadow);
    this.clouds = new Clouds(r, this.atmosphere, shadow.uniforms.uBasis, this.air.uniforms.uGrey);
    this.air.puffs = this.clouds.noise.texture;
    shadow.uniforms.uShade.value = this.clouds.shade.texture;
    this.u = { ...this.clouds.uniforms, ...this.atmosphere.uniforms, uNightSky: { value: 0 }, uFlash: { value: 0 }, uDisc: { value: new THREE.Vector3() }, uGroundL: { value: new THREE.Vector3() }, uExposure: EXPOSURE };
    const make = (defines: Record<string, string>, extra: Record<string, THREE.IUniform>): THREE.ShaderMaterial => new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, defines, uniforms: { ...this.u, ...extra }, vertexShader: DOME_VERT, fragmentShader: DOME_FRAG });
    const ball = new THREE.SphereGeometry(100, 48, 32);
    this.dome = new THREE.Mesh(ball, make({}, {}));
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 50; // en dernier : seuls les pixels encore vides sont calculés
    this.dome.matrixAutoUpdate = false;
    gs.scene.add(this.dome);
    this.env.add(new THREE.Mesh(ball, make({ ENV: '' }, { ...this.air.uniforms, uStudio: { value: new THREE.Vector4(0, 0, 0, 0) } })));
    this.gloss = new Gloss(r, 256, 200);
  }

  /** Pièce fermée (garage) : plus de soleil, de brume ni de nuages ; toute la lumière vient du plafond, à la force `level`. */
  private indoor: { env: THREE.Texture } | null = null;
  private level = 1;
  setIndoor(room: { env: THREE.Texture } | null): void {
    if (this.indoor === room) return;
    this.indoor = room;
    if (room) this.sun.set(0.2, 1, 0.16).normalize();
    else {
      const [e, a] = HOURS[this.hour];
      this.sun.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)).normalize();
      if (this.baked) this.gs.scene.environment = this.gloss.texture;
    }
    this.shadow.setSun(this.sun);
    this.dust = -1;
    this.refresh(!room);
    if (!room) {
      this.clouds.whole();
      this.bakeEnv();
    }
  }
  /** Force de l'éclairage du garage (0 à 1). */
  lampLevel(k: number): void {
    if (!this.indoor || Math.abs(k - this.level) < 1e-4) return;
    this.level = k;
    this.inside();
  }
  private inside(): void {
    const { gs, level: k } = this;
    const air = this.air.uniforms;
    EXPOSURE.value = 0.98;
    air.uStudio.value.w = 0;
    air.uHaze.value.set(0, 0, 0);
    air.uMist.value.set(0, 1, 0, 0);
    gs.sun.intensity = 1.55 * k;
    gs.sun.color.setRGB(1, 0.965, 0.91);
    gs.scene.environment = this.indoor!.env;
    gs.scene.environmentIntensity = 0.75 * k;
    gs.hemi.intensity = 0.1 * k;
    this.dome.visible = false;
    const u = this.shadow.uniforms;
    u.uRim.value.set(0.16 * k, 0.17 * k, 0.19 * k, 0);
    u.uShadeAt.value.w = 0;
    u.uSunSize.value = 0.06;
  }

  /** @param instant sans transition (chargement). */
  set(name: WeatherName, hour: Hour, instant = false): void {
    const turn = hour !== this.hour || instant;
    this.weather.set(name, instant);
    if (turn) {
      this.hour = hour;
      const [e, a] = HOURS[hour];
      if (!this.indoor) {
        this.sun.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)).normalize();
        this.shadow.setSun(this.sun);
      }
      this.dust = -1;
    }
    this.refresh(turn);
    if (instant || turn) {
      this.clouds.whole();
      this.bakeEnv();
    }
    this.due = 0.4;
    this.settle = 4;
  }

  setNight(on: boolean): void {
    if (on === this.night) return;
    this.night = on;
    this.dust = -1;
    this.refresh(true);
    this.clouds.whole();
    this.bakeEnv();
  }

  setStudio(on: boolean): void {
    this.studio = on;
    this.refresh(false);
  }

  /** Voile d'air : d'autant plus dense que la distance d'affichage est courte, pour que rien n'apparaisse d'un coup. */
  haze(distance: number): void {
    this.far = distance;
    this.refresh(false);
  }

  /** Reporte le temps qu'il fait sur toutes les lumières. */
  private refresh(force: boolean): void {
    if (this.indoor) return this.inside();
    const { gs, night } = this;
    const w = this.weather.now;
    const dark = night && !this.studio;
    if (force || Math.abs(w.dust - this.dust) > 0.02) {
      this.dust = w.dust;
      // la nuit, c'est la lune qui éclaire le ciel : même calcul, lumière bien plus faible
      this.atmosphere.bake(this.sun, w.dust, night ? 0.05 : SOLAR * SKY);
    }
    const T = Atmosphere.reach(this.sun.y, w.dust);
    const h = Math.max(this.sun.y, 0);
    const over = Math.max(0, (w.cover - 0.55) / 0.45) ** 1.5; // part de ciel bouché
    const air = this.air.uniforms;
    // lumière du ciel, moyenne sur la voûte
    const diffuse = SKY * (SOLAR * (0.05 + 0.09 * Math.sqrt(h)) * (1 - over) + SOLAR * h * (0.2 - 0.1 * w.dark) * over);
    const L = diffuse / Math.PI;
    if (night) {
      this.sunLight.set(0.1, 0.125, 0.17);
      air.uSkyLight.value.set(0.034, 0.026, 0.022).multiplyScalar(1 + 0.6 * over);
      air.uGrey.value.set(0.035, 0.027, 0.026, 1);
      this.u.uGroundL.value.set(0.012, 0.0095, 0.008);
      this.clouds.set(w.cover, w.dark, w.cirrus, new THREE.Vector3(0.0045, 0.0055, 0.0075).multiplyScalar(1 + 2 * over), new THREE.Vector3(0.022, 0.0165, 0.0135).multiplyScalar(1 + 1.4 * over));
    } else {
      this.sunLight.set(T.x, T.y, T.z).multiplyScalar(SOLAR);
      const warm = Math.min(1, Math.max(0, 1 - h / 0.35)); // soleil bas : la voûte rosit
      air.uSkyLight.value.set(L * (0.8 + 0.13 * over + 0.2 * warm), L * (0.95 + 0.03 * over), L * (1.22 - 0.17 * over - 0.2 * warm));
      const g = air.uSkyLight.value;
      air.uGrey.value.set(g.y * 0.93, g.y * 0.975, g.y * 1.03, over);
      const E = this.sunLight.clone().multiplyScalar(h * (1 - over)).add(g.clone().multiplyScalar(Math.PI));
      this.u.uGroundL.value.set((E.x * 0.2) / Math.PI, (E.y * 0.19) / Math.PI, (E.z * 0.175) / Math.PI);
      // soleil bas : face à lui, les nuages éblouiraient ; l'œil les voit surtout orangés
      this.clouds.set(w.cover, w.dark, w.cirrus, this.sunLight.clone().multiplyScalar(1.06 - 0.5 * warm), g.clone().multiplyScalar(1 + 0.8 * over));
    }
    this.u.uNightSky.value = night ? 1 : 0;
    this.u.uDisc.value.copy(this.sunLight).multiplyScalar(night ? 30 : 420);
    // voile lointain : l'air pur bleuit, la poussière blanchit
    const k = (night ? 0.7 : 0.34) / this.far + w.rain * 0.0004;
    air.uHaze.value.set(k * 0.86, k, k * 1.2);
    air.uMist.value.set(w.mist, 1 / w.height, 0, night ? 1 : 0);
    const c = new THREE.Color();
    // exposition : comme l'œil, on s'adapte à la lumière qui reste
    const E = night ? 0 : SOLAR * T.y * h * (1 - over) + diffuse;
    EXPOSURE.value = this.studio ? 0.72 : night ? 1.15 : 0.82 * Math.min(2.6, Math.max(0.8, (3.3 / E) ** (0.72 - 0.44 * over - 0.14 * Math.max(0, 1 - h / 0.3))));
    sceneColor(0x232a34, c);
    air.uStudio.value.set(c.r, c.g, c.b, this.studio ? 0.012 : 0);
    const sun = gs.sun;
    if (this.studio) {
      sun.intensity = 3.1;
      sun.color.setHex(0xfff1dd);
    } else {
      const m = Math.max(this.sunLight.x, this.sunLight.y, this.sunLight.z);
      // la brume au-dessus de nous a déjà diffusé une part du soleil
      sun.intensity = m * (1 - 0.97 * over) * Math.exp((-0.42 * w.mist * w.height) / Math.max(h, 0.2));
      sun.color.setRGB(this.sunLight.x / m, this.sunLight.y / m, this.sunLight.z / m);
    }
    // soleil voilé : il paraît plus gros, les ombres sont plus floues
    this.shadow.uniforms.uSunSize.value = 0.0115 + Math.min(0.04, w.mist * 2.4) + 0.02 * over;
    air.uSunLight.value.copy(this.sunLight).multiplyScalar(1 - 0.97 * over);
    gs.scene.environmentIntensity = this.studio ? 1 : night ? 1.5 : 1.15;
    this.hemi = dark ? 0.1 : 0.25;
    gs.hemi.intensity = this.hemi;
    this.dome.visible = !this.studio;
    const rim = this.shadow.uniforms.uRim.value;
    if (this.studio) rim.set(0.2, 0.3, 0.46, 0);
    else rim.set(air.uSkyLight.value.x * 0.9, air.uSkyLight.value.y * 0.9, air.uSkyLight.value.z * 0.9, 0.55);
    // vue technique : pas d'ombre de nuage sur les pièces
    this.shadow.uniforms.uShadeAt.value.w = this.studio ? 0 : 1;
  }

  /** Reprend la lumière d'ambiance : tout le tour d'un coup, ou la face suivante. */
  private bakeEnv(all = true): void {
    if (this.indoor) return;
    this.gloss.shoot(this.env, ORIGIN, all ? 0 : this.face, all ? 6 : 1);
    this.face = all ? 0 : (this.face + 1) % 6;
    this.baked = true;
    this.gs.scene.environment = this.gloss.texture;
  }

  update(dt: number, cam: THREE.Camera): void {
    const w = this.weather;
    const moving = w.changing;
    if (this.indoor) return void this.air.update(dt, cam, this.wind);
    w.update(dt);
    if (moving) this.settle = 4;
    this.wind.set(-0.82, 0, 0.57).multiplyScalar(w.now.wind);
    this.aloft.set(this.wind.x, this.wind.z).multiplyScalar(0.0022);
    this.clouds.update(dt, this.aloft, this.shadow.uniforms.uShadeAt.value, this.shadow.uniforms.uBasis.value);
    this.air.update(dt, cam, this.wind);
    this.u.uFlash.value = w.flash;
    if (!this.studio) this.gs.hemi.intensity = this.hemi + w.flash * (this.night ? 1.6 : 2.4); // l'éclair éclaire aussi les rues
    if (this.settle > 0) {
      this.settle -= dt;
      if (moving) this.refresh(false);
      this.due -= dt;
      if (this.due <= 0) {
        this.due = 0.05;
        this.bakeEnv(false);
      }
    }
  }
}
