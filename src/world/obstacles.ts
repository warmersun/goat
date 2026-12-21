import * as THREE from 'three';
import type { ObstaclePenetrationResult, ObstacleQuery } from '../types';

type ObstacleKind = 'buttress' | 'boulder' | 'tree';

interface Point2D {
  x: number;
  z: number;
}

interface CircleObstacle {
  type: 'circle';
  id: string;
  kind: ObstacleKind;
  x: number;
  z: number;
  radius: number;
  boundRadius: number;
  minY: number;
  maxY: number;
}

interface PolySlice {
  minY: number;
  maxY: number;
  cx: number;
  cz: number;
  boundRadius: number;
  hull: Point2D[];
}

interface PolyObstacle {
  type: 'poly';
  id: string;
  kind: 'buttress' | 'boulder';
  cx: number;
  cz: number;
  boundRadius: number;
  minY: number;
  maxY: number;
  slices: PolySlice[];
}

type ObstacleEntry = CircleObstacle | PolyObstacle;

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
}

/**
 * Andrew's monotone chain convex hull in XZ.
 * Returns vertices in counter-clockwise order in (x, z) coordinates
 * (note: with X right and Z down in standard 2D, positive cross means
 * edge vector (dx, dz) has outward normal (dz, -dx) normalized).
 */
function computeConvexHullXZ(points: Point2D[]): Point2D[] {
  if (points.length <= 2) return points.slice();

  const sorted = points.slice().sort((a, b) => (a.x === b.x ? a.z - b.z : a.x - b.x));
  const unique: Point2D[] = [];
  for (const p of sorted) {
    const prev = unique[unique.length - 1];
    if (!prev || Math.abs(p.x - prev.x) > 1e-4 || Math.abs(p.z - prev.z) > 1e-4) {
      unique.push(p);
    }
  }
  if (unique.length <= 2) return unique;

  const lower: Point2D[] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function buildPolySlice(points: Point2D[], minY: number, maxY: number): PolySlice | null {
  const hull = computeConvexHullXZ(points);
  if (hull.length < 3) return null;

  let cx = 0;
  let cz = 0;
  for (const p of hull) {
    cx += p.x;
    cz += p.z;
  }
  cx /= hull.length;
  cz /= hull.length;

  let maxDistSq = 0;
  for (const p of hull) {
    const dSq = (p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz);
    if (dSq > maxDistSq) maxDistSq = dSq;
  }

  return {
    minY,
    maxY,
    cx,
    cz,
    boundRadius: Math.sqrt(maxDistSq),
    hull,
  };
}

interface PushResult {
  hit: boolean;
  depth: number;
  dx: number;
  dz: number;
}

/**
 * Exact 2D point-vs-convex-polygon test in XZ (hull ordered with cross2D > 0).
 * Returns push vector (dx, dz) to move a circle of `radius` outside the hull.
 */
function testPointVsHull(px: number, pz: number, radius: number, hull: Point2D[]): PushResult {
  const n = hull.length;
  let inside = true;
  let minInsideDist = Infinity;
  let insideNx = 0;
  let insideNz = 0;

  let minOutsideDistSq = Infinity;
  let closestX = px;
  let closestZ = pz;

  for (let i = 0; i < n; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % n];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const eLen = Math.hypot(ex, ez);
    if (eLen < 1e-6) continue;

    // For CCW hull where cross2D(a, b, interior) > 0, outward unit normal is (ez, -ex) / eLen
    const nx = ez / eLen;
    const nz = -ex / eLen;
    const signedDist = (px - a.x) * nx + (pz - a.z) * nz;

    if (signedDist > 0) {
      inside = false;
    } else {
      const dInside = -signedDist;
      if (dInside < minInsideDist) {
        minInsideDist = dInside;
        insideNx = nx;
        insideNz = nz;
      }
    }

    // Closest point on edge segment AB
    const t = Math.max(0, Math.min(1, ((px - a.x) * ex + (pz - a.z) * ez) / (eLen * eLen)));
    const qx = a.x + ex * t;
    const qz = a.z + ez * t;
    const dSq = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    if (dSq < minOutsideDistSq) {
      minOutsideDistSq = dSq;
      closestX = qx;
      closestZ = qz;
    }
  }

  if (inside) {
    const pushDist = minInsideDist + radius;
    return {
      hit: true,
      depth: pushDist,
      dx: insideNx * pushDist,
      dz: insideNz * pushDist,
    };
  }

  const outDist = Math.sqrt(minOutsideDistSq);
  if (outDist < radius) {
    const pushDist = radius - outDist;
    if (outDist > 1e-5) {
      const nx = (px - closestX) / outDist;
      const nz = (pz - closestZ) / outDist;
      return { hit: true, depth: pushDist, dx: nx * pushDist, dz: nz * pushDist };
    }
    return { hit: true, depth: pushDist, dx: insideNx * pushDist, dz: insideNz * pushDist };
  }

  return { hit: false, depth: 0, dx: 0, dz: 0 };
}

