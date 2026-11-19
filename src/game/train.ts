import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createPassenger } from './passengers'

export interface TrainVisual {
  group: THREE.Group
  setDoors(open: number): void
  setRiderCount(count: number): void
  setInertia(lean: number): void
  spinWheels(distance: number): void
  doorWorld(target: THREE.Vector3): THREE.Vector3
  beginCabinExchange(alight: number, board: number): void
  takeExiting(): THREE.Object3D | null
  receiveBoarder(mesh: THREE.Object3D): boolean
  updateCabin(dt: number, time: number, doorOpen: number): void
  setCabView(inside: boolean): void
  renderMirror(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void
  get ridersSettled(): boolean
}

interface DoorPair {
  a: THREE.Mesh
  b: THREE.Mesh
  baseA: number
  baseB: number
}

interface SeatSlot {
  x: number
  z: number
  y: number
  facing: number
  seated: boolean
}

interface WalkLeg {
  kind: 'walk' | 'stand' | 'sit' | 'hold'
  to: THREE.Vector3
  dur: number
}

interface CabinRider {
  slot: SeatSlot
  carrier: THREE.Group
  mesh: THREE.Object3D | null
  occupied: boolean
  leaving: boolean
  state: 'idle' | 'move' | 'exit'
  legs: WalkLeg[]
  legIndex: number
  legT: number
  from: THREE.Vector3
  delay: number
  elapsed: number
  baseZ: number
  stagger: number
}

function lerpAngle(a: number, b: number, t: number) {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t
}

function smooth(t: number) {
  return t * t * (3 - 2 * t)
}

const AXLE = new THREE.Vector3(1, 0, 0)
const LEFT_WINDOWS = [-3.2, -2.1, -0.8, 0.8, 2.1, 3.2]
const RIGHT_WINDOWS = [-3.2, -2.1, 2.1, 3.2]
const WIN_W = 0.86
const WIN_H = 0.78
const WIN_Y = 2.06

function painted(geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rotY = 0, rotX = 0, rotZ = 0) {
  const next = geo
  if (rotX) next.applyMatrix4(new THREE.Matrix4().makeRotationX(rotX))
  if (rotZ) next.applyMatrix4(new THREE.Matrix4().makeRotationZ(rotZ))
  if (rotY) next.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY))
  next.translate(x, y, z)
  const c = new THREE.Color(color)
  const count = next.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  next.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return next
}

function shifted(geo: THREE.BufferGeometry, x: number, y: number, z: number) {
  return geo.translate(x, y, z)
}

