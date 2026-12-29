import { bookMatrix, buildBookMesh, type BookMaterial } from '../utils/bookMesh.js';

export interface BookTextures {
  front: HTMLCanvasElement;
  spine: HTMLCanvasElement;
  back: HTMLCanvasElement;
  boardColor: string;
}

const VERTEX = `#version 300 es
in vec3 pos; in vec3 normal; in vec2 uv; uniform mat4 mvp; uniform vec2 turn; out vec2 vUv; out float light;
void main(){
  gl_Position = mvp * vec4(pos, 1.0); vUv = uv;
  float c = cos(turn.x), s = sin(turn.x), cp = cos(turn.y), sp = sin(turn.y);
  vec3 a = vec3(c * normal.x + s * normal.z, normal.y, -s * normal.x + c * normal.z);
  vec3 n = vec3(a.x, cp * a.y - sp * a.z, sp * a.y + cp * a.z);
  light = 0.62 + 0.42 * max(0.0, dot(n, normalize(vec3(-0.35, 0.45, 0.9))));
}`;
const FRAGMENT = `#version 300 es
precision mediump float; in vec2 vUv; in float light; uniform sampler2D tex; uniform bool shadow; out vec4 color;
void main(){ vec4 t = texture(tex, vUv); color = shadow ? t : vec4(min(vec3(1.0), t.rgb * light), 1.0); }`;

function canvas(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');
  draw(ctx);
  return c;
}

const paperCanvas = () => canvas(512, 8, (ctx) => {
  for (let x = 0; x < 512; x++) {
    const v = 226 + ((x * 7919) % 23);
    ctx.fillStyle = `rgb(${v},${v - 5},${v - 17})`;
    ctx.fillRect(x, 0, 1, 8);
  }
});

const shadowCanvas = () => canvas(256, 256, (ctx) => {
  const g = ctx.createRadialGradient(128, 128, 30, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0.42)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.2)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
});

/** Draws the finished book with WebGL into its own canvas. */
export class BookRenderer {
  public readonly canvas = document.createElement('canvas');
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly draws: { material: BookMaterial; first: number }[] = [];
  private readonly textures: Record<BookMaterial, WebGLTexture>;
  private readonly radius: number;

  constructor(widthMm: number, heightMm: number, thicknessMm: number, textures: BookTextures) {
    const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL is not available');
    this.gl = gl;
    this.radius = Math.hypot(widthMm, heightMm, thicknessMm) / 2;
    this.program = this.link();
    gl.useProgram(this.program);

    const data: number[] = [];
    for (const quad of buildBookMesh(widthMm, heightMm, thicknessMm)) {
      this.draws.push({ material: quad.material, first: data.length / 8 });
      quad.corners.forEach((corner, i) => data.push(...corner, ...quad.normal, ...quad.uv[i]));
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    ([['pos', 3, 0], ['normal', 3, 12], ['uv', 2, 24]] as const).forEach(([name, size, offset]) => {
      const at = gl.getAttribLocation(this.program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 32, offset);
    });

    const board = canvas(4, 4, (ctx) => {
      ctx.fillStyle = textures.boardColor;
      ctx.fillRect(0, 0, 4, 4);
    });
    this.textures = {
      front: this.upload(textures.front),
      spine: this.upload(textures.spine),
      back: this.upload(textures.back),
      board: this.upload(board),
      paper: this.upload(paperCanvas()),
      shadow: this.upload(shadowCanvas())
    };
    gl.enable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  public render(yaw: number, pitch: number, width: number, height: number): void {
    const { gl } = this;
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.program, 'mvp'), false, bookMatrix(yaw, pitch, this.radius, width / height));
    gl.uniform2f(gl.getUniformLocation(this.program, 'turn'), yaw, pitch);
    for (const { material, first } of this.draws) {
      const shadow = material === 'shadow';
      gl.uniform1i(gl.getUniformLocation(this.program, 'shadow'), shadow ? 1 : 0);
      if (shadow) gl.enable(gl.BLEND);
      else gl.disable(gl.BLEND);
      gl.depthMask(!shadow);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[material]);
      gl.drawArrays(gl.TRIANGLE_STRIP, first, 4);
    }
    gl.depthMask(true);
  }

  /** A still image for publicity, on a transparent or a light background. */
  public async snapshot(yaw: number, pitch: number, size: number, transparent: boolean): Promise<Blob> {
    const { width, height } = this.canvas;
    this.render(yaw, pitch, size, size);
    const still = canvas(size, size, (ctx) => {
      if (!transparent) {
        const g = ctx.createLinearGradient(0, 0, 0, size);
        g.addColorStop(0, '#fbf8f1');
        g.addColorStop(1, '#ddd4c2');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, size, size);
      }
      ctx.drawImage(this.canvas, 0, 0);
    });
    this.render(yaw, pitch, width, height);
    return new Promise((resolve, reject) =>
      still.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))), 'image/png'));
  }

  public dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.canvas.remove();
  }

  private upload(source: HTMLCanvasElement): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropic) gl.texParameterf(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return texture;
  }

  private link(): WebGLProgram {
    const { gl } = this;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`WebGL program failed: ${gl.getProgramInfoLog(program)}`);
    return program;
  }
}
