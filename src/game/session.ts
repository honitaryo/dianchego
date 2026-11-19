import * as THREE from 'three'
import { LAYOUT, TUNING, curveSafeSpeed } from './tuning'
import type { BuiltRoute, StationRuntime } from './routebuild'
import type { TrainVisual } from './train'
import type { PlatformPeople } from './passengers'
import type { GameAudio } from './audio'
import type { Input } from './input'
import type { Hud, ResultsPayload } from './ui'

type Phase = 'origin' | 'run' | 'hold' | 'exchange' | 'derail' | 'done'

export interface Rating {
  name: string
  stars: number
  note: string
}

function moveToward(current: number, target: number, rate: number, dt: number) {
  const delta = target - current
  const step = rate * dt
  if (Math.abs(delta) <= step) return target
  return current + Math.sign(delta) * step
}

export class Session {
  speed = 0
  distance: number
  resultsReady = false
  private phase: Phase = 'origin'
  private stationIndex = 0
  private door = 0
  private doorTarget = 0
  private ratings: Rating[] = []
  private onboard = 0
  private exchangeBoard = 0
  private exchangeAlight = 0
  private alightGiven = 0
  private nudged = false
  private nudgeSaid = false
  private approachChimed = false
  private holdSpoken = false
  private shownFor = -1
  private stillTime = 0
  private coach = ''
  private coachUntil = 0
  private finishIn = 0
  private time = 0
  private wasBrake = false
  private prevSpeed = 0
  private inertia = 0
  private inertiaVel = 0
  private departArmed = false
  private camPos = new THREE.Vector3()
  private camLook = new THREE.Vector3()
  private camUp = new THREE.Vector3(0, 1, 0)
  private doorPoint = new THREE.Vector3()
  viewMode: 'outside' | 'driver' = 'outside'
  private curveWarning = false
  private curveAnnounced = false
  private overSpeedTime = 0
  private endedByDerail = false
  private derailT = 0
  private derailSide = 1
  private derailLat = 0
  private derailFwd = 0
  private derailYaw = 0
  private derailRoll = 0
  private derailY = 0

  constructor(
    readonly built: BuiltRoute,
    private readonly train: TrainVisual,
    private readonly people: PlatformPeople,
    private readonly audio: GameAudio,
    private readonly input: Input,
    private readonly hud: Hud,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly blob: THREE.Mesh,
  ) {
    this.distance = built.stations[0].distance
    this.placeTrain()
    this.applyView()
    this.snapCamera()
    const first = built.stations[0]
    this.people.showWaiting(5, first.spots, this.built.track.sampleAt(first.distance).position, 3)
    this.train.setRiderCount(0)
    this.say('开门让小朋友上车吧')
    this.audio.speak(`${first.name}，请开门迎客`)
    this.sync()
  }

  update(dt: number) {
    this.time += dt
    if (this.phase === 'derail') {
      this.updateDerail(dt)
      this.placeTrain()
      this.people.update(dt, this.time)
      this.train.updateCabin(dt, this.time, this.door)
      this.updateCamera(dt)
      this.audio.updateMotor(0)
      this.sync()
      return
    }
    if (this.input.brake && !this.wasBrake && this.speed > 1) this.audio.brake()
    this.wasBrake = this.input.brake
    this.tryDoor()
    this.integrate(dt)
    this.updateCurves(dt)
    this.updateInertia(dt)
    this.nudge(dt)
    this.updatePhase(dt)
    this.updateDoors(dt)
    this.placeTrain()
    this.people.update(dt, this.time)
    this.train.updateCabin(dt, this.time, this.door)
    this.handoffPassengers()
    this.updateCamera(dt)
    this.audio.updateMotor(this.phase === 'done' ? 0 : this.speed)
    this.sync()
    if (this.phase === 'done') {
      this.finishIn -= dt
      if (this.finishIn <= 0) this.resultsReady = true
    }
  }

  toggleView() {
    this.viewMode = this.viewMode === 'outside' ? 'driver' : 'outside'
    this.applyView()
    this.snapCamera()
  }

