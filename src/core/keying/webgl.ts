import type { KeyParams } from '../../shared/types'
import { CRISP_GAIN, CRISP_IN, keyChannels, keyDiff, matteThresholds, measureScreen, strayMask } from './chromaKey'

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

// Live preview version of chromaKey.ts, so staff see on screen what will print: the measured screen (a small texture, refreshed
// about once a second), true transparency, the screen's colour taken out of soft edges, and edge colour from inside the
// subject. Simplified for the GPU: neighbours on two rings stand in for the island / hole cleanup.
const FRAG = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_bg;
uniform sampler2D u_field; // the screen's own colour across the picture
uniform sampler2D u_keep;  // 0 where a leftover far from anybody was found (a fold in the cloth), 1 everywhere else
uniform float u_hasBg;
uniform float u_hasKeep;
uniform vec3 u_chP;     // one-hot: the screen's channel (green or blue)
uniform vec3 u_chA;     // one-hot: the other two channels
uniform vec3 u_chB;
uniform float u_min;    // smallest colour difference that still counts as a screen
uniform vec4 u_th;      // tau, clipLo, clipHi, spill
uniform float u_shrink; // alpha pulled in for the admin "edge shrink"
uniform vec4 u_stage;   // left, right, top, bottom margins to discard (0..1 of frame)
uniform vec2 u_px;      // one step of the inner ring

float solid(vec3 c, vec3 s) {
  float o1 = dot(c, u_chA), o2 = dot(c, u_chB), p = dot(c, u_chP);
  float so1 = dot(s, u_chA), so2 = dot(s, u_chB), sp = dot(s, u_chP);
  float sA = max(u_min, sp - (so1 + so2) * 0.5), sD = max(u_min, sp - max(so1, so2));
  float span = max(u_th.z - u_th.y, 0.01);
  float v = (1.0 - (p - (o1 + o2) * 0.5) / sA - u_th.y) / span;
  // yellow-green and cyan things: judge by the larger of the other two channels
  float asym = abs(o1 - o2) - abs(so1 - so2);
  float vm = (1.0 - (p - max(o1, o2)) / sD - u_th.y) / span;
  v = mix(v, max(v, vm), smoothstep(0.1, 0.24, asym));
  return v; // above 1: further from the screen's colour than grey is
}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 despill(vec3 c) {
  float excess = max(dot(c, u_chP) - max(dot(c, u_chA), dot(c, u_chB)), 0.0) * u_th.w;
  return c - u_chP * excess + (u_chA + u_chB) * (excess * 0.22);
}

