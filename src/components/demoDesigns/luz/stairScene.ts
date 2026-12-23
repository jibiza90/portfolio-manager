// Geometria de la escalera de meses: medidas, camara y punteria. Sin dibujo ni React.
// Cada escalon es un mes; su altura es proporcional al saldo de cierre (empieza en cero, sin exagerar).

export const MAX_STEPS = 48;

export interface StairStep {
  key: string;
  value: number;
  // Texto grabado en la piedra ("nov") y año pintado en el suelo (solo en el primer mes de cada año).
  mark: string;
  year: string | null;
}

export interface StairLayout {
  heights: number[];
  count: number;
  length: number;
  depth: number;
  top: number;
  camera: { pos: Vec3; right: Vec3; up: Vec3; forward: Vec3; tanX: number; tanY: number };
  floor: { x0: number; z0: number; x1: number; z1: number };
}

export type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a: Vec3): Vec3 => {
  const size = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / size, a[1] / size, a[2] / size];
};

const YAW = 0.4;
const PITCH = 0.36;
const HALF_FOV_X = 0.17;

// Encaja la escalera en el hueco disponible: siempre entera, con aire alrededor.
export const buildLayout = (values: number[], width: number, height: number): StairLayout => {
  const count = Math.max(1, Math.min(MAX_STEPS, values.length));
  const length = count;
  const aspect = width / Math.max(1, height);
  const depth = Math.max(1.1, length * 0.15);
  const max = Math.max(1, ...values.map((value) => Math.max(0, value)));
  const rise = length * Math.min(0.62, Math.max(0.2, 0.6 / aspect));
  const heights = values.slice(0, count).map((value) => Math.max(0.04, (Math.max(0, value) / max) * rise));
  const forward = normalize([Math.sin(YAW) * Math.cos(PITCH), -Math.sin(PITCH), -Math.cos(YAW) * Math.cos(PITCH)]);
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const tanX = Math.tan(HALF_FOV_X);
  const tanY = tanX / aspect;
  const floorDepth = Math.max(1.6, length * 0.13);
  const corners: Vec3[] = [];
  for (let index = 0; index <= count; index += 1) {
    const x = index - length / 2;
    const y = Math.max(heights[Math.min(count - 1, index)], heights[Math.max(0, index - 1)]);
    corners.push([x, 0, depth / 2 + floorDepth], [x, y, depth / 2], [x, y, -depth / 2]);
  }
  // Distancia y centro que dejan todas las esquinas dentro del encuadre.
  let target: Vec3 = [0, rise * 0.4, 0];
  let distance = length * 3;
  for (let pass = 0; pass < 24; pass += 1) {
    const pos: Vec3 = [target[0] - forward[0] * distance, target[1] - forward[1] * distance, target[2] - forward[2] * distance];
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    corners.forEach((corner) => {
      const v = sub(corner, pos);
      const z = dot(v, forward);
      const x = dot(v, right) / z / tanX;
      const y = dot(v, up) / z / tanY;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    });
    const shiftX = ((minX + maxX) / 2) * tanX * distance;
    // Apoyada abajo: el aire queda arriba, donde va la frase del saldo.
    const shiftY = (minY + 0.95) * tanY * distance;
    target = [
      target[0] + right[0] * shiftX + up[0] * shiftY,
      target[1] + right[1] * shiftX + up[1] * shiftY,
      target[2] + right[2] * shiftX + up[2] * shiftY
    ];
    distance *= Math.max((maxX - minX) / 2 / 0.95, (maxY - minY) / 1.86);
  }
  const pos: Vec3 = [target[0] - forward[0] * distance, target[1] - forward[1] * distance, target[2] - forward[2] * distance];
  return {
    heights,
    count,
    length,
    depth,
    top: Math.max(...heights),
    camera: { pos, right, up, forward, tanX, tanY },
    floor: { x0: -length / 2, z0: depth / 2, x1: length / 2, z1: depth / 2 + floorDepth }
  };
};

// Punto del espacio -> posicion en el dibujo, en tanto por uno (0,0 arriba a la izquierda).
export const project = (layout: StairLayout, point: Vec3) => {
  const { camera } = layout;
  const v = sub(point, camera.pos);
  const z = dot(v, camera.forward);
  return {
    x: 0.5 + (dot(v, camera.right) / z / camera.tanX) * 0.5,
    y: 0.5 - (dot(v, camera.up) / z / camera.tanY) * 0.5
  };
};

// Escalon que hay bajo el dedo o el raton (el mas cercano si se toca el suelo o el aire).
export const pickStep = (layout: StairLayout, x: number, y: number) => {
  const { camera, count, length, depth, heights } = layout;
  const dir = normalize([0, 1, 2].map((axis) => (
    camera.forward[axis] + camera.right[axis] * (x * 2 - 1) * camera.tanX + camera.up[axis] * (1 - y * 2) * camera.tanY
  )) as Vec3);
  let best = -1;
  let nearest = Infinity;
  for (let index = 0; index < count; index += 1) {
    const min: Vec3 = [index - length / 2, 0, -depth / 2];
    const maxCorner: Vec3 = [index + 1 - length / 2, heights[index], depth / 2];
    let enter = 0; let leave = Infinity;
    for (let axis = 0; axis < 3; axis += 1) {
      const a = (min[axis] - camera.pos[axis]) / dir[axis];
      const b = (maxCorner[axis] - camera.pos[axis]) / dir[axis];
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter <= leave && enter < nearest) { nearest = enter; best = index; }
  }
  if (best >= 0) return best;
  const t = (depth / 2 - camera.pos[2]) / dir[2];
  return Math.min(count - 1, Math.max(0, Math.floor(camera.pos[0] + dir[0] * t + length / 2)));
};

// El sol sigue la hora del dia: sube hasta el mediodia y vuelve a bajar, siempre rozando la piedra para que se vea su grano.
export const sunDirection = (hour: number): Vec3 => {
  const t = Math.min(1, Math.max(0, (hour - 8) / 12));
  const azimuth = 1.32 - t * 0.2;
  const elevation = 0.54 + Math.sin(t * Math.PI) * 0.1;
  return normalize([Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation)]);
};