  resultsPayload(): ResultsPayload {
    const total = this.ratings.reduce((sum, rating) => sum + rating.stars, 0)
    const max = Math.max(1, (this.built.stations.length - 1) * 3)
    if (this.endedByDerail) {
      return {
        title: '车子冲出轨道了',
        sub: `${this.built.def.name} · 弯道上开得太快啦。下次看到黄色提示，按住刹车慢一点，再来一次吧！`,
        total,
        max,
        oops: true,
        replay: '再来一次',
        lines: [
          { name: this.built.stations[0].name, detail: '从这里出发', stars: '出发' },
          ...this.ratings.map((rating) => ({
            name: rating.name,
            detail: rating.note,
            stars: `${'★'.repeat(rating.stars)}${'☆'.repeat(3 - rating.stars)}`,
          })),
          { name: '冲出轨道', detail: '弯道里要减速哦', stars: '再试' },
        ],
      }
    }
    const ratio = total / max
    const title = ratio >= 0.85 ? '小小司机冠军！' : ratio >= 0.55 ? '开得真稳！' : '全程完成，真棒！'
    const praise =
      ratio >= 0.85
        ? '每一站都停得漂亮，给你大大的赞！'
        : ratio >= 0.55
          ? '车开得很稳，小朋友都开心上车啦。'
          : '你开完了整条线，下次会停得更准。'
    return {
      title,
      sub: `${this.built.def.name} · 一共 ${total} 颗星。${praise}`,
      total,
      max,
      lines: [
        { name: this.built.stations[0].name, detail: '从这里出发', stars: '出发' },
        ...this.ratings.map((rating) => ({
          name: rating.name,
          detail: rating.note,
          stars: `${'★'.repeat(rating.stars)}${'☆'.repeat(3 - rating.stars)}`,
        })),
      ],
    }
  }

  private tryDoor() {
    if (!this.input.consumeDoor() || this.phase === 'done' || this.phase === 'derail') return
    if (Math.abs(this.door - this.doorTarget) > 0.08) return
    if (this.door > 0.2 || this.doorTarget > 0.5) {
      if (this.phase === 'exchange' && !this.exchangeComplete()) {
        this.say('再等一下，小朋友还在上下车')
        return
      }
      this.departArmed = this.phase === 'exchange' && this.exchangeComplete()
      this.doorTarget = 0
      this.audio.door()
      return
    }
    if (Math.abs(this.speed) > TUNING.stopSpeed) {
      this.say('停稳了才能开门')
      return
    }
    const station = this.built.stations[this.stationIndex]
    if (Math.abs(this.distance - station.distance) > TUNING.zone) {
      this.say('到了站台再开门吧')
      return
    }
    this.openDoors(station)
  }

  private openDoors(station: StationRuntime) {
    const last = this.stationIndex === this.built.stations.length - 1
    const origin = this.phase === 'origin'
    this.exchangeBoard = origin ? 5 : last ? 0 : 3
    this.exchangeAlight = origin ? 0 : last ? this.onboard : Math.min(2, this.onboard)
    if (!origin) {
      const rating = this.rate(station)
      this.ratings.push(rating)
      this.audio.success()
      this.hud.toast(`${rating.note} ${'★'.repeat(rating.stars)}${'☆'.repeat(3 - rating.stars)}`)
    }
    this.departArmed = false
    this.doorTarget = 1
    this.audio.door()
    this.phase = 'exchange'
    this.alightGiven = 0
    this.train.doorWorld(this.doorPoint)
    this.doorPoint.y = station.spots[0]?.y ?? LAYOUT.platformHeight
    this.train.beginCabinExchange(this.exchangeAlight, this.exchangeBoard)
    const boardDelay = this.exchangeAlight > 0 ? 2.6 + (this.exchangeAlight - 1) * 0.55 : 0.45
    this.people.beginBoarding(this.doorPoint.clone(), boardDelay)
  }

