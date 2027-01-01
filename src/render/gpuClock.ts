import type * as THREE from 'three';

const TIME_ELAPSED = 0x88bf;
const DISJOINT = 0x8fbb;

/** Chronomètre de la carte graphique : combien de temps elle met vraiment à dessiner une image. Le résultat arrive quelques images plus tard, sans rien faire attendre. */
export class GpuClock {
  /** Dernière durée connue (ms) ; 0 : le navigateur ne la donne pas. */
  ms = 0;
  /** Un autre relevé est en cours : la carte ne sait en faire qu'un à la fois. */
  paused = false;
  private readonly gl: WebGL2RenderingContext | null;
  private readonly free: WebGLQuery[] = [];
  private readonly sent: WebGLQuery[] = [];
  private open: WebGLQuery | null = null;
  private turn = 0;
  private readonly any: WebGL2RenderingContext;
  private fence: WebGLSync | null = null;

  constructor(r: THREE.WebGLRenderer) {
    const gl = r.getContext() as WebGL2RenderingContext;
    this.any = gl;
    this.gl = gl.getExtension('EXT_disjoint_timer_query_webgl2') ? gl : null;
  }

  /** L'image vient d'être confiée à la carte graphique. */
  mark(): void {
    if (this.fence) this.any.deleteSync(this.fence);
    this.fence = this.any.fenceSync(this.any.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }
  /** L'a-t-elle finie ? `null` : aucune image en attente de réponse. */
  done(): boolean | null {
    if (!this.fence) return null;
    const yes = this.any.getSyncParameter(this.fence, this.any.SYNC_STATUS) === this.any.SIGNALED;
    this.any.deleteSync(this.fence);
    this.fence = null;
    return yes;
  }

  begin(): void {
    const { gl } = this;
    // une image sur trois suffit
    if (!gl || this.paused || this.open || this.sent.length > 4 || ++this.turn % 3) return;
    const q = this.free.pop() ?? gl.createQuery();
    if (!q) return;
    gl.beginQuery(TIME_ELAPSED, q);
    this.open = q;
  }

  end(): void {
    const { gl } = this;
    if (!gl) return;
    if (this.open) {
      gl.endQuery(TIME_ELAPSED);
      this.sent.push(this.open);
      this.open = null;
    }
    while (this.sent.length && gl.getQueryParameter(this.sent[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.sent.shift()!;
      if (!gl.getParameter(DISJOINT)) this.ms = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
      this.free.push(q);
    }
  }
}
