// ============================================================
// mesh-utils.js — triangle-soup helpers for the web viewer.
//
// OpenSCAD's WASM exports binary STL; everything else (OBJ text,
// GLB via three.js, the enhanced-preview stitch) is derived from
// that triangle soup in the client.
//
// No dependencies. Shared by the render pipeline (app.js) and
// the exports.
// ============================================================

/** Parse a binary STL into a flat Float32Array of triangle positions (9 floats / tri). */
export function parseBinarySTL(bytes) {
  if (!bytes || bytes.length < 84) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(80, true);
  if (84 + n * 50 !== bytes.length) return null; // strict: not a binary STL
  const pos = new Float32Array(n * 9);
  let o = 84;
  for (let i = 0; i < n; i++) {
    o += 12; // skip stored facet normal
    for (let k = 0; k < 9; k++) { pos[i * 9 + k] = dv.getFloat32(o, true); o += 4; }
    o += 2; // attribute byte count
  }
  return pos;
}

/** Serialize a flat triangle position array into a binary STL (computes facet normals). */
export function writeBinarySTL(pos) {
  const nTri = (pos.length / 9) | 0;
  const buf = new ArrayBuffer(84 + nTri * 50);
  const dv = new DataView(buf);
  const header = 'Ultimate Toroidal Propeller Generator - web viewer (OpenSCAD WebAssembly)';
  for (let i = 0; i < Math.min(79, header.length); i++) dv.setUint8(i, header.charCodeAt(i));
  dv.setUint32(80, nTri, true);
  let o = 84;
  for (let i = 0; i < nTri; i++) {
    const b = i * 9;
    const ax = pos[b], ay = pos[b + 1], az = pos[b + 2];
    const bx = pos[b + 3], by = pos[b + 4], bz = pos[b + 5];
    const cx = pos[b + 6], cy = pos[b + 7], cz = pos[b + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true); o += 12;
    dv.setFloat32(o, ax, true); dv.setFloat32(o + 4, ay, true); dv.setFloat32(o + 8, az, true); o += 12;
    dv.setFloat32(o, bx, true); dv.setFloat32(o + 4, by, true); dv.setFloat32(o + 8, bz, true); o += 12;
    dv.setFloat32(o, cx, true); dv.setFloat32(o + 4, cy, true); dv.setFloat32(o + 8, cz, true); o += 12;
    dv.setUint16(o, 0, true); o += 2;
  }
  return new Uint8Array(buf);
}