  private exchangeComplete() {
    return this.people.finished && this.train.ridersSettled
  }

  private handoffPassengers() {
    const station = this.built.stations[this.stationIndex]
    let mesh = this.train.takeExiting()
    while (mesh) {
      const spot = station.spots[Math.min(station.spots.length - 1, this.exchangeBoard + this.alightGiven)].clone()
      this.people.receiveAlighter(mesh, spot, 0.04)
      this.alightGiven += 1
      mesh = this.train.takeExiting()
    }
    mesh = this.people.takeArriving()
    while (mesh) {
      if (!this.train.receiveBoarder(mesh)) {
        const fallback = station.spots[Math.min(station.spots.length - 1, this.alightGiven)].clone()
        this.people.receiveAlighter(mesh, fallback, 0)
      }
      mesh = this.people.takeArriving()
    }
  }

  private rate(station: StationRuntime): Rating {
    const offset = Math.abs(this.distance - station.distance)
    if (this.nudged || offset > TUNING.twoStar) {
      return { name: station.name, stars: 1, note: this.nudged ? '靠站成功！' : '停住啦！' }
    }
    if (offset <= TUNING.threeStar) return { name: station.name, stars: 3, note: '完美停车！' }
    return { name: station.name, stars: 2, note: '停得很好！' }
  }

  private integrate(dt: number) {
    const doorsMoving = this.door > 0.02 || this.doorTarget > 0.02
    const locked = this.phase === 'done' || this.phase === 'derail' || this.phase === 'exchange' || doorsMoving
    if (locked) {
      this.speed = moveToward(this.speed, 0, 14, dt)
      if ((this.input.accel || this.input.brake) && doorsMoving && this.phase !== 'exchange') {
        this.say('先把门关上哦')
      }
    } else if (this.input.brake) {
      if (this.speed > TUNING.stopSpeed) this.speed -= TUNING.brake * dt
      else if (this.canReverse()) this.speed -= TUNING.reverseAccel * dt
      else this.speed = moveToward(this.speed, 0, TUNING.brake, dt)
    } else if (this.input.accel) {
      if (this.phase === 'origin') this.say('先开门，让小朋友上车')
      else this.speed += TUNING.accel * (this.phase === 'hold' ? TUNING.creep : 1) * dt
    } else {
      const sign = Math.sign(this.speed)
      const mag = Math.max(0, Math.abs(this.speed) - TUNING.coast * dt)
      this.speed = mag < 0.04 ? 0 : sign * mag
    }
    this.speed = THREE.MathUtils.clamp(this.speed, -TUNING.reverseMax, TUNING.maxSpeed)
    this.distance += this.speed * dt
    if (this.distance <= 0) {
      this.distance = 0
      this.speed = Math.max(0, this.speed)
    }
    const end = this.built.track.totalLength
    if (this.distance >= end) {
      this.distance = end
      this.speed = Math.min(0, this.speed)
    }
  }

  private canReverse() {
    if (this.phase === 'origin' || this.phase === 'hold' || this.phase === 'exchange' || this.phase === 'derail' || this.phase === 'done') return false
    const station = this.built.stations[this.stationIndex]
    return station.distance - this.distance < -(TUNING.zone + 1)
  }

  private nudge(dt: number) {
    if (this.phase !== 'run' || Math.abs(this.speed) > TUNING.stopSpeed) return
    const station = this.built.stations[this.stationIndex]
    const delta = station.distance - this.distance
    const abs = Math.abs(delta)
    if (abs <= TUNING.zone || abs >= TUNING.zone + TUNING.nudgeOuter) return
    this.distance += Math.sign(delta) * Math.min(abs - TUNING.zone + 0.35, 3.2 * dt)
    this.nudged = true
    if (!this.nudgeSaid) {
      this.nudgeSaid = true
      this.say('差一点，我帮你靠靠站台')
    }
  }

