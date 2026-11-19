import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

type Kind = 'kid' | 'bunny' | 'bear' | 'duck' | 'cat'

const KINDS: Kind[] = ['kid', 'bunny', 'bear', 'duck', 'cat', 'kid']
const SHIRTS = [0xff6b8a, 0x4c8dff, 0xffd24a, 0x2ec98a, 0xb07cff, 0xff8a3d, 0x67d8ff, 0xff9ec8, 0x7ad3a8]
const PANTS = [0x3d5a80, 0x5c4a3a, 0x4a6fa5, 0x2a8f7a, 0x6b5b8c, 0xe07a55, 0x5a6b7a, 0x2f3545]
const HAIR = [0x3a2a1a, 0x1a1a1a, 0x6b3a1a, 0xc45c26, 0xe6c07a, 0x243047, 0x8a3a22]
const SHOES = [0x3a3148, 0xff6b8a, 0xffffff, 0x2a3142, 0xff8a3d, 0x4c8dff]
const SKIN = [0xffd2b8, 0xffc9a8, 0xf0c0a0, 0xffe0c8, 0xe8b898]

interface Actor {
  mesh: THREE.Object3D
  state: 'wait' | 'walk' | 'arrive' | 'stay' | 'done'
  mode: 'board' | 'alight'
  from: THREE.Vector3
  to: THREE.Vector3
  baseY: number
  delay: number
  elapsed: number
  dur: number
  phase: number
}

