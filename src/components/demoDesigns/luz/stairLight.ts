import { MAX_STEPS, type StairLayout, type Vec3 } from './stairScene';

// Dibuja la escalera de meses calculando la luz rayo a rayo (sol, cielo y rebotes entre piedras) en la tarjeta
// grafica, con WebGL2 y sin librerias. La imagen se va afinando durante un momento y despues se para:
// no gasta bateria mientras el cliente lee. El suelo es el propio fondo de la pagina, asi que no se ve ningun borde.

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const TRACE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uPrev;
uniform sampler2D uMarks;
uniform sampler2D uFloor;
uniform sampler2D uGrain;
uniform float uH[${MAX_STEPS}];
uniform int uN;
uniform int uSel;
uniform float uDepth;
uniform float uTop;
uniform vec3 uCamPos, uCamR, uCamU, uCamF;
uniform vec2 uTan, uRes;
uniform vec3 uSun;
uniform vec4 uFloorRect;
uniform float uPixel;
uniform int uFrame;
out vec4 outColor;

const float PI = 3.14159265;
const vec3 SUN = vec3(1.0, 0.93, 0.80) * 1.55;
const vec3 HORIZON = vec3(0.92, 0.95, 1.0) * 0.72;
const vec3 ZENITH = vec3(0.62, 0.78, 1.0) * 0.86;
const vec3 FLOOR_ALBEDO = vec3(0.78, 0.79, 0.785);

uint gSeed;
uint hash(uint v) {
  v = v * 747796405u + 2891336453u;
  uint w = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  return (w >> 22u) ^ w;
}
// Los usos que mas ruido dan (borde, sol y primer rebote) llevan secuencias muy repartidas, cada uno la suya; el resto, azar.
vec2 rnd2(int dim) {
  bool even = dim == 0 || dim == 2 || dim == 3;
  uint h = hash(gSeed + uint(dim) * 7919u + (even ? 0u : uint(uFrame) * 104729u));
  vec2 base = vec2(float(h & 0xffffu), float(h >> 16u)) / 65536.0;
  vec2 step = dim == 0 ? vec2(0.7548776662, 0.5698402909) : dim == 2 ? vec2(0.4142135623, 0.7320508075) : vec2(0.2360679774, 0.6457513110);
  return even ? fract(base + float(uFrame) * step) : base;
}

vec3 sky(vec3 d) { return mix(HORIZON, ZENITH, clamp(d.y, 0.0, 1.0)); }

// Escalones: se recorren en orden, de uno en uno, por donde pasa el rayo. Devuelve distancia (o -1), escalon y cara (0 x, 1 y, 2 z).
vec3 stairs(vec3 o, vec3 d) {
  float halfL = float(uN) * 0.5;
  vec3 inv = 1.0 / (d + vec3(equal(d, vec3(0.0))) * 1e-7);
  vec3 a = (vec3(-halfL, -0.001, -uDepth * 0.5) - o) * inv;
  vec3 b = (vec3(halfL, uTop, uDepth * 0.5) - o) * inv;
  vec3 mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, mn.y), max(mn.z, 0.0));
  float t1 = min(mx.x, min(mx.y, mx.z));
  float cell = clamp(floor(o.x + d.x * (t0 + 1e-4) + halfL), 0.0, float(uN - 1));
  float dir = d.x > 0.0 ? 1.0 : -1.0;
  float ahead = d.x > 0.0 ? 1.0 : 0.0;
  float t = t0;
  float face = t0 == mn.x ? 0.0 : t0 == mn.z ? 2.0 : 1.0;
  vec3 result = vec3(-1.0, 0.0, 0.0);
  int steps = t0 < t1 ? uN : 0;
  for (int k = 0; k < steps; k++) {
    float te = min(t1, (cell + ahead - halfL - o.x) * inv.x);
    float h = uH[int(cell)];
    bool inside = o.y + d.y * t < h && t > 0.0;
    float ty = d.y < 0.0 ? (h - o.y) * inv.y : 1e9;
    if (inside || ty <= te) {
      result = inside ? vec3(t, cell, face) : vec3(ty, cell, 1.0);
      break;
    }
    cell += dir;
    if (te >= t1 || cell < 0.0 || cell > float(uN - 1)) break;
    t = te;
    face = 0.0;
  }
  return result;
}