  private updatePhase(dt: number) {
    if (this.phase === 'run') {
      const station = this.built.stations[this.stationIndex]
      const delta = station.distance - this.distance
      if (delta > 120) this.approachChimed = false
      if (delta < 100 && delta > 30 && !this.approachChimed) {
        this.approachChimed = true
        this.audio.chime()
      }
      if (delta < 145 && this.shownFor !== this.stationIndex) {
        const last = this.stationIndex === this.built.stations.length - 1
        this.people.showWaiting(
          last ? 0 : 3,
          station.spots,
          this.built.track.sampleAt(station.distance).position,
          this.stationIndex + 21,
        )
        this.shownFor = this.stationIndex
      }
      if (Math.abs(this.speed) < TUNING.stopSpeed && Math.abs(delta) <= TUNING.zone) {
        this.stillTime += dt
        if (this.stillTime > 0.18) {
          this.phase = 'hold'
          this.say('停好啦，开门迎客')
          if (!this.holdSpoken) {
            this.holdSpoken = true
            this.audio.speak(`${station.name}到了`)
          }
        }
      } else {
        this.stillTime = 0
      }
    } else if (this.phase === 'hold') {
      const station = this.built.stations[this.stationIndex]
      if (Math.abs(this.distance - station.distance) > TUNING.zone + 1) {
        this.phase = 'run'
        this.stillTime = 0
        this.say('回到站台再开门')
      }
    }
  }

  private updateDoors(dt: number) {
    const step = dt * 1.45
    if (this.door < this.doorTarget) this.door = Math.min(this.doorTarget, this.door + step)
    else if (this.door > this.doorTarget) this.door = Math.max(this.doorTarget, this.door - step)
    this.train.setDoors(this.door)
    if (!this.departArmed || this.door > 0.02 || this.doorTarget !== 0 || !this.exchangeComplete()) return
    this.departArmed = false
    this.onboard = Math.max(0, this.onboard - this.exchangeAlight + this.exchangeBoard)
    const last = this.stationIndex === this.built.stations.length - 1
    if (this.stationIndex === 0) {
      this.stationIndex = 1
      this.enterRun('出发啦')
      return
    }
    if (last) {
      this.phase = 'done'
      this.finishIn = 1.3
      this.speed = 0
      this.audio.fanfare()
      this.audio.speak('你真棒，全程完成')
      this.say('到达终点！', 3)
      return
    }
    this.stationIndex += 1
    this.enterRun('关门，出发！')
  }

  private enterRun(message: string) {
    this.phase = 'run'
    this.approachChimed = false
    this.holdSpoken = false
    this.nudged = false
    this.nudgeSaid = false
    this.stillTime = 0
    this.clearCurveWarning()
    this.audio.whistle()
    const next = this.built.stations[this.stationIndex]
    this.audio.speak(`下一站，${next.name}`)
    this.say(message)
  }

  private updateCurves(dt: number) {
    if (this.phase !== 'run' || this.speed <= 0.6) {
      if (this.curveWarning && this.speed <= 0.6) this.clearCurveWarning()
      this.overSpeedTime = 0
      return
    }
    const ahead = this.built.track.peakCurvature(this.distance, this.distance + TUNING.curveLookAhead)
    const near = this.built.track.peakCurvature(this.distance - 3, this.distance + TUNING.curveNear)
    const speed = this.speed
    const warnSpeed = curveSafeSpeed(ahead.abs, TUNING.curveWarnAccel)
    const derailSpeed = curveSafeSpeed(near.abs, TUNING.curveDerailAccel)
    if (speed > warnSpeed) {
      this.curveWarning = true
      if (!this.curveAnnounced) {
        this.curveAnnounced = true
        this.audio.warnTone()
        this.audio.speak('弯道超速，快减速')
      }
    } else if (speed < warnSpeed - TUNING.curveClearMargin) {
      this.clearCurveWarning()
    }
    if (speed > derailSpeed && derailSpeed < TUNING.maxSpeed + 0.05) {
      this.overSpeedTime += dt
      if (this.overSpeedTime >= TUNING.curveGrace) {
        this.beginDerail(near.signed || ahead.signed)
      }
    } else {
      this.overSpeedTime = Math.max(0, this.overSpeedTime - dt * 1.6)
    }
  }