function mulberry(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function paint(geo: THREE.BufferGeometry, color: number) {
  const c = new THREE.Color(color)
  const count = geo.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}

function moved(geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, rz = 0) {
  if (rx) geo.rotateX(rx)
  if (rz) geo.rotateZ(rz)
  geo.translate(x, y, z)
  return geo
}

function pick<T>(rand: () => number, list: T[]) {
  return list[Math.floor(rand() * list.length)]
}

export function createPassenger(index: number, seed = 11) {
  return makeCharacter(index, mulberry((seed + index * 131) >>> 0))
}

function makeCharacter(index: number, rand: () => number) {
  const kind = KINDS[index % KINDS.length]
  const shirt = pick(rand, SHIRTS)
  const pants = pick(rand, PANTS)
  const hair = pick(rand, HAIR)
  const shoes = pick(rand, SHOES)
  const skin = pick(rand, SKIN)
  const accent = pick(rand, SHIRTS)
  const parts: THREE.BufferGeometry[] = []
  const add = (geo: THREE.BufferGeometry, color: number) => parts.push(paint(geo, color))

  const addEyes = (y: number, z: number, spread = 0.06) => {
    add(moved(new THREE.SphereGeometry(0.038, 6, 5), -spread, y, z), 0xffffff)
    add(moved(new THREE.SphereGeometry(0.038, 6, 5), spread, y, z), 0xffffff)
    add(moved(new THREE.SphereGeometry(0.022, 5, 4), -spread, y, z + 0.024), 0x243047)
    add(moved(new THREE.SphereGeometry(0.022, 5, 4), spread, y, z + 0.024), 0x243047)
  }

  if (kind === 'duck') {
    add(moved(new THREE.SphereGeometry(0.22, 10, 8), 0, 0.28, 0), 0xffe14a)
    add(moved(new THREE.SphereGeometry(0.16, 10, 8), 0, 0.58, 0.02), 0xffe14a)
    add(moved(new THREE.ConeGeometry(0.07, 0.16, 6), 0, 0.56, 0.16, Math.PI / 2), 0xff8a2a)
    add(moved(new THREE.BoxGeometry(0.1, 0.03, 0.06), 0, 0.545, 0.24), 0xff6a18)
    add(moved(new THREE.SphereGeometry(0.07, 6, 5), -0.2, 0.3, 0), 0xffd24a)
    add(moved(new THREE.SphereGeometry(0.07, 6, 5), 0.2, 0.3, 0), 0xffd24a)
    add(moved(new THREE.BoxGeometry(0.08, 0.03, 0.12), -0.08, 0.05, 0.06), 0xff8a2a)
    add(moved(new THREE.BoxGeometry(0.08, 0.03, 0.12), 0.08, 0.05, 0.06), 0xff8a2a)
    addEyes(0.62, 0.14)
  } else {
    const fur = kind === 'bear' ? 0xc4844a : kind === 'bunny' ? 0xfff6fb : kind === 'cat' ? 0xffb15a : shirt
    const headColor = kind === 'bear' ? 0xc4844a : kind === 'cat' ? 0xffb15a : kind === 'bunny' ? 0xfff6fb : skin
    const bodyColor = kind === 'kid' || kind === 'cat' ? shirt : fur

    add(moved(new THREE.CapsuleGeometry(0.055, 0.13, 2, 5), -0.07, 0.15, 0), kind === 'kid' ? pants : fur)
    add(moved(new THREE.CapsuleGeometry(0.055, 0.13, 2, 5), 0.07, 0.15, 0), kind === 'kid' ? pants : fur)
    add(moved(new THREE.SphereGeometry(0.055, 6, 5), -0.07, 0.045, 0.03), kind === 'kid' ? shoes : kind === 'bear' ? 0x6a4a2a : headColor)
    add(moved(new THREE.SphereGeometry(0.055, 6, 5), 0.07, 0.045, 0.03), kind === 'kid' ? shoes : kind === 'bear' ? 0x6a4a2a : headColor)

    add(moved(new THREE.CapsuleGeometry(0.16, 0.24, 3, 6), 0, 0.38, 0), bodyColor)
    if (kind === 'bear') {
      add(moved(new THREE.SphereGeometry(0.12, 8, 6), 0, 0.36, 0.1), 0xe8c49a)
    }
    if (kind === 'kid' && rand() > 0.45) {
      add(moved(new THREE.BoxGeometry(0.28, 0.05, 0.22), 0, 0.48, 0.02), accent)
    }

    add(moved(new THREE.CapsuleGeometry(0.042, 0.15, 2, 5), -0.2, 0.4, 0, 0, 0.35), kind === 'kid' ? skin : fur)
    add(moved(new THREE.CapsuleGeometry(0.042, 0.15, 2, 5), 0.2, 0.4, 0, 0, -0.35), kind === 'kid' ? skin : fur)
    add(moved(new THREE.SphereGeometry(0.045, 6, 5), -0.24, 0.3, 0.02), kind === 'kid' ? skin : fur)
    add(moved(new THREE.SphereGeometry(0.045, 6, 5), 0.24, 0.3, 0.02), kind === 'kid' ? skin : fur)

    add(moved(new THREE.SphereGeometry(0.18, 10, 8), 0, 0.72, 0), headColor)
    addEyes(0.76, 0.14)

    if (kind === 'kid') {
      const style = Math.floor(rand() * 4)
      if (style === 0) {
        add(moved(new THREE.SphereGeometry(0.185, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.78, 0), hair)
      } else if (style === 1) {
        add(moved(new THREE.SphereGeometry(0.19, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), 0, 0.76, -0.01), hair)
        add(moved(new THREE.SphereGeometry(0.07, 6, 5), -0.16, 0.7, 0.02), hair)
        add(moved(new THREE.SphereGeometry(0.07, 6, 5), 0.16, 0.7, 0.02), hair)
      } else if (style === 2) {
        add(moved(new THREE.SphereGeometry(0.19, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.8, 0), hair)
        add(moved(new THREE.SphereGeometry(0.07, 6, 5), -0.16, 0.92, 0), hair)
        add(moved(new THREE.SphereGeometry(0.07, 6, 5), 0.16, 0.92, 0), hair)
        add(moved(new THREE.SphereGeometry(0.04, 6, 5), -0.16, 1.0, 0), accent)
        add(moved(new THREE.SphereGeometry(0.04, 6, 5), 0.16, 1.0, 0), accent)
      } else {
        add(moved(new THREE.SphereGeometry(0.185, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.79, 0), hair)
        add(moved(new THREE.BoxGeometry(0.22, 0.06, 0.22), 0, 0.94, 0), accent)
        add(moved(new THREE.CylinderGeometry(0.11, 0.12, 0.1, 8), 0, 1.0, 0), accent)
      }
      const extra = Math.floor(rand() * 4)
      if (extra === 1) {
        add(moved(new THREE.BoxGeometry(0.18, 0.16, 0.1), 0, 0.42, -0.16), accent)
        add(moved(new THREE.BoxGeometry(0.06, 0.08, 0.04), -0.08, 0.48, -0.12), 0xffd24a)
      } else if (extra === 2) {
        add(moved(new THREE.TorusGeometry(0.12, 0.025, 5, 10), 0, 0.56, 0.02), accent)
      } else if (extra === 3) {
        add(moved(new THREE.SphereGeometry(0.045, 6, 5), 0.12, 0.82, 0.1), accent)
      }
    }

    if (kind === 'bunny') {
      add(moved(new THREE.CapsuleGeometry(0.045, 0.16, 2, 5), -0.08, 1.02, 0), 0xfff6fb)
      add(moved(new THREE.CapsuleGeometry(0.045, 0.16, 2, 5), 0.08, 1.02, 0), 0xfff6fb)
      add(moved(new THREE.CapsuleGeometry(0.025, 0.1, 2, 5), -0.08, 1.0, 0.01), 0xffc0d4)
      add(moved(new THREE.CapsuleGeometry(0.025, 0.1, 2, 5), 0.08, 1.0, 0.01), 0xffc0d4)
      add(moved(new THREE.SphereGeometry(0.05, 6, 5), 0, 0.7, 0.16), 0xffd0e0)
      add(moved(new THREE.SphereGeometry(0.07, 6, 5), 0, 0.28, -0.16), 0xfff6fb)
    }
    if (kind === 'bear' || kind === 'cat') {
      add(moved(new THREE.SphereGeometry(0.07, 8, 6), -0.13, 0.9, 0), headColor)
      add(moved(new THREE.SphereGeometry(0.07, 8, 6), 0.13, 0.9, 0), headColor)
    }
    if (kind === 'bear') {
      add(moved(new THREE.SphereGeometry(0.08, 6, 5), 0, 0.68, 0.14), 0xe8c49a)
      add(moved(new THREE.SphereGeometry(0.03, 5, 4), 0, 0.69, 0.21), 0x3a2a1a)
      add(moved(new THREE.SphereGeometry(0.035, 5, 4), -0.12, 0.92, 0.02), 0x3a2a1a)
      add(moved(new THREE.SphereGeometry(0.035, 5, 4), 0.12, 0.92, 0.02), 0x3a2a1a)
    }
    if (kind === 'cat') {
      add(moved(new THREE.ConeGeometry(0.04, 0.1, 4), 0, 0.7, 0.16, Math.PI / 2), 0xff8aa0)
      add(moved(new THREE.ConeGeometry(0.03, 0.08, 4), -0.13, 0.96, 0), 0xffb15a)
      add(moved(new THREE.ConeGeometry(0.03, 0.08, 4), 0.13, 0.96, 0), 0xffb15a)
      const tail = new THREE.TorusGeometry(0.12, 0.03, 5, 8, Math.PI)
      tail.rotateX(Math.PI / 2)
      add(moved(tail, 0.02, 0.32, -0.2), 0xffb15a)
      if (rand() > 0.5) add(moved(new THREE.BoxGeometry(0.22, 0.08, 0.22), 0, 0.86, 0), shirt)
    }
  }

  const merged = mergeGeometries(parts, false)
  parts.forEach((geo) => {
    if (geo !== merged) geo.dispose()
  })
  if (!merged) throw new Error('乘客模型合并失败')
  const mesh = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ vertexColors: true }))
  mesh.scale.setScalar(1.12)
  return mesh
}

function disposeMesh(mesh: THREE.Object3D) {
  mesh.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose()
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material]
      materials.forEach((material) => material.dispose())
    }
  })
}