vec3 faceNormal(float face, vec3 d) {
  return face == 0.0 ? vec3(-sign(d.x), 0.0, 0.0) : face == 1.0 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, -sign(d.z));
}

vec3 cosine(vec3 n, vec2 u) {
  float r = sqrt(u.x), p = 2.0 * PI * u.y;
  vec3 t = normalize(abs(n.y) > 0.9 ? vec3(0.0, n.z, -n.y) : vec3(-n.z, 0.0, n.x));
  return normalize(t * (r * cos(p)) + cross(n, t) * (r * sin(p)) + n * sqrt(max(0.0, 1.0 - u.x)));
}

float sunlight(vec3 p, vec2 u) {
  float r = sqrt(u.x) * 0.026, a = 2.0 * PI * u.y;
  vec3 t = normalize(vec3(-uSun.z, 0.0, uSun.x));
  return stairs(p, normalize(uSun + (t * cos(a) + cross(uSun, t) * sin(a)) * r)).x < 0.0 ? 1.0 : 0.0;
}

// Piedra vista de cerca: canto matado, junta entre bloques, grano fino y el mes grabado.
vec3 stone(vec3 p, inout vec3 n, vec3 hit, bool chosen) {
  float h = uH[int(hit.y)];
  float lx = p.x + float(uN) * 0.5 - hit.y;
  float front = uDepth * 0.5 - p.z;
  vec3 face = n;
  float bevel = 0.045;
  float edgeL = pow(clamp(1.0 - lx / bevel, 0.0, 1.0), 2.0);
  float edgeR = pow(clamp(1.0 - (1.0 - lx) / bevel, 0.0, 1.0), 2.0);
  float edgeF = pow(clamp(1.0 - front / bevel, 0.0, 1.0), 2.0);
  float edgeT = pow(clamp(1.0 - (h - p.y) / bevel, 0.0, 1.0), 2.0);
  vec3 albedo = vec3(0.845, 0.838, 0.815);
  vec3 add = vec3(0.0);
  vec2 uv;
  vec3 tu, tv;
  if (hit.z == 1.0) {
    float hl = hit.y > 0.0 ? uH[int(hit.y) - 1] : 0.0;
    float hr = hit.y < float(uN - 1) ? uH[int(hit.y) + 1] : 0.0;
    add = vec3((hr < h - 0.01 ? edgeR : 0.0) - (hl < h - 0.01 ? edgeL : 0.0), 0.0, edgeF);
    uv = p.xz; tu = vec3(1.0, 0.0, 0.0); tv = vec3(0.0, 0.0, 1.0);
  } else if (hit.z == 2.0) {
    add = vec3(edgeR - edgeL, edgeT, 0.0);
    albedo *= mix(0.62, 1.0, smoothstep(0.004, 0.02, min(lx, 1.0 - lx)));
    uv = p.xy; tu = vec3(1.0, 0.0, 0.0); tv = vec3(0.0, 1.0, 0.0);
  } else {
    add = vec3(0.0, edgeT, edgeF);
    uv = p.zy; tu = vec3(0.0, 0.0, 1.0); tv = vec3(0.0, 1.0, 0.0);
  }
  vec2 shift = vec2(hit.y * 0.371, hit.y * 0.173);
  vec4 broad = textureLod(uGrain, uv * 0.055 + shift, 0.0);
  vec4 fine = textureLod(uGrain, uv * 0.42 + shift.yx, uPixel);
  albedo *= 0.95 + 0.065 * broad.r + 0.025 * fine.r;
  vec2 bump = (broad.gb - 0.5) * 0.10 + (fine.gb - 0.5) * 0.22;
  n = normalize(face + add * 0.9 + tu * bump.x + tv * bump.y);
  if (hit.z == 2.0 && h > 0.86 && p.y < 1.0) {
    float cell = 1.0 / float(uN);
    vec2 at = vec2((hit.y + lx) * cell, p.y);
    float m = textureLod(uMarks, at, uPixel).r;
    float mx = textureLod(uMarks, at + vec2(0.014 * cell, 0.0), uPixel).r;
    float my = textureLod(uMarks, at + vec2(0.0, 0.014), uPixel).r;
    n = normalize(n + vec3(mx - m, my - m, 0.0) * 0.9);
    albedo *= mix(vec3(1.0), chosen ? vec3(40.0, 8.0, 2.1) : vec3(0.26, 0.33, 0.40), m);
  }
  return albedo;
}