  private clearCurveWarning() {
    this.curveWarning = false
    this.curveAnnounced = false
    this.overSpeedTime = 0
  }

  private beginDerail(signedCurvature: number) {
    this.endedByDerail = true
    this.phase = 'derail'
    this.derailT = 0
    this.derailSide = -Math.sign(signedCurvature) || 1
    this.doorTarget = 0
    this.curveWarning = false
    this.audio.derail()
    this.audio.speak('哎呀，车子冲出轨道了，再来一次吧')
    this.say('车子冲出轨道了', 3)
  }

  private updateDerail(dt: number) {
    this.derailT += dt
    const t = this.derailT
    this.speed = moveToward(this.speed, 0, 7.5, dt)
    const ease = 1 - Math.exp(-2.8 * t)
    this.derailLat = this.derailSide * (0.25 + 3.8 * ease)
    this.derailFwd = 1.6 * ease
    this.derailYaw = this.derailSide * 0.48 * ease
    const wobble = Math.sin(Math.min(1, t / 0.55) * Math.PI) * Math.max(0, 1 - t / 1.55)
    this.derailRoll = this.derailSide * 0.2 * wobble
    this.derailY = t < 0.9 ? Math.abs(Math.sin(t * Math.PI * 2.05)) * 0.62 * (1 - t / 0.9) : 0
    this.inertia = moveToward(this.inertia, t < 0.45 ? 0.7 : 0, 2.4, dt)
    this.inertiaVel = 0
    this.prevSpeed = this.speed
    if (t >= 2.15) {
      this.speed = 0
      this.resultsReady = true
    }
  }

  private placeTrain() {
    const frame = this.built.track.sampleAt(this.distance)
    this.train.group.position.copy(frame.position)
    this.train.group.position.y = LAYOUT.trainY
    this.train.group.quaternion.copy(frame.quat)
    this.train.spinWheels(this.distance)
    // In driver view, keep the cab planted during ordinary accel/brake. Derail can still throw the car.
    const cabLocked = this.viewMode === 'driver'
    const slide = (cabLocked ? 0 : this.inertia * 0.24) + this.derailFwd
    this.train.group.position.addScaledVector(frame.tangent, slide)
    this.train.group.position.addScaledVector(frame.right, this.derailLat)
    this.train.group.position.y += this.derailY
    if (!cabLocked) this.train.group.rotateX(this.inertia * 0.06)
    this.train.group.rotateY(-this.derailYaw)
    this.train.group.rotateZ(-this.derailRoll)
    this.train.setInertia(this.inertia)
    this.blob.position.set(frame.position.x + frame.right.x * this.derailLat, 0.045, frame.position.z + frame.right.z * this.derailLat)
  }

  private updateInertia(dt: number) {
    const accel = (this.speed - this.prevSpeed) / Math.max(dt, 1 / 120)
    this.prevSpeed = this.speed
    const raw = THREE.MathUtils.clamp(-accel / TUNING.brake, -1, 1)
    const target = raw >= 0 ? raw : raw * 0.42
    const omega = 10.5
    const zeta = 0.42
    const force = omega * omega * (target - this.inertia) - 2 * zeta * omega * this.inertiaVel
    this.inertiaVel = THREE.MathUtils.clamp(this.inertiaVel + force * dt, -4, 4)
    const next = this.inertia + this.inertiaVel * dt
    this.inertia = THREE.MathUtils.clamp(next, -0.7, 1.15)
    if (next !== this.inertia) this.inertiaVel *= 0.35
  }

  private applyView() {
    if (this.viewMode === 'driver') {
      this.camera.fov = 76
      this.camera.near = 0.08
      this.train.setCabView(true)
    } else {
      this.camera.fov = 55
      this.camera.near = 0.1
      this.train.setCabView(false)
      this.camera.up.set(0, 1, 0)
    }
    this.camera.updateProjectionMatrix()
    this.hud.setViewMode(this.viewMode)
  }