export class PlatformPeople {
  readonly group = new THREE.Group()
  private actors: Actor[] = []
  private waiting: Actor[] = []
  exchangeBegun = false

  get finished() {
    return this.exchangeBegun && this.actors.every((actor) => actor.state === 'done' || actor.state === 'stay')
  }

  showWaiting(count: number, spots: THREE.Vector3[], face: THREE.Vector3, seed: number) {
    for (const actor of this.waiting) {
      this.group.remove(actor.mesh)
      disposeMesh(actor.mesh)
    }
    this.actors = this.actors.filter((actor) => !this.waiting.includes(actor))
    this.waiting = []
    this.exchangeBegun = false
    const rand = mulberry(seed)
    for (let i = 0; i < count; i++) {
      const mesh = makeCharacter(i, rand)
      const spot = spots[i % spots.length].clone()
      spot.add(new THREE.Vector3((rand() - 0.5) * 0.25, 0, (rand() - 0.5) * 0.2))
      mesh.position.copy(spot)
      mesh.rotation.y = Math.atan2(face.x - spot.x, face.z - spot.z)
      const actor: Actor = {
        mesh,
        state: 'wait',
        mode: 'board',
        from: spot.clone(),
        to: spot.clone(),
        baseY: spot.y,
        delay: 0,
        elapsed: 0,
        dur: 1,
        phase: rand() * Math.PI * 2,
      }
      this.group.add(mesh)
      this.waiting.push(actor)
      this.actors.push(actor)
    }
  }