vec3 path(vec3 o, vec3 d) {
  float ground = d.y < 0.0 ? -o.y / d.y : -1.0;
  vec3 hit = stairs(o, d);
  if (hit.x < 0.0 && ground < 0.0) return vec3(1.0);
  vec3 blue = vec3(0.012, 0.092, 0.47);
  vec3 white = FLOOR_ALBEDO * (SUN * uSun.y + mix(HORIZON, ZENITH, 0.6667));
  vec3 sum = vec3(0.0), thr = vec3(1.0);
  bool onStone = hit.x > 0.0;
  vec3 face = onStone ? faceNormal(hit.z, d) : vec3(0.0, 1.0, 0.0);
  vec3 n = face;
  vec3 p = o + d * (onStone ? hit.x : ground);
  bool chosen = onStone && int(hit.y) == uSel;
  vec3 albedo;
  if (onStone) {
    albedo = stone(p, n, hit, chosen);
    if (chosen) albedo *= blue;
  } else {
    vec2 uv = (p.xz - uFloorRect.xy) / (uFloorRect.zw - uFloorRect.xy);
    float ink = all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0))) ? textureLod(uFloor, vec2(uv.x, 1.0 - uv.y), 0.0).r : 0.0;
    albedo = FLOOR_ALBEDO * mix(vec3(1.0), vec3(0.13, 0.20, 0.28), ink);
  }
  bool mirror = false;
  if (chosen) {
    float f = 0.045 + 0.955 * pow(1.0 - clamp(-dot(d, n), 0.0, 1.0), 5.0);
    mirror = rnd2(1).x < f;
  }
  for (int k = 0; k < 4; k++) {
    vec3 from = p + face * 0.003;
    vec2 u = rnd2(3 + k * 2);
    if (mirror) {
      vec3 r = reflect(d, n);
      vec3 rough = normalize(r + cosine(n, u) * 0.10);
      d = dot(rough, face) > 0.0 ? rough : reflect(d, face);
      mirror = false;
    } else {
      thr *= albedo;
      float c = dot(face, uSun) > 0.0 ? max(0.0, dot(n, uSun)) : 0.0;
      if (c > 0.0) sum += thr * SUN * c * sunlight(from, rnd2(2 + k * 2));
      d = cosine(n, u);
      if (dot(d, face) <= 0.0) d = reflect(d, face);
    }
    hit = stairs(from, d);
    if (hit.x > 0.0) {
      face = faceNormal(hit.z, d);
      p = from + d * hit.x;
      albedo = int(hit.y) == uSel ? blue : vec3(0.815, 0.808, 0.786);
    } else if (d.y < 0.0) {
      face = vec3(0.0, 1.0, 0.0);
      p = from - d * (from.y / d.y);
      albedo = FLOOR_ALBEDO;
    } else {
      sum += thr * sky(d);
      break;
    }
    n = face;
  }
  return sum / white;
}

