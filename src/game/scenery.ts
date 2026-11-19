import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { LAYOUT } from './tuning'
import type { ThemeId } from './routes'
import type { BuiltRoute } from './routebuild'
import { trackFromPoints, type Frame, type Track } from './track'
import { createTrain, type TrainVisual } from './train'
import { PlatformPeople } from './passengers'

export interface Live {
  update(dt: number, time: number): void
}

export interface WorldBundle {
  train: TrainVisual
  people: PlatformPeople
  blob: THREE.Mesh
  lives: Live[]
  labels: CSS2DObject[]
}

interface Palette {
  sky: number
  fog: number
  ground: number
  hemiSky: number
  hemiGround: number
  sun: number
  platform: number
  roof: number
  ballast: number
  water: number
}

const PALETTE: Record<ThemeId, Palette> = {
  park: {
    sky: 0x9ed4f2,
    fog: 0xd2eaf8,
    ground: 0x7dce6a,
    hemiSky: 0xfff7e2,
    hemiGround: 0x67b85a,
    sun: 0xffe27a,
    platform: 0xfff4c9,
    roof: 0xff7b88,
    ballast: 0xd2c0a4,
    water: 0x49c6ff,
  },
  city: {
    sky: 0xb4d4ea,
    fog: 0xd8e8f4,
    ground: 0xd4d8dc,
    hemiSky: 0xf6f8fb,
    hemiGround: 0xb7c0c6,
    sun: 0xfff3dc,
    platform: 0xf3f1ea,
    roof: 0x4d7dff,
    ballast: 0x3a3f46,
    water: 0x9ec4d4,
  },
  coast: {
    sky: 0xa6d6f2,
    fog: 0xdaf0f8,
    ground: 0xf1d3a4,
    hemiSky: 0xfff4dc,
    hemiGround: 0xe4c48e,
    sun: 0xffb15e,
    platform: 0xfff8ef,
    roof: 0x2f9bff,
    ballast: 0xe6d2ae,
    water: 0x3db7ff,
  },
}

const FLOWER_COLORS = [0xff5d8f, 0xffd24a, 0xff8a3d, 0xb07cff, 0xffffff, 0xff7eb3, 0xfff1a0, 0x7ad3ff]
const AWNINGS = [0xff5d73, 0x4c8dff, 0xffd24a, 0x2ec98a, 0xff8a3d]
const UP = new THREE.Vector3(0, 1, 0)

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function lambert(color: number, extra?: THREE.MeshLambertMaterialParameters) {
  return new THREE.MeshLambertMaterial({ color, ...extra })
}

function phong(color: number, extra?: THREE.MeshPhongMaterialParameters) {
  return new THREE.MeshPhongMaterial({ color, specular: 0x2a2a2a, shininess: 16, ...extra })
}

function contactMaterial(opacity = 0.2) {
  return new THREE.MeshBasicMaterial({
    color: 0x1a2230,
    transparent: true,
    opacity,
    depthWrite: false,
  })
}

function shadowGeo() {
  const geo = new THREE.CircleGeometry(1, 16)
  geo.rotateX(-Math.PI / 2)
  return geo
}

function addShadows(parent: THREE.Object3D, matrices: THREE.Matrix4[], opacity = 0.2) {
  addInstances(parent, shadowGeo(), contactMaterial(opacity), matrices)
}

type FacadeStyle = 'office' | 'terra' | 'glass' | 'banded' | 'pastel'