  private driverCameraTargets(eye: THREE.Vector3, look: THREE.Vector3) {
    // Fixed seat pose: the rearview mirror stays in the upper windshield, dashboard at the bottom.
    // No accel/brake nudge — the viewpoint must not move when driving or stopping.
    eye.set(0, 1.74, 3.5)
    look.set(0, 1.58, 12)
    this.train.group.updateMatrixWorld()
    this.train.group.localToWorld(eye)
    this.train.group.localToWorld(look)
  }

  private snapCamera() {
    if (this.viewMode === 'driver') {
      this.driverCameraTargets(this.camPos, this.camLook)
      this.camUp.set(0, 1, 0).transformDirection(this.train.group.matrixWorld).normalize()
      this.camera.up.copy(this.camUp)
      this.camera.position.copy(this.camPos)
      this.camera.lookAt(this.camLook)
      return
    }
    const frame = this.built.track.sampleAt(this.distance)
    this.camPos.copy(frame.position).addScaledVector(frame.tangent, -15).addScaledVector(frame.right, -6.5)
    this.camPos.y += 7.6
    this.camLook.copy(frame.position).addScaledVector(frame.tangent, 12).addScaledVector(frame.right, 1.8)
    this.camLook.y += 1.6
    this.camera.up.set(0, 1, 0)
    this.camera.position.copy(this.camPos)
    this.camera.lookAt(this.camLook)
  }

  private updateCamera(dt: number) {
    if (this.viewMode === 'driver') {
      this.driverCameraTargets(this.camPos, this.camLook)
      this.camUp.set(0, 1, 0).transformDirection(this.train.group.matrixWorld).normalize()
      this.camera.up.copy(this.camUp)
      this.camera.position.copy(this.camPos)
      this.camera.lookAt(this.camLook)
      return
    }
    const frame = this.built.track.sampleAt(this.distance)
    const back = this.phase === 'derail' ? -18.5 : -15
    const desired = frame.position.clone().addScaledVector(frame.tangent, back).addScaledVector(frame.right, -6.5)
    desired.y += 7.6
    desired.addScaledVector(frame.tangent, this.inertia * 0.85 + this.derailFwd * 0.4)
    desired.addScaledVector(frame.right, this.derailLat * 0.55)
    desired.y -= Math.max(0, this.inertia) * 0.2
    desired.y += this.derailY * 0.35
    const look = frame.position.clone().addScaledVector(frame.tangent, 12 + this.derailFwd).addScaledVector(frame.right, 1.8 + this.derailLat)
    look.y += 1.6 + this.derailY
    look.addScaledVector(frame.tangent, this.inertia * 1.05)
    const k = 1 - Math.exp(-3.2 * dt)
    this.camPos.lerp(desired, k)
    this.camLook.lerp(look, 1 - Math.exp(-4.4 * dt))
    this.camera.up.set(0, 1, 0)
    this.camera.position.copy(this.camPos)
    this.camera.lookAt(this.camLook)
  }

  private say(text: string, seconds = 2.3) {
    this.coach = text
    this.coachUntil = performance.now() + seconds * 1000
  }

