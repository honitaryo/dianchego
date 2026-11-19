import { ROUTES } from './routes'
import { MAX_SPEED_KMH } from './tuning'
import type { Input } from './input'
import { bindHold } from './input'

export interface ResultsPayload {
  title: string
  sub: string
  total: number
  max: number
  lines: { name: string; detail: string; stars: string }[]
  oops?: boolean
  replay?: string
}

export class Hud {
  onPick: (id: string) => void = () => {}
  onHome: () => void = () => {}
  onReplay: () => void = () => {}
  onToggleMute: () => void = () => {}
  onToggleView: () => void = () => {}

  private readonly home: HTMLElement
  private readonly play: HTMLElement
  private readonly results: HTMLElement
  private readonly lineName: HTMLElement
  private readonly stars: HTMLElement
  private readonly cue: HTMLElement
  private readonly kicker: HTMLElement
  private readonly stationName: HTMLElement
  private readonly stationDist: HTMLElement
  private readonly doorState: HTMLElement
  private readonly speedNum: HTMLElement
  private readonly speedUnit: HTMLElement
  private readonly speedFill: HTMLElement
  private readonly speedMax: HTMLElement
  private readonly replayButton: HTMLButtonElement
  private readonly doorButton: HTMLButtonElement
  private readonly muteButtons: HTMLButtonElement[]
  private readonly controls: HTMLButtonElement[]
  private readonly viewButton: HTMLButtonElement
  private toastTimer = 0

  constructor(parent: HTMLElement, input: Input) {
    parent.innerHTML = `
      <div id="home" class="overlay">
        <section class="panel">
          <div class="title-row">
            <div>
              <p class="eyebrow">小小司机，出发啦</p>
              <h1>电车GO</h1>
            </div>
            <button class="mute" type="button" data-mute>声音：开</button>
          </div>
          <p class="tip">按住「加速」往前开，最高 60 公里/时。看到黄色站台标记就按「刹车」。拐弯开太快时会提示「快减速」，不减速车子会冲出轨道。停稳后按「开门」，等小朋友上下车，再按「关门」出发。过站了也没关系，按住「刹车」可以倒回去。还可以点「司机视角」，从驾驶室往前看，后视镜里能看到车厢里的乘客。</p>
          <div class="line-grid" id="line-grid"></div>
          <p class="keys">电脑：W / ↑ 加速，S / ↓ 刹车，空格开门关门，V 切换司机视角。平板：按下面的大按钮，也可以点「司机视角」。</p>
        </section>
      </div>
      <div id="play" class="overlay hidden">
        <header class="topbar">
          <button class="text-btn" type="button" id="back">选线路</button>
          <div class="pill" id="line-name">公园小环线</div>
          <div class="pill" id="star-bank">0 / 6 星</div>
          <button class="mute" type="button" data-mute>声音：开</button>
          <button class="view-btn" type="button" id="btn-view">司机视角<span>V</span></button>
        </header>
        <div id="cue" class="cue info">顺着轨道开</div>
        <section class="station-card">
          <div id="kicker" class="kicker">下一站</div>
          <div id="station-name">花朵站</div>
          <div id="station-dist">还有 80 米</div>
          <div id="door-state">车门关着</div>
        </section>
        <div class="speed-wrap">
          <div id="speed-num">0</div>
          <div id="speed-unit">公里/时</div>
          <div class="speed-bar"><i id="speed-fill"></i></div>
          <div id="speed-max">最高 60</div>
        </div>
        <p class="drive-hint">停稳后按住「刹车」，车会慢慢倒回去</p>
        <div class="controls">
          <button id="btn-brake" class="ctrl brake" type="button"><b>刹车</b><span>S</span></button>
          <button id="btn-door" class="ctrl door" type="button"><b>开门</b><span>空格</span></button>
          <button id="btn-accel" class="ctrl accel" type="button"><b>加速</b><span>W</span></button>
        </div>
        <div id="toast" class="toast hidden"></div>
      </div>
      <div id="results" class="overlay hidden">
        <section class="results-card">
          <p class="eyebrow">本次旅程</p>
          <h2 id="results-title">全程完成，真棒！</h2>
          <p id="results-sub"></p>
          <div id="results-total" class="results-total"></div>
          <ol id="results-list"></ol>
          <div class="results-actions">
            <button id="btn-replay" class="big green" type="button">再开一次</button>
            <button id="btn-home" class="big blue" type="button">选别的线路</button>
          </div>
        </section>
        <div id="confetti"></div>
      </div>
    `

    const grid = parent.querySelector('#line-grid') as HTMLElement
    ROUTES.forEach((route) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `line-card theme-${route.id}`
      button.innerHTML = `
        <span class="badge">${route.badge}</span>
        <strong>${route.name}</strong>
        <em>${route.stations.length} 个站</em>
        <span class="summary">${route.summary}</span>
        <span class="depart">出发</span>
      `
      button.addEventListener('click', () => this.onPick(route.id))
      grid.append(button)
    })