void main() {
  vec2 uv = v_uv;
  vec3 c = texture2D(u_tex, uv).rgb, s = texture2D(u_field, uv).rgb;
  float own = solid(c, s), a = clamp(own, 0.0, 1.0);
  // two rings of neighbours: is this next to something solid, and what colour is the subject a little further in (the
  // neighbour with the least screen in it)?
  float most = own, least = a, sum = 0.0;
  vec3 inside = c;
  for (int i = 0; i < 12; i++) {
    float t = float(i) * 0.5235988, r = i - (i / 2) * 2 == 0 ? 1.0 : 1.9;
    vec2 q = uv + vec2(cos(t), sin(t)) * u_px * r;
    vec3 n = texture2D(u_tex, q).rgb;
    float na = solid(n, s);
    if (na > most) { most = na; inside = n; }
    na = clamp(na, 0.0, 1.0);
    least = min(least, na); sum += na;
  }
  // specks in the screen (sensor noise, wrinkles) have nothing solid around them
  a *= smoothstep(0.04, 0.16, (sum + a) / 13.0);
  // pinholes in a shirt have nothing but solid around them
  a = max(a, smoothstep(0.9, 1.0, sum / 12.0));
  if (a < 0.995) c = clamp((c - (1.0 - a) * s) / max(a, 0.15), 0.0, 1.0);
  c = despill(c);
  if (least < 0.9 && most > 0.97) {
    if (a < 1.0) a = mix(a, clamp((a - 0.5) * CRISP_GAIN + 0.5 - CRISP_IN, 0.0, 1.0), 0.8);
    vec3 k = despill(inside);
    float yk = luma(k), want = yk + (luma(c) - yk) * (0.25 + 0.75 * a);
    c = mix(c, clamp(want < yk ? k * (want / max(yk, 0.004)) : k + (want - yk), 0.0, 1.0), 0.85);
  }
  a = clamp(a - u_shrink, 0.0, 1.0);
  // texture is uploaded Y-flipped: uv.y = 1 is the TOP of the picture
  a *= step(u_stage.x, uv.x) * step(uv.x, 1.0 - u_stage.y) * step(uv.y, 1.0 - u_stage.z) * step(u_stage.w, uv.y);
  if (u_hasKeep > 0.5) a *= texture2D(u_keep, uv).r;
  vec3 outRgb = c * a; // premultiplied
  float outA = a;
  if (u_hasBg > 0.5) {
    vec3 bg = texture2D(u_bg, uv).rgb;
    outRgb = outRgb + bg * (1.0 - a);
    outA = 1.0;
  }
  gl_FragColor = vec4(outRgb, outA);
}`.replace(/CRISP_GAIN/g, CRISP_GAIN.toFixed(2)).replace(/CRISP_IN/g, CRISP_IN.toFixed(2))

/** how often the screen is measured again, and the size of the picture it is measured on */
const FIELD_MS = 900, FIELD_SIDE = 320
/** how often leftovers are looked for, the size of the matte they are looked for on, and how many of its pixels make one cell */
const KEEP_MS = 280, KEEP_SIDE = 960, KEEP_POOL = 3

export interface KeyPreview {
  start(): void
  stop(): void
  setBackground(img?: HTMLImageElement | HTMLCanvasElement | ImageBitmap): void
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(sh))
  return sh
}

/** Live GPU chroma-key preview. Output canvas is transparent (premultiplied) unless a background is set. */
export function createKeyPreview(
  canvas: HTMLCanvasElement,
  source: HTMLVideoElement | HTMLImageElement,
  getParams: () => KeyParams,
): KeyPreview {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false }) as WebGLRenderingContext | null
  if (!gl) return { start() {}, stop() {}, setBackground() {} }

  const prog = gl.createProgram()!
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT))
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('program: ' + gl.getProgramInfoLog(prog))
  gl.useProgram(prog)

  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a_pos')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)

  const mkTex = () => {
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    return t
  }
  const texSrc = mkTex()
  const texBg = mkTex()
  const texField = mkTex()
  const texKeep = mkTex()
  const U = (n: string) => gl.getUniformLocation(prog, n)
  gl.uniform1i(U('u_tex'), 0)
  gl.uniform1i(U('u_bg'), 1)
  gl.uniform1i(U('u_field'), 2)
  gl.uniform1i(U('u_keep'), 3)
  // nothing to hide until the first look
  gl.activeTexture(gl.TEXTURE3)
  gl.bindTexture(gl.TEXTURE_2D, texKeep)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array([255]))
  gl.activeTexture(gl.TEXTURE0)

  let bgImg: HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined
  let bgDirty = false
  let raf = 0
  let running = false

  const srcSize = (): [number, number] =>
    source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight]

  // the screen's colour everywhere (falloff, shadows, wrinkles), measured on a small copy of the picture
  const small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true })
  let fieldAt = -1e9, fieldKey = '', fieldTried = false
  const measure = (t: number, key: number[], sw: number, sh: number) => {
    const id = key.join()
    if (id === fieldKey && t - fieldAt < FIELD_MS) return
    fieldAt = t
    let f: ReturnType<typeof measureScreen> | undefined
    try {
      const k = Math.min(1, FIELD_SIDE / Math.max(sw, sh)), w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k))
      if (small.width !== w || small.height !== h) { small.width = w; small.height = h }
      sctx!.drawImage(source, 0, 0, w, h)
      f = measureScreen(sctx!.getImageData(0, 0, w, h), key)
    } catch { /* not readable this time: the key colour on its own still works */ }
    // someone filling the picture hides the screen: the last good measurement is still right
    if (id === fieldKey && fieldTried && !(f && f.found)) return
    fieldKey = id; fieldTried = !!f?.found
    const gw = f?.gw ?? 1, gh = f?.gh ?? 1, px = new Uint8Array(gw * gh * 4)
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const c = y * gw + x, o = ((gh - 1 - y) * gw + x) * 4 // bottom row first, like the flipped video
      px[o] = f ? f.r[c] : key[0]; px[o + 1] = f ? f.g[c] : key[1]; px[o + 2] = f ? f.b[c] : key[2]; px[o + 3] = 255
    }
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, texField)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gw, gh, 0, gl.RGBA, gl.UNSIGNED_BYTE, px)
  }

  // The finished photo drops leftovers that are nowhere near anybody (the dark fold where the cloth meets the floor, a
  // crease): chromaKey's dropStrays. A shader cannot follow a stroke along, so a few times a second the matte is drawn small
  // into a corner of the canvas, read back, and the leftovers found on it are hidden until the next look. Called with
  // every uniform of the frame already set; the frame itself is drawn over the corner afterwards.
  let keepAt = -1e9, hasKeep = false, keepPx = new Uint8Array(0), keepWas: Uint8Array | undefined
  const findLeftovers = (t: number, sw: number, sh: number) => {
    if (t - keepAt < KEEP_MS) return
    keepAt = t
    try {
      const k = Math.min(1, KEEP_SIDE / Math.max(sw, sh)), aw = Math.max(KEEP_POOL, Math.round(sw * k)), ah = Math.max(KEEP_POOL, Math.round(sh * k))
      gl.viewport(0, 0, aw, ah)
      gl.uniform1f(U('u_hasBg'), 0)
      gl.uniform1f(U('u_hasKeep'), 0)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      if (keepPx.length !== aw * ah * 4) keepPx = new Uint8Array(aw * ah * 4)
      gl.readPixels(0, 0, aw, ah, gl.RGBA, gl.UNSIGNED_BYTE, keepPx)
      // one cell = the strongest alpha under it, so a stroke two pixels wide is still there to be found
      const gw = Math.ceil(aw / KEEP_POOL), gh = Math.ceil(ah / KEEP_POOL), a = new Uint8Array(gw * gh)
      for (let y = 0; y < ah; y++) {
        const row = ((y / KEEP_POOL) | 0) * gw, o = y * aw * 4 + 3
        for (let x = 0; x < aw; x++) { const v = keepPx[o + x * 4], c = row + ((x / KEEP_POOL) | 0); if (v > a[c]) a[c] = v }
      }
      const mask = strayMask(a, gw, gh, keepWas && keepWas.length === a.length ? keepWas : undefined)
      keepWas = mask
      hasKeep = !!mask
      if (mask) {
        // rows come back bottom first, which is how the shader's uv runs: no flip
        gl.activeTexture(gl.TEXTURE3)
        gl.bindTexture(gl.TEXTURE_2D, texKeep)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gw, gh, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, mask)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
      }
    } catch { hasKeep = false } // a preview with a stroke in it beats no preview
  }

  const frame = (t: number) => {
    if (!running) return
    raf = requestAnimationFrame(frame)
    const [sw, sh] = srcSize()
    if (!sw || !sh) return
    if (source instanceof HTMLVideoElement && source.readyState < 2) return
    if (canvas.width !== sw || canvas.height !== sh) { canvas.width = sw; canvas.height = sh }
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texSrc)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    if (bgDirty) {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, texBg)
      if (bgImg) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bgImg)
      bgDirty = false
    }
    const p = getParams()
    measure(t, p.keyColor, sw, sh)
    const ch = keyChannels(p.keyColor)
    const hot = (k: number): [number, number, number] => [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0]
    const th = matteThresholds(p)
    gl.uniform3f(U('u_chP'), ...hot(ch.p)); gl.uniform3f(U('u_chA'), ...hot(ch.a)); gl.uniform3f(U('u_chB'), ...hot(ch.b))
    gl.uniform1f(U('u_min'), Math.max(10, keyDiff(p.keyColor, ch) * 0.25) / 255)
    const ring = Math.max(1.5, 2.6 * Math.max(sw, sh) / 1600)
    gl.uniform2f(U('u_px'), ring / sw, ring / sh)
    gl.uniform4f(U('u_th'), th.tau, th.clipLo, th.clipHi, th.spill)
    gl.uniform1f(U('u_shrink'), Math.max(0, Math.min(4, p.edgeShrink || 0)) * 0.08)
    const st = p.stage
    gl.uniform4f(U('u_stage'), st ? Math.min(0.45, Math.max(0, st.left)) : 0, st ? Math.min(0.45, Math.max(0, st.right)) : 0, st ? Math.min(0.45, Math.max(0, st.top)) : 0, st ? Math.min(0.45, Math.max(0, st.bottom)) : 0)
    findLeftovers(t, sw, sh)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform1f(U('u_hasBg'), bgImg ? 1 : 0)
    gl.uniform1f(U('u_hasKeep'), hasKeep ? 1 : 0)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  return {
    start() { if (running) return; running = true; raf = requestAnimationFrame(frame) },
    stop() { running = false; if (raf) cancelAnimationFrame(raf) },
    setBackground(img) { bgImg = img; bgDirty = true },
  }
}