export class ObstacleSystem implements ObstacleQuery {
  private readonly obstacles: ObstacleEntry[] = [];
  private readonly tempVert = new THREE.Vector3();

  public addTreeTrunk(
    id: string,
    x: number,
    z: number,
    radius: number,
    minY: number,
    maxY: number,
  ): void {
    this.obstacles.push({
      type: 'circle',
      id,
      kind: 'tree',
      x,
      z,
      radius,
      boundRadius: radius,
      minY,
      maxY,
    });
  }

  public addFromMesh(id: string, kind: 'buttress' | 'boulder', mesh: THREE.Mesh): void {
    mesh.updateMatrixWorld(true);
    const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (!posAttr || posAttr.count === 0) return;

    const worldVerts: Array<{ x: number; y: number; z: number }> = [];
    let minY = Infinity;
    let maxY = -Infinity;
    let sumX = 0;
    let sumZ = 0;

    for (let i = 0; i < posAttr.count; i++) {
      this.tempVert.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
      worldVerts.push({ x: this.tempVert.x, y: this.tempVert.y, z: this.tempVert.z });
      if (this.tempVert.y < minY) minY = this.tempVert.y;
      if (this.tempVert.y > maxY) maxY = this.tempVert.y;
      sumX += this.tempVert.x;
      sumZ += this.tempVert.z;
    }

    const slices: PolySlice[] = [];
    if (kind === 'boulder') {
      const fullSlice = buildPolySlice(worldVerts, minY, maxY);
      if (fullSlice) slices.push(fullSlice);
    } else {
      // Split tall tilted granite monoliths into 4 overlapping vertical bands
      const bandCount = 4;
      const totalH = Math.max(0.1, maxY - minY);
      const bandH = totalH / bandCount;
      const pad = 1.8;

      for (let b = 0; b < bandCount; b++) {
        const bMin = minY + b * bandH;
        const bMax = bMin + bandH;
        const bandPts: Point2D[] = [];
        for (const v of worldVerts) {
          if (v.y >= bMin - pad && v.y <= bMax + pad) {
            bandPts.push({ x: v.x, z: v.z });
          }
        }
        const slice = buildPolySlice(bandPts, bMin, bMax);
        if (slice) {
          slices.push(slice);
        }
      }
      if (slices.length === 0) {
        const fallback = buildPolySlice(worldVerts, minY, maxY);
        if (fallback) slices.push(fallback);
      }
    }

    if (slices.length === 0) return;

    const avgCx = sumX / worldVerts.length;
    const avgCz = sumZ / worldVerts.length;
    let boundRadius = 0;
    for (const v of worldVerts) {
      const d = Math.hypot(v.x - avgCx, v.z - avgCz);
      if (d > boundRadius) boundRadius = d;
    }

    this.obstacles.push({
      type: 'poly',
      id,
      kind,
      cx: avgCx,
      cz: avgCz,
      boundRadius,
      minY,
      maxY,
      slices,
    });
  }

  private pickSlice(obs: PolyObstacle, sampleY: number): PolySlice {
    let best = obs.slices[0];
    let bestDist = Infinity;
    for (const s of obs.slices) {
      if (sampleY >= s.minY && sampleY <= s.maxY) {
        return s;
      }
      const dist = sampleY < s.minY ? s.minY - sampleY : sampleY - s.maxY;
      if (dist < bestDist) {
        bestDist = dist;
        best = s;
      }
    }
    return best;
  }