    this.home = parent.querySelector('#home') as HTMLElement
    this.play = parent.querySelector('#play') as HTMLElement
    this.results = parent.querySelector('#results') as HTMLElement
    this.lineName = parent.querySelector('#line-name') as HTMLElement
    this.stars = parent.querySelector('#star-bank') as HTMLElement
    this.cue = parent.querySelector('#cue') as HTMLElement
    this.kicker = parent.querySelector('#kicker') as HTMLElement
    this.stationName = parent.querySelector('#station-name') as HTMLElement
    this.stationDist = parent.querySelector('#station-dist') as HTMLElement
    this.doorState = parent.querySelector('#door-state') as HTMLElement
    this.speedNum = parent.querySelector('#speed-num') as HTMLElement
    this.speedUnit = parent.querySelector('#speed-unit') as HTMLElement
    this.speedFill = parent.querySelector('#speed-fill') as HTMLElement
    this.speedMax = parent.querySelector('#speed-max') as HTMLElement
    this.replayButton = parent.querySelector('#btn-replay') as HTMLButtonElement
    this.doorButton = parent.querySelector('#btn-door') as HTMLButtonElement
    this.muteButtons = [...parent.querySelectorAll<HTMLButtonElement>('[data-mute]')]
    this.viewButton = parent.querySelector('#btn-view') as HTMLButtonElement
    this.controls = [
      parent.querySelector('#btn-brake') as HTMLButtonElement,
      this.doorButton,
      parent.querySelector('#btn-accel') as HTMLButtonElement,
    ]