/** Serialize triangle positions to an OBJ string (v + vn + f). */
export function writeOBJ(pos, precision = 5) {
  const nTri = (pos.length / 9) | 0;
  const f = (x) => x.toFixed(precision);
  const vertexLines = new Array(nTri * 3);
  const normalLines = new Array(nTri);
  const faceLines = new Array(nTri);
  for (let i = 0; i < nTri; i++) {
    const b = i * 9;
    for (let k = 0; k < 3; k++) {
      vertexLines[i * 3 + k] = `v ${f(pos[b + k * 3])} ${f(pos[b + k * 3 + 1])} ${f(pos[b + k * 3 + 2])}`;
    }
    const ux = pos[b + 3] - pos[b], uy = pos[b + 4] - pos[b + 1], uz = pos[b + 5] - pos[b + 2];
    const vx = pos[b + 6] - pos[b], vy = pos[b + 7] - pos[b + 1], vz = pos[b + 8] - pos[b + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    normalLines[i] = `vn ${f(nx)} ${f(ny)} ${f(nz)}`;
    const a = i * 3 + 1, c = i * 3 + 2, d = i * 3 + 3;
    faceLines[i] = `f ${a}//${i + 1} ${c}//${i + 1} ${d}//${i + 1}`;
  }
  const head = '# Ultimate Toroidal Propeller Generator - web viewer (OpenSCAD WebAssembly)';
  const lines = [head];
  for (let i = 0; i < nTri * 3; i++) lines.push(vertexLines[i]);
  for (let i = 0; i < nTri; i++) lines.push(normalLines[i]);
  for (let i = 0; i < nTri; i++) lines.push(faceLines[i]);
  return lines.join('\n') + '\n';
}

function vkey(p, i) {
  return Math.round(p[i] * 1e5) + ',' + Math.round(p[i + 1] * 1e5) + ',' + Math.round(p[i + 2] * 1e5);
}

/**
 * Detect boundary loops (ordered vertex-index cycles) of a triangle soup.
 * Returns { loops: number[][], verts: [x,y,z][] }.
 */
export function detectBoundaryLoops(pos) {
  const nTri = (pos.length / 9) | 0;
  const key2idx = new Map();
  const verts = [];
  const triVertIdx = new Int32Array(nTri * 3);
  for (let i = 0; i < nTri * 3; i++) {
    const k = vkey(pos, i * 3);
    let idx = key2idx.get(k);
    if (idx === undefined) {
      idx = verts.length;
      verts.push([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
      key2idx.set(k, idx);
    }
    triVertIdx[i] = idx;
  }
  const edgeCount = new Map();
  for (let t = 0; t < nTri; t++) {
    const a = triVertIdx[t * 3], b = triVertIdx[t * 3 + 1], c = triVertIdx[t * 3 + 2];
    const es = [[a, b], [b, c], [c, a]];
    for (const [u, v] of es) {
      const k = u + ',' + v;
      edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
    }
  }
  const next = new Map();
  for (const k of edgeCount.keys()) {
    const comma = k.indexOf(',');
    const u = +k.slice(0, comma), v = +k.slice(comma + 1);
    if (!edgeCount.has(v + ',' + u) && !next.has(u)) next.set(u, [u, v]);
  }
  const loops = [];
  const visited = new Set();
  for (const startEdge of next.values()) {
    if (visited.has(startEdge[0])) continue;
    const loop = [];
    let cur = startEdge;
    while (cur && !visited.has(cur[0])) {
      visited.add(cur[0]);
      loop.push(cur[0]);
      cur = next.get(cur[1]);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return { loops, verts };
}

function loopNormal(loop, verts) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = verts[loop[i]], b = verts[loop[(i + 1) % loop.length]];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function loopCentroid(loop, verts) {
  let x = 0, y = 0, z = 0;
  for (const i of loop) { x += verts[i][0]; y += verts[i][1]; z += verts[i][2]; }
  const n = loop.length || 1;
  return [x / n, y / n, z / n];
}

/**
 * Cap every boundary loop of a triangle soup with a planar centroid fan,
 * orienting each cap away from the tube body. Useful for OpenSCAD lofts
 * exported as open surfaces (see the enhanced preview in app.js).
 * Returns a new Float32Array (original triangles + cap triangles).
 */
export function capBoundaryLoops(pos) {
  const { loops, verts } = detectBoundaryLoops(pos);
  if (loops.length === 0) return pos;
  const centroids = loops.map(l => loopCentroid(l, verts));
  const out = Array.from(pos);
  const push = (a, b, c) => out.push(
    verts[a][0], verts[a][1], verts[a][2],
    verts[b][0], verts[b][1], verts[b][2],
    verts[c][0], verts[c][1], verts[c][2]
  );
  for (let li = 0; li < loops.length; li++) {
    const loop = loops[li];
    let axis = [0, 0, 1];
    if (loops.length > 1) {
      const other = centroids[(li + 1) % loops.length];
      axis = [other[0] - centroids[li][0], other[1] - centroids[li][1], other[2] - centroids[li][2]];
      const al = Math.hypot(axis[0], axis[1], axis[2]) || 1;
      axis = [axis[0] / al, axis[1] / al, axis[2] / al];
    }
    const n = loopNormal(loop, verts);
    const flip = (n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2]) > 0;
    const cIdx = verts.length;
    verts.push(centroids[li]);
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      if (flip) push(cIdx, b, a); else push(cIdx, a, b);
    }
  }
  return new Float32Array(out);
}

/** Concatenate triangle soups into one Float32Array. */
export function mergePositions(list) {
  let total = 0;
  for (const p of list) total += p.length;
  const out = new Float32Array(total);
  let o = 0;
  for (const p of list) { out.set(p, o); o += p.length; }
  return out;
}

/** Mirror a triangle soup across the X axis (propeller "CW" handedness). */
export function mirrorX(pos) {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    out[i] = -pos[i];
    out[i + 1] = pos[i + 1];
    out[i + 2] = pos[i + 2];
  }
  return out;
}

/** Rotate copies of a blade around Z (client-side blade placement). */
export function placeBlades(pos, blades, cw) {
  if (!Number.isFinite(blades) || blades < 1) blades = 1;
  const src = cw ? mirrorX(pos) : pos;
  const n = Math.round(blades);
  if (n === 1 && !cw) return src;
  const per = src.length;
  const out = new Float32Array(per * n);
  for (let b = 0; b < n; b++) {
    const ang = (360 * b / n) * Math.PI / 180;
    const c = Math.cos(ang), s = Math.sin(ang);
    for (let i = 0; i < per; i += 3) {
      const x = src[i], y = src[i + 1], z = src[i + 2];
      const o = b * per + i;
      out[o] = x * c - y * s;
      out[o + 1] = x * s + y * c;
      out[o + 2] = z;
    }
  }
  return out;
}

/** Bounding box: [minX, minY, minZ, maxX, maxY, maxZ]. */
export function bbox(pos) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (pos[i + k] < b[k]) b[k] = pos[i + k];
      if (pos[i + k] > b[k + 3]) b[k + 3] = pos[i + k];
    }
  }
  return b;
}