void main() {
  gSeed = hash(uint(gl_FragCoord.x) + hash(uint(gl_FragCoord.y) * 4099u));
  vec2 j = rnd2(0);
  vec2 tent = mix(sqrt(2.0 * j) - 1.0, 1.0 - sqrt(max(vec2(0.0), 2.0 - 2.0 * j)), step(0.5, j));
  vec2 ndc = (gl_FragCoord.xy + tent * 0.8) / uRes * 2.0 - 1.0;
  vec3 color = min(path(uCamPos, normalize(uCamF + uCamR * ndc.x * uTan.x + uCamU * ndc.y * uTan.y)), vec3(6.0));
  vec3 prev = uFrame > 0 ? texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0).rgb : vec3(0.0);
  outColor = vec4((prev * float(uFrame) + color) / float(uFrame + 1), 1.0);
}`;

// Mezcla la imagen anterior con la nueva y la pasa a pantalla. Donde da el sol sin sombra sale exactamente el color de la pagina.
const SHOW = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uOld, uNew;
uniform float uMix;
uniform vec2 uOldScale;
uniform vec3 uPage;
uniform bool uRaw;
out vec4 outColor;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec3 c = mix(texelFetch(uOld, ivec2(gl_FragCoord.xy * uOldScale), 0).rgb, texelFetch(uNew, at, 0).rgb, uMix);
  if (uRaw) { outColor = vec4(c, 1.0); return; }
  c *= uPage;
  vec3 high = 0.93 + 0.07 * (1.0 - exp(-(c - 0.93) / 0.07));
  c = mix(c, high, step(0.93, c));
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  outColor = vec4(c + grain / 255.0, 1.0);
}`;

// Grano de la piedra: ruido suave que se repite sin costuras (rojo) y su relieve (verde y azul).
const GRAIN = 256;
const stoneGrain = () => {
  let seed = 20260101;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const field = new Float32Array(GRAIN * GRAIN);
  [8, 16, 32, 64, 128].forEach((cells, octave) => {
    const grid = Float32Array.from({ length: cells * cells }, random);
    const weight = 0.5 ** (octave * 0.8 + 1);
    for (let y = 0; y < GRAIN; y += 1) {
      for (let x = 0; x < GRAIN; x += 1) {
        const gx = (x / GRAIN) * cells;
        const gy = (y / GRAIN) * cells;
        const ix = Math.floor(gx);
        const iy = Math.floor(gy);
        const fx = (gx - ix) ** 2 * (3 - 2 * (gx - ix));
        const fy = (gy - iy) ** 2 * (3 - 2 * (gy - iy));
        const at = (cx: number, cy: number) => grid[(cy % cells) * cells + (cx % cells)];
        const top = at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx;
        const low = at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx;
        field[y * GRAIN + x] += (top * (1 - fy) + low * fy) * weight;
      }
    }
  });
  const min = field.reduce((a, b) => Math.min(a, b), Infinity);
  const max = field.reduce((a, b) => Math.max(a, b), -Infinity);
  const data = new Uint8Array(GRAIN * GRAIN * 4);
  const at = (x: number, y: number) => (field[((y + GRAIN) % GRAIN) * GRAIN + ((x + GRAIN) % GRAIN)] - min) / (max - min);
  for (let y = 0; y < GRAIN; y += 1) {
    for (let x = 0; x < GRAIN; x += 1) {
      const index = (y * GRAIN + x) * 4;
      data[index] = at(x, y) * 255;
      data[index + 1] = 127.5 + (at(x - 1, y) - at(x + 1, y)) * 900;
      data[index + 2] = 127.5 + (at(x, y - 1) - at(x, y + 1)) * 900;
      data[index + 3] = 255;
    }
  }
  return data;
};

const TARGET_SAMPLES = 320;
const FADE_MS = 700;
const FADE_SAMPLES = 56;

export interface StairLight {
  setScene: (layout: StairLayout, sun: Vec3, art: { marks: HTMLCanvasElement; floor: HTMLCanvasElement }) => void;
  setSelected: (index: number) => void;
  resize: (width: number, height: number) => void;
  destroy: () => void;
}

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

