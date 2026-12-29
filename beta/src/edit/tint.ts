// Light, contrast, colour and warmth, on the graphics chip: fast enough for every frame of a film. Without WebGL it is counted out.
import type { Look, Src } from "./draw";

// Three rows of red, green, blue and "plus".
export function matrix(l: Look): number[] {
  const c = 1 + l.contrast * 0.6, s = Math.max(0, 1 + l.color), b = l.light * 0.28 + (1 - c) / 2, L = [0.299, 0.587, 0.114], warm = [1 + l.warm * 0.16, 1 + l.warm * 0.02, 1 - l.warm * 0.2];
  return [0, 1, 2].flatMap((r) => [...[0, 1, 2].map((k) => ((1 - s) * L[k] + (k === r ? s : 0)) * c * warm[r]), b]);
}
let gl: WebGLRenderingContext | null = null, canvas: HTMLCanvasElement | null = null, spot: WebGLUniformLocation | null = null, most = 0;
function start() {
  if (canvas && !(gl && gl.isContextLost())) return gl; canvas = document.createElement("canvas");
  gl = canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false }); if (!gl) return null;
  const sh = (t: number, s: string) => { const x = gl!.createShader(t)!; gl!.shaderSource(x, s); gl!.compileShader(x); return x; }, p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, "attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x+1.,1.-a.y)/2.;gl_Position=vec4(a,0.,1.);}"));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\nvarying vec2 v;uniform sampler2D t;uniform vec4 m[3];void main(){vec4 c=texture2D(t,v),o=vec4(c.rgb,1.);gl_FragColor=vec4(clamp(vec3(dot(m[0],o),dot(m[1],o),dot(m[2],o)),0.,1.),c.a);}"));
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return (gl = null); gl.useProgram(p); spot = gl.getUniformLocation(p, "m");
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); const a = gl.getAttribLocation(p, "a"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  most = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS)); return gl;
}
const flat = document.createElement("canvas");
// The canvas belongs to this file: draw it somewhere before asking for the next one.
export function tint(src: Src, W: number, H: number, k: number, look: Look): HTMLCanvasElement {
  const g = start(), q = Math.min(k, g ? most / Math.max(W, H) : 1), w = Math.max(1, Math.round(W * q)), h = Math.max(1, Math.round(H * q)), m = matrix(look), x = flat.getContext("2d", { willReadFrequently: !g })!;
  if (flat.width !== w || flat.height !== h) { flat.width = w; flat.height = h; } else x.clearRect(0, 0, w, h);
  x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, w, h);
  if (!g) { const d = x.getImageData(0, 0, w, h), p = d.data; for (let i = 0; i < p.length; i += 4) { const [r, n, b] = [p[i], p[i + 1], p[i + 2]]; for (let c = 0; c < 3; c++) p[i + c] = m[c * 4] * r + m[c * 4 + 1] * n + m[c * 4 + 2] * b + m[c * 4 + 3] * 255; } x.putImageData(d, 0, 0); return flat; }
  if (canvas!.width !== w || canvas!.height !== h) { canvas!.width = w; canvas!.height = h; } g.viewport(0, 0, w, h);
  g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, flat); g.uniform4fv(spot, m); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); return canvas!;
}
