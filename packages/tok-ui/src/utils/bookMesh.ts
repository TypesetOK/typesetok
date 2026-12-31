/** Geometry of a closed hardcover book, in millimetres, centred on the origin with its front facing +z. */
export type BookMaterial = 'front' | 'back' | 'spine' | 'board' | 'paper' | 'shadow';

export interface BookQuad {
  material: BookMaterial;
  normal: [number, number, number];
  /** Top left, top right, bottom left, bottom right, as seen from outside. */
  corners: [number, number, number][];
  uv: [number, number][];
}

type Face = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

const UV: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];
/** Paper lines are drawn along u; on the top and bottom edges the sheets are stacked along v instead. */
const UV_TURNED: [number, number][] = [[0, 0], [0, 1], [1, 0], [1, 1]];

function box(
  [x0, x1]: [number, number], [y0, y1]: [number, number], [z0, z1]: [number, number], faces: Partial<Record<Face, BookMaterial>>
): BookQuad[] {
  const all: Record<Face, Pick<BookQuad, 'normal' | 'corners'>> = {
    pz: { normal: [0, 0, 1], corners: [[x0, y1, z1], [x1, y1, z1], [x0, y0, z1], [x1, y0, z1]] },
    nz: { normal: [0, 0, -1], corners: [[x1, y1, z0], [x0, y1, z0], [x1, y0, z0], [x0, y0, z0]] },
    px: { normal: [1, 0, 0], corners: [[x1, y1, z1], [x1, y1, z0], [x1, y0, z1], [x1, y0, z0]] },
    nx: { normal: [-1, 0, 0], corners: [[x0, y1, z0], [x0, y1, z1], [x0, y0, z0], [x0, y0, z1]] },
    py: { normal: [0, 1, 0], corners: [[x0, y1, z0], [x1, y1, z0], [x0, y1, z1], [x1, y1, z1]] },
    ny: { normal: [0, -1, 0], corners: [[x0, y0, z1], [x1, y0, z1], [x0, y0, z0], [x1, y0, z0]] }
  };
  return (Object.keys(faces) as Face[]).map((face) => ({
    material: faces[face]!,
    ...all[face],
    uv: faces[face] === 'paper' && (face === 'py' || face === 'ny') ? UV_TURNED : UV
  }));
}

/** A Hebrew book: seen from the front, the spine is on the right (+x). */
export function buildBookMesh(widthMm: number, heightMm: number, thicknessMm: number): BookQuad[] {
  const w = widthMm / 2;
  const h = heightMm / 2;
  const d = Math.max(1, thicknessMm) / 2;
  const board = Math.min(2.5, d * 0.3);
  const inset = Math.min(3, widthMm * 0.02);
  const reach = Math.max(widthMm, thicknessMm) * 0.75;
  const floor = -h - 0.5;
  return [
    {
      material: 'shadow',
      normal: [0, 1, 0],
      corners: [[-w - reach / 3, floor, -d - reach / 3], [w + reach / 3, floor, -d - reach / 3], [-w - reach / 3, floor, d + reach / 3], [w + reach / 3, floor, d + reach / 3]],
      uv: UV
    },
    ...box([-w + inset, w - board], [-h + inset, h - inset], [-d + board, d - board], { nx: 'paper', py: 'paper', ny: 'paper' }),
    ...box([-w, w], [-h, h], [d - board, d], { pz: 'front', nz: 'board', nx: 'board', py: 'board', ny: 'board' }),
    ...box([-w, w], [-h, h], [-d, -d + board], { nz: 'back', pz: 'board', nx: 'board', py: 'board', ny: 'board' }),
    ...box([w - board, w], [-h, h], [-d, d], { px: 'spine', nx: 'board', py: 'board', ny: 'board' })
  ];
}

/** Column-major model-view-projection for a camera that always keeps the whole book in view. */
export function bookMatrix(yaw: number, pitch: number, radius: number, aspect: number): Float32Array {
  const halfFov = (14 * Math.PI) / 180;
  const f = 1 / Math.tan(halfFov);
  const fx = aspect >= 1 ? f / aspect : f;
  const fy = aspect >= 1 ? f : f * aspect;
  const dist = (radius / Math.sin(halfFov)) * 1.03;
  const near = dist - radius * 1.6;
  const far = dist + radius * 1.6;
  const a = (far + near) / (near - far);
  const b = (2 * far * near) / (near - far);
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  // Rows of the rotation: turn around y, then tilt around x.
  const r = [[cy, 0, sy], [sp * sy, cp, -sp * cy], [-cp * sy, sp, cp * cy]];
  const out = new Float32Array(16);
  for (let c = 0; c < 3; c++) {
    out[c * 4] = fx * r[0][c];
    out[c * 4 + 1] = fy * r[1][c];
    out[c * 4 + 2] = a * r[2][c];
    out[c * 4 + 3] = -r[2][c];
  }
  out[14] = -a * dist + b;
  out[15] = dist;
  return out;
}
