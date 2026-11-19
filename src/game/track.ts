import * as THREE from 'three'
import type { RoutePoint } from './routes'

export interface Frame {
  distance: number
  position: THREE.Vector3
  tangent: THREE.Vector3
  right: THREE.Vector3
  quat: THREE.Quaternion
  /** Signed curvature in 1/m. Positive means turning toward the right rail. */
  curvature: number
}

const UP = new THREE.Vector3(0, 1, 0)
const SMOOTH_WINDOW = 8

function headingOf(tangent: THREE.Vector3) {
  return Math.atan2(tangent.x, tangent.z)
}

function wrapAngle(delta: number) {
  let d = delta
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

export class Track {
  readonly totalLength: number
  readonly closed: boolean
  private readonly samples: Frame[]

  constructor(points: THREE.Vector3[], closed = false) {
    this.closed = closed
    const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal', 0.5)
    const slices = closed ? 700 : 1100
    const raw: THREE.Vector3[] = []
    for (let i = 0; i <= slices; i++) raw.push(curve.getPoint(i / slices))

    const samples: Frame[] = []
    let distance = 0
    for (let i = 0; i <= slices; i++) {
      if (i > 0) distance += raw[i].distanceTo(raw[i - 1])
      const tangent = new THREE.Vector3()
      if (i < slices) tangent.subVectors(raw[i + 1], raw[i])
      else tangent.subVectors(raw[i], raw[i - 1])
      tangent.y = 0
      if (tangent.lengthSq() < 1e-8) tangent.set(0, 0, 1)
      tangent.normalize()
      const right = new THREE.Vector3().crossVectors(UP, tangent).normalize()
      const quat = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(right, UP, tangent),
      )
      samples.push({
        distance,
        position: raw[i],
        tangent,
        right,
        quat,
        curvature: 0,
      })
    }
    this.samples = samples
    this.totalLength = distance
    this.bakeCurvature()
  }

  private bakeCurvature() {
    const count = this.samples.length
    const raw = new Float64Array(count)
    for (let i = 0; i < count; i++) {
      const j = i < count - 1 ? i + 1 : i - 1
      const ds = Math.abs(this.samples[j].distance - this.samples[i].distance) || 1
      const delta = wrapAngle(headingOf(this.samples[j].tangent) - headingOf(this.samples[i].tangent))
      raw[i] = ((i < count - 1 ? 1 : -1) * delta) / ds
    }
    if (this.closed && count > 2) {
      const first = this.samples[0]
      const last = this.samples[count - 1]
      const ds = Math.max(1e-6, this.totalLength - last.distance + first.distance) 
      // For a closed loop the last and first samples share a point; use neighbors.
      const before = this.samples[count - 2]
      const after = this.samples[1]
      const loopDs = Math.abs(this.samples[count - 1].distance - before.distance) || ds
      raw[count - 1] = wrapAngle(headingOf(first.tangent) - headingOf(before.tangent)) / loopDs
      raw[0] = wrapAngle(headingOf(after.tangent) - headingOf(first.tangent)) / (after.distance || 1)
    }
    for (let i = 0; i < count; i++) {
      const here = this.samples[i].distance
      let sum = 0
      let n = 0
      const visit = (index: number) => {
        const sample = this.samples[index]
        let gap = Math.abs(sample.distance - here)
        if (this.closed && gap > this.totalLength / 2) gap = this.totalLength - gap
        if (gap <= SMOOTH_WINDOW) {
          sum += raw[index]
          n += 1
        }
        return gap <= SMOOTH_WINDOW
      }
      visit(i)
      for (let j = i + 1; j < count; j++) {
        if (!visit(j)) break
      }
      for (let j = i - 1; j >= 0; j--) {
        if (!visit(j)) break
      }
      if (this.closed) {
        if (here + SMOOTH_WINDOW > this.totalLength) {
          for (let j = 0; j < i; j++) visit(j)
        }
        if (here - SMOOTH_WINDOW < 0) {
          for (let j = count - 1; j > i; j--) visit(j)
        }
      }
      this.samples[i].curvature = n ? sum / n : 0
    }
  }

  sampleAt(distance: number): Frame {
    const { lo, hi, t, d } = this.spanAt(distance)
    const a = this.samples[lo]
    const b = this.samples[hi]
    const tangent = a.tangent.clone().lerp(b.tangent, t).normalize()
    const right = new THREE.Vector3().crossVectors(UP, tangent).normalize()
    return {
      distance: d,
      position: a.position.clone().lerp(b.position, t),
      tangent,
      right,
      quat: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, UP, tangent)),
      curvature: a.curvature + (b.curvature - a.curvature) * t,
    }
  }

  /**
   * Peak signed curvature between two arc lengths.
   * `from` / `to` are clamped (or wrapped if the track is closed).
   */
  peakCurvature(from: number, to: number): { abs: number; signed: number } {
    const length = this.totalLength || 1
    let a = from
    let b = to
    if (this.closed) {
      a = ((a % length) + length) % length
      b = ((b % length) + length) % length
    } else {
      a = THREE.MathUtils.clamp(a, 0, length)
      b = THREE.MathUtils.clamp(b, 0, length)
    }
    if (!this.closed && b < a) {
      const swap = a
      a = b
      b = swap
    }
    let signed = 0
    let abs = 0
    const consider = (kappa: number) => {
      const mag = Math.abs(kappa)
      if (mag >= abs) {
        abs = mag
        signed = kappa
      }
    }
    if (this.closed && b < a) {
      this.scanCurvature(a, length, consider)
      this.scanCurvature(0, b, consider)
    } else {
      this.scanCurvature(a, b, consider)
    }
    return { abs, signed }
  }

  /** Arc-length nearest to a control point, searched around the polyline hint. */
  distanceNear(point: THREE.Vector3, hint: number): number {
    let best = hint
    let bestD = Infinity
    const window = 80
    for (const sample of this.samples) {
      if (Math.abs(sample.distance - hint) > window) continue
      const d2 = sample.position.distanceToSquared(point)
      if (d2 < bestD) {
        bestD = d2
        best = sample.distance
      }
    }
    if (bestD === Infinity) {
      for (const sample of this.samples) {
        const d2 = sample.position.distanceToSquared(point)
        if (d2 < bestD) {
          bestD = d2
          best = sample.distance
        }
      }
    }
    return best
  }

  private scanCurvature(from: number, to: number, consider: (kappa: number) => void) {
    const start = this.indexAt(from)
    for (let i = start; i < this.samples.length; i++) {
      const sample = this.samples[i]
      if (sample.distance < from - 1e-6) continue
      if (sample.distance > to + 1e-6) break
      consider(sample.curvature)
    }
    // Include interpolated ends so a short window still sees local curvature.
    consider(this.sampleAt(from).curvature)
    consider(this.sampleAt(to).curvature)
  }

  private spanAt(distance: number) {
    const length = this.totalLength || 1
    let d = distance
    if (this.closed) {
      d = ((d % length) + length) % length
    } else {
      d = THREE.MathUtils.clamp(d, 0, length)
    }
    let lo = 0
    let hi = this.samples.length - 1
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (this.samples[mid].distance < d) lo = mid
      else hi = mid
    }
    const a = this.samples[lo]
    const b = this.samples[hi]
    const span = b.distance - a.distance || 1
    const t = THREE.MathUtils.clamp((d - a.distance) / span, 0, 1)
    return { lo, hi, t, d }
  }

  private indexAt(distance: number) {
    const { lo } = this.spanAt(distance)
    return lo
  }
}

export function trackFromPoints(points: RoutePoint[], closed = false): Track {
  return new Track(
    points.map((p) => new THREE.Vector3(p.x, 0, p.z)),
    closed,
  )
}

export function polylineHints(points: RoutePoint[]): number[] {
  const hints = [0]
  for (let i = 1; i < points.length; i++) {
    hints.push(hints[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z))
  }
  return hints
}