  private testObstacle(
    obs: ObstacleEntry,
    px: number,
    py: number,
    pz: number,
    entityRadius: number,
    entityHeight: number,
  ): PushResult | null {
    // Vertical overlap check (skip standing clearly on top of rock/boulder)
    if (py + entityHeight < obs.minY || py + 0.08 > obs.maxY || py >= obs.maxY - 0.18) {
      return null;
    }

    const cx = obs.type === 'circle' ? obs.x : obs.cx;
    const cz = obs.type === 'circle' ? obs.z : obs.cz;
    const maxR = obs.boundRadius + entityRadius;
    const bx = px - cx;
    const bz = pz - cz;
    if (bx * bx + bz * bz > maxR * maxR) {
      return null;
    }

    if (obs.type === 'circle') {
      const dist = Math.hypot(bx, bz);
      if (dist >= obs.radius + entityRadius) {
        return null;
      }
      const pushDist = obs.radius + entityRadius - dist;
      if (dist > 1e-5) {
        return {
          hit: true,
          depth: pushDist,
          dx: (bx / dist) * pushDist,
          dz: (bz / dist) * pushDist,
        };
      }
      return { hit: true, depth: pushDist, dx: pushDist, dz: 0 };
    }

    const slice = this.pickSlice(obs, py + entityHeight * 0.4);
    const sx = px - slice.cx;
    const sz = pz - slice.cz;
    const sMaxR = slice.boundRadius + entityRadius;
    if (sx * sx + sz * sz > sMaxR * sMaxR) {
      return null;
    }

    const res = testPointVsHull(px, pz, entityRadius, slice.hull);
    return res.hit ? res : null;
  }

  public resolveHorizontal(
    pos: THREE.Vector3,
    entityRadius: number,
    entityHeight: number,
    outPushNormal?: THREE.Vector3,
  ): boolean {
    let pushed = false;
    let totalNx = 0;
    let totalNz = 0;

    for (let iter = 0; iter < 2; iter++) {
      let iterHit = false;
      for (let i = 0; i < this.obstacles.length; i++) {
        const res = this.testObstacle(
          this.obstacles[i],
          pos.x,
          pos.y,
          pos.z,
          entityRadius,
          entityHeight,
        );
        if (!res) continue;

        pos.x += res.dx;
        pos.z += res.dz;
        totalNx += res.dx;
        totalNz += res.dz;
        pushed = true;
        iterHit = true;
      }
      if (!iterHit) break;
    }

    if (pushed && outPushNormal) {
      const len = Math.hypot(totalNx, totalNz);
      if (len > 1e-6) {
        outPushNormal.set(totalNx / len, 0, totalNz / len);
      } else {
        outPushNormal.set(0, 0, 0);
      }
    }

    return pushed;
  }

  public isInsideAny(x: number, y: number, z: number, margin: number): boolean {
    for (let i = 0; i < this.obstacles.length; i++) {
      const res = this.testObstacle(this.obstacles[i], x, y, z, margin, 1.2);
      if (res && res.hit) return true;
    }
    return false;
  }

  public checkEntityPenetration(
    pos: THREE.Vector3,
    entityRadius: number,
    entityHeight: number,
  ): ObstaclePenetrationResult {
    let maxDepth = 0;
    let obstacleId: string | null = null;

    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      const res = this.testObstacle(obs, pos.x, pos.y, pos.z, entityRadius, entityHeight);
      if (res && res.depth > maxDepth) {
        maxDepth = res.depth;
        obstacleId = obs.id;
      }
    }

    return {
      penetrated: maxDepth > 0.005,
      maxDepth: maxDepth > 0.005 ? maxDepth : 0,
      obstacleId: maxDepth > 0.005 ? obstacleId : null,
    };
  }

  public getNearestObstacle(
    x: number,
    z: number,
    kind?: ObstacleKind,
  ): { id: string; kind: ObstacleKind; x: number; z: number; radius: number; maxY: number } | null {
    let best: ObstacleEntry | null = null;
    let bestDistSq = Infinity;

    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (kind && obs.kind !== kind) continue;
      const cx = obs.type === 'circle' ? obs.x : obs.cx;
      const cz = obs.type === 'circle' ? obs.z : obs.cz;
      const dSq = (x - cx) * (x - cx) + (z - cz) * (z - cz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = obs;
      }
    }

    if (!best) return null;
    const cx = best.type === 'circle' ? best.x : best.cx;
    const cz = best.type === 'circle' ? best.z : best.cz;
    return {
      id: best.id,
      kind: best.kind,
      x: cx,
      z: cz,
      radius: best.boundRadius,
      maxY: best.maxY,
    };
  }

  public getCount(): number {
    return this.obstacles.length;
  }
}