export const createStairLight = (
  canvas: HTMLCanvasElement,
  options: { page: Vec3; still: boolean; onReady: () => void; onLost: () => void }
): StairLight | null => {
  // Sin tarjeta grafica de verdad (o muy antigua) no se intenta: la pagina enseña el dibujo sencillo.
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: true, powerPreference: 'high-performance' });
  if (!gl) return null;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  if (/swiftshader|llvmpipe|softpipe|basic render/i.test(card)) return null;
  const full = gl.getExtension('EXT_color_buffer_float');
  if (!full && !gl.getExtension('EXT_color_buffer_half_float')) return null;

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const link = (fragment: string) => {
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      at: (name: string) => {
        if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name));
        return cache.get(name) ?? null;
      }
    };
  };
  const trace = link(TRACE);
  const show = link(SHOW);
  if (!trace || !show) return null;
  gl.bindVertexArray(gl.createVertexArray());

  const artTexture = () => {
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  };
  const marks = artTexture();
  const floor = artTexture();
  const grain = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, grain);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, GRAIN, GRAIN, 0, gl.RGBA, gl.UNSIGNED_BYTE, stoneGrain());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  const upload = (texture: WebGLTexture, source: HTMLCanvasElement) => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
  };

  interface Target { texture: WebGLTexture; buffer: WebGLFramebuffer; width: number; height: number }
  let targets: Target[] = [];
  let broken = false;
  let width = 0;
  let height = 0;
  const makeTarget = (): Target => {
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, full ? gl.RGBA32F : gl.RGBA16F, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const buffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) broken = true;
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, buffer, width, height };
  };
  const drop = (target: Target) => {
    gl.deleteTexture(target.texture);
    gl.deleteFramebuffer(target.buffer);
  };

  let layout: StairLayout | null = null;
  let sun: Vec3 = [0, 1, 0];
  let selected = -1;
  let samples = 0;
  let fade = 1;
  let startedAt = 0;
  let lastFrameAt = 0;
  let perFrame = 1;
  let slowFrames = 0;
  let wanted = TARGET_SAMPLES;
  let quality = 1;
  let cssSize: [number, number] = [0, 0];
  let frame = 0;
  let ready = false;
  let dead = false;

  // targets: 0 y 1 acumulan la imagen nueva; 2 guarda la anterior; 3 es de paso.
  const drawMix = (raw: boolean, buffer: WebGLFramebuffer | null) => {
    gl.useProgram(show.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, targets[2].texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, targets[0].texture);
    gl.uniform1i(show.at('uOld'), 0);
    gl.uniform1i(show.at('uNew'), 1);
    gl.uniform2f(show.at('uOldScale'), targets[2].width / width, targets[2].height / height);
    gl.uniform1f(show.at('uMix'), samples > 0 ? fade : 0);
    gl.uniform1i(show.at('uRaw'), raw ? 1 : 0);
    gl.uniform3f(show.at('uPage'), toLinear(options.page[0]), toLinear(options.page[1]), toLinear(options.page[2]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const accumulate = (count: number) => {
    if (!layout) return;
    const { camera } = layout;
    gl.useProgram(trace.program);
    gl.viewport(0, 0, width, height);
    const heights = new Float32Array(MAX_STEPS);
    heights.set(layout.heights);
    [marks, floor, grain].forEach((texture, index) => {
      gl.activeTexture(gl.TEXTURE1 + index);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    });
    gl.uniform1i(trace.at('uPrev'), 0);
    gl.uniform1i(trace.at('uMarks'), 1);
    gl.uniform1i(trace.at('uFloor'), 2);
    gl.uniform1i(trace.at('uGrain'), 3);
    gl.uniform1fv(trace.at('uH[0]'), heights);
    gl.uniform1i(trace.at('uN'), layout.count);
    gl.uniform1i(trace.at('uSel'), selected);
    gl.uniform1f(trace.at('uDepth'), layout.depth);
    gl.uniform1f(trace.at('uTop'), layout.top);
    gl.uniform3fv(trace.at('uCamPos'), camera.pos);
    gl.uniform3fv(trace.at('uCamR'), camera.right);
    gl.uniform3fv(trace.at('uCamU'), camera.up);
    gl.uniform3fv(trace.at('uCamF'), camera.forward);
    gl.uniform2f(trace.at('uTan'), camera.tanX, camera.tanY);
    gl.uniform2f(trace.at('uRes'), width, height);
    gl.uniform3fv(trace.at('uSun'), sun);
    gl.uniform4f(trace.at('uFloorRect'), layout.floor.x0, layout.floor.z0, layout.floor.x1, layout.floor.z1);
    gl.uniform1f(trace.at('uPixel'), Math.max(0, Math.log2((160 * layout.count) / width)));
    for (let pass = 0; pass < count; pass += 1) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[1].buffer);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targets[0].texture);
      gl.uniform1i(trace.at('uFrame'), samples);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      [targets[0], targets[1]] = [targets[1], targets[0]];
      samples += 1;
    }
  };

  // La imagen que se ve ahora pasa a ser la de debajo.
  const keepCurrent = () => {
    drawMix(true, targets[3].buffer);
    drop(targets[2]);
    targets[2] = targets[3];
    targets[3] = makeTarget();
    samples = 0;
  };

  // Al cambiar de tamaño se conserva la imagen anterior (estirada) hasta que la nueva esta lista.
  const allocate = () => {
    if (targets.length > 0 && samples > 0) keepCurrent();
    width = canvas.width = Math.max(1, Math.round(cssSize[0] * quality));
    height = canvas.height = Math.max(1, Math.round(cssSize[1] * quality));
    const old = targets[2];
    targets.forEach((target) => { if (target !== old) drop(target); });
    targets = [makeTarget(), makeTarget(), old ?? makeTarget(), makeTarget()];
    if (old) drawMix(false, null);
  };

  const giveUp = () => {
    if (dead) return;
    dead = true;
    options.onLost();
  };

  const tick = (now: number) => {
    frame = 0;
    if (dead || !layout || targets.length === 0) return;
    if (broken) { giveUp(); return; }
    // Ritmo segun la maquina: mas rayos por imagen si va sobrada, menos definicion si va justa.
    const elapsed = now - lastFrameAt;
    // Con una tarjeta grafica demasiado lenta la pagina iria a tirones: se deja el dibujo sencillo.
    slowFrames = lastFrameAt > 0 && samples > 2 && elapsed > 220 ? slowFrames + 1 : 0;
    if (slowFrames >= 5) { giveUp(); return; }
    if (lastFrameAt > 0 && samples > 0 && elapsed < 400) {
      if (elapsed < 21 && perFrame < 8) perFrame += 1;
      else if (elapsed > 34 && perFrame > 1) perFrame = Math.max(1, Math.floor(perFrame / 2));
      else if (elapsed > 70 && perFrame === 1 && quality > 0.8 && samples < 12) {
        quality = 0.75;
        wanted = 160;
        allocate();
      }
    }
    lastFrameAt = now;
    accumulate(Math.min(perFrame, wanted - samples));
    const progress = Math.min((now - startedAt) / FADE_MS, samples / FADE_SAMPLES);
    fade = options.still ? (samples >= FADE_SAMPLES ? 1 : 0) : Math.min(1, Math.max(0, progress));
    fade = fade * fade * (3 - 2 * fade);
    drawMix(false, null);
    if (!ready && (fade > 0 || samples >= FADE_SAMPLES)) {
      ready = true;
      options.onReady();
    }
    if (samples < wanted || fade < 1) frame = window.requestAnimationFrame(tick);
    else lastFrameAt = 0;
  };

  // Empieza una imagen nueva; la que se ve ahora se queda debajo y se funde con ella.
  const restart = () => {
    if (!layout || targets.length === 0) return;
    if (samples > 0) keepCurrent();
    fade = 0;
    startedAt = performance.now();
    if (!frame) frame = window.requestAnimationFrame(tick);
  };

  const onLost = (event: Event) => {
    event.preventDefault();
    giveUp();
  };
  canvas.addEventListener('webglcontextlost', onLost);

  return {
    setScene: (next, nextSun, art) => {
      layout = next;
      sun = nextSun;
      upload(marks, art.marks);
      upload(floor, art.floor);
      restart();
    },
    setSelected: (index) => {
      if (index === selected) return;
      selected = index;
      restart();
    },
    resize: (nextWidth, nextHeight) => {
      if (cssSize[0] === nextWidth && cssSize[1] === nextHeight) return;
      cssSize = [nextWidth, nextHeight];
      allocate();
      restart();
    },
    destroy: () => {
      dead = true;
      window.cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', onLost);
      targets.forEach(drop);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
};