function facadeMaterial(style: FacadeStyle, wall: number, windowColor: number, frame: number) {
  const glass = style === 'glass'
  const mat = new THREE.MeshPhongMaterial({
    color: 0xffffff,
    specular: glass ? 0xb7e0f5 : 0x2c2c2c,
    shininess: glass ? 72 : 14,
  })
  const styleId = style === 'office' ? 0 : style === 'terra' ? 1 : style === 'glass' ? 2 : style === 'banded' ? 3 : 4
  const cellW = glass ? 0.72 : style === 'terra' ? 1.05 : style === 'banded' ? 1.2 : 0.9
  const cellH = style === 'banded' ? 0.82 : glass ? 1.05 : 1.15
  const marginBot = style === 'glass' ? 0.55 : 1.05
  const wallC = new THREE.Color(wall)
  const winC = new THREE.Color(windowColor)
  const frameC = new THREE.Color(frame)
  mat.userData.facade = true
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStyle = { value: styleId }
    shader.uniforms.uWall = { value: wallC }
    shader.uniforms.uWindow = { value: winC }
    shader.uniforms.uFrame = { value: frameC }
    shader.uniforms.uCell = { value: new THREE.Vector2(cellW, cellH) }
    shader.uniforms.uMarginBot = { value: marginBot }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLocalPos;
        varying vec3 vInstScale;
        varying vec3 vObjNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLocalPos = position;
        vObjNormal = normal;
        #ifdef USE_INSTANCING
          vInstScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        #else
          vInstScale = vec3(1.0);
        #endif`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uStyle;
        uniform vec3 uWall;
        uniform vec3 uWindow;
        uniform vec3 uFrame;
        uniform vec2 uCell;
        uniform float uMarginBot;
        varying vec3 vLocalPos;
        varying vec3 vInstScale;
        varying vec3 vObjNormal;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 n = normalize(vObjNormal);
          float isRoof = step(0.6, abs(n.y));
          float isXFace = step(0.6, abs(n.x));
          vec3 meters = vLocalPos * vInstScale;
          float halfW = mix(vInstScale.x, vInstScale.z, isXFace) * 0.5;
          float u = mix(meters.x, meters.z, isXFace);
          float v = meters.y;
          float height = vInstScale.y;
          vec3 wall = uWall;
          #ifdef USE_COLOR
            wall = vColor;
          #endif
          #ifdef USE_INSTANCING_COLOR
            wall = vColor;
          #endif
          vec3 albedo = wall;
          if (isRoof > 0.5) {
            albedo = wall * 0.94;
          } else if (abs(n.y) < 0.6) {
            float marginX = 0.26;
            float marginTop = 0.2;
            float fx = (u + halfW - marginX) / uCell.x;
            float fy = (v - uMarginBot) / uCell.y;
            bool inside = fx >= 0.0 && fy >= 0.0 && v < height - marginTop && (u + halfW) <= (halfW * 2.0 - marginX);
            if (uStyle < 0.5 || uStyle > 3.5) {
              if (inside) {
                float lx = fract(fx);
                float ly = fract(fy);
                float fw = 0.15;
                if (lx > fw && lx < 1.0 - fw && ly > fw && ly < 1.0 - fw) {
                  albedo = uWindow;
                } else {
                  albedo = uFrame;
                }
              }
            } else if (uStyle < 1.5) {
              if (inside) {
                float lx = fract(fx);
                float ly = fract(fy);
                if (lx > 0.28 && lx < 0.72 && ly > 0.28 && ly < 0.78) {
                  albedo = uWindow;
                } else if (lx > 0.18 && lx < 0.82 && ly > 0.18 && ly < 0.88) {
                  albedo = uFrame;
                }
              }
            } else if (uStyle < 2.5) {
              float gx = (u + halfW) / uCell.x;
              float gy = v / uCell.y;
              float lx = fract(gx);
              float ly = fract(gy);
              float sky = clamp(v / max(height, 0.001), 0.0, 1.0);
              vec3 glassCol = mix(uWindow * 0.62, uWindow * 1.18, sky);
              glassCol += vec3(0.14, 0.18, 0.22) * smoothstep(0.22, 0.0, abs(lx - 0.38));
              if (lx < 0.07 || ly < 0.07 || ly > 0.93) {
                albedo = uFrame;
              } else {
                albedo = glassCol;
              }
            } else {
              float gy = v / uCell.y;
              float ly = fract(gy);
              if (v > 0.45 && ly > 0.42 && ly < 0.86) {
                albedo = uWindow;
              }
            }
          }
          diffuseColor.rgb = albedo;
        }`,
      )
  }
  mat.customProgramCacheKey = () => `facade-grid-v1-${styleId}`
  return mat
}


function compose(p: THREE.Vector3, q: THREE.Quaternion, sx: number, sy: number, sz: number) {
  return new THREE.Matrix4().compose(p, q, new THREE.Vector3(sx, sy, sz))
}

function addInstances(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  colors?: THREE.Color[],
) {
  if (!matrices.length) return
  const mesh = new THREE.InstancedMesh(geo, material, matrices.length)
  matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
  if (colors) colors.forEach((color, index) => mesh.setColorAt(index, color))
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  mesh.frustumCulled = false
  parent.add(mesh)
}

function ribbon(track: Track, centerOffset: number, halfWidth: number, y: number, step = 2) {
  const count = Math.max(1, Math.ceil(track.totalLength / step))
  const positions: number[] = []
  const indices: number[] = []
  const uvs: number[] = []
  for (let i = 0; i <= count; i++) {
    const frame = track.sampleAt(Math.min(track.totalLength, i * step))
    const center = frame.position.clone().addScaledVector(frame.right, centerOffset)
    const left = center.clone().addScaledVector(frame.right, -halfWidth)
    const right = center.clone().addScaledVector(frame.right, halfWidth)
    left.y = y
    right.y = y
    const u = (i * step) / 10
    positions.push(left.x, left.y, left.z, right.x, right.y, right.z)
    uvs.push(u, 0, u, 1)
  }
  for (let i = 0; i < count; i++) {
    const o = i * 2
    indices.push(o, o + 2, o + 1, o + 1, o + 2, o + 3)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

function walk(
  track: Track,
  rand: () => number,
  spacing: number,
  stations: number[],
  skip: number,
  fn: (frame: Frame, side: number) => void,
) {
  let d = 14
  while (d < track.totalLength - 14) {
    if (!stations.some((station) => Math.abs(station - d) < skip)) {
      fn(track.sampleAt(d), rand() < 0.5 ? -1 : 1)
    }
    d += spacing * (0.72 + rand() * 0.55)
  }
}
function canvasTexture(size: number, paint: (ctx: CanvasRenderingContext2D, size: number) => void, repeat: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建地面贴图')
  paint(ctx, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeat, repeat)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

function hexFill(ctx: CanvasRenderingContext2D, color: number, alpha = 1) {
  const c = new THREE.Color(color)
  ctx.fillStyle = `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${alpha})`
}

function groundTexture(base: number, kind: ThemeId, seed: number) {
  const rand = rng(seed)
  return canvasTexture(256, (ctx, size) => {
    hexFill(ctx, base)
    ctx.fillRect(0, 0, size, size)
    for (let i = 0; i < 90; i++) {
      const shade = new THREE.Color(base)
      shade.offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.1, (rand() - 0.5) * 0.09)
      hexFill(ctx, shade.getHex(), 0.4)
      ctx.beginPath()
      ctx.ellipse(rand() * size, rand() * size, 10 + rand() * 42, 8 + rand() * 30, rand() * 6, 0, Math.PI * 2)
      ctx.fill()
    }
    if (kind === 'city') {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'
      ctx.lineWidth = 1
      for (let i = 0; i <= 8; i++) {
        ctx.beginPath()
        ctx.moveTo(i * 32, 0)
        ctx.lineTo(i * 32, size)
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(0, i * 32)
        ctx.lineTo(size, i * 32)
        ctx.stroke()
      }
    } else if (kind === 'coast') {
      for (let i = 0; i < 12; i++) {
        const shade = new THREE.Color(base)
        shade.offsetHSL(0.02, 0, (i % 2 ? 0.07 : -0.04))
        hexFill(ctx, shade.getHex(), 0.22)
        ctx.fillRect(0, i * 22 + rand() * 6, size, 7 + rand() * 6)
      }
    } else {
      for (let i = 0; i < 80; i++) {
        ctx.fillStyle = ['#ff7eb3', '#ffd24a', '#ffffff', '#89e08a'][i % 4]
        ctx.globalAlpha = 0.32
        ctx.fillRect(rand() * size, rand() * size, 1.6, 1.6)
        ctx.globalAlpha = 1
      }
    }
  }, kind === 'city' ? 56 : 70)
}

function waterTexture(color: number, seed: number) {
  const rand = rng(seed)
  return canvasTexture(128, (ctx, size) => {
    hexFill(ctx, color)
    ctx.fillRect(0, 0, size, size)
    for (let i = 0; i < 24; i++) {
      const shade = new THREE.Color(color)
      shade.offsetHSL(0, 0, (rand() - 0.4) * 0.14)
      hexFill(ctx, shade.getHex(), 0.35)
      ctx.beginPath()
      ctx.ellipse(rand() * size, rand() * size, 16 + rand() * 30, 3 + rand() * 5, rand() * 0.6, 0, Math.PI * 2)
      ctx.fill()
    }
  }, 14)
}

function addSky(scene: THREE.Scene, palette: Palette) {
  const geo = new THREE.SphereGeometry(420, 20, 14)
  const colors = new Float32Array(geo.getAttribute('position').count * 3)
  const top = new THREE.Color(palette.sky)
  const mid = new THREE.Color(palette.fog)
  const bottom = new THREE.Color(palette.fog).lerp(new THREE.Color(0xeaf2f8), 0.4)
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 420
    const t = THREE.MathUtils.clamp(y * 0.85 + 0.2, 0, 1)
    const c = y < 0 ? mid.clone().lerp(bottom, Math.min(1, -y * 1.4)) : mid.clone().lerp(top, t)
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const sky = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }),
  )
  sky.renderOrder = -1
  scene.add(sky)
}

function applyAtmosphere(scene: THREE.Scene, palette: Palette, sunX = 70) {
  scene.background = new THREE.Color(palette.fog)
  scene.fog = new THREE.Fog(palette.fog, 110, 360)
  scene.add(new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, 1.16))
  const sun = new THREE.DirectionalLight(0xfff6ea, 1.02)
  sun.position.set(sunX, 110, 48)
  scene.add(sun)
  const fill = new THREE.DirectionalLight(0xdce8f4, 0.62)
  fill.position.set(-48, 48, -28)
  scene.add(fill)
  const rim = new THREE.DirectionalLight(0xffe8cc, 0.12)
  rim.position.set(20, 24, -80)
  scene.add(rim)
  addSky(scene, palette)
  const disc = new THREE.Mesh(new THREE.SphereGeometry(11, 16, 12), new THREE.MeshBasicMaterial({ color: palette.sun, fog: false }))
  disc.position.set(sunX + 20, palette === PALETTE.coast ? 42 : 68, -50)
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(18, 12, 10),
    new THREE.MeshBasicMaterial({ color: palette.sun, transparent: true, opacity: 0.22, depthWrite: false, fog: false }),
  )
  glow.position.copy(disc.position)
  scene.add(disc, glow)
}

function cloudGeo() {
  const a = new THREE.SphereGeometry(1, 8, 6)
  const b = new THREE.SphereGeometry(0.72, 8, 6)
  b.translate(0.78, -0.08, 0.12)
  const c = new THREE.SphereGeometry(0.66, 8, 6)
  c.translate(-0.74, -0.12, -0.1)
  const d = new THREE.SphereGeometry(0.5, 8, 6)
  d.translate(0.12, 0.38, 0.04)
  const geo = mergeGeometries([a, b, c, d], false)
  a.dispose()
  b.dispose()
  c.dispose()
  d.dispose()
  return geo ?? new THREE.SphereGeometry(1, 8, 6)
}

function addClouds(scene: THREE.Scene, lives: Live[], spread: number) {
  const geo = cloudGeo()
  const mat = lambert(0xffffff)
  const bases: THREE.Vector3[] = []
  const scales: number[] = []
  const mesh = new THREE.InstancedMesh(geo, mat, 9)
  for (let i = 0; i < 9; i++) {
    const base = new THREE.Vector3((i - 4) * spread * 0.28, 52 + (i % 3) * 6, (i - 4) * spread * 0.16)
    bases.push(base)
    scales.push(6 + (i % 4) * 2)
    mesh.setMatrixAt(i, compose(base, new THREE.Quaternion(), scales[i], scales[i] * 0.62, scales[i]))
  }
  mesh.instanceMatrix.needsUpdate = true
  mesh.frustumCulled = false
  scene.add(mesh)
  const matrix = new THREE.Matrix4()
  lives.push({
    update(_dt, time) {
      bases.forEach((base, index) => {
        const p = base.clone()
        p.x += Math.sin(time * 0.12 + index) * 3
        matrix.compose(p, new THREE.Quaternion(), new THREE.Vector3(scales[index], scales[index] * 0.62, scales[index]))
        mesh.setMatrixAt(index, matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
    },
  })
}

function addGround(scene: THREE.Scene, palette: Palette, kind: ThemeId, track: Track, rand: () => number) {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1800, 1800),
    new THREE.MeshLambertMaterial({ map: groundTexture(palette.ground, kind, kind === 'park' ? 11 : kind === 'city' ? 29 : 47) }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = 0
  scene.add(ground)
  const patches: THREE.Matrix4[] = []
  const colors: THREE.Color[] = []
  walk(track, rand, 26, [], 0, (frame, side) => {
    const patchSide = kind === 'coast' ? 1 : side
    const p = frame.position.clone().addScaledVector(frame.right, (14 + rand() * 24) * patchSide)
    p.y = 0.015
    const s = 4.5 + rand() * 8
    patches.push(compose(p, new THREE.Quaternion().setFromAxisAngle(UP, rand() * 6), s, 0.04, s * 0.75))
    const color = new THREE.Color(palette.ground)
    color.offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.09)
    colors.push(color)
  })
  addInstances(scene, new THREE.SphereGeometry(1, 8, 6), lambert(0xffffff), patches, colors)
}
function asphaltTexture() {
  const rand = rng(91)
  return canvasTexture(256, (ctx, size) => {
    hexFill(ctx, 0x3a3f46)
    ctx.fillRect(0, 0, size, size)
    for (let i = 0; i < 1800; i++) {
      hexFill(ctx, rand() > 0.5 ? 0x32373e : 0x454b52, 0.4)
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2)
    }
  }, 9)
}

function addDashes(scene: THREE.Scene, track: Track, offset: number, stations: number[]) {
  const matrices: THREE.Matrix4[] = []
  const dash = 2
  const gap = 2.2
  let d = 8
  while (d < track.totalLength - 8) {
    if (!stations.some((station) => Math.abs(station - d) < 12)) {
      const frame = track.sampleAt(d + dash * 0.5)
      const p = frame.position.clone().addScaledVector(frame.right, offset)
      p.y = 0.036
      matrices.push(compose(p, frame.quat, 0.1, 0.012, dash))
    }
    d += dash + gap
  }
  addInstances(scene, new THREE.BoxGeometry(1, 1, 1), lambert(0xf4f4f2), matrices)
}

function addTrack(scene: THREE.Scene, track: Track, palette: Palette, road: boolean, stations: number[]) {
  if (road) {
    const asphalt = new THREE.MeshLambertMaterial({ map: asphaltTexture(), color: 0xffffff })
    scene.add(new THREE.Mesh(ribbon(track, 0, 6.0, 0.02, 2), asphalt))
    const tramLane = new THREE.Mesh(ribbon(track, 0, 2.15, 0.025, 2), lambert(0x32373e))
    scene.add(tramLane)
    const walkMat = phong(0xe8e6e0, { shininess: 8, specular: 0x111111 })
    scene.add(new THREE.Mesh(ribbon(track, -7.15, 1.15, 0.08, 2), walkMat))
    scene.add(new THREE.Mesh(ribbon(track, 7.15, 1.15, 0.08, 2), walkMat))
    const curb = phong(0xf0eee8, { shininess: 8, specular: 0x111111 })
    scene.add(new THREE.Mesh(ribbon(track, -5.98, 0.12, 0.105, 2), curb))
    scene.add(new THREE.Mesh(ribbon(track, 5.98, 0.12, 0.105, 2), curb))
    const edge = lambert(0xf5f5f3)
    scene.add(new THREE.Mesh(ribbon(track, -5.55, 0.06, 0.034, 2), edge))
    scene.add(new THREE.Mesh(ribbon(track, 5.55, 0.06, 0.034, 2), edge))
    addDashes(scene, track, -3.35, stations)
    addDashes(scene, track, 3.35, stations)
  } else {
    scene.add(new THREE.Mesh(ribbon(track, 0, 2.45, 0.05, 2), lambert(new THREE.Color(palette.ballast).offsetHSL(0, 0, -0.08).getHex())))
    scene.add(new THREE.Mesh(ribbon(track, 0, 2.05, 0.07, 2), lambert(palette.ballast)))
  }
  if (road) {
    const groove = lambert(0x2a2e33)
    scene.add(new THREE.Mesh(ribbon(track, -0.8, 0.22, 0.032, 1.5), groove))
    scene.add(new THREE.Mesh(ribbon(track, 0.8, 0.22, 0.032, 1.5), groove))
  }
  const railMat = new THREE.MeshPhongMaterial({ color: 0x8b97a4, specular: 0xe8eef6, shininess: 48 })
  const shine = new THREE.MeshPhongMaterial({ color: 0xd5dee8, specular: 0xffffff, shininess: 80 })
  const step = 1.35
  const count = Math.max(1, Math.floor(track.totalLength / step))
  const railH = road ? 0.09 : 0.11
  const railW = road ? 0.15 : 0.13
  const railY = road ? 0.07 : 0.24
  const shineH = 0.03
  const shineY = railY + railH / 2 + shineH / 2 - 0.005
  const rails = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), railMat, count * 2)
  const caps = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), shine, count * 2)
  rails.frustumCulled = false
  caps.frustumCulled = false
  let n = 0
  for (let i = 0; i < count; i++) {
    const frame = track.sampleAt(Math.min(track.totalLength, i * step + step * 0.5))
    for (const side of [-0.8, 0.8]) {
      const p = frame.position.clone().addScaledVector(frame.right, side)
      p.y = railY
      rails.setMatrixAt(n, compose(p, frame.quat, railW, railH, step + 0.05))
      const cap = p.clone()
      cap.y = shineY
      caps.setMatrixAt(n, compose(cap, frame.quat, railW * 0.55, shineH, step + 0.05))
      n += 1
    }
  }
  rails.instanceMatrix.needsUpdate = true
  caps.instanceMatrix.needsUpdate = true
  scene.add(rails, caps)
  if (!road) {
    const count = Math.max(1, Math.floor(track.totalLength / 1.65))
    const sleeper = new THREE.BoxGeometry(1.95, 0.09, 0.3)
    const mesh = new THREE.InstancedMesh(sleeper, lambert(0xffffff), count)
    const wood = new THREE.Color(0x8d5a34)
    for (let i = 0; i < count; i++) {
      const frame = track.sampleAt(i * 1.65)
      const p = frame.position.clone()
      p.y = 0.15
      mesh.setMatrixAt(i, compose(p, frame.quat, 1, 1, 1))
      const color = wood.clone()
      color.offsetHSL(0, 0, ((i * 17) % 9) * 0.015 - 0.06)
      mesh.setColorAt(i, color)
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.frustumCulled = false
    scene.add(mesh)
  }
}


function addPad(scene: THREE.Scene, frame: Frame, length: number, color: number, y: number) {
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.045, length),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false }),
  )
  pad.position.copy(frame.position)
  pad.position.y = y
  pad.quaternion.copy(frame.quat)
  scene.add(pad)
}
function addStation(scene: THREE.Scene, frame: Frame, palette: Palette, name: string, labels: CSS2DObject[], withLabel = true) {
  const group = new THREE.Group()
  group.position.copy(frame.position).addScaledVector(frame.right, LAYOUT.platformOffset)
  group.quaternion.copy(frame.quat)
  const platform = new THREE.Mesh(
    new THREE.BoxGeometry(LAYOUT.platformWidth, LAYOUT.platformHeight, LAYOUT.platformLength),
    lambert(palette.platform),
  )
  platform.position.y = LAYOUT.platformHeight / 2
  group.add(platform)
  const shade = new THREE.Mesh(shadowGeo(), contactMaterial(0.18))
  shade.position.y = 0.02
  shade.scale.set(LAYOUT.platformWidth * 0.7, 1, LAYOUT.platformLength * 0.52)
  group.add(shade)
  const coping = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.08, LAYOUT.platformLength + 0.1),
    lambert(0xe6d5b0),
  )
  coping.position.set(LAYOUT.platformWidth / 2 - 0.08, LAYOUT.platformHeight + 0.04, 0)
  group.add(coping)
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, LAYOUT.platformLength + 0.2), lambert(0xffd24a))
  stripe.position.set(-LAYOUT.platformWidth / 2 + 0.14, LAYOUT.platformHeight + 0.03, 0)
  group.add(stripe)
  const inner = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, LAYOUT.platformLength - 1.2), lambert(0xfff6d2))
  inner.position.set(-LAYOUT.platformWidth / 2 + 0.42, LAYOUT.platformHeight + 0.03, 0)
  group.add(inner)
  const fascia = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, LAYOUT.platformHeight, LAYOUT.platformLength),
    lambert(0xe8dcc0),
  )
  fascia.position.set(-LAYOUT.platformWidth / 2 - 0.02, LAYOUT.platformHeight / 2, 0)
  group.add(fascia)

  const roofY = 3.15
  const pillarMat = lambert(0xfffaf4)
  const pillarGeo = new THREE.BoxGeometry(0.22, roofY - LAYOUT.platformHeight, 0.22)
  const capGeo = new THREE.BoxGeometry(0.32, 0.08, 0.32)
  const baseGeo = new THREE.BoxGeometry(0.34, 0.1, 0.34)
  for (const z of [-8.2, 8.2]) {
    for (const x of [-1.35, 1.35]) {
      const pillar = new THREE.Mesh(pillarGeo, pillarMat)
      pillar.position.set(x, LAYOUT.platformHeight + (roofY - LAYOUT.platformHeight) / 2, z)
      const cap = new THREE.Mesh(capGeo, pillarMat)
      cap.position.set(x, roofY - 0.05, z)
      const base = new THREE.Mesh(baseGeo, pillarMat)
      base.position.set(x, LAYOUT.platformHeight + 0.05, z)
      group.add(pillar, cap, base)
    }
  }
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(LAYOUT.platformWidth + 0.9, 0.18, LAYOUT.platformLength + 0.8),
    lambert(palette.roof),
  )
  roof.position.y = roofY
  const ridge = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.14, LAYOUT.platformLength + 1),
    lambert(new THREE.Color(palette.roof).offsetHSL(0, 0, -0.08).getHex()),
  )
  ridge.position.y = roofY + 0.14
  group.add(roof, ridge)
  const beamMat = lambert(0xfff6ea)
  for (const z of [-8, -4, 0, 4, 8]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(LAYOUT.platformWidth + 0.6, 0.08, 0.1), beamMat)
    beam.position.set(0, roofY - 0.14, z)
    group.add(beam)
  }
  const lampMat = new THREE.MeshLambertMaterial({ color: 0xfff3c4, emissive: 0xffe08a, emissiveIntensity: 0.7 })
  for (const z of [-6.2, 0, 6.2]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), lampMat)
    lamp.position.set(0, roofY - 0.34, z)
    group.add(lamp)
  }

  const wood = lambert(0xd0894e)
  const woodDark = lambert(0xb06c38)
  for (const z of [-4.2, 4.2]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.1, 1.55), wood)
    seat.position.set(0.85, LAYOUT.platformHeight + 0.4, z)
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 1.55), wood)
    back.position.set(1.16, LAYOUT.platformHeight + 0.62, z)
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.28, 0.12), woodDark)
    leg.position.set(0.85, LAYOUT.platformHeight + 0.18, z)
    group.add(seat, back, leg)
  }

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.35, 8), lambert(0x5c6b7a))
  post.position.set(1.25, LAYOUT.platformHeight + 1.18, -9.4)
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.58, 0.08), lambert(palette.roof))
  board.position.set(1.25, LAYOUT.platformHeight + 2.18, -9.4)
  const boardFace = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.42, 0.04), lambert(0xfffaf4))
  boardFace.position.set(1.25, LAYOUT.platformHeight + 2.18, -9.35)
  const bin = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.18, 0.48, 8), lambert(0x3ec98a))
  bin.position.set(1.2, LAYOUT.platformHeight + 0.26, 8.7)
  const binLid = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.06, 8), lambert(0x2a9d72))
  binLid.position.set(1.2, LAYOUT.platformHeight + 0.52, 8.7)
  const pot = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.26, 0.7), wood)
  pot.position.set(1.25, LAYOUT.platformHeight + 0.15, 0)
  const plant = new THREE.Mesh(new THREE.SphereGeometry(0.38, 8, 6), lambert(0x3cba55))
  plant.position.set(1.25, LAYOUT.platformHeight + 0.52, 0)
  const kiosk = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.25, 0.18), lambert(0x4d7dff))
  kiosk.position.set(1.25, LAYOUT.platformHeight + 0.66, 6.5)
  const kioskFace = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.7, 0.04), lambert(0xfff6d2))
  kioskFace.position.set(1.25, LAYOUT.platformHeight + 0.82, 6.6)
  const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 14), lambert(0xfffaf4))
  clock.rotation.x = Math.PI / 2
  clock.position.set(0, roofY - 0.28, 0)
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.02, 0.14), lambert(0x243047))
  hand.position.set(0, roofY - 0.24, 0.04)
  group.add(post, board, boardFace, bin, binLid, pot, plant, kiosk, kioskFace, clock, hand)

  if (withLabel) {
    const div = document.createElement('div')
    div.className = 'station-label'
    div.textContent = name
    const label = new CSS2DObject(div)
    label.position.set(0, roofY + 0.85, 0)
    group.add(label)
    labels.push(label)
  }
  scene.add(group)
}

function addGate(scene: THREE.Scene, frame: Frame) {
  const group = new THREE.Group()
  group.position.copy(frame.position)
  group.quaternion.copy(frame.quat)
  const mat = lambert(0xffd24a)
  const dark = lambert(0xe8a82a)
  for (const x of [-2.15, 2.15]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.3, 0.24), mat)
    post.position.set(x, 1.65, 0)
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.34), dark)
    cap.position.set(x, 3.35, 0)
    const light = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 8, 6),
      new THREE.MeshLambertMaterial({ color: 0xfff3c4, emissive: 0xffe08a, emissiveIntensity: 0.65 }),
    )
    light.position.set(x, 2.55, 0.16)
    group.add(post, cap, light)
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.24, 0.24), mat)
  bar.position.y = 3.25
  const sign = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 0.08), lambert(0xff7b88))
  sign.position.set(0, 2.85, 0)
  const face = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.32, 0.04), lambert(0xfffaf4))
  face.position.set(0, 2.85, 0.05)
  group.add(bar, sign, face)
  scene.add(group)
}

function addCrosswalk(scene: THREE.Scene, frame: Frame) {
  const mat = lambert(0xfffaf4)
  for (let i = 0; i < 6; i++) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.02, 0.34), mat)
    stripe.position.copy(frame.position).addScaledVector(frame.tangent, -5.2 + i * 0.52)
    stripe.position.y = 0.034
    stripe.quaternion.copy(frame.quat)
    scene.add(stripe)
  }
}
function trunkGeo() {
  const geo = new THREE.CylinderGeometry(0.16, 0.24, 1, 7)
  geo.translate(0, 0.5, 0)
  return geo
}

const TREE_GREENS = [0x6fbf4a, 0x87c95a, 0x5aaa48, 0x7ab84a]
const TREE_AUTUMN = [0xc5cf55, 0xe8c04a, 0xe89b3c, 0xd4a03a, 0xc98a3a]

function addTreeShadows(scene: THREE.Scene, points: THREE.Vector3[], scale = 1) {
  const matrices = points.map((p) => {
    const at = p.clone()
    at.y = 0.025
    return compose(at, new THREE.Quaternion(), 0.85 * scale, 1, 0.7 * scale)
  })
  addShadows(scene, matrices, 0.18)
}

function addTrees(scene: THREE.Scene, track: Track, stations: number[], rand: () => number, pines: boolean, seasonal = false) {
  const trunks: THREE.Matrix4[] = []
  const trunkColors: THREE.Color[] = []
  const rounds: THREE.Matrix4[] = []
  const roundColors: THREE.Color[] = []
  const cones: THREE.Matrix4[] = []
  const coneColors: THREE.Color[] = []
  const shadows: THREE.Vector3[] = []
  walk(track, rand, 12, stations, 15, (frame, side) => {
    const p = frame.position.clone().addScaledVector(frame.right, (11 + rand() * 6) * side)
    const h = 1.25 + rand() * 1.1
    const q = new THREE.Quaternion().setFromAxisAngle(UP, rand() * Math.PI)
    trunks.push(compose(p, q, 0.85 + rand() * 0.25, h, 0.85 + rand() * 0.25))
    trunkColors.push(new THREE.Color().setHSL(0.07, 0.38 + rand() * 0.12, 0.34 + rand() * 0.08))
    shadows.push(p)
    const s = 0.95 + rand() * 0.45
    const palette = seasonal && rand() > 0.45 ? TREE_AUTUMN : TREE_GREENS
    const leaf = new THREE.Color(palette[Math.floor(rand() * palette.length)])
    leaf.offsetHSL((rand() - 0.5) * 0.04, 0, (rand() - 0.5) * 0.06)
    if (pines && rand() > 0.5) {
      const layers = 2 + Math.floor(rand() * 2)
      for (let i = 0; i < layers; i++) {
        const top = p.clone()
        top.y = h + 0.1 + i * 0.72
        const k = s * (1.0 - i * 0.2)
        cones.push(compose(top, q, k, 1.15, k))
        coneColors.push(leaf.clone().offsetHSL(0, 0, -i * 0.04))
      }
    } else {
      const crown = p.clone()
      crown.y = h + s * 0.55
      rounds.push(compose(crown, q, s, s * 0.86, s))
      roundColors.push(leaf)
      const bump = crown.clone()
      bump.y += s * 0.22
      bump.addScaledVector(frame.tangent, (rand() - 0.5) * s * 0.18)
      rounds.push(compose(bump, q, s * 0.62, s * 0.5, s * 0.62))
      roundColors.push(leaf.clone().offsetHSL(0, 0, 0.05))
    }
  })
  addInstances(scene, trunkGeo(), lambert(0xffffff), trunks, trunkColors)
  addInstances(scene, new THREE.SphereGeometry(1, 10, 8), lambert(0xffffff), rounds, roundColors)
  const cone = new THREE.ConeGeometry(1, 1, 7)
  cone.translate(0, 0.5, 0)
  addInstances(scene, cone, lambert(0xffffff), cones, coneColors)
  addTreeShadows(scene, shadows, 1.15)
}

function addStreetTrees(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const trunks: THREE.Matrix4[] = []
  const trunkColors: THREE.Color[] = []
  const rounds: THREE.Matrix4[] = []
  const roundColors: THREE.Color[] = []
  const cypress: THREE.Matrix4[] = []
  const cypressColors: THREE.Color[] = []
  const shadows: THREE.Vector3[] = []
  const palette = [...TREE_GREENS, ...TREE_AUTUMN, ...TREE_AUTUMN]
  let d = 10
  while (d < track.totalLength - 10) {
    if (!stations.some((station) => Math.abs(station - d) < 14)) {
      for (const side of [-1, 1]) {
        const frame = track.sampleAt(d + (side > 0 ? 0 : 1.6))
        const p = frame.position.clone().addScaledVector(frame.right, 7.25 * side)
        const h = 1.15 + rand() * 0.35
        const q = new THREE.Quaternion().setFromAxisAngle(UP, rand() * Math.PI)
        const s = 0.95 + rand() * 0.28
        trunks.push(compose(p, q, 0.7, h, 0.7))
        trunkColors.push(new THREE.Color().setHSL(0.07, 0.36, 0.36 + rand() * 0.06))
        shadows.push(p)
        const leaf = new THREE.Color(palette[Math.floor(rand() * palette.length)])
        leaf.offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.05)
        const crown = p.clone()
        crown.y = h + s * 0.52
        rounds.push(compose(crown, q, s, s * 0.88, s))
        roundColors.push(leaf)
        const tuft = crown.clone()
        tuft.y += s * 0.2
        rounds.push(compose(tuft, q, s * 0.58, s * 0.48, s * 0.58))
        roundColors.push(leaf.clone().offsetHSL(0, 0, 0.06))
      }
    }
    d += 8.4 + rand() * 1.2
  }
  d = 18
  while (d < track.totalLength - 18) {
    if (!stations.some((station) => Math.abs(station - d) < 16) && rand() > 0.55) {
      const frame = track.sampleAt(d)
      const side = rand() < 0.5 ? -1 : 1
      for (let i = 0; i < 2; i++) {
        const p = frame.position
          .clone()
          .addScaledVector(frame.right, (16.5 + i * 1.1) * side)
          .addScaledVector(frame.tangent, (i - 0.5) * 1.4)
        const q = new THREE.Quaternion()
        const h = 2.6 + rand() * 0.8
        cypress.push(compose(p, q, 0.38 + rand() * 0.08, h, 0.38 + rand() * 0.08))
        cypressColors.push(new THREE.Color().setHSL(0.32, 0.42, 0.3 + rand() * 0.08))
        shadows.push(p)
      }
    }
    d += 22 + rand() * 10
  }
  addInstances(scene, trunkGeo(), lambert(0xffffff), trunks, trunkColors)
  addInstances(scene, new THREE.SphereGeometry(1, 10, 8), lambert(0xffffff), rounds, roundColors)
  const cone = new THREE.ConeGeometry(1, 1, 8)
  cone.translate(0, 0.5, 0)
  addInstances(scene, cone, lambert(0xffffff), cypress, cypressColors)
  addTreeShadows(scene, shadows, 0.95)
}


function addBushes(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const matrices: THREE.Matrix4[] = []
  const colors: THREE.Color[] = []
  walk(track, rand, 9, stations, 10, (frame, side) => {
    if (rand() > 0.72) return
    const p = frame.position.clone().addScaledVector(frame.right, (7.5 + rand() * 5) * side)
    const q = new THREE.Quaternion().setFromAxisAngle(UP, rand() * 6)
    const n = 2 + Math.floor(rand() * 2)
    for (let i = 0; i < n; i++) {
      const here = p.clone().addScaledVector(frame.tangent, (rand() - 0.5) * 1.1)
      here.y = 0.28 + rand() * 0.1
      const s = 0.42 + rand() * 0.38
      matrices.push(compose(here, q, s * 1.15, s * 0.7, s))
      colors.push(new THREE.Color().setHSL(0.28 + rand() * 0.08, 0.5 + rand() * 0.2, 0.32 + rand() * 0.14))
    }
  })
  addInstances(scene, new THREE.SphereGeometry(1, 8, 6), lambert(0xffffff), matrices, colors)
}

function addFlowers(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const matrices: THREE.Matrix4[] = []
  const colors: THREE.Color[] = []
  const stems: THREE.Matrix4[] = []
  walk(track, rand, 7, stations, 10, (frame, side) => {
    const n = 3 + Math.floor(rand() * 4)
    for (let i = 0; i < n; i++) {
      const p = frame.position
        .clone()
        .addScaledVector(frame.right, (8 + rand() * 9) * side)
        .addScaledVector(frame.tangent, (rand() - 0.5) * 5)
      const stem = p.clone()
      stem.y = 0
      const h = 0.16 + rand() * 0.1
      stems.push(compose(stem, new THREE.Quaternion(), 0.035, h, 0.035))
      p.y = h
      const s = 0.18 + rand() * 0.22
      matrices.push(compose(p, new THREE.Quaternion(), s, s * 0.5, s))
      colors.push(new THREE.Color(FLOWER_COLORS[Math.floor(rand() * FLOWER_COLORS.length)]))
    }
  })
  const stem = new THREE.CylinderGeometry(1, 1, 1, 5)
  stem.translate(0, 0.5, 0)
  addInstances(scene, stem, lambert(0x4a9a45), stems)
  addInstances(scene, new THREE.SphereGeometry(1, 7, 6), lambert(0xffffff), matrices, colors)
}
function addBuildings(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const styles: FacadeStyle[] = ['office', 'terra', 'glass', 'banded', 'pastel']
  const wallColors: Record<FacadeStyle, number[]> = {
    office: [0xf4f1ea, 0xe9e6de, 0xf7f4ee, 0xece8e0],
    terra: [0xe2673a, 0xd85a32, 0xef6e42, 0xc64f2c],
    glass: [0x8ec4e6, 0x7eb6dc, 0x97ccea],
    banded: [0xd45632, 0xc44c2c, 0xe06038],
    pastel: [0xffc9b8, 0xffe29a, 0xb8e0ff, 0xd9c4ff, 0xb8ebc6, 0xffd0e0],
  }
  const windowColors: Record<FacadeStyle, number> = {
    office: 0x2f4a66,
    terra: 0x2a3d52,
    glass: 0x6fb6e0,
    banded: 0x2a3142,
    pastel: 0x355872,
  }
  const frameColors: Record<FacadeStyle, number> = {
    office: 0xf8f6f1,
    terra: 0xf0e6dc,
    glass: 0xe8eef4,
    banded: 0xf2e6dc,
    pastel: 0xfffaf4,
  }
  const bodies: Record<FacadeStyle, THREE.Matrix4[]> = {
    office: [],
    terra: [],
    glass: [],
    banded: [],
    pastel: [],
  }
  const bodyColors: Record<FacadeStyle, THREE.Color[]> = {
    office: [],
    terra: [],
    glass: [],
    banded: [],
    pastel: [],
  }
  const plinths: THREE.Matrix4[] = []
  const roofs: THREE.Matrix4[] = []
  const roofColors: THREE.Color[] = []
  const ledges: THREE.Matrix4[] = []
  const doors: THREE.Matrix4[] = []
  const canopies: THREE.Matrix4[] = []
  const canopyColors: THREE.Color[] = []
  const rails: THREE.Matrix4[] = []
  const stairs: THREE.Matrix4[] = []
  const acs: THREE.Matrix4[] = []
  const tanks: THREE.Matrix4[] = []
  const planters: THREE.Matrix4[] = []
  const plants: THREE.Matrix4[] = []
  const plantColors: THREE.Color[] = []
  const shadows: THREE.Matrix4[] = []
  const box = new THREE.BoxGeometry(1, 1, 1)
  box.translate(0, 0.5, 0)

  const place = (frame: Frame, side: number, row: 'front' | 'back') => {
    const roll = rand()
    const style: FacadeStyle =
      roll < 0.34 ? 'office' : roll < 0.58 ? 'terra' : roll < 0.74 ? 'glass' : roll < 0.86 ? 'banded' : 'pastel'
    const cols = 4 + Math.floor(rand() * (row === 'back' ? 5 : 4))
    const floors = (row === 'back' ? 7 : 4) + Math.floor(rand() * (row === 'back' ? 7 : 6))
    const cell = style === 'glass' ? 0.72 : style === 'terra' ? 1.05 : 0.9
    const w = cols * cell
    const d = (3 + Math.floor(rand() * 3)) * cell
    const h = 1.05 + floors * (style === 'banded' ? 0.82 : style === 'glass' ? 1.05 : 1.15)
    const front = row === 'front' ? 8.55 : 18.5 + rand() * 3
    const p = frame.position.clone().addScaledVector(frame.right, (front + d * 0.5) * side)
    const q = frame.quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, (rand() - 0.5) * 0.06))
    const wall = wallColors[style][Math.floor(rand() * wallColors[style].length)]
    bodies[style].push(compose(p, q, w, h, d))
    bodyColors[style].push(new THREE.Color(wall))
    plinths.push(compose(p, q, w * 1.03, 0.28, d * 1.03))
    const roofP = p.clone()
    roofP.y = h
    const roofTint = style === 'terra' || style === 'banded' ? 0xf2ece4 : 0xf7f6f2
    roofs.push(compose(roofP, q, w * 1.02, 0.14, d * 1.02))
    roofColors.push(new THREE.Color(roofTint))
    shadows.push(compose(p.clone().setY(0.03), q, w * 0.62, 1, d * 0.62))

    if (style !== 'banded' && style !== 'glass') {
      const step = style === 'terra' ? 2 : 1
      for (let fl = step; fl < floors; fl += step) {
        const y = 1.05 + fl * 1.15
        if (y >= h - 0.3) break
        ledges.push(compose(p.clone().setY(y), q, w * 1.035, 0.06, d * 1.035))
      }
    }
    ledges.push(compose(p.clone().setY(h - 0.08), q, w * 1.05, 0.08, d * 1.05))

    const door = new THREE.Vector3(0, 0.1, d / 2 + 0.04).applyQuaternion(q).add(p)
    doors.push(compose(door, q, 0.7, 1.35, 0.08))
    if (rand() > 0.25) {
      const awn = new THREE.Vector3(0, 1.85, d / 2 + 0.38).applyQuaternion(q).add(p)
      canopies.push(compose(awn, q, Math.min(w * 0.55, 2.4), 0.08, 0.8))
      canopyColors.push(new THREE.Color(style === 'terra' || style === 'banded' ? 0xf0e6dc : AWNINGS[Math.floor(rand() * AWNINGS.length)]))
    }

    const railH = 0.18
    const yR = h + 0.14
    rails.push(compose(new THREE.Vector3(0, yR, d / 2 - 0.06).applyQuaternion(q).add(p), q, w * 0.98, railH, 0.05))
    rails.push(compose(new THREE.Vector3(0, yR, -d / 2 + 0.06).applyQuaternion(q).add(p), q, w * 0.98, railH, 0.05))
    rails.push(compose(new THREE.Vector3(w / 2 - 0.06, yR, 0).applyQuaternion(q).add(p), q, 0.05, railH, d * 0.98))
    rails.push(compose(new THREE.Vector3(-w / 2 + 0.06, yR, 0).applyQuaternion(q).add(p), q, 0.05, railH, d * 0.98))

    if (rand() > 0.25) {
      const stair = new THREE.Vector3((rand() - 0.5) * w * 0.45, h, (rand() - 0.5) * d * 0.45).applyQuaternion(q)
      stair.add(p)
      stairs.push(compose(stair, q, 1.15 + rand() * 0.4, 1.3 + rand() * 1.1, 1.15 + rand() * 0.3))
    }
    const acCount = 1 + Math.floor(rand() * 3)
    for (let i = 0; i < acCount; i++) {
      const ac = new THREE.Vector3((rand() - 0.5) * w * 0.5, h, (rand() - 0.5) * d * 0.5).applyQuaternion(q).add(p)
      acs.push(compose(ac, q, 0.7 + rand() * 0.25, 0.35 + rand() * 0.15, 0.85 + rand() * 0.25))
    }
    if (rand() > 0.45) {
      const tank = new THREE.Vector3((rand() - 0.5) * w * 0.35, h, (rand() - 0.5) * d * 0.35).applyQuaternion(q).add(p)
      tanks.push(compose(tank, q, 0.7, 0.7 + rand() * 0.3, 0.7))
    }
    if (rand() > 0.4) {
      for (let i = 0; i < 2; i++) {
        const plan = new THREE.Vector3((rand() - 0.5) * w * 0.6, h, (d / 2 - 0.35) * (i ? 1 : -1)).applyQuaternion(q).add(p)
        planters.push(compose(plan, q, 0.55, 0.22, 0.55))
        plants.push(compose(plan.clone().setY(h + 0.32), q, 0.32, 0.28, 0.32))
        plantColors.push(new THREE.Color(TREE_GREENS[i % TREE_GREENS.length]))
      }
    }

    if (row === 'front' && rand() > 0.62) {
      const capH = 2.2 + rand() * 3.5
      const capW = w * (0.45 + rand() * 0.2)
      const capD = d * (0.5 + rand() * 0.2)
      const cap = p.clone()
      cap.y = h
      const capStyle = style === 'terra' ? 'office' : style
      bodies[capStyle].push(compose(cap, q, capW, capH, capD))
      bodyColors[capStyle].push(new THREE.Color(wallColors[capStyle][0]))
      const capRoof = p.clone()
      capRoof.y = h + capH
      roofs.push(compose(capRoof, q, capW * 1.03, 0.14, capD * 1.03))
      roofColors.push(new THREE.Color(0xf7f6f2))
    }
  }

  walk(track, rand, 16, stations, 18, (frame, side) => {
    place(frame, side, 'front')
  })
  walk(track, rand, 26, stations, 20, (frame, side) => {
    place(frame, side, 'back')
  })

  const unit = new THREE.BoxGeometry(1, 1, 1)
  unit.translate(0, 0.5, 0)
  for (const style of styles) {
    if (!bodies[style].length) continue
    const sampleWall = wallColors[style][0]
    const mat = facadeMaterial(style, sampleWall, windowColors[style], frameColors[style])
    addInstances(scene, unit, mat, bodies[style], bodyColors[style])
  }
  addInstances(scene, box, phong(0x8b8680, { shininess: 8 }), plinths)
  addInstances(scene, box, phong(0xf7f6f2, { shininess: 10 }), roofs, roofColors)
  addInstances(scene, box, phong(0xf2eee6, { shininess: 10 }), ledges)
  addInstances(scene, box, phong(0x4a3a32, { shininess: 8 }), doors)
  addInstances(scene, box, phong(0xffffff, { shininess: 12 }), canopies, canopyColors)
  addInstances(scene, box, phong(0xe8e4dc, { shininess: 12 }), rails)
  addInstances(scene, box, phong(0xe9e6e0, { shininess: 12 }), stairs)
  addInstances(scene, box, phong(0xc5cbd2, { shininess: 18, specular: 0x666666 }), acs)
  addInstances(scene, box, phong(0xc9d0d6, { shininess: 18 }), tanks)
  addInstances(scene, box, phong(0xb08a5a, { shininess: 8 }), planters)
  addInstances(scene, new THREE.SphereGeometry(1, 8, 6), lambert(0xffffff), plants, plantColors)
  addShadows(scene, shadows, 0.2)
}




function addCars(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const colors = [0xf4f4f2, 0xf4f4f2, 0xf4f4f2, 0xe8e8e6, 0xffd24a, 0xdfe4ea, 0xfffaf4, 0xff8a3d, 0x4c8dff]
  const bodies: THREE.Matrix4[] = []
  const cabins: THREE.Matrix4[] = []
  const bumpers: THREE.Matrix4[] = []
  const wheels: THREE.Matrix4[] = []
  const lights: THREE.Matrix4[] = []
  const tails: THREE.Matrix4[] = []
  const bodyColors: THREE.Color[] = []
  const shadows: THREE.Matrix4[] = []
  walk(track, rand, 28, stations, 16, (frame, side) => {
    const p = frame.position.clone().addScaledVector(frame.right, 4.25 * side)
    p.y = 0.28
    const yaw = frame.quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, (rand() - 0.5) * 0.04))
    const sx = 1.35 + rand() * 0.18
    const sz = 2.45 + rand() * 0.35
    bodies.push(compose(p, yaw, sx, 0.38, sz))
    const cab = p.clone()
    cab.y = 0.62
    cab.addScaledVector(frame.tangent, -0.12)
    cabins.push(compose(cab, yaw, sx * 0.82, 0.34, sz * 0.46))
    bodyColors.push(new THREE.Color(colors[Math.floor(rand() * colors.length)]))
    shadows.push(compose(p.clone().setY(0.03), yaw, sx * 0.7, 1, sz * 0.55))
    for (const along of [-1, 1]) {
      const bump = p.clone().addScaledVector(frame.tangent, along * (sz * 0.52))
      bump.y = 0.24
      bumpers.push(compose(bump, yaw, sx * 0.92, 0.12, 0.1))
    }
    for (const along of [-0.72, 0.72]) {
      for (const across of [-0.52, 0.52]) {
        const local = new THREE.Vector3(across, -0.1, along)
        local.applyQuaternion(yaw).add(p)
        wheels.push(compose(local, yaw, 0.16, 0.16, 0.12))
      }
    }
    for (const across of [-0.42, 0.42]) {
      const head = new THREE.Vector3(across, 0.0, sz * 0.52).applyQuaternion(yaw).add(p)
      lights.push(compose(head, yaw, 0.09, 0.06, 0.05))
      const tail = new THREE.Vector3(across, 0.0, -sz * 0.52).applyQuaternion(yaw).add(p)
      tails.push(compose(tail, yaw, 0.09, 0.06, 0.05))
    }
  })
  const box = new THREE.BoxGeometry(1, 1, 1)
  addInstances(scene, box, phong(0xffffff, { shininess: 28, specular: 0x444444 }), bodies, bodyColors)
  addInstances(scene, box, new THREE.MeshPhongMaterial({ color: 0xc8e6f6, shininess: 70, specular: 0x88c8e8 }), cabins)
  addInstances(scene, box, phong(0x3a4254, { shininess: 16 }), bumpers)
  addInstances(scene, new THREE.CylinderGeometry(1, 1, 1, 8), phong(0x2a3142, { shininess: 20 }), wheels)
  addInstances(scene, box, new THREE.MeshPhongMaterial({ color: 0xfff6d8, emissive: 0xffe08a, emissiveIntensity: 0.45, shininess: 40 }), lights)
  addInstances(scene, box, new THREE.MeshPhongMaterial({ color: 0xff6b6b, emissive: 0xff3b3b, emissiveIntensity: 0.35, shininess: 30 }), tails)
  addShadows(scene, shadows, 0.22)
}


function addPalms(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const trunks: THREE.Matrix4[] = []
  const trunkColors: THREE.Color[] = []
  const leaves: THREE.Matrix4[] = []
  const leafColors: THREE.Color[] = []
  const nuts: THREE.Matrix4[] = []
  const palmShadows: THREE.Vector3[] = []
  const leafParts: THREE.BufferGeometry[] = []
  for (let i = 0; i < 7; i++) {
    const cone = new THREE.ConeGeometry(0.2, 1.55, 5)
    cone.translate(0, 0.55, 0)
    cone.rotateZ(1.02 + (i % 2) * 0.12)
    cone.rotateY((i / 7) * Math.PI * 2)
    leafParts.push(cone)
  }
  const leafGeo = mergeGeometries(leafParts, false)
  leafParts.forEach((geo) => geo.dispose())
  if (!leafGeo) return

  const plant = (p: THREE.Vector3, h: number, s: number) => {
    const q = new THREE.Quaternion().setFromAxisAngle(UP, rand() * Math.PI * 2)
    trunks.push(compose(p, q, 0.85 + rand() * 0.3, h, 0.85 + rand() * 0.3))
    trunkColors.push(new THREE.Color().setHSL(0.08, 0.45, 0.4 + rand() * 0.12))
    palmShadows.push(p)
    const top = p.clone()
    top.y = h
    leaves.push(compose(top, q, s, s, s))
    leafColors.push(new THREE.Color().setHSL(0.3 + rand() * 0.06, 0.58, 0.38 + rand() * 0.12))
    for (let i = 0; i < 3; i++) {
      const nut = top.clone()
      nut.x += (rand() - 0.5) * 0.28
      nut.y -= 0.15
      nut.z += (rand() - 0.5) * 0.28
      nuts.push(compose(nut, q, 0.12, 0.14, 0.12))
    }
  }

  let d = 6
  while (d < track.totalLength - 6) {
    const frame = track.sampleAt(d)
    const n = rand() > 0.32 ? 2 : 1
    for (let i = 0; i < n; i++) {
      const p = frame.position
        .clone()
        .addScaledVector(frame.right, -(5.2 + rand() * 7.2 + i * 1.9))
        .addScaledVector(frame.tangent, (rand() - 0.5) * 2.2)
      plant(p, 2.5 + rand() * 1.7, 1.05 + rand() * 0.28)
    }
    d += 5.4 + rand() * 2.2
  }
  walk(track, rand, 16, stations, 16, (frame) => {
    if (rand() > 0.55) return
    const p = frame.position.clone().addScaledVector(frame.right, 12 + rand() * 7)
    plant(p, 2.2 + rand() * 1.4, 1 + rand() * 0.25)
  })

  const trunk = new THREE.CylinderGeometry(0.15, 0.24, 1, 7)
  trunk.translate(0, 0.5, 0)
  addInstances(scene, trunk, lambert(0xffffff), trunks, trunkColors)
  addInstances(scene, leafGeo, lambert(0xffffff), leaves, leafColors)
  addInstances(scene, new THREE.SphereGeometry(1, 6, 5), lambert(0x8d5a34), nuts)
  addTreeShadows(scene, palmShadows, 1.05)
}

function addRocks(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const matrices: THREE.Matrix4[] = []
  const colors: THREE.Color[] = []
  const place = (p: THREE.Vector3, s: number) => {
    p.y = 0.18 + rand() * 0.1
    const q = new THREE.Quaternion().setFromAxisAngle(UP, rand() * 6)
    matrices.push(compose(p, q, s * 1.4, s * 0.65, s))
    colors.push(new THREE.Color().setHSL(0.08, 0.12 + rand() * 0.1, 0.5 + rand() * 0.22))
  }
  let d = 8
  while (d < track.totalLength - 8) {
    if (rand() > 0.38) {
      const frame = track.sampleAt(d)
      const n = 1 + Math.floor(rand() * 3)
      for (let i = 0; i < n; i++) {
        const p = frame.position
          .clone()
          .addScaledVector(frame.right, -(4.0 + rand() * 6.5 + i * 0.6))
          .addScaledVector(frame.tangent, (rand() - 0.5) * 2.4)
        place(p, 0.32 + rand() * 0.85)
      }
    }
    d += 7 + rand() * 5
  }
  walk(track, rand, 22, stations, 12, (frame) => {
    if (rand() > 0.55) return
    const n = 1 + Math.floor(rand() * 2)
    for (let i = 0; i < n; i++) {
      const p = frame.position
        .clone()
        .addScaledVector(frame.right, 8 + rand() * 10)
        .addScaledVector(frame.tangent, (rand() - 0.5) * 3)
      place(p, 0.35 + rand() * 0.8)
    }
  })
  addInstances(scene, new THREE.DodecahedronGeometry(1, 0), lambert(0xffffff), matrices, colors)
}

function makeDuck() {
  const body = new THREE.SphereGeometry(0.28, 8, 6)
  body.translate(0, 0.28, 0)
  const head = new THREE.SphereGeometry(0.16, 8, 6)
  head.translate(0, 0.55, 0.12)
  const beak = new THREE.ConeGeometry(0.06, 0.16, 5)
  beak.rotateX(Math.PI / 2)
  beak.translate(0, 0.54, 0.28)
  const wingL = new THREE.SphereGeometry(0.1, 6, 5)
  wingL.scale(0.6, 0.5, 1)
  wingL.translate(-0.22, 0.3, 0)
  const wingR = new THREE.SphereGeometry(0.1, 6, 5)
  wingR.scale(0.6, 0.5, 1)
  wingR.translate(0.22, 0.3, 0)
  const eyeL = new THREE.SphereGeometry(0.03, 5, 4)
  eyeL.translate(-0.06, 0.6, 0.24)
  const eyeR = new THREE.SphereGeometry(0.03, 5, 4)
  eyeR.translate(0.06, 0.6, 0.24)
  const geo = mergeGeometries([
    colorize(body, 0xffe14a),
    colorize(head, 0xffe14a),
    colorize(beak, 0xff8a2a),
    colorize(wingL, 0xffd24a),
    colorize(wingR, 0xffd24a),
    colorize(eyeL, 0x243047),
    colorize(eyeR, 0x243047),
  ])
  return new THREE.Mesh(geo!, new THREE.MeshLambertMaterial({ vertexColors: true }))
}

function colorize(geo: THREE.BufferGeometry, color: number) {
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

function addPond(scene: THREE.Scene, frame: Frame, lives: Live[]) {
  const center = frame.position.clone().addScaledVector(frame.right, -15)
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(7.2, 24),
    new THREE.MeshPhongMaterial({
      map: waterTexture(PALETTE.park.water, 21),
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      shininess: 48,
      specular: 0x9ad4ff,
    }),
  )
  water.rotation.x = -Math.PI / 2
  water.position.copy(center)
  water.position.y = 0.03
  scene.add(water)
  const inner = new THREE.Mesh(new THREE.CircleGeometry(4.2, 20), lambert(0x3aaee8, { transparent: true, opacity: 0.35 }))
  inner.rotation.x = -Math.PI / 2
  inner.position.copy(center)
  inner.position.y = 0.04
  scene.add(inner)
  const rim = new THREE.Mesh(new THREE.RingGeometry(7, 8.2, 24), lambert(0x8ed36a))
  rim.rotation.x = -Math.PI / 2
  rim.position.copy(center)
  rim.position.y = 0.035
  scene.add(rim)
  for (let i = 0; i < 7; i++) {
    const pad = new THREE.Mesh(new THREE.CircleGeometry(0.45 + (i % 3) * 0.1, 8), lambert(0x4cba5a))
    const a = (i / 7) * Math.PI * 2
    pad.rotation.x = -Math.PI / 2
    pad.position.set(center.x + Math.cos(a) * 4.4, 0.05, center.z + Math.sin(a) * 3.4)
    scene.add(pad)
  }
  const reed = new THREE.CylinderGeometry(0.03, 0.045, 1, 5)
  reed.translate(0, 0.5, 0)
  const reeds: THREE.Matrix4[] = []
  const tops: THREE.Matrix4[] = []
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    const p = center.clone()
    p.x += Math.cos(a) * (7.4 + (i % 3) * 0.2)
    p.z += Math.sin(a) * (7.4 + (i % 2) * 0.2)
    const h = 0.8 + (i % 5) * 0.12
    reeds.push(compose(p, new THREE.Quaternion(), 1, h, 1))
    tops.push(compose(p.clone().setY(h), new THREE.Quaternion(), 0.12, 0.18, 0.08))
  }
  addInstances(scene, reed, lambert(0x4a9a45), reeds)
  addInstances(scene, new THREE.SphereGeometry(1, 6, 5), lambert(0x3d7a38), tops)
  for (let i = 0; i < 4; i++) {
    const duck = makeDuck()
    const angle = (i / 4) * Math.PI * 2
    const base = center.clone()
    base.x += Math.cos(angle) * 3.2
    base.z += Math.sin(angle) * 2.4
    base.y = 0
    duck.position.copy(base)
    scene.add(duck)
    lives.push({
      update(_dt, time) {
        duck.position.y = Math.sin(time * 2 + i) * 0.05
        duck.rotation.y = time * 0.4 + i
      },
    })
  }

  const dock = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 3.6), lambert(0xc4844a))
  dock.position.copy(center)
  dock.position.addScaledVector(frame.right, 6.2)
  dock.position.y = 0.22
  dock.quaternion.copy(frame.quat)
  scene.add(dock)
  const postA = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.5, 6), lambert(0x8d5a34))
  const postB = postA.clone()
  postA.position.copy(dock.position).addScaledVector(frame.tangent, 1.5)
  postA.position.y = 0.2
  postB.position.copy(dock.position).addScaledVector(frame.tangent, -1.5)
  postB.position.y = 0.2
  scene.add(postA, postB)

}

function addRainbow(scene: THREE.Scene, frame: Frame, lives: Live[]) {
  const group = new THREE.Group()
  const pos = frame.position.clone().addScaledVector(frame.right, -12).addScaledVector(frame.tangent, 8)
  group.position.copy(pos)
  group.quaternion.copy(frame.quat)
  const colors = [0xff5d73, 0xff9a3c, 0xffe14a, 0x5dce7a, 0x4c8dff, 0xb07cff]
  colors.forEach((color, index) => {
    const arc = new THREE.Mesh(
      new THREE.TorusGeometry(6.2 - index * 0.55, 0.26, 6, 28, Math.PI),
      lambert(color),
    )
    arc.rotation.z = Math.PI
    arc.rotation.y = Math.PI / 2
    group.add(arc)
  })
  scene.add(group)
  const puff = cloudGeo()
  ;[-5.5, 5.5].forEach((x, index) => {
    const cloud = new THREE.Mesh(puff, lambert(0xffffff))
    cloud.position.copy(pos).add(new THREE.Vector3(x, 0.8, index ? 2 : -1))
    cloud.scale.set(1.6, 1, 1.4)
    scene.add(cloud)
  })
  const balloons: THREE.Object3D[] = []
  ;[0xff5d8f, 0x4c8dff, 0xffd24a].forEach((color, index) => {
    const balloon = new THREE.Group()
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), lambert(color))
    ball.position.y = 2.2
    const string = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 2, 4), lambert(0xffffff))
    string.position.y = 1
    balloon.add(ball, string)
    balloon.position.copy(pos).add(new THREE.Vector3(-2 + index * 2.1, 0, 3))
    scene.add(balloon)
    balloons.push(balloon)
  })
  const bases = balloons.map((balloon) => balloon.position.clone())
  lives.push({
    update(_dt, time) {
      balloons.forEach((balloon, index) => {
        balloon.position.y = bases[index].y + Math.sin(time * 1.4 + index) * 0.35
      })
    },
  })
}

function addFlowerBeds(scene: THREE.Scene, frame: Frame) {
  for (let i = 0; i < 3; i++) {
    const p = frame.position.clone().addScaledVector(frame.right, -11).addScaledVector(frame.tangent, -6 + i * 6)
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.65, 0.22, 12), lambert(0xd0894e))
    rim.position.copy(p)
    rim.position.y = 0.12
    const dirt = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 0.08, 12), lambert(0x8d5a34))
    dirt.position.copy(p)
    dirt.position.y = 0.22
    scene.add(rim, dirt)
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2
      const bloom = new THREE.Mesh(
        new THREE.SphereGeometry(0.18 + (k % 3) * 0.04, 7, 6),
        lambert(FLOWER_COLORS[k % FLOWER_COLORS.length]),
      )
      bloom.position.set(p.x + Math.cos(a) * 0.8, 0.42, p.z + Math.sin(a) * 0.8)
      scene.add(bloom)
    }
  }
}
function addBakery(scene: THREE.Scene, frame: Frame) {
  const group = new THREE.Group()
  group.position.copy(frame.position).addScaledVector(frame.right, -14)
  group.quaternion.copy(frame.quat)
  const shop = new THREE.Mesh(new THREE.BoxGeometry(6, 4.2, 5), lambert(0xffb18a))
  shop.position.y = 2.1
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.3, 5.2), lambert(0xe89b74))
  plinth.position.y = 0.15
  const awning = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.22, 1.5), lambert(0xff5d73))
  awning.position.set(0, 2.55, 2.75)
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.1, 1.5), lambert(0xfffaf4))
  stripe.position.set(0, 2.4, 2.75)
  const window = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.5, 0.08), lambert(0x9be7ff))
  window.position.set(-1.2, 1.7, 2.54)
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.1, 0.08), lambert(0x8d5a34))
  door.position.set(1.6, 1.15, 2.54)
  const loaf = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), lambert(0xffd27a))
  loaf.scale.y = 0.7
  loaf.position.set(0, 4.8, 0)
  const loaf2 = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), lambert(0xffc46a))
  loaf2.scale.y = 0.7
  loaf2.position.set(0.7, 4.55, 0.3)
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 1.1, 8), lambert(0xd0894e))
  chimney.position.set(-2, 4.8, -0.8)
  const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.7, 0.7), lambert(0xfff1d6))
  box.position.set(-1.8, 0.45, 3.0)
  const bakeryShade = new THREE.Mesh(shadowGeo(), contactMaterial(0.2))
  bakeryShade.position.y = 0.03
  bakeryShade.scale.set(3.4, 1, 3.0)
  group.add(shop, plinth, awning, stripe, window, door, loaf, loaf2, chimney, box, bakeryShade)
  scene.add(group)
}

function addSchool(scene: THREE.Scene, frame: Frame) {
  const group = new THREE.Group()
  group.position.copy(frame.position).addScaledVector(frame.right, -16)
  group.quaternion.copy(frame.quat)
  const block = new THREE.Mesh(new THREE.BoxGeometry(8, 4.6, 5.5), lambert(0xfff3d4))
  block.position.y = 2.3
  const wing = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, 4.2), lambert(0xffe7b8))
  wing.position.set(5.2, 1.6, 0)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.4, 6), lambert(0x4d7dff))
  roof.position.y = 4.8
  const roof2 = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.28, 4.6), lambert(0x4d7dff))
  roof2.position.set(5.2, 3.35, 0)
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 0.1), lambert(0x4d7dff))
  door.position.set(0, 1.1, 2.8)
  const steps = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.3, 1.1), lambert(0xe6dcc8))
  steps.position.set(0, 0.15, 3.3)
  for (const x of [-2.4, 0, 2.4]) {
    for (const y of [2.5, 3.6]) {
      if (x === 0 && y === 2.5) continue
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 0.08), lambert(0x9be7ff))
      win.position.set(x, y, 2.8)
      group.add(win)
    }
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6), lambert(0x8d8f99))
  pole.position.set(3.2, 6, 0)
  const flag = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.06), lambert(0xff5d5d))
  flag.position.set(3.7, 6.8, 0)
  const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.1, 16), lambert(0xfffaf4))
  clock.rotation.x = Math.PI / 2
  clock.position.set(0, 4.1, 2.8)
  const schoolShade = new THREE.Mesh(shadowGeo(), contactMaterial(0.2))
  schoolShade.position.y = 0.03
  schoolShade.scale.set(5.0, 1, 3.6)
  group.add(block, wing, roof, roof2, door, steps, pole, flag, clock, schoolShade)
  scene.add(group)
}

function addLibrary(scene: THREE.Scene, frame: Frame) {
  const group = new THREE.Group()
  group.position.copy(frame.position).addScaledVector(frame.right, -15)
  group.quaternion.copy(frame.quat)
  const hall = new THREE.Mesh(new THREE.BoxGeometry(9, 5, 6), lambert(0xf4efe4))
  hall.position.y = 2.5
  const roof = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.35, 6.5), lambert(0x6b8dff))
  roof.position.y = 5.15
  const ped = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.4, 4), lambert(0x6b8dff))
  ped.rotation.y = Math.PI / 4
  ped.position.set(0, 5.9, 3.1)
  for (const x of [-2.4, -0.8, 0.8, 2.4]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 3.4, 8), lambert(0xfffaf4))
    col.position.set(x, 1.9, 3.15)
    group.add(col)
  }
  const steps = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.4, 1.6), lambert(0xe6dcc8))
  steps.position.set(0, 0.2, 3.7)
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.4, 0.1), lambert(0x8d5a34))
  door.position.set(0, 1.6, 3.05)
  const libShade = new THREE.Mesh(shadowGeo(), contactMaterial(0.2))
  libShade.position.y = 0.03
  libShade.scale.set(5.2, 1, 3.8)
  group.add(hall, roof, ped, steps, door, libShade)
  scene.add(group)
}

function addFountain(scene: THREE.Scene, frame: Frame) {
  const group = new THREE.Group()
  group.position.copy(frame.position).addScaledVector(frame.right, -13)
  group.quaternion.copy(frame.quat)
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.6, 0.4, 16), lambert(0xf2efe6))
  basin.position.y = 0.2
  const water = new THREE.Mesh(new THREE.CircleGeometry(2.05, 16), lambert(0x6ad0ff, { transparent: true, opacity: 0.85 }))
  water.rotation.x = -Math.PI / 2
  water.position.y = 0.42
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 1.1, 10), lambert(0xf2efe6))
  pedestal.position.y = 0.95
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.7, 0.22, 12), lambert(0xf2efe6))
  bowl.position.y = 1.55
  const jet = new THREE.Mesh(new THREE.ConeGeometry(0.18, 1.1, 8), lambert(0x9be7ff, { transparent: true, opacity: 0.7 }))
  jet.position.y = 2.15
  const fountainShade = new THREE.Mesh(shadowGeo(), contactMaterial(0.18))
  fountainShade.position.y = 0.03
  fountainShade.scale.set(2.8, 1, 2.8)
  group.add(basin, water, pedestal, bowl, jet, fountainShade)
  scene.add(group)
}

function addLighthouse(scene: THREE.Scene, frame: Frame, lives: Live[]) {
  const group = new THREE.Group()
  group.position.copy(frame.position).addScaledVector(frame.right, -10.5)
  const white = lambert(0xfffaf4)
  const red = lambert(0xff5d5d)
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.9, 2.2, 12), white)
  base.position.y = 1.1
  const mid = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.45, 3.2, 12), red)
  mid.position.y = 3.6
  const top = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 2.4, 12), white)
  top.position.y = 6.2
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.1, 0.1), lambert(0x8d5a34))
  door.position.set(0, 0.7, 1.7)
  const window = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.08), lambert(0x9be7ff))
  window.position.set(0, 3.7, 1.35)
  const balcony = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 0.1, 12), lambert(0xe8e4dc))
  balcony.position.y = 7.35
  const rail = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.05, 6, 16), lambert(0xd0cbc3))
  rail.rotation.x = Math.PI / 2
  rail.position.y = 7.6
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.7, 10, 8),
    new THREE.MeshLambertMaterial({ color: 0xfff1a8, emissive: 0xffe08a, emissiveIntensity: 0.9 }),
  )
  lamp.position.y = 7.8
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.3, 10), red)
  cap.position.y = 8.8
  const beam = new THREE.Mesh(
    new THREE.ConeGeometry(1.1, 8, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfff4c4, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
  )
  beam.rotation.z = Math.PI / 2
  beam.position.y = 7.8
  group.add(base, mid, top, door, window, balcony, rail, lamp, cap, beam)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55 + (i % 3) * 0.15, 0), lambert(0xc2b7a4))
    rock.position.set(Math.cos(a) * 2.4, 0.25, Math.sin(a) * 2.4)
    rock.rotation.set(0.2 * i, a, 0.1)
    group.add(rock)
  }
  const lightShade = new THREE.Mesh(shadowGeo(), contactMaterial(0.22))
  lightShade.position.y = 0.03
  lightShade.scale.set(2.6, 1, 2.6)
  group.add(lightShade)
  scene.add(group)
  lives.push({
    update(_dt, time) {
      beam.rotation.y = time * 0.8
    },
  })
}
function makeBoat(color: number) {
  const group = new THREE.Group()
  const hull = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 3.2), lambert(color))
  hull.position.y = 0.25
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.1, 6), lambert(color))
  bow.rotation.x = -Math.PI / 2
  bow.position.set(0, 0.25, 1.9)
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 1.2), lambert(0xfffaf4))
  cabin.position.set(0, 0.75, -0.2)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.1, 1.3), lambert(0xfff1d0))
  roof.position.set(0, 1.12, -0.2)
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 2.2, 6), lambert(0xc4844a))
  mast.position.set(0, 1.6, 0.4)
  const sail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.2, 0.9), lambert(0xfffaf4))
  sail.position.set(0.2, 1.55, 0.4)
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.1, 3.22), lambert(0xfffaf4))
  stripe.position.y = 0.38
  group.add(hull, bow, cabin, roof, mast, sail, stripe)
  return group
}

function addSea(scene: THREE.Scene, track: Track, stations: BuiltRoute['stations'], lives: Live[]) {
  const sand = new THREE.Mesh(
    ribbon(track, -8.55, 6.0, 0.06, 2),
    lambert(0xffe4b0),
  )
  scene.add(sand)
  const dryRipple = new THREE.Mesh(ribbon(track, -6.4, 3.2, 0.065, 2), lambert(0xf6d7a2, { transparent: true, opacity: 0.55 }))
  scene.add(dryRipple)
  const wet = new THREE.Mesh(ribbon(track, -12.6, 2.4, 0.07, 2), lambert(0xe2c08a))
  scene.add(wet)
  const foam = new THREE.Mesh(
    ribbon(track, -15.5, 1.55, 0.085, 2),
    lambert(0xf4fbff, { transparent: true, opacity: 0.9 }),
  )
  scene.add(foam)
  const foam2 = new THREE.Mesh(
    ribbon(track, -17.4, 1.1, 0.08, 2),
    lambert(0xd9f0ff, { transparent: true, opacity: 0.55 }),
  )
  scene.add(foam2)
  const waterMat = new THREE.MeshPhongMaterial({
    map: waterTexture(PALETTE.coast.water, 63),
    color: 0xffffff,
    shininess: 52,
    specular: 0x8ecfff,
  })
  const sea = new THREE.Mesh(ribbon(track, -86, 70, 0.055, 2.5), waterMat)
  scene.add(sea)
  const deep = new THREE.Mesh(
    ribbon(track, -150, 50, 0.052, 3),
    new THREE.MeshPhongMaterial({ color: 0x2a9ae8, shininess: 58, specular: 0x7ec8ff }),
  )
  scene.add(deep)
  lives.push({
    update(_dt, time) {
      if (waterMat.map) {
        waterMat.map.offset.x = time * 0.012
        waterMat.map.offset.y = Math.sin(time * 0.18) * 0.03
      }
    },
  })

  const colors = [0xff7a3c, 0xff5d73, 0x4c8dff, 0xffd24a, 0x2ec98a, 0xfffaf4]
  let boatIndex = 0
  const placeBoat = (frame: Frame, offset: number, along: number, yaw: number) => {
    const boat = makeBoat(colors[boatIndex % colors.length])
    const i = boatIndex
    boat.position.copy(frame.position).addScaledVector(frame.right, offset).addScaledVector(frame.tangent, along)
    boat.position.y = 0.18
    boat.quaternion.copy(frame.quat)
    boat.rotateY(yaw)
    scene.add(boat)
    const baseY = boat.position.y
    lives.push({
      update(_dt, time) {
        boat.position.y = baseY + Math.sin(time * 1.3 + i) * 0.08
        boat.rotation.z = Math.sin(time * 1.1 + i) * 0.03
      },
    })
    boatIndex += 1
  }
  let d = 40
  while (d < track.totalLength - 40) {
    const frame = track.sampleAt(d)
    placeBoat(frame, -(28 + (boatIndex % 3) * 9), (boatIndex % 2) * 4 - 2, 0.2 + boatIndex * 0.5)
    d += 90
  }
  const harbor = track.sampleAt(stations[2].distance)
  for (let i = 0; i < 3; i++) placeBoat(harbor, -(24 + i * 8), -10 + i * 8, 0.3 + i * 0.7)

  const pier = new THREE.Group()
  pier.position.copy(harbor.position).addScaledVector(harbor.right, -3.2)
  pier.quaternion.copy(harbor.quat)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(18, 0.12, 2.3), lambert(0xc4844a))
  deck.position.set(-9, 0.58, 0)
  const railL = new THREE.Mesh(new THREE.BoxGeometry(18, 0.08, 0.08), lambert(0x8d5a34))
  railL.position.set(-9, 1.05, 1.05)
  const railR = railL.clone()
  railR.position.z = -1.05
  pier.add(deck, railL, railR)
  for (let i = 0; i < 6; i++) {
    for (const z of [-1.05, 1.05]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.85, 6), lambert(0x8d5a34))
      post.position.set(-1.2 - i * 3.1, 0.42, z)
      pier.add(post)
    }
  }
  scene.add(pier)

  const gullAnchors = [0.12, 0.32, 0.52, 0.72, 0.88].map((t) => track.sampleAt(track.totalLength * t))
  gullAnchors.forEach((frame, i) => {
    const gull = new THREE.Group()
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 5), lambert(0xffffff))
    body.scale.set(1, 0.6, 1.6)
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.12, 5), lambert(0xff8a2a))
    beak.rotation.x = Math.PI / 2
    beak.position.set(0, 0, 0.34)
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.28), lambert(0xfffaf4))
    const wingR = wingL.clone()
    wingL.position.x = -0.4
    wingR.position.x = 0.4
    gull.add(body, beak, wingL, wingR)
    scene.add(gull)
    const shore = frame.position.clone().addScaledVector(frame.right, -22)
    lives.push({
      update(_dt, time) {
        const a = time * 0.4 + i * 1.3
        gull.position.set(shore.x + Math.cos(a) * (10 + i * 2), 6.5 + Math.sin(a * 2) * 1.1, shore.z + Math.sin(a) * 9)
        wingL.rotation.z = Math.sin(time * 8 + i) * 0.5
        wingR.rotation.z = -Math.sin(time * 8 + i) * 0.5
      },
    })
  })
}

function addBeach(scene: THREE.Scene, track: Track, stations: number[], rand: () => number) {
  const poles: THREE.Matrix4[] = []
  const shades: THREE.Matrix4[] = []
  const shadeColors: THREE.Color[] = []
  const towels: THREE.Matrix4[] = []
  const towelColors: THREE.Color[] = []
  const dunes: THREE.Matrix4[] = []
  const duneColors: THREE.Color[] = []
  const toys: THREE.Matrix4[] = []
  const toyColors: THREE.Color[] = []
  const cloths = [0xff5d73, 0x4c8dff, 0xffd24a, 0x2ec98a, 0xff8a3d, 0xfffaf4]
  let d = 10
  while (d < track.totalLength - 10) {
    const nearStation = stations.some((station) => Math.abs(station - d) < 10)
    const frame = track.sampleAt(d)
    if (!nearStation && rand() > 0.28) {
      const p = frame.position.clone().addScaledVector(frame.right, -(6.4 + rand() * 5.5))
      const q = new THREE.Quaternion().setFromAxisAngle(UP, rand() * 6)
      poles.push(compose(p, q, 1, 2.1, 1))
      const top = p.clone()
      top.y = 2.05
      shades.push(compose(top, q, 1.15 + rand() * 0.25, 0.7, 1.15 + rand() * 0.25))
      shadeColors.push(new THREE.Color(cloths[Math.floor(rand() * cloths.length)]))
      const towel = p.clone().addScaledVector(frame.tangent, 1.3)
      towel.y = 0.08
      towels.push(compose(towel, q, 0.7, 0.03, 1.3))
      towelColors.push(new THREE.Color(cloths[Math.floor(rand() * cloths.length)]))
      if (rand() > 0.45) {
        const toy = p.clone().addScaledVector(frame.tangent, -1.1)
        toy.y = 0.16
        toys.push(compose(toy, q, 0.22, 0.22, 0.22))
        toyColors.push(new THREE.Color(cloths[Math.floor(rand() * cloths.length)]))
      }
    }
    if (rand() > 0.35) {
      const dune = frame.position.clone().addScaledVector(frame.right, -(8.5 + rand() * 4))
      dune.y = 0.28
      dunes.push(compose(dune, new THREE.Quaternion().setFromAxisAngle(UP, rand() * 6), 1.8 + rand() * 1.4, 0.35 + rand() * 0.22, 1.2 + rand() * 0.6))
      duneColors.push(new THREE.Color(0xf1d3a4).offsetHSL(0.02, 0, (rand() - 0.5) * 0.08))
    }
    d += 11 + rand() * 5
  }
  const pole = new THREE.CylinderGeometry(0.04, 0.05, 1, 5)
  pole.translate(0, 0.5, 0)
  const shade = new THREE.ConeGeometry(1, 0.7, 8)
  shade.translate(0, 0.2, 0)
  addInstances(scene, pole, lambert(0xc4844a), poles)
  addInstances(scene, shade, lambert(0xffffff), shades, shadeColors)
  addInstances(scene, new THREE.BoxGeometry(1, 1, 1), lambert(0xffffff), towels, towelColors)
  addInstances(scene, new THREE.SphereGeometry(1, 8, 6), lambert(0xffffff), dunes, duneColors)
  addInstances(scene, new THREE.SphereGeometry(1, 7, 5), lambert(0xffffff), toys, toyColors)
}

function addPinesCluster(scene: THREE.Scene, frame: Frame) {
  for (let i = 0; i < 7; i++) {
    const tree = new THREE.Group()
    const h = 1.1 + (i % 3) * 0.15
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, h, 6), lambert(0x8d5a34))
    trunk.position.y = h / 2
    tree.add(trunk)
    for (let layer = 0; layer < 3; layer++) {
      const leaf = new THREE.Mesh(
        new THREE.ConeGeometry(1.15 - layer * 0.22, 1.6 - layer * 0.15, 7),
        lambert(layer ? 0x2f8f55 : 0x287848),
      )
      leaf.position.y = h + 0.55 + layer * 0.7
      tree.add(leaf)
    }
    tree.position.copy(frame.position).addScaledVector(frame.right, 11 + (i % 3) * 2.2).addScaledVector(frame.tangent, -7 + i * 2.3)
    scene.add(tree)
  }
}

function addShells(scene: THREE.Scene, frame: Frame, rand: () => number) {
  const shells: THREE.Matrix4[] = []
  const shellColors: THREE.Color[] = []
  const stars: THREE.Matrix4[] = []
  const starColors: THREE.Color[] = []
  for (let i = 0; i < 28; i++) {
    const p = frame.position
      .clone()
      .addScaledVector(frame.right, -(4.2 + rand() * 8.5))
      .addScaledVector(frame.tangent, (rand() - 0.5) * 16)
    p.y = 0.09
    const q = new THREE.Quaternion().setFromAxisAngle(UP, rand() * 6)
    if (i % 4 === 0) {
      stars.push(compose(p, q, 0.28, 0.06, 0.28))
      starColors.push(new THREE.Color([0xff8aa5, 0xffd24a, 0xffa07a][i % 3]))
    } else {
      shells.push(compose(p, q, 0.26 + rand() * 0.1, 0.14, 0.26 + rand() * 0.1))
      shellColors.push(new THREE.Color([0xfff6ea, 0xffd0ea, 0xffe1b5, 0xffc8b0][i % 4]))
    }
  }
  addInstances(scene, new THREE.SphereGeometry(1, 7, 5), lambert(0xffffff), shells, shellColors)
  addInstances(scene, new THREE.ConeGeometry(1, 0.45, 5), lambert(0xffffff), stars, starColors)
}

function addMountains(scene: THREE.Scene, track: Track) {
  const a = track.sampleAt(track.totalLength * 0.5).position
  const maxX = a.x
  const midZ = a.z
  for (let i = 0; i < 7; i++) {
    const h = 26 + (i % 3) * 11
    const shade = new THREE.Color(0x93b7d6)
    shade.offsetHSL(0, 0, (i % 3) * 0.05 - 0.04)
    const mountain = new THREE.Mesh(new THREE.ConeGeometry(16 + i * 1.8, h, 7), lambert(shade.getHex()))
    mountain.position.set(maxX - 90 + i * 42, h / 2 - 4, midZ - 155 - (i % 2) * 32)
    scene.add(mountain)
    const snow = new THREE.Mesh(new THREE.ConeGeometry(5.5 + (i % 2), 7.5, 7), lambert(0xfffaf8))
    snow.position.set(mountain.position.x, h - 7.5, mountain.position.z)
    scene.add(snow)
    const hill = new THREE.Mesh(new THREE.SphereGeometry(10, 8, 6), lambert(0x9dbe9a))
    hill.scale.y = 0.28
    hill.position.set(mountain.position.x + 8, 1.5, mountain.position.z + 18)
    scene.add(hill)
  }
}
function plantGroup(frame: Frame, right: number, along: number) {
  const group = new THREE.Group()
  group.position.copy(frame.position).addScaledVector(frame.right, right).addScaledVector(frame.tangent, along)
  group.quaternion.copy(frame.quat)
  return group
}

function addContact(group: THREE.Group, sx: number, sz: number) {
  const shade = new THREE.Mesh(shadowGeo(), contactMaterial(0.18))
  shade.position.y = 0.03
  shade.scale.set(sx, 1, sz)
  group.add(shade)
}

function addGazebo(scene: THREE.Scene, frame: Frame, right: number, along: number) {
  const group = plantGroup(frame, right, along)
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.5, 0.16, 8), lambert(0xe8c99a))
  floor.position.y = 0.12
  const steps = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.12, 1.4), lambert(0xddbe8e))
  steps.position.set(2.55, 0.08, 0)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.3, 6), lambert(0xc4844a))
    post.position.set(Math.cos(a) * 2.05, 1.3, Math.sin(a) * 2.05)
    group.add(post)
    if (i === 0) continue
    const rail = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.08), lambert(0xd0894e))
    rail.position.set(Math.cos(a + Math.PI / 8) * 2.05, 0.85, Math.sin(a + Math.PI / 8) * 2.05)
    rail.rotation.y = -(a + Math.PI / 8)
    group.add(rail)
  }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.15, 1.65, 8), lambert(0xff7b88))
  roof.position.y = 3.2
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(3.05, 3.2, 0.1, 8), lambert(0xff9aa4))
  brim.position.y = 2.48
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), lambert(0xffd24a))
  cap.position.y = 4.1
  const table = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.08, 10), lambert(0xe8c99a))
  table.position.y = 0.85
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.7, 8), lambert(0xc4844a))
  stem.position.y = 0.5
  addContact(group, 2.8, 2.8)
  group.add(floor, steps, roof, brim, cap, table, stem)
  scene.add(group)
}

function addPlayground(scene: THREE.Scene, frame: Frame, right: number, along: number) {
  const group = plantGroup(frame, right, along)
  const mat = new THREE.Mesh(new THREE.BoxGeometry(10, 0.08, 8), lambert(0x7ad3a0))
  mat.position.y = 0.04
  const inner = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.02, 7.4), lambert(0xffe08a))
  inner.position.y = 0.09
  const tower = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.9, 1.4), lambert(0x4c8dff))
  tower.position.set(-3.0, 1.05, -1.8)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.12, 1.7), lambert(0xff5d73))
  roof.position.set(-3.0, 2.08, -1.8)
  const slide = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 3.4), lambert(0xffd24a))
  slide.position.set(-3.0, 0.75, 0.35)
  slide.rotation.x = -0.48
  const railA = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 3.2), lambert(0xfffaf4))
  railA.position.set(-3.5, 0.92, 0.35)
  railA.rotation.x = -0.48
  const railB = railA.clone()
  railB.position.x = -2.5
  const swingBar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.1), lambert(0x8d8f99))
  swingBar.position.set(0.4, 2.15, 1.8)
  for (const x of [-1.2, 1.6]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), lambert(0x8d8f99))
    leg.position.set(x, 1.1, 1.8)
    group.add(leg)
  }
  for (const x of [-0.4, 1.2]) {
    const rope = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.15, 0.04), lambert(0xc4844a))
    rope.position.set(x, 1.5, 1.8)
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.22), lambert(0xff8a3d))
    seat.position.set(x, 0.9, 1.8)
    group.add(rope, seat)
  }
  const sandRim = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.55, 0.28, 12), lambert(0xd0894e))
  sandRim.position.set(2.9, 0.2, 2.0)
  const sand = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 0.1, 12), lambert(0xf1d3a4))
  sand.position.set(2.9, 0.32, 2.0)
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.28, 8), lambert(0xff5d73))
  bucket.position.set(2.5, 0.5, 1.6)
  const fulcrum = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, 0.3), lambert(0x8d5a34))
  fulcrum.position.set(2.4, 0.3, -2.1)
  const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.4), lambert(0x2ec98a))
  board.position.set(2.4, 0.58, -2.1)
  board.rotation.z = 0.14
  for (let i = 0; i < 3; i++) {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), lambert([0xff5d8f, 0x4c8dff, 0xffd24a][i]))
    cube.position.set(-1.2 + i * 0.75, 0.45, -2.4)
    group.add(cube)
  }
  addContact(group, 5.2, 4.2)
  group.add(mat, inner, tower, roof, slide, railA, railB, swingBar, sandRim, sand, bucket, fulcrum, board)
  scene.add(group)
}

function addGreenhouse(scene: THREE.Scene, frame: Frame, right: number, along: number) {
  const group = plantGroup(frame, right, along)
  const glassMat = phong(0xb8eaff, { transparent: true, opacity: 0.42, shininess: 70, specular: 0xffffff })
  const frameMat = lambert(0xfffaf4)
  const base = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.4, 4.2), lambert(0xd0894e))
  base.position.y = 0.2
  const hall = new THREE.Mesh(new THREE.BoxGeometry(6, 2.6, 4), glassMat)
  hall.position.y = 1.7
  for (const x of [-3, 0, 3]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.6, 4.05), frameMat)
    bar.position.set(x, 1.7, 0)
    group.add(bar)
  }
  for (const z of [-2, 2]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(6.05, 2.6, 0.1), frameMat)
    bar.position.set(0, 1.7, z)
    group.add(bar)
  }
  const roofL = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.08, 4.3), glassMat)
  roofL.position.set(-1.45, 3.35, 0)
  roofL.rotation.z = 0.42
  const roofR = roofL.clone()
  roofR.position.x = 1.45
  roofR.rotation.z = -0.42
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 4.4), frameMat)
  ridge.position.y = 3.75
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.8, 0.08), glassMat)
  door.position.set(0, 1.15, 2.08)
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.0, 0.06), frameMat)
  doorFrame.position.set(0, 1.2, 2.04)
  for (let i = 0; i < 6; i++) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.28, 6), lambert(0xc4844a))
    const px = -2 + (i % 3) * 2
    const pz = i < 3 ? -0.9 : 0.9
    pot.position.set(px, 0.55, pz)
    const plant = new THREE.Mesh(new THREE.SphereGeometry(0.42, 6, 5), lambert(i % 2 ? 0x4cba5a : FLOWER_COLORS[i % FLOWER_COLORS.length]))
    plant.position.set(px, 1.08, pz)
    group.add(pot, plant)
  }
  addContact(group, 3.4, 2.4)
  group.add(base, hall, roofL, roofR, ridge, doorFrame, door)
  scene.add(group)
}

function addVisitorHut(scene: THREE.Scene, frame: Frame, right: number, along: number) {
  const group = plantGroup(frame, right, along)
  const hut = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.5, 3.2), lambert(0xfff3d4))
  hut.position.y = 1.35
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.05, 1.3, 4), lambert(0xff7b88))
  roof.rotation.y = Math.PI / 4
  roof.position.y = 3.15
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.7, 0.08), lambert(0x8d5a34))
  door.position.set(0, 0.95, 1.64)
  const window = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.7, 0.08), lambert(0x9be7ff))
  window.position.set(-1.1, 1.55, 1.64)
  const awning = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 0.7), lambert(0x2ec98a))
  awning.position.set(0, 2.0, 1.85)
  const annex = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.2, 2.4), lambert(0xe8f6d8))
  annex.position.set(3.4, 1.15, 0)
  const annexRoof = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.18, 2.7), lambert(0x7ec8ff))
  annexRoof.position.set(3.4, 2.35, 0)
  const d1 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.5, 0.08), lambert(0x4c8dff))
  d1.position.set(2.7, 0.85, 1.22)
  const d2 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.5, 0.08), lambert(0xff5d73))
  d2.position.set(4.1, 0.85, 1.22)
  const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.28, 0.05), lambert(0x4c8dff))
  s1.position.set(2.7, 1.75, 1.24)
  const s2 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.28, 0.05), lambert(0xff5d73))
  s2.position.set(4.1, 1.75, 1.24)
  addContact(group, 3.8, 2.0)
  group.add(hut, roof, door, window, awning, annex, annexRoof, d1, d2, s1, s2)
  scene.add(group)
}

function addKiosk(scene: THREE.Scene, frame: Frame, right: number, along: number, color: number) {
  const group = plantGroup(frame, right, along)
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.1, 1.8), lambert(0xfffaf4))
  body.position.y = 1.15
  const awning = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.1, 1.2), lambert(color))
  awning.position.set(0, 2.25, 0.85)
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 1.2), lambert(0xfffaf4))
  stripe.position.set(0, 2.14, 0.85)
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.45), lambert(0xc4844a))
  counter.position.set(0, 1.15, 1.05)
  const window = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 0.06), lambert(0x9be7ff))
  window.position.set(0, 1.7, 0.92)
  const sign = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.45, 0.08), lambert(0xffd24a))
  sign.position.set(0, 2.58, 0.2)
  const poleL = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6), lambert(0xc4844a))
  poleL.position.set(-1.2, 1.1, 1.2)
  const poleR = poleL.clone()
  poleR.position.x = 1.2
  addContact(group, 1.5, 1.2)
  group.add(body, awning, stripe, counter, window, sign, poleL, poleR)
  scene.add(group)
}

function addPicnic(scene: THREE.Scene, frame: Frame, right: number, along: number) {
  const group = plantGroup(frame, right, along)
  const table = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.8), lambert(0xc4844a))
  table.position.y = 0.7
  for (const x of [-0.7, 0.7]) {
    for (const z of [-0.28, 0.28]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), lambert(0x8d5a34))
      leg.position.set(x, 0.35, z)
      group.add(leg)
    }
  }
  for (const z of [-0.85, 0.85]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.35), lambert(0xd0894e))
    bench.position.set(0, 0.42, z)
    group.add(bench)
  }
  addContact(group, 1.2, 1.1)
  group.add(table)
  scene.add(group)
}

function addParkFountain(scene: THREE.Scene, frame: Frame, lives: Live[], right: number, along: number) {
  const group = plantGroup(frame, right, along)
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.25, 0.36, 16), lambert(0xf2efe6))
  basin.position.y = 0.2
  const water = new THREE.Mesh(new THREE.CircleGeometry(1.8, 16), lambert(0x6ad0ff, { transparent: true, opacity: 0.85 }))
  water.rotation.x = -Math.PI / 2
  water.position.y = 0.4
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 0.9, 10), lambert(0xf2efe6))
  pedestal.position.y = 0.85
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.55, 0.2, 12), lambert(0xf2efe6))
  bowl.position.y = 1.35
  const jet = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.0, 8), lambert(0x9be7ff, { transparent: true, opacity: 0.7 }))
  jet.position.y = 1.95
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    const bloom = new THREE.Mesh(new THREE.SphereGeometry(0.2, 7, 6), lambert(FLOWER_COLORS[i % FLOWER_COLORS.length]))
    bloom.position.set(Math.cos(a) * 2.35, 0.42, Math.sin(a) * 2.35)
    group.add(bloom)
  }
  addContact(group, 2.5, 2.5)
  group.add(basin, water, pedestal, bowl, jet)
  scene.add(group)
  lives.push({
    update(_dt, time) {
      jet.scale.y = 1 + Math.sin(time * 3) * 0.12
    },
  })
}

function addParkBeds(scene: THREE.Scene, frame: Frame, right: number, along: number) {
  const p = frame.position.clone().addScaledVector(frame.right, right).addScaledVector(frame.tangent, along)
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.5, 0.2, 12), lambert(0xd0894e))
  rim.position.copy(p)
  rim.position.y = 0.12
  const dirt = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.08, 12), lambert(0x8d5a34))
  dirt.position.copy(p)
  dirt.position.y = 0.22
  scene.add(rim, dirt)
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2
    const bloom = new THREE.Mesh(new THREE.SphereGeometry(0.16 + (k % 3) * 0.03, 7, 6), lambert(FLOWER_COLORS[k % FLOWER_COLORS.length]))
    bloom.position.set(p.x + Math.cos(a) * 0.7, 0.4, p.z + Math.sin(a) * 0.7)
    scene.add(bloom)
  }
}

function addParkDressing(scene: THREE.Scene, track: Track, stations: BuiltRoute['stations'], lives: Live[], rand: () => number) {
  scene.add(new THREE.Mesh(ribbon(track, -4.7, 0.95, 0.045, 2), lambert(0xf3e0b0)))
  scene.add(new THREE.Mesh(ribbon(track, 8.1, 1.0, 0.045, 2), lambert(0xf3e0b0)))
  const flower = stationFrame(track, stations[0].distance)
  const duck = stationFrame(track, stations[1].distance)
  const rainbow = stationFrame(track, stations[2].distance)
  addGreenhouse(scene, flower, -16, 14)
  addVisitorHut(scene, flower, 14.6, -9)
  addKiosk(scene, flower, 13.2, 10, 0xff5d73)
  addParkBeds(scene, flower, -12, 10)
  addGazebo(scene, duck, -15, 16.5)
  addPicnic(scene, duck, 14, 8)
  addPicnic(scene, duck, 14, -9)
  addKiosk(scene, duck, 13.5, 16, 0x4c8dff)
  addPlayground(scene, rainbow, 16.2, 2)
  addParkFountain(scene, rainbow, lives, -16, -11)
  addKiosk(scene, rainbow, 14, -13, 0x2ec98a)
  addParkBeds(scene, rainbow, -12, 14)
  const distances = stations.map((station) => station.distance)
  walk(track, rand, 36, distances, 26, (frame, side) => {
    const offset = side < 0 ? -(13 + rand() * 3) : 13.5 + rand() * 3
    const along = (rand() - 0.5) * 4
    const roll = rand()
    if (roll < 0.34) addPicnic(scene, frame, offset, along)
    else if (roll < 0.62) addKiosk(scene, frame, offset, along, AWNINGS[Math.floor(rand() * AWNINGS.length)])
    else addParkBeds(scene, frame, offset, along)
  })
}

function stationFrame(track: Track, distance: number) {
  return track.sampleAt(distance)
}

export function createRouteWorld(scene: THREE.Scene, built: BuiltRoute): WorldBundle {
  const palette = PALETTE[built.def.id]
  const lives: Live[] = []
  const labels: CSS2DObject[] = []
  const rand = rng(built.def.id === 'park' ? 11 : built.def.id === 'city' ? 29 : 47)
  applyAtmosphere(scene, palette, built.def.id === 'coast' ? 90 : 60)
  addGround(scene, palette, built.def.id, built.track, rand)
  addClouds(scene, lives, 80)
  const distances = built.stations.map((station) => station.distance)
  addTrack(scene, built.track, palette, built.def.id === 'city', distances)
  built.stations.forEach((station, index) => {
    const frame = stationFrame(built.track, station.distance)
    addStation(scene, frame, palette, station.name, labels)
    addPad(scene, frame, 30, 0xfff3b0, 0.12)
    addPad(scene, frame, 8.4, 0xffd24a, 0.15)
    const gateD = Math.max(4, station.distance - 42)
    if (index > 0) addGate(scene, built.track.sampleAt(gateD))
    if (built.def.id === 'city') addCrosswalk(scene, built.track.sampleAt(Math.max(4, station.distance - 8)))
  })

  if (built.def.id === 'park') {
    addTrees(scene, built.track, distances, rand, true)
    addFlowers(scene, built.track, distances, rand)
    addBushes(scene, built.track, distances, rand)
    addPond(scene, stationFrame(built.track, built.stations[1].distance), lives)
    addRainbow(scene, stationFrame(built.track, built.stations[2].distance), lives)
    addFlowerBeds(scene, stationFrame(built.track, built.stations[0].distance))
    addParkDressing(scene, built.track, built.stations, lives, rand)
  } else if (built.def.id === 'city') {
    addBuildings(scene, built.track, distances, rand)
    addStreetTrees(scene, built.track, distances, rand)
    addCars(scene, built.track, distances, rand)
    addBakery(scene, stationFrame(built.track, built.stations[0].distance))
    addLibrary(scene, stationFrame(built.track, built.stations[1].distance))
    addFountain(scene, stationFrame(built.track, built.stations[2].distance))
    addSchool(scene, stationFrame(built.track, built.stations[3].distance))
  } else {
    addPalms(scene, built.track, distances, rand)
    addRocks(scene, built.track, distances, rand)
    addSea(scene, built.track, built.stations, lives)
    addBeach(scene, built.track, distances, rand)
    addLighthouse(scene, stationFrame(built.track, built.stations[1].distance), lives)
    addPinesCluster(scene, stationFrame(built.track, built.stations[3].distance))
    addShells(scene, stationFrame(built.track, built.stations[0].distance), rand)
    addMountains(scene, built.track)
  }

  const train = createTrain(built.def.train, built.def.accent, built.def.roof)
  scene.add(train.group)
  const people = new PlatformPeople()
  scene.add(people.group)
  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(2.3, 18),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.16, depthWrite: false }),
  )
  blob.rotation.x = -Math.PI / 2
  blob.position.y = 0.04
  scene.add(blob)
  return { train, people, blob, lives, labels }
}

export interface PreviewWorld {
  update(dt: number, time: number, camera: THREE.PerspectiveCamera): void
  renderMirror(renderer: THREE.WebGLRenderer): void
}

export function createPreview(scene: THREE.Scene): PreviewWorld {
  const points = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2
    return { x: Math.cos(a) * 32, z: Math.sin(a) * 22 }
  })
  const track = trackFromPoints(points, true)
  const palette = PALETTE.park
  const lives: Live[] = []
  const rand = rng(7)
  applyAtmosphere(scene, palette, 40)
  addGround(scene, palette, 'park', track, rand)
  addClouds(scene, lives, 40)
  addTrack(scene, track, palette, false, [])
  addTrees(scene, track, [], rand, true)
  addFlowers(scene, track, [], rand)
  addBushes(scene, track, [], rand)
  addStation(scene, track.sampleAt(0), palette, '公园站', [], false)
  const train = createTrain('#2ec98a', '#ff5d8f', '#fff6e4')
  scene.add(train.group)
  train.setRiderCount(6)
  let distance = 0
  return {
    update(dt, time, camera) {
      distance += dt * 6
      const frame = track.sampleAt(distance)
      train.group.position.copy(frame.position)
      train.group.position.y = LAYOUT.trainY
      train.group.quaternion.copy(frame.quat)
      train.spinWheels(distance)
      lives.forEach((live) => live.update(dt, time))
      const angle = time * 0.12
      camera.position.set(Math.sin(angle) * 48, 18, Math.cos(angle) * 48)
      camera.lookAt(8, 1.4, 0)
    },
    renderMirror(renderer) {
      train.renderMirror(renderer, scene)
    },
  }
}

export function disposeScene(scene: THREE.Scene) {
  const geos = new Set<THREE.BufferGeometry>()
  const mats = new Set<THREE.Material>()
  const labels: HTMLElement[] = []
  scene.traverse((obj) => {
    if (obj.userData.mirrorTarget instanceof THREE.WebGLRenderTarget) {
      obj.userData.mirrorTarget.dispose()
    }
    if (obj instanceof CSS2DObject) labels.push(obj.element)
    const mesh = obj as THREE.Mesh
    if (mesh.isMesh) {
      if (mesh.geometry) geos.add(mesh.geometry)
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      materials.forEach((material) => mats.add(material))
    }
  })
  geos.forEach((geo) => geo.dispose())
  mats.forEach((material) => {
    const record = material as unknown as Record<string, unknown>
    Object.keys(record).forEach((key) => {
      const value = record[key]
      if (value instanceof THREE.Texture) value.dispose()
    })
    material.dispose()
  })
  labels.forEach((label) => label.remove())
  scene.clear()
}
