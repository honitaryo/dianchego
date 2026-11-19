import * as THREE from 'three'
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { GameAudio } from './audio'
import { Input } from './input'
import { routeById } from './routes'
import { buildRoute } from './routebuild'
import { createPreview, createRouteWorld, disposeScene, type PreviewWorld, type WorldBundle } from './scenery'
import { Session } from './session'
import { Hud } from './ui'

export function startGame(app: HTMLElement) {
  const canvas = app.querySelector('#view') as HTMLCanvasElement
  const uiRoot = document.createElement('div')
  uiRoot.id = 'ui-root'
  app.append(uiRoot)

  const audio = new GameAudio()
  const input = new Input()
  const hud = new Hud(uiRoot, input)

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping
  const touch = window.matchMedia('(pointer: coarse)').matches
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, touch ? 1.25 : 1.6))

  const labels = new CSS2DRenderer()
  labels.domElement.className = 'labels'
  app.append(labels.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 700)

  let mode: 'home' | 'play' | 'results' = 'home'
  let preview: PreviewWorld | null = null
  let world: WorldBundle | null = null
  let session: Session | null = null
  let routeId = 'park'
  let last = performance.now()

  const resize = () => {
    const width = window.innerWidth
    const height = window.innerHeight
    camera.aspect = width / Math.max(1, height)
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    labels.setSize(width, height)
  }
  resize()
  window.addEventListener('resize', resize)

  const fadeLabels = () => {
    if (!world) return
    const spot = new THREE.Vector3()
    world.labels.forEach((label) => {
      if (mode !== 'play') {
        label.element.style.opacity = '0'
        return
      }
      label.getWorldPosition(spot)
      const distance = spot.distanceTo(camera.position)
      label.element.style.opacity = distance > 150 ? '0' : distance > 115 ? '0.4' : '1'
    })
  }

  const goHome = () => {
    input.clearAll()
    session = null
    world = null
    disposeScene(scene)
    camera.fov = 55
    camera.near = 0.1
    camera.up.set(0, 1, 0)
    camera.updateProjectionMatrix()
    preview = createPreview(scene)
    mode = 'home'
    hud.showHome()
  }

  const startRoute = (id: string) => {
    input.clearAll()
    audio.unlock()
    routeId = id
    session = null
    world = null
    preview = null
    disposeScene(scene)
    const built = buildRoute(routeById(id))
    world = createRouteWorld(scene, built)
    session = new Session(built, world.train, world.people, audio, input, hud, camera, world.blob)
    mode = 'play'
    hud.showPlay()
  }

  hud.onPick = startRoute
  hud.onHome = goHome
  hud.onReplay = () => startRoute(routeId)
  hud.onToggleView = () => {
    if (mode === 'play' && session) session.toggleView()
  }
  hud.onToggleMute = () => {
    audio.unlock()
    audio.setMuted(!audio.muted)
    hud.setMuted(audio.muted)
  }

  const onKey = (event: KeyboardEvent, down: boolean) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyS'].includes(event.code)) event.preventDefault()
    if (!down && event.repeat) return
    if (down) audio.unlock()
    if (mode === 'home' && down && !event.repeat) {
      if (event.code === 'Digit1') startRoute('park')
      if (event.code === 'Digit2') startRoute('city')
      if (event.code === 'Digit3') startRoute('coast')
    }
    if (mode !== 'play') return
    if (event.code === 'KeyW' || event.code === 'ArrowUp') input.accelKey = down
    if (event.code === 'KeyS' || event.code === 'ArrowDown') input.brakeKey = down
    if (down && !event.repeat && event.code === 'KeyV') session?.toggleView()
    if (down && !event.repeat && (event.code === 'Space' || event.code === 'KeyE' || event.code === 'KeyF')) {
      input.requestDoor()
    }
  }
  window.addEventListener('keydown', (event) => onKey(event, true))
  window.addEventListener('keyup', (event) => onKey(event, false))
  window.addEventListener('blur', () => input.clearAll())
  window.addEventListener('pointerdown', () => audio.unlock())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) input.clearAll()
  })

  const prevent = (event: Event) => event.preventDefault()
  app.addEventListener('contextmenu', prevent)
  app.addEventListener('gesturestart' as never, prevent)

  goHome()

  const frame = (now: number) => {
    requestAnimationFrame(frame)
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    const time = now / 1000
    if (mode === 'home' && preview) preview.update(dt, time, camera)
    if (session && (mode === 'play' || mode === 'results')) {
      session.update(dt)
      world?.lives.forEach((live) => live.update(dt, time))
      if (session.resultsReady && mode === 'play') {
        mode = 'results'
        input.clearAll()
        hud.showResults(session.resultsPayload())
      }
    }
    audio.tick()
    fadeLabels()
    if (world) world.train.renderMirror(renderer, scene)
    else preview?.renderMirror(renderer)
    renderer.render(scene, camera)
    labels.render(scene, camera)
  }
  requestAnimationFrame(frame)
}