  private cue(): { text: string; kind: string } {
    if (this.phase === 'derail' || this.endedByDerail) return { text: '车子冲出轨道了', kind: 'alert' }
    if (this.curveWarning && this.phase === 'run') return { text: '弯道超速，快减速！', kind: 'alert' }
    if (this.coach && performance.now() < this.coachUntil) return { text: this.coach, kind: 'good' }
    const station = this.built.stations[this.stationIndex]
    const last = this.stationIndex === this.built.stations.length - 1
    if (this.phase === 'origin') return { text: '开门让小朋友上车', kind: 'good' }
    if (this.phase === 'exchange') {
      if (!this.exchangeComplete()) return { text: '小朋友上下车中', kind: 'info' }
      return { text: last ? '关门，旅程结束啦' : '可以关门出发啦', kind: 'good' }
    }
    if (this.phase === 'done') return { text: '到达终点！', kind: 'good' }
    if (this.phase === 'hold') return { text: '停好啦，开门迎客', kind: 'good' }
    const delta = station.distance - this.distance
    if (delta < -TUNING.zone) return { text: '过站啦，按住刹车倒回去', kind: 'warn' }
    if (Math.abs(delta) <= TUNING.zone) {
      if (Math.abs(this.speed) > 5) return { text: '用力刹车！', kind: 'stop' }
      if (Math.abs(this.speed) > TUNING.stopSpeed) return { text: '停在这里', kind: 'stop' }
      return { text: '停好啦，开门吧', kind: 'good' }
    }
    if (Math.abs(this.speed) < 0.8 && delta > TUNING.zone) {
      return { text: '还要再往前一点', kind: 'warn' }
    }
    if ((delta < 26 && this.speed > 2.4) || (delta < 16 && this.speed > 1.2)) {
      return { text: '准备刹车', kind: 'warn' }
    }
    if (delta < 120) return { text: '前方到站', kind: 'info' }
    return { text: '顺着轨道开', kind: 'info' }
  }

  private sync() {
    const station = this.built.stations[this.stationIndex]
    const last = this.stationIndex === this.built.stations.length - 1
    const got = this.ratings.reduce((sum, rating) => sum + rating.stars, 0)
    const max = (this.built.stations.length - 1) * 3
    const cue = this.cue()
    this.hud.setLine(this.built.def.name)
    this.hud.setStars(got, max)
    this.hud.setCue(cue.text, cue.kind)
    const delta = station.distance - this.distance
    let dist = '准备出发'
    if (this.phase === 'exchange') {
      const parts = []
      if (this.exchangeAlight) parts.push(`${this.exchangeAlight} 位下车`)
      if (this.exchangeBoard) parts.push(`${this.exchangeBoard} 位上车`)
      dist = parts.join(' · ') || '到站啦'
    } else if (this.phase === 'hold' || Math.abs(delta) <= TUNING.zone) {
      dist = '到站区域'
    } else if (this.phase !== 'origin') {
      dist = delta >= 0 ? `还有 ${Math.ceil(delta)} 米` : `过了 ${Math.ceil(-delta)} 米`
    }
    const kicker =
      this.stationIndex === 0 && this.ratings.length === 0 ? '起点站' : this.phase === 'run' ? '下一站' : last ? '终点站' : '这一站'
    let door = '车门关着'
    if (this.doorTarget > this.door + 0.05) door = '正在开门'
    else if (this.doorTarget < this.door - 0.05) door = '正在关门'
    else if (this.door > 0.2) door = '车门开着'
    this.hud.setStation(kicker, station.name, dist, door)
    this.hud.setSpeed(Math.round(Math.abs(this.speed) * 3.6), this.speed < -0.25, cue.kind === 'stop' || cue.kind === 'alert')
    this.hud.setDoorLabel(this.door > 0.2 || this.doorTarget > 0.5 ? '关门' : '开门')
    this.hud.pulse(this.pulseTarget())
  }

  private pulseTarget(): 'accel' | 'brake' | 'door' | null {
    if (this.phase === 'derail') return null
    if (this.curveWarning && this.phase === 'run') return 'brake'
    if (this.phase === 'origin' || this.phase === 'hold') return 'door'
    if (this.phase === 'exchange') return this.exchangeComplete() ? 'door' : null
    if (this.phase !== 'run') return null
    const delta = this.built.stations[this.stationIndex].distance - this.distance
    if (delta < -TUNING.zone) return 'brake'
    if (Math.abs(delta) <= TUNING.zone && Math.abs(this.speed) > 0.8) return 'brake'
    if ((delta < 26 && this.speed > 2.4) || (delta < 16 && this.speed > 1.2)) return 'brake'
    if (Math.abs(this.speed) < 0.8 && delta > TUNING.zone) return 'accel'
    return null
  }
}