    bindHold(parent.querySelector('#btn-accel') as HTMLElement, (down) => {
      input.accelPtr = down
    })
    bindHold(parent.querySelector('#btn-brake') as HTMLElement, (down) => {
      input.brakePtr = down
    })
    this.doorButton.addEventListener('pointerdown', (event) => {
      event.preventDefault()
      input.requestDoor()
    })
    this.muteButtons.forEach((button) => button.addEventListener('click', () => this.onToggleMute()))
    this.viewButton.addEventListener('click', () => this.onToggleView())
    ;(parent.querySelector('#back') as HTMLButtonElement).addEventListener('click', () => this.onHome())
    ;(parent.querySelector('#btn-home') as HTMLButtonElement).addEventListener('click', () => this.onHome())
    ;(parent.querySelector('#btn-replay') as HTMLButtonElement).addEventListener('click', () => this.onReplay())
  }

  showHome() {
    this.home.classList.remove('hidden')
    this.play.classList.add('hidden')
    this.results.classList.add('hidden')
  }

  showPlay() {
    this.home.classList.add('hidden')
    this.play.classList.remove('hidden')
    this.results.classList.add('hidden')
    this.setViewMode('outside')
  }

  setViewMode(mode: 'outside' | 'driver') {
    const driver = mode === 'driver'
    this.play.classList.toggle('is-driver-view', driver)
    this.viewButton.classList.toggle('is-driver', driver)
    this.viewButton.innerHTML = driver ? '车外视角<span>V</span>' : '司机视角<span>V</span>'
  }

  showResults(payload: ResultsPayload) {
    this.play.classList.add('hidden')
    this.results.classList.remove('hidden')
    this.results.classList.toggle('is-oops', Boolean(payload.oops))
    const title = this.results.querySelector('#results-title') as HTMLElement
    const sub = this.results.querySelector('#results-sub') as HTMLElement
    const total = this.results.querySelector('#results-total') as HTMLElement
    const list = this.results.querySelector('#results-list') as HTMLElement
    const card = this.results.querySelector('.results-card') as HTMLElement
    card.classList.toggle('is-oops', Boolean(payload.oops))
    title.textContent = payload.title
    sub.textContent = payload.sub
    total.textContent = `${payload.total} / ${payload.max}`
    list.innerHTML = payload.lines
      .map(
        (line) =>
          `<li><span class="r-name">${line.name}</span><span class="r-stars">${line.stars}</span><span class="r-detail">${line.detail}</span></li>`,
      )
      .join('')
    this.replayButton.textContent = payload.replay ?? '再开一次'
    const confetti = this.results.querySelector('#confetti') as HTMLElement
    if (payload.oops) {
      confetti.innerHTML = ''
    } else {
      confetti.innerHTML = Array.from({ length: 28 }, (_, index) => {
        const left = (index * 37) % 100
        const delay = (index % 7) * 0.12
        const color = ['#ff5d8f', '#ffd24a', '#4c8dff', '#2ec98a', '#b07cff'][index % 5]
        return `<i style="left:${left}%;background:${color};animation-delay:${delay}s"></i>`
      }).join('')
    }
  }

  setMuted(muted: boolean) {
    const label = muted ? '声音：关' : '声音：开'
    this.muteButtons.forEach((button) => {
      button.textContent = label
      button.classList.toggle('is-off', muted)
    })
  }

  setLine(name: string) {
    this.lineName.textContent = name
  }

  setStars(got: number, max: number) {
    this.stars.textContent = `${got} / ${max} 星`
  }

  setCue(text: string, kind: string) {
    if (this.cue.textContent !== text) this.cue.textContent = text
    this.cue.className = `cue ${kind}`
  }

  setStation(kicker: string, name: string, dist: string, door: string) {
    this.kicker.textContent = kicker
    this.stationName.textContent = name
    this.stationDist.textContent = dist
    this.doorState.textContent = door
  }

  setSpeed(kmh: number, reverse: boolean, urgent: boolean) {
    this.speedNum.textContent = String(kmh)
    this.speedUnit.textContent = reverse ? '正在倒车' : '公里/时'
    this.speedNum.classList.toggle('urgent', urgent)
    this.speedMax.textContent = `最高 ${MAX_SPEED_KMH}`
    const ratio = Math.min(1, Math.max(0, kmh / MAX_SPEED_KMH))
    this.speedFill.style.width = `${ratio * 100}%`
    this.speedFill.classList.toggle('hot', urgent || kmh >= MAX_SPEED_KMH - 0.5)
  }

  setDoorLabel(label: string) {
    const name = this.doorButton.querySelector('b')
    if (name && name.textContent !== label) name.textContent = label
  }

  pulse(which: 'accel' | 'brake' | 'door' | null) {
    const map = { brake: 0, door: 1, accel: 2 } as const
    this.controls.forEach((button, index) => {
      button.classList.toggle('pulse', which !== null && map[which] === index)
    })
  }

  toast(text: string) {
    const toast = this.play.querySelector('#toast') as HTMLElement
    toast.textContent = text
    toast.classList.remove('hidden')
    window.clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => toast.classList.add('hidden'), 1700)
  }
}