  beginBoarding(door: THREE.Vector3, startDelay: number) {
    this.exchangeBegun = true
    this.waiting.forEach((actor, index) => {
      actor.state = 'walk'
      actor.mode = 'board'
      actor.from.copy(actor.mesh.position)
      actor.to.copy(door)
      actor.to.z += (index - this.waiting.length / 2) * 0.18
      actor.delay = startDelay + index * 0.55
      actor.elapsed = 0
      actor.dur = Math.max(1.4, actor.from.distanceTo(actor.to) / 1.15)
    })
    this.waiting = []
  }

  receiveAlighter(mesh: THREE.Object3D, spot: THREE.Vector3, delay = 0) {
    if (mesh.parent !== this.group) this.group.add(mesh)
    mesh.visible = true
    const from = mesh.position.clone()
    const to = spot.clone()
    const dur = Math.max(1.45, from.distanceTo(to) / 1.15)
    const actor: Actor = {
      mesh,
      state: 'walk',
      mode: 'alight',
      from,
      to,
      baseY: from.y,
      delay,
      elapsed: 0,
      dur,
      phase: Math.atan2(to.x - from.x, to.z - from.z),
    }
    this.actors.push(actor)
  }

  takeArriving(): THREE.Object3D | null {
    const index = this.actors.findIndex((actor) => actor.mode === 'board' && actor.state === 'arrive')
    if (index < 0) return null
    const actor = this.actors[index]
    this.actors.splice(index, 1)
    if (actor.mesh.parent === this.group) this.group.remove(actor.mesh)
    return actor.mesh
  }

  update(dt: number, time: number) {
    const kept: Actor[] = []
    for (const actor of this.actors) {
      if (actor.state === 'done') {
        this.group.remove(actor.mesh)
        disposeMesh(actor.mesh)
        continue
      }
      kept.push(actor)
      if (actor.state === 'wait' || actor.state === 'stay') {
        actor.mesh.position.y = actor.baseY + Math.sin(time * 3.2 + actor.phase) * 0.04
        continue
      }
      actor.elapsed += dt
      const t = THREE.MathUtils.clamp((actor.elapsed - actor.delay) / actor.dur, 0, 1)
      if (t <= 0) continue
      const k = t * t * (3 - 2 * t)
      actor.mesh.position.lerpVectors(actor.from, actor.to, k)
      actor.mesh.position.y += Math.abs(Math.sin(actor.elapsed * 12)) * 0.07
      const dx = actor.to.x - actor.from.x
      const dz = actor.to.z - actor.from.z
      if (dx * dx + dz * dz > 0.0001) actor.mesh.rotation.y = Math.atan2(dx, dz)
      if (t >= 1) {
        actor.mesh.position.copy(actor.to)
        if (actor.mode === 'board') actor.state = 'arrive'
        else {
          actor.state = 'stay'
          actor.baseY = actor.to.y
          actor.mesh.rotation.y = Math.atan2(actor.from.x - actor.to.x, actor.from.z - actor.to.z)
        }
      }
    }
    this.actors = kept
  }
}