export function createTrain(bodyColor: string, accent: string, roofColor: string): TrainVisual {
  const group = new THREE.Group()
  const parts: THREE.BufferGeometry[] = []
  const push = (geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rotY = 0, rotX = 0, rotZ = 0) => {
    parts.push(painted(geo, color, x, y, z, rotY, rotX, rotZ))
  }

  const body = new THREE.Color(bodyColor).getHex()
  const accentHex = new THREE.Color(accent).getHex()
  const roof = new THREE.Color(roofColor).getHex()
  const glassTint = 0xc8ecff
  const ink = 0x243047
  const cream = 0xfff1de
  const floor = 0xe0c49a
  const seat = 0xff8aa5
  const seatB = 0x6ec8ff

  // Floor, ceiling, and lower body — hollow cabin with window openings.
  push(new THREE.BoxGeometry(2.42, 0.16, 8.4), floor, 0, 0.83, 0)
  push(new THREE.BoxGeometry(0.72, 0.03, 7.5), 0xcba87a, 0, 0.92, -0.1)
  push(new THREE.BoxGeometry(2.58, 0.3, 8.58), accentHex, 0, 1.12, 0)
  push(new THREE.BoxGeometry(2.2, 0.34, 7.1), roof, 0, 2.82, -0.1)
  push(new THREE.BoxGeometry(2.2, 0.07, 8.15), 0xfff8ef, 0, 2.6, -0.05)
  push(new THREE.BoxGeometry(2.5, 0.24, 8.5), body, 0, 2.58, 0)
  push(new THREE.BoxGeometry(2.62, 0.34, 8.62), ink, 0, 0.58, 0)
  // Roof deck, gutters, and a few service boxes.
  push(new THREE.BoxGeometry(2.32, 0.08, 8.2), roof, 0, 2.98, -0.04)
  push(new THREE.BoxGeometry(0.12, 0.1, 8.25), accentHex, -1.14, 2.96, 0)
  push(new THREE.BoxGeometry(0.12, 0.1, 8.25), accentHex, 1.14, 2.96, 0)
  push(new THREE.BoxGeometry(0.95, 0.22, 1.45), 0xe8e4dc, -0.28, 3.14, -2.15)
  push(new THREE.BoxGeometry(0.55, 0.05, 0.55), ink, -0.28, 3.27, -2.15)
  push(new THREE.BoxGeometry(0.72, 0.16, 1.05), 0xddd8d0, 0.42, 3.1, 1.85)
  push(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 8), ink, 0.62, 3.22, 1.55)

  // Lower side walls (right side leaves a door opening).
  push(new THREE.BoxGeometry(0.1, 0.9, 8.5), body, -1.22, 1.25, 0)
  push(new THREE.BoxGeometry(0.06, 0.82, 8.2), cream, -1.14, 1.22, 0)
  push(new THREE.BoxGeometry(0.1, 0.9, 2.98), body, 1.22, 1.25, -2.75)
  push(new THREE.BoxGeometry(0.1, 0.9, 2.98), body, 1.22, 1.25, 2.75)
  push(new THREE.BoxGeometry(0.06, 0.82, 2.86), cream, 1.14, 1.22, -2.75)
  push(new THREE.BoxGeometry(0.06, 0.82, 2.86), cream, 1.14, 1.22, 2.75)
  push(new THREE.BoxGeometry(0.1, 0.42, 2.52), body, 1.22, 2.26, 0)
  push(new THREE.BoxGeometry(0.05, 0.36, 2.4), cream, 1.14, 2.24, 0)
  // Exterior belt stripe and window sills / headers.
  push(new THREE.BoxGeometry(0.03, 0.14, 8.52), accentHex, -1.275, 1.52, 0)
  push(new THREE.BoxGeometry(0.03, 0.14, 2.98), accentHex, 1.275, 1.52, -2.75)
  push(new THREE.BoxGeometry(0.03, 0.14, 2.98), accentHex, 1.275, 1.52, 2.75)
  push(new THREE.BoxGeometry(0.14, 0.06, 8.3), 0xf3e6d2, -1.18, WIN_Y - WIN_H / 2 - 0.04, 0)
  push(new THREE.BoxGeometry(0.14, 0.06, 8.3), body, -1.22, WIN_Y + WIN_H / 2 + 0.04, 0)
  push(new THREE.BoxGeometry(0.14, 0.06, 2.9), 0xf3e6d2, 1.18, WIN_Y - WIN_H / 2 - 0.04, -2.75)
  push(new THREE.BoxGeometry(0.14, 0.06, 2.9), 0xf3e6d2, 1.18, WIN_Y - WIN_H / 2 - 0.04, 2.75)
  push(new THREE.BoxGeometry(0.14, 0.06, 2.9), body, 1.22, WIN_Y + WIN_H / 2 + 0.04, -2.75)
  push(new THREE.BoxGeometry(0.14, 0.06, 2.9), body, 1.22, WIN_Y + WIN_H / 2 + 0.04, 2.75)

  const pillarH = WIN_H + 0.06
  const addPillars = (xs: number[], zs: number[]) => {
    for (const x of xs) {
      for (const z of zs) {
        push(new THREE.BoxGeometry(0.11, pillarH, 0.16), body, x, WIN_Y, z)
        push(new THREE.BoxGeometry(0.05, pillarH - 0.04, 0.12), 0xf7efe3, x - Math.sign(x) * 0.06, WIN_Y, z)
      }
    }
  }
  addPillars([-1.22], [-3.85, -2.65, -1.45, 0, 1.45, 2.65, 3.85])
  addPillars([1.22], [-3.85, -2.65, 2.65, 3.85])

  // Front and rear bulkheads around the windshield / rear glass.
  push(new THREE.BoxGeometry(2.5, 0.72, 0.14), body, 0, 1.14, 4.24)
  push(new THREE.BoxGeometry(2.5, 0.22, 0.14), body, 0, 2.54, 4.24)
  push(new THREE.BoxGeometry(0.26, 0.9, 0.14), body, -1.14, 1.95, 4.24)
  push(new THREE.BoxGeometry(0.26, 0.9, 0.14), body, 1.14, 1.95, 4.24)
  push(new THREE.BoxGeometry(2.05, 0.32, 0.12), roof, 0, 2.62, 4.3)
  // Rear frame matches the front: a real window opening, not a solid wall.
  push(new THREE.BoxGeometry(2.5, 0.7, 0.14), body, 0, 1.14, -4.24)
  push(new THREE.BoxGeometry(2.5, 0.22, 0.14), body, 0, 2.54, -4.24)
  push(new THREE.BoxGeometry(0.26, 0.9, 0.14), body, -1.14, 1.95, -4.24)
  push(new THREE.BoxGeometry(0.26, 0.9, 0.14), body, 1.14, 1.95, -4.24)
  push(new THREE.BoxGeometry(2.05, 0.32, 0.12), roof, 0, 2.62, -4.3)
  // Front windshield wiper rest and destination board (above the glass).
  push(new THREE.BoxGeometry(1.28, 0.26, 0.08), ink, 0, 2.74, 4.36)
  push(new THREE.BoxGeometry(0.06, 0.03, 0.72), ink, -0.46, 1.5, 4.36)
  push(new THREE.BoxGeometry(0.06, 0.03, 0.72), ink, 0.46, 1.5, 4.36)
  push(new THREE.BoxGeometry(0.08, 0.05, 0.16), ink, -0.46, 1.5, 4.05)
  push(new THREE.BoxGeometry(0.08, 0.05, 0.16), ink, 0.46, 1.5, 4.05)
  // Headlight housings and front bumper / coupler.
  push(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10), ink, -0.62, 1.12, 4.28, 0, Math.PI / 2)
  push(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10), ink, 0.62, 1.12, 4.28, 0, Math.PI / 2)
  push(new THREE.BoxGeometry(2.42, 0.22, 0.28), ink, 0, 0.7, 4.44)
  push(new THREE.BoxGeometry(2.2, 0.07, 0.16), accentHex, 0, 0.82, 4.52)
  push(new THREE.BoxGeometry(0.3, 0.14, 0.28), 0x3a4254, 0, 0.68, 4.6)
  push(new THREE.BoxGeometry(0.7, 0.16, 0.08), 0xf4f0ea, 0, 0.95, 4.48)
  // Rear bumper and light cups.
  push(new THREE.BoxGeometry(2.42, 0.2, 0.24), ink, 0, 0.7, -4.44)
  push(new THREE.BoxGeometry(2.2, 0.06, 0.14), accentHex, 0, 0.82, -4.5)
  push(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 8), ink, -0.7, 1.15, -4.28, 0, Math.PI / 2)
  push(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 8), ink, 0.7, 1.15, -4.28, 0, Math.PI / 2)
  // Side mirrors at the front corners.
  push(new THREE.BoxGeometry(0.08, 0.06, 0.14), ink, -1.36, 2.12, 3.98)
  push(new THREE.BoxGeometry(0.16, 0.12, 0.04), 0xbfe8ff, -1.48, 2.12, 3.98)
  push(new THREE.BoxGeometry(0.08, 0.06, 0.14), ink, 1.36, 2.12, 3.98)
  push(new THREE.BoxGeometry(0.16, 0.12, 0.04), 0xbfe8ff, 1.48, 2.12, 3.98)
  // Door frame, step, and grab poles — walking waypoints stay the same.
  push(new THREE.BoxGeometry(0.1, 1.7, 0.1), ink, 1.24, 1.52, -1.32)
  push(new THREE.BoxGeometry(0.1, 1.7, 0.1), ink, 1.24, 1.52, 1.32)
  push(new THREE.BoxGeometry(0.1, 0.1, 2.64), ink, 1.24, 2.4, 0)
  push(new THREE.BoxGeometry(0.36, 0.08, 2.45), 0x4a5568, 1.42, 0.7, 0)
  push(new THREE.CylinderGeometry(0.03, 0.03, 1.15, 6), 0xffd76a, 1.05, 1.58, -1.18)
  push(new THREE.CylinderGeometry(0.03, 0.03, 1.15, 6), 0xffd76a, 1.05, 1.58, 1.18)
  // Bogie frames between the wheelsets.
  push(new THREE.BoxGeometry(2.05, 0.16, 1.55), 0x323a4a, 0, 0.42, -2.12)
  push(new THREE.BoxGeometry(2.05, 0.16, 1.55), 0x323a4a, 0, 0.42, 2.12)

  // Cabin ends: rear is a window frame so you can see into the car from behind.
  push(new THREE.BoxGeometry(2.22, 0.58, 0.08), cream, 0, 1.18, -4.08)
  push(new THREE.BoxGeometry(2.22, 0.22, 0.08), cream, 0, 2.5, -4.08)
  push(new THREE.BoxGeometry(0.28, 0.9, 0.08), cream, -0.98, 1.95, -4.08)
  push(new THREE.BoxGeometry(0.28, 0.9, 0.08), cream, 0.98, 1.95, -4.08)
  // Cab partition with a rear window, so the interior mirror can see the passengers.
  push(new THREE.BoxGeometry(2.22, 0.58, 0.08), cream, 0, 1.18, 3.42)
  push(new THREE.BoxGeometry(2.22, 0.18, 0.08), cream, 0, 2.48, 3.42)
  push(new THREE.BoxGeometry(0.26, 0.9, 0.08), cream, -0.98, 1.92, 3.42)
  push(new THREE.BoxGeometry(0.26, 0.9, 0.08), cream, 0.98, 1.92, 3.42)
  push(new THREE.BoxGeometry(0.52, 0.1, 0.36), seat, 0.12, 1.06, 3.62)
  push(new THREE.BoxGeometry(0.52, 0.36, 0.08), seat, 0.12, 1.28, 3.5)
  push(new THREE.BoxGeometry(1.35, 0.22, 0.42), ink, 0, 1.28, 3.9)
  push(new THREE.BoxGeometry(0.7, 0.12, 0.28), accentHex, 0, 1.42, 3.96)
  push(new THREE.BoxGeometry(0.1, 0.05, 0.08), 0x2ec98a, -0.42, 1.5, 3.92)
  push(new THREE.BoxGeometry(0.1, 0.05, 0.08), 0xffd24a, -0.26, 1.5, 3.92)
  push(new THREE.BoxGeometry(0.1, 0.05, 0.08), 0xff6b8a, 0.26, 1.5, 3.92)
  push(new THREE.BoxGeometry(0.1, 0.05, 0.08), 0x4c8dff, 0.42, 1.5, 3.92)
  // Dash cowl, fare box, and a side console — kept below the driver eyeline.
  push(new THREE.BoxGeometry(1.9, 0.06, 0.22), cream, 0, 1.5, 4.1)
  push(new THREE.BoxGeometry(0.26, 0.26, 0.2), 0x4c8dff, -0.72, 1.46, 3.78)
  push(new THREE.BoxGeometry(0.16, 0.04, 0.12), 0xffd24a, -0.72, 1.6, 3.78)
  push(new THREE.BoxGeometry(0.34, 0.18, 0.22), 0x3a4254, 0.7, 1.4, 3.86)
  push(new THREE.CylinderGeometry(0.03, 0.03, 0.08, 8), 0x2ec98a, 0.62, 1.5, 3.86)

  // Benches under the windows, plus a couple of standing poles by the doors.
  const seatZs = [-3.2, -2.1, -0.8, 0.8, 2.1, 3.2]
  for (const z of seatZs) {
    push(new THREE.BoxGeometry(0.52, 0.14, 0.5), seat, -0.7, 1.04, z)
    push(new THREE.BoxGeometry(0.1, 0.42, 0.5), seat, -0.92, 1.26, z)
    push(new THREE.BoxGeometry(0.1, 0.2, 0.1), 0xc4844a, -0.7, 0.94, z)
    push(new THREE.BoxGeometry(0.5, 0.03, 0.48), 0xffa8b8, -0.7, 1.12, z)
    if (Math.abs(z) > 1.2) {
      push(new THREE.BoxGeometry(0.52, 0.14, 0.5), seatB, 0.7, 1.04, z)
      push(new THREE.BoxGeometry(0.1, 0.42, 0.5), seatB, 0.92, 1.26, z)
      push(new THREE.BoxGeometry(0.1, 0.2, 0.1), 0xc4844a, 0.7, 0.94, z)
      push(new THREE.BoxGeometry(0.5, 0.03, 0.48), 0x8ed6ff, 0.7, 1.12, z)
    }
  }
  push(new THREE.CylinderGeometry(0.035, 0.035, 1.62, 8), 0xffd76a, 0.22, 1.68, -0.15)
  push(new THREE.CylinderGeometry(0.035, 0.035, 1.62, 8), 0xffd76a, -0.2, 1.68, 0.45)
  push(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8), ink, 0.22, 0.92, -0.15)
  push(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8), ink, -0.2, 0.92, 0.45)
  // Overhead handrail, hanging rings, and ceiling lights.
  push(new THREE.CylinderGeometry(0.022, 0.022, 6.5, 6), 0xe8c44a, -0.4, 2.44, -0.15, 0, Math.PI / 2)
  push(new THREE.CylinderGeometry(0.022, 0.022, 3.2, 6), 0xe8c44a, 0.4, 2.44, -2.6, 0, Math.PI / 2)
  push(new THREE.CylinderGeometry(0.022, 0.022, 3.2, 6), 0xe8c44a, 0.4, 2.44, 2.6, 0, Math.PI / 2)
  for (const z of [-2.6, -1.4, 1.3, 2.5]) {
    push(new THREE.TorusGeometry(0.07, 0.015, 5, 10), 0xff8aa5, -0.4, 2.3, z)
    push(new THREE.CylinderGeometry(0.01, 0.01, 0.14, 5), 0xe8c44a, -0.4, 2.38, z)
  }
  for (const z of [-2.8, -0.9, 0.9, 2.5]) {
    push(new THREE.BoxGeometry(0.32, 0.04, 0.7), 0xfff6d8, 0, 2.56, z)
  }

  push(new THREE.BoxGeometry(0.08, 0.55, 0.08), ink, 0, 3.15, -0.4)
  push(new THREE.BoxGeometry(0.06, 0.7, 0.06), ink, 0, 3.22, -0.05, 0, 0.85)
  push(new THREE.BoxGeometry(0.08, 0.08, 1.3), ink, 0, 3.42, -0.15)
  push(new THREE.BoxGeometry(0.55, 0.04, 0.12), 0x6d7886, 0, 3.56, -0.15)
  push(new THREE.SphereGeometry(0.14, 8, 6), 0xff5d5d, -0.7, 1.15, -4.3)
  push(new THREE.SphereGeometry(0.14, 8, 6), 0xff5d5d, 0.7, 1.15, -4.3)

  const merged = mergeGeometries(parts, false)
  if (!merged) throw new Error('列车模型合并失败')
  const bodyMesh = new THREE.Mesh(
    merged,
    new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 18, specular: 0x3a3a3a }),
  )
  group.add(bodyMesh)
  parts.forEach((geo) => {
    if (geo !== merged) geo.dispose()
  })

  const dest = new THREE.Mesh(
    new THREE.BoxGeometry(1.12, 0.18, 0.03),
    new THREE.MeshLambertMaterial({ color: 0x1c2433, emissive: 0x3ec7a0, emissiveIntensity: 0.35 }),
  )
  dest.position.set(0, 2.74, 4.41)
  group.add(dest)

  // Cute face stays on the outside of the front glass, and is hidden in driver view
  // so the eyeballs do not sit on the windshield.
  const faceParts: THREE.BufferGeometry[] = []
  const pushFace = (geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number) => {
    faceParts.push(painted(geo, color, x, y, z))
  }
  pushFace(new THREE.SphereGeometry(0.2, 10, 8), 0xffffff, -0.42, 2.22, 4.32)
  pushFace(new THREE.SphereGeometry(0.2, 10, 8), 0xffffff, 0.42, 2.22, 4.32)
  pushFace(new THREE.SphereGeometry(0.09, 8, 6), ink, -0.42, 2.2, 4.5)
  pushFace(new THREE.SphereGeometry(0.09, 8, 6), ink, 0.42, 2.2, 4.5)
  pushFace(new THREE.SphereGeometry(0.045, 8, 6), 0xffffff, -0.38, 2.26, 4.56)
  pushFace(new THREE.SphereGeometry(0.045, 8, 6), 0xffffff, 0.46, 2.26, 4.56)
  pushFace(new THREE.SphereGeometry(0.08, 8, 6), 0xff9db5, -0.72, 1.98, 4.32)
  pushFace(new THREE.SphereGeometry(0.08, 8, 6), 0xff9db5, 0.72, 1.98, 4.32)
  const smile = new THREE.TorusGeometry(0.32, 0.05, 6, 14, Math.PI)
  smile.rotateZ(Math.PI)
  pushFace(smile, ink, 0, 1.72, 4.34)
  const faceMerged = mergeGeometries(faceParts, false)
  if (!faceMerged) throw new Error('车头表情合并失败')
  faceParts.forEach((geo) => {
    if (geo !== faceMerged) geo.dispose()
  })
  const frontFace = new THREE.Mesh(faceMerged, new THREE.MeshLambertMaterial({ vertexColors: true }))
  group.add(frontFace)

  // Steering wheel is a separate mesh so it can be hidden in driver view
  // and not sit in the middle of the windshield.
  const wheel = new THREE.Mesh(
    new THREE.TorusGeometry(0.16, 0.035, 6, 12),
    new THREE.MeshLambertMaterial({ color: ink }),
  )
  wheel.position.set(0, 1.55, 4.1)
  group.add(wheel)

  const glassMat = new THREE.MeshPhongMaterial({
    color: glassTint,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    emissive: 0x8ecfff,
    emissiveIntensity: 0.1,
    shininess: 80,
    specular: 0xd8eefe,
    side: THREE.DoubleSide,
  })
  const glassParts: THREE.BufferGeometry[] = []
  for (const z of LEFT_WINDOWS) {
    glassParts.push(shifted(new THREE.BoxGeometry(0.04, WIN_H, WIN_W), -1.255, WIN_Y, z))
  }
  for (const z of RIGHT_WINDOWS) {
    glassParts.push(shifted(new THREE.BoxGeometry(0.04, WIN_H, WIN_W), 1.255, WIN_Y, z))
  }
  glassParts.push(shifted(new THREE.BoxGeometry(2.05, 0.95, 0.05), 0, 1.95, 4.28))
  glassParts.push(shifted(new THREE.BoxGeometry(2.05, 0.95, 0.05), 0, 1.95, -4.28))
  glassParts.push(shifted(new THREE.BoxGeometry(1.66, 0.88, 0.04), 0, 1.93, 3.42))
  const glassMerged = mergeGeometries(glassParts, false)
  glassParts.forEach((geo) => {
    if (geo !== glassMerged) geo.dispose()
  })
  if (!glassMerged) throw new Error('车窗合并失败')
  const glassMesh = new THREE.Mesh(glassMerged, glassMat)
  glassMesh.renderOrder = 2
  group.add(glassMesh)

  const cabinLight = new THREE.PointLight(0xfff3dc, 1.15, 8.5, 1.35)
  cabinLight.position.set(0, 2.42, 0)
  group.add(cabinLight)
  const cabLight = new THREE.PointLight(0xfff6e8, 0.55, 4.2, 1.2)
  cabLight.position.set(0, 2.25, 3.75)
  group.add(cabLight)

  const MIRROR_RT_W = 640
  const MIRROR_RT_H = 256
  const mirrorTarget = new THREE.WebGLRenderTarget(MIRROR_RT_W, MIRROR_RT_H, {
    samples: 4,
    colorSpace: THREE.SRGBColorSpace,
  })
  mirrorTarget.texture.colorSpace = THREE.SRGBColorSpace
  // Face the plane toward the driver, then flip UVs so left stays left, like a real rearview mirror.
  mirrorTarget.texture.wrapS = THREE.RepeatWrapping
  mirrorTarget.texture.repeat.x = -1
  mirrorTarget.texture.offset.x = 1
  group.userData.mirrorTarget = mirrorTarget

  const mirrorCam = new THREE.PerspectiveCamera(40, MIRROR_RT_W / MIRROR_RT_H, 0.12, 28)
  // Sit at the hanging mirror, looking back through the cab partition window.
  mirrorCam.position.set(0, 2.06, 4.08)
  mirrorCam.rotation.set(0.22, 0, 0)
  group.add(mirrorCam)

  const mirrorRoot = new THREE.Group()
  // Hang low enough that the driver can see it as soon as they sit down, before the tram moves.
  mirrorRoot.position.set(0, 2.08, 4.16)
  mirrorRoot.rotation.x = 0.12
  const inkMat = new THREE.MeshLambertMaterial({ color: ink })
  const rimMat = new THREE.MeshLambertMaterial({ color: 0xf4e6d0 })
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.06), inkMat)
  stem.position.set(0, 0.3, 0.02)
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.34, 0.05), inkMat)
  frame.position.set(0, 0.02, 0)
  const rim = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.26, 0.03), rimMat)
  rim.position.set(0, 0.02, -0.012)
  const mirrorGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.74, 0.24),
    new THREE.MeshBasicMaterial({ map: mirrorTarget.texture, toneMapped: false }),
  )
  mirrorGlass.position.set(0, 0.02, -0.03)
  mirrorGlass.rotation.y = Math.PI
  mirrorRoot.add(stem, frame, rim, mirrorGlass)
  group.add(mirrorRoot)

  const lampGeo = new THREE.SphereGeometry(0.16, 10, 8)
  const lamps = new THREE.InstancedMesh(
    lampGeo,
    new THREE.MeshLambertMaterial({ color: 0xfff3b0, emissive: 0xffe08a, emissiveIntensity: 0.9 }),
    2,
  )
  const lampMatrix = new THREE.Matrix4()
  lampMatrix.setPosition(-0.62, 1.12, 4.32)
  lamps.setMatrixAt(0, lampMatrix)
  lampMatrix.setPosition(0.62, 1.12, 4.32)
  lamps.setMatrixAt(1, lampMatrix)
  group.add(lamps)

  const doorMat = new THREE.MeshLambertMaterial({ color: accentHex })
  const doorGeo = new THREE.BoxGeometry(0.1, 1.55, 0.62)
  const doorGlassMat = glassMat.clone()
  const handleMat = new THREE.MeshLambertMaterial({ color: 0xfff4d8 })
  const pairs: DoorPair[] = []
  const specs: [number, number][] = [
    [-0.95, -0.28],
    [0.28, 0.95],
  ]
  for (const [baseA, baseB] of specs) {
    const a = new THREE.Mesh(doorGeo, doorMat)
    const b = new THREE.Mesh(doorGeo, doorMat)
    a.position.set(1.3, 1.28, baseA)
    b.position.set(1.3, 1.28, baseB)
    const windowGeo = new THREE.BoxGeometry(0.04, 0.52, 0.36)
    const aw = new THREE.Mesh(windowGeo, doorGlassMat)
    const bw = new THREE.Mesh(windowGeo, doorGlassMat)
    aw.position.set(0.06, 0.22, 0)
    bw.position.set(0.06, 0.22, 0)
    const trimGeo = new THREE.BoxGeometry(0.03, 1.4, 0.08)
    const at = new THREE.Mesh(trimGeo, handleMat)
    const bt = new THREE.Mesh(trimGeo, handleMat)
    at.position.set(0.06, 0, 0)
    bt.position.set(0.06, 0, 0)
    const handleGeo = new THREE.BoxGeometry(0.05, 0.16, 0.05)
    const ah = new THREE.Mesh(handleGeo, inkMat)
    const bh = new THREE.Mesh(handleGeo, inkMat)
    ah.position.set(0.08, -0.12, 0.2)
    bh.position.set(0.08, -0.12, -0.2)
    a.add(aw, at, ah)
    b.add(bw, bt, bh)
    group.add(a, b)
    pairs.push({ a, b, baseA, baseB })
  }

  const makeWheelGeo = () => {
    const tire = painted(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12), 0x2a3142, 0, 0, 0, 0, 0, Math.PI / 2)
    const hub = painted(new THREE.CylinderGeometry(0.16, 0.16, 0.24, 10), 0xc9d0d8, 0, 0, 0, 0, 0, Math.PI / 2)
    const cap = painted(new THREE.CylinderGeometry(0.07, 0.07, 0.26, 8), 0xeef2f6, 0, 0, 0, 0, 0, Math.PI / 2)
    const rim = painted(new THREE.TorusGeometry(0.22, 0.03, 6, 12), 0x5a6573, 0, 0, 0, Math.PI / 2)
    const wheel = mergeGeometries([tire, hub, cap, rim], false)
    tire.dispose()
    hub.dispose()
    cap.dispose()
    rim.dispose()
    if (!wheel) throw new Error('车轮模型合并失败')
    return wheel
  }
  const wheelGeo = makeWheelGeo()
  const wheelPositions = [
    [-1.15, 0.34, -2.7],
    [1.15, 0.34, -2.7],
    [-1.15, 0.34, -1.55],
    [1.15, 0.34, -1.55],
    [-1.15, 0.34, 1.55],
    [1.15, 0.34, 1.55],
    [-1.15, 0.34, 2.7],
    [1.15, 0.34, 2.7],
  ]
  const wheels = new THREE.InstancedMesh(
    wheelGeo,
    new THREE.MeshLambertMaterial({ vertexColors: true }),
    wheelPositions.length,
  )
  const wheelMatrix = new THREE.Matrix4()
  wheelPositions.forEach((p, index) => {
    wheelMatrix.setPosition(p[0], p[1], p[2])
    wheels.setMatrixAt(index, wheelMatrix)
  })
  group.add(wheels)

  const hipSit = 0.34
  const hipStand = 0.42
  const footWalk = 0.92
  const hallX = 0.08
  const vestibuleX = 0.34
  const doorX = 1.18
  const doorZ = 0
  const exitX = 1.55
  const walkSpeed = 1.12
  const restScale = new THREE.Vector3(1.12, 1.12, 1.12)
  const sitScale = new THREE.Vector3(1.05, 0.92, 1.05)
  const tmpWorld = new THREE.Vector3()
  const tmpLocal = new THREE.Vector3()
  const seatPlan: SeatSlot[] = [
    { x: -0.68, z: -3.2, y: 1.08, facing: 0, seated: true },
    { x: -0.68, z: -2.1, y: 1.08, facing: 0.12, seated: true },
    { x: -0.68, z: -0.8, y: 1.08, facing: 0, seated: true },
    { x: -0.68, z: 0.8, y: 1.08, facing: 0, seated: true },
    { x: -0.68, z: 2.1, y: 1.08, facing: -0.08, seated: true },
    { x: -0.68, z: 3.2, y: 1.08, facing: 0, seated: true },
    { x: 0.12, z: -0.32, y: 0.9, facing: 0.9, seated: false },
    { x: -0.12, z: 0.42, y: 0.9, facing: -0.35, seated: false },
    { x: 0.68, z: -3.2, y: 1.08, facing: 0, seated: true },
    { x: 0.68, z: -2.1, y: 1.08, facing: -0.1, seated: true },
    { x: 0.68, z: 2.1, y: 1.08, facing: 0.08, seated: true },
    { x: 0.68, z: 3.2, y: 1.08, facing: 0, seated: true },
  ]

  const walkY = () => footWalk + hipStand

  const walkDur = (from: THREE.Vector3, to: THREE.Vector3, speed = walkSpeed) =>
    Math.max(0.38, from.distanceTo(to) / speed)

  const laneX = (z: number) => (Math.abs(z) > 1 ? hallX : vestibuleX)

  const alightPath = (slot: SeatSlot): WalkLeg[] => {
    const y = walkY()
    const atSeat = new THREE.Vector3(slot.x, y, slot.z)
    const aisle = new THREE.Vector3(laneX(slot.z), y, slot.z)
    const vestibule = new THREE.Vector3(vestibuleX, y, doorZ)
    const door = new THREE.Vector3(doorX, y, doorZ)
    const outside = new THREE.Vector3(exitX, y, doorZ)
    const legs: WalkLeg[] = []
    if (slot.seated) legs.push({ kind: 'stand', to: atSeat, dur: 0.42 })
    let cur = atSeat
    if (cur.distanceTo(aisle) > 0.1) {
      legs.push({ kind: 'walk', to: aisle, dur: walkDur(cur, aisle, 0.95) })
      cur = aisle
    }
    if (cur.distanceTo(vestibule) > 0.12) {
      legs.push({ kind: 'walk', to: vestibule, dur: walkDur(cur, vestibule) })
      cur = vestibule
    }
    legs.push({ kind: 'walk', to: door, dur: walkDur(cur, door, 0.95) })
    legs.push({ kind: 'hold', to: door, dur: 0.12 })
    legs.push({ kind: 'walk', to: outside, dur: 0.42 })
    return legs
  }

  const boardPath = (start: THREE.Vector3, slot: SeatSlot): WalkLeg[] => {
    const y = walkY()
    const from = new THREE.Vector3(start.x, y, start.z)
    const door = new THREE.Vector3(doorX, y, doorZ)
    const vestibule = new THREE.Vector3(vestibuleX, y, doorZ)
    const aisle = new THREE.Vector3(laneX(slot.z), y, slot.z)
    const atSeat = new THREE.Vector3(slot.x, y, slot.z)
    const settled = new THREE.Vector3(slot.x, slot.y + (slot.seated ? hipSit : hipStand), slot.z)
    const legs: WalkLeg[] = []
    let cur = from
    if (cur.distanceTo(door) > 0.08) {
      legs.push({ kind: 'walk', to: door, dur: walkDur(cur, door, 0.9) })
      cur = door
    }
    if (cur.distanceTo(vestibule) > 0.08) {
      legs.push({ kind: 'walk', to: vestibule, dur: walkDur(cur, vestibule, 0.9) })
      cur = vestibule
    }
    if (cur.distanceTo(aisle) > 0.12) {
      legs.push({ kind: 'walk', to: aisle, dur: walkDur(cur, aisle) })
      cur = aisle
    }
    if (cur.distanceTo(atSeat) > 0.1) {
      legs.push({ kind: 'walk', to: atSeat, dur: walkDur(cur, atSeat, 0.95) })
    }
    legs.push({ kind: 'sit', to: settled, dur: slot.seated ? 0.42 : 0.28 })
    return legs
  }

  const snapToSeat = (rider: CabinRider) => {
    const hip = rider.slot.seated ? hipSit : hipStand
    rider.carrier.position.set(rider.slot.x, rider.slot.y + hip, rider.slot.z)
    rider.carrier.rotation.set(0, 0, 0)
    rider.baseZ = rider.slot.z
    rider.legs = []
    rider.legIndex = 0
    rider.legT = 0
    rider.leaving = false
    rider.state = 'idle'
    if (rider.mesh) {
      rider.mesh.position.set(0, -hip, 0)
      rider.mesh.rotation.set(0, rider.slot.facing, 0)
      rider.mesh.scale.copy(rider.slot.seated ? sitScale : restScale)
    }
    rider.carrier.visible = !!(rider.mesh && rider.occupied)
  }

  const riders: CabinRider[] = seatPlan.map((slot, index) => {
    const carrier = new THREE.Group()
    carrier.visible = false
    group.add(carrier)
    const rider: CabinRider = {
      slot,
      carrier,
      mesh: null,
      occupied: false,
      leaving: false,
      state: 'idle',
      legs: [],
      legIndex: 0,
      legT: 0,
      from: new THREE.Vector3(),
      delay: 0,
      elapsed: 0,
      baseZ: slot.z,
      stagger: 0.85 + (index % 5) * 0.07,
    }
    snapToSeat(rider)
    return rider
  })

  const ensureMesh = (rider: CabinRider, index: number) => {
    if (rider.mesh) return
    const mesh = createPassenger(index, 29)
    rider.mesh = mesh
    rider.carrier.add(mesh)
  }

  const pickAlighters = (count: number) => {
    const occupied = riders.filter((rider) => rider.occupied && rider.state === 'idle' && rider.mesh)
    const seated = occupied.filter((rider) => rider.slot.seated)
    const standing = occupied.filter((rider) => !rider.slot.seated)
    const pool = [...seated, ...standing]
    if (count >= pool.length) return pool
    const source = seated.length >= count ? seated : pool
    const sorted = source.slice().sort((a, b) => a.slot.z - b.slot.z)
    const picks: CabinRider[] = []
    const used = new Set<number>()
    for (let i = 0; i < count; i++) {
      let idx =
        count === 1 ? Math.floor(sorted.length / 2) : Math.round((i * (sorted.length - 1)) / (count - 1))
      let guard = 0
      while (used.has(idx) && guard < sorted.length) {
        idx = (idx + 1) % sorted.length
        guard += 1
      }
      used.add(idx)
      picks.push(sorted[idx])
    }
    return picks
  }

  const nextFree = () =>
    riders.find((rider) => !rider.occupied && rider.state === 'idle' && rider.slot.seated) ??
    riders.find((rider) => !rider.occupied && rider.state === 'idle') ??
    null

  const exitQueue: CabinRider[] = []
  let pendingAlight = 0
  let pendingBoard = 0
  let doorOpenAmt = 0

  const startLegs = (rider: CabinRider, legs: WalkLeg[], delay: number, leaving: boolean) => {
    rider.carrier.rotation.set(0, 0, 0)
    rider.from.copy(rider.carrier.position)
    rider.legs = legs
    rider.legIndex = 0
    rider.legT = 0
    rider.delay = delay
    rider.elapsed = 0
    rider.leaving = leaving
    rider.state = 'move'
    rider.occupied = true
    rider.carrier.visible = !!rider.mesh
  }

  const finishRider = (rider: CabinRider) => {
    if (rider.leaving) {
      rider.state = 'exit'
      exitQueue.push(rider)
      return
    }
    snapToSeat(rider)
  }

  const advanceLeg = (rider: CabinRider) => {
    const leg = rider.legs[rider.legIndex]
    if (leg) rider.carrier.position.copy(leg.to)
    rider.legIndex += 1
    rider.legT = 0
    rider.from.copy(rider.carrier.position)
    if (rider.legIndex >= rider.legs.length) finishRider(rider)
  }

  const driver = new THREE.Group()
  driver.position.set(0.15, 1.2 + hipSit, 3.78)
  const driverMesh = createPassenger(8, 41)
  driverMesh.position.set(0, -hipSit, 0)
  driverMesh.scale.set(1.02, 0.9, 1.02)
  driver.add(driverMesh)
  group.add(driver)

  const spinQ = new THREE.Quaternion()
  const spinM = new THREE.Matrix4()
  const spinScale = new THREE.Vector3(1, 1, 1)
  const doorLocal = new THREE.Vector3(1.9, 0.7, 0)

  return {
    group,
    setCabView(inside: boolean) {
      driver.visible = !inside
      frontFace.visible = !inside
      wheel.visible = !inside
    },
    renderMirror(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
      group.updateMatrixWorld()
      const prev = renderer.getRenderTarget()
      const prevAutoClear = renderer.autoClear
      mirrorGlass.visible = false
      renderer.setRenderTarget(mirrorTarget)
      renderer.autoClear = true
      renderer.render(scene, mirrorCam)
      renderer.setRenderTarget(prev)
      renderer.autoClear = prevAutoClear
      mirrorGlass.visible = true
    },
    setDoors(open: number) {
      const slide = open * 0.58
      for (const pair of pairs) {
        pair.a.position.z = pair.baseA - slide
        pair.b.position.z = pair.baseB + slide
      }
    },
    setRiderCount(count: number) {
      pendingAlight = 0
      pendingBoard = 0
      exitQueue.length = 0
      riders.forEach((rider, index) => {
        if (index < count) {
          ensureMesh(rider, index)
          rider.occupied = true
        } else {
          rider.occupied = false
        }
        snapToSeat(rider)
      })
    },
    setInertia(lean: number) {
      const pitch = lean * 0.34
      for (const rider of riders) {
        if (!rider.occupied || rider.state !== 'idle' || !rider.mesh) continue
        const amp = rider.slot.seated ? 0.72 : 1
        rider.carrier.rotation.x = pitch * amp * rider.stagger
        rider.carrier.position.z = rider.baseZ + lean * (rider.slot.seated ? 0.07 : 0.13) * rider.stagger
      }
      driver.rotation.x = pitch * 0.55
      driver.position.z = 3.78 + lean * 0.06
    },
    spinWheels(distance: number) {
      spinQ.setFromAxisAngle(AXLE, distance / 0.34)
      wheelPositions.forEach((p, index) => {
        spinM.compose(new THREE.Vector3(p[0], p[1], p[2]), spinQ, spinScale)
        wheels.setMatrixAt(index, spinM)
      })
      wheels.instanceMatrix.needsUpdate = true
    },
    doorWorld(target: THREE.Vector3) {
      return target.copy(group.localToWorld(doorLocal.clone()))
    },
    beginCabinExchange(alight: number, board: number) {
      const picks = pickAlighters(Math.max(0, alight))
      pendingAlight = picks.length
      pendingBoard = Math.max(0, board)
      picks.forEach((rider, index) => {
        startLegs(rider, alightPath(rider.slot), 0.18 + index * 0.72, true)
      })
    },
    takeExiting() {
      const rider = exitQueue.shift()
      if (!rider?.mesh) return null
      const mesh = rider.mesh
      group.updateWorldMatrix(true, true)
      mesh.getWorldPosition(tmpWorld)
      tmpLocal.set(1, 0, 0).transformDirection(group.matrixWorld)
      rider.carrier.remove(mesh)
      mesh.position.copy(tmpWorld)
      mesh.rotation.set(0, Math.atan2(tmpLocal.x, tmpLocal.z), 0)
      mesh.scale.copy(restScale)
      rider.mesh = null
      rider.occupied = false
      rider.leaving = false
      snapToSeat(rider)
      pendingAlight = Math.max(0, pendingAlight - 1)
      return mesh
    },
    receiveBoarder(mesh: THREE.Object3D) {
      const rider = nextFree()
      if (!rider) return false
      group.updateWorldMatrix(true, true)
      group.worldToLocal(tmpLocal.copy(mesh.getWorldPosition(tmpWorld)))
      if (mesh.parent) mesh.parent.remove(mesh)
      rider.mesh = mesh
      rider.carrier.add(mesh)
      rider.carrier.position.set(tmpLocal.x, tmpLocal.y + hipStand, tmpLocal.z)
      rider.carrier.rotation.set(0, 0, 0)
      mesh.position.set(0, -hipStand, 0)
      mesh.rotation.set(0, Math.atan2(vestibuleX - rider.carrier.position.x, doorZ - rider.carrier.position.z), 0)
      mesh.scale.copy(restScale)
      pendingBoard = Math.max(0, pendingBoard - 1)
      startLegs(rider, boardPath(rider.carrier.position, rider.slot), 0, false)
      return true
    },
    updateCabin(dt: number, time: number, doorOpen: number) {
      doorOpenAmt = doorOpen
      for (const rider of riders) {
        if (rider.state !== 'move' || !rider.mesh) continue
        rider.elapsed += dt
        if (rider.elapsed < rider.delay) continue
        const leg = rider.legs[rider.legIndex]
        if (!leg) {
          finishRider(rider)
          continue
        }
        if (leg.kind === 'hold' && doorOpenAmt < 0.58) continue
        rider.legT += dt
        const u = THREE.MathUtils.clamp(rider.legT / Math.max(0.08, leg.dur), 0, 1)
        const k = smooth(u)
        if (leg.kind === 'walk') {
          rider.carrier.position.lerpVectors(rider.from, leg.to, k)
          rider.carrier.position.y += Math.abs(Math.sin((time + rider.stagger) * 11)) * 0.06
          const dx = leg.to.x - rider.from.x
          const dz = leg.to.z - rider.from.z
          if (dx * dx + dz * dz > 0.0001) rider.mesh.rotation.y = Math.atan2(dx, dz)
        } else if (leg.kind === 'stand' || leg.kind === 'sit') {
          rider.carrier.position.lerpVectors(rider.from, leg.to, k)
          const rising = leg.kind === 'stand'
          const fromScale = rising ? sitScale : restScale
          const toScale = rising ? restScale : rider.slot.seated ? sitScale : restScale
          rider.mesh.scale.lerpVectors(fromScale, toScale, k)
          const fromHip = rising ? hipSit : hipStand
          const toHip = rising ? hipStand : rider.slot.seated ? hipSit : hipStand
          rider.mesh.position.y = THREE.MathUtils.lerp(-fromHip, -toHip, k)
          if (!rising) rider.mesh.rotation.y = lerpAngle(rider.mesh.rotation.y, rider.slot.facing, k)
        } else {
          rider.carrier.position.lerpVectors(rider.from, leg.to, k)
        }
        if (u >= 1) advanceLeg(rider)
      }
    },
    get ridersSettled() {
      return (
        pendingAlight === 0 &&
        pendingBoard === 0 &&
        exitQueue.length === 0 &&
        riders.every((rider) => rider.state === 'idle')
      )
    },
  }
}
