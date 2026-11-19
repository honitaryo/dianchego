/** Kid-friendly driving numbers. Distances are meters, speeds are m/s. */
export const MAX_SPEED_KMH = 60

export const TUNING = {
  maxSpeed: MAX_SPEED_KMH / 3.6,
  accel: 3.8,
  brake: 8.2,
  reverseAccel: 5.5,
  reverseMax: 4.2,
  coast: 0.32,
  zone: 17,
  stopSpeed: 0.3,
  threeStar: 4.6,
  twoStar: 9.5,
  nudgeOuter: 8,
  creep: 0.42,
  /** Meters of track to scan ahead when warning about a curve. */
  curveLookAhead: 52,
  /** Seconds the train may stay above the derail speed on a tight curve. */
  curveGrace: 1.35,
  /** Lateral accel (m/s²) used for the slow-down warning. */
  curveWarnAccel: 4,
  /** Higher lateral accel (m/s²) required before a cartoon derail. */
  curveDerailAccel: 5.3,
  /** How much slower than the warn speed (m/s) cancels the warning. */
  curveClearMargin: 1.2,
  /** Only count “near the curve” once within this many meters. */
  curveNear: 18,
}

export const LAYOUT = {
  platformOffset: 3.85,
  platformWidth: 3.7,
  platformLength: 22,
  platformHeight: 0.68,
  trainY: 0.28,
}

/** Safe speed in m/s for a given curvature (1/m) and lateral accel cap. */
export function curveSafeSpeed(kappa: number, accel: number) {
  const k = Math.abs(kappa)
  if (k < 1e-5) return Number.POSITIVE_INFINITY
  return Math.sqrt(accel / k)
}
