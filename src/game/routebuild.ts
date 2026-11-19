import * as THREE from 'three'
import { LAYOUT } from './tuning'
import type { RouteDef } from './routes'
import { Track, polylineHints, trackFromPoints } from './track'

export interface StationRuntime {
  name: string
  distance: number
  spots: THREE.Vector3[]
}

export interface BuiltRoute {
  def: RouteDef
  track: Track
  stations: StationRuntime[]
}

export function buildRoute(def: RouteDef): BuiltRoute {
  const track = trackFromPoints(def.points)
  const hints = polylineHints(def.points)
  const stations: StationRuntime[] = []
  def.points.forEach((point, index) => {
    if (!point.station) return
    const here = new THREE.Vector3(point.x, 0, point.z)
    const distance = track.distanceNear(here, hints[index])
    const frame = track.sampleAt(distance)
    const spots: THREE.Vector3[] = []
    for (let i = 0; i < 10; i++) {
      const spot = frame.position
        .clone()
        .addScaledVector(frame.right, LAYOUT.platformOffset)
        .addScaledVector(frame.tangent, (i - 4.5) * 1.15)
      spot.y = LAYOUT.platformHeight
      spots.push(spot)
    }
    stations.push({ name: point.station, distance, spots })
  })
  for (let i = 1; i < stations.length; i++) {
    const gap = stations[i].distance - stations[i - 1].distance
    if (!(gap > 80)) console.warn(`站距过近：${stations[i].name} ${gap.toFixed(0)} 米`)
  }
  return { def, track, stations }
}
