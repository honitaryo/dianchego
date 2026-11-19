import { TUNING } from './tuning'

export class GameAudio {
  muted = false
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private motorGain: GainNode | null = null
  private motorOsc: OscillatorNode | null = null
  private motorFilter: BiquadFilterNode | null = null
  private musicOn = false
  private musicStep = 0
  private nextNoteAt = 0

  unlock() {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    if (!this.ctx) {
      const ctx = new AudioCtx()
      const master = ctx.createGain()
      master.gain.value = 0.85
      master.connect(ctx.destination)

      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.value = 80
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 320
      const gain = ctx.createGain()
      gain.gain.value = 0
      osc.connect(filter)
      filter.connect(gain)
      gain.connect(master)
      osc.start()

      this.ctx = ctx
      this.master = master
      this.motorOsc = osc
      this.motorGain = gain
      this.motorFilter = filter
      this.musicOn = true
      this.nextNoteAt = ctx.currentTime + 0.2
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    this.primeSpeech()
  }

  setMuted(muted: boolean) {
    this.muted = muted
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.05)
    }
    if (muted) this.cancelSpeech()
  }

  private live() {
    return Boolean(this.ctx && this.ctx.state === 'running' && this.master && !this.muted)
  }

  tick() {
    if (!this.live() || !this.musicOn || !this.ctx) return
    const now = this.ctx.currentTime
    if (now < this.nextNoteAt) return
    const melody = [523.25, 587.33, 659.25, 783.99, 659.25, 587.33, 523.25, 392, 440, 523.25, 659.25, 783.99]
    this.tone(melody[this.musicStep % melody.length], 0.018, 0.26, 0, 'sine')
    this.musicStep += 1
    this.nextNoteAt = now + 0.46
  }

  updateMotor(speed: number) {
    if (!this.live() || !this.motorGain || !this.motorOsc || !this.motorFilter || !this.ctx) return
    const s = Math.abs(speed)
    const t = Math.min(1, s / Math.max(0.001, TUNING.maxSpeed))
    const volume = s < 0.25 ? 0 : 0.012 + t * 0.043
    this.motorGain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.12)
    this.motorOsc.frequency.setTargetAtTime(68 + t * 90, this.ctx.currentTime, 0.12)
    this.motorFilter.frequency.setTargetAtTime(280 + t * 300, this.ctx.currentTime, 0.12)
  }

  chime() {
    this.tone(880, 0.07, 0.14)
    this.tone(1174, 0.07, 0.18, 0.12)
  }

  success() {
    ;[523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => this.tone(freq, 0.07, 0.16, i * 0.08, 'triangle'))
  }

  door() {
    this.noise(0.12, 0.045)
    this.tone(620, 0.05, 0.1)
  }

  brake() {
    this.noise(0.16, 0.03, 500)
  }

  whistle() {
    this.tone(660, 0.05, 0.16, 0, 'square')
    this.tone(880, 0.045, 0.2, 0.14, 'square')
  }

  fanfare() {
    ;[523.25, 659.25, 783.99, 1046.5, 783.99, 1174.7].forEach((freq, i) => {
      this.tone(freq, 0.06, 0.18, i * 0.1, 'triangle')
    })
  }

  warnTone() {
    this.tone(784, 0.05, 0.16, 0, 'triangle')
    this.tone(523.25, 0.05, 0.22, 0.14, 'triangle')
  }

  derail() {
    this.tone(392, 0.055, 0.2, 0, 'sine')
    this.tone(329.63, 0.05, 0.24, 0.12, 'sine')
    this.tone(246.94, 0.045, 0.32, 0.26, 'sine')
    this.noise(0.18, 0.02, 380)
  }

  speak(text: string) {
    if (this.muted || typeof window === 'undefined' || !window.speechSynthesis) return
    try {
      window.speechSynthesis.cancel()
      const utter = new SpeechSynthesisUtterance(text)
      utter.lang = 'zh-CN'
      utter.rate = 0.96
      utter.pitch = 1.18
      const voices = window.speechSynthesis.getVoices()
      const voice =
        voices.find((item) => /zh[-_]?CN/i.test(item.lang) && /female|girl|xiaoxiao|yaoyao|huihui/i.test(item.name)) ||
        voices.find((item) => /zh[-_]?CN/i.test(item.lang)) ||
        voices.find((item) => /^zh/i.test(item.lang))
      if (voice) utter.voice = voice
      window.speechSynthesis.speak(utter)
    } catch {
      // Speech is optional. The on-screen words still tell the story.
    }
  }

  private primeSpeech() {
    if (typeof window === 'undefined' || !window.speechSynthesis) return
    try {
      window.speechSynthesis.getVoices()
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        window.speechSynthesis.getVoices()
      })
    } catch {
      // Ignore.
    }
  }

  private cancelSpeech() {
    try {
      window.speechSynthesis?.cancel()
    } catch {
      // Ignore.
    }
  }

  private tone(freq: number, gainValue: number, duration: number, delay = 0, type: OscillatorType = 'sine') {
    if (!this.live() || !this.ctx || !this.master) return
    const t = this.ctx.currentTime + delay
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, gainValue), t + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    osc.connect(gain)
    gain.connect(this.master)
    osc.start(t)
    osc.stop(t + duration + 0.02)
  }

  private noise(duration: number, gainValue: number, freq = 900) {
    if (!this.live() || !this.ctx || !this.master) return
    const length = Math.max(1, Math.floor(this.ctx.sampleRate * duration))
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length)
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = freq
    const gain = this.ctx.createGain()
    gain.gain.value = gainValue
    source.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    source.start()
  }
}
