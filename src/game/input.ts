export class Input {
  accelKey = false
  brakeKey = false
  accelPtr = false
  brakePtr = false
  private doorQueued = false

  get accel() {
    return this.accelKey || this.accelPtr
  }

  get brake() {
    return this.brakeKey || this.brakePtr
  }

  requestDoor() {
    this.doorQueued = true
  }

  consumeDoor() {
    const pressed = this.doorQueued
    this.doorQueued = false
    return pressed
  }

  clearPointers() {
    this.accelPtr = false
    this.brakePtr = false
  }

  clearAll() {
    this.accelKey = false
    this.brakeKey = false
    this.accelPtr = false
    this.brakePtr = false
    this.doorQueued = false
  }
}

export function bindHold(button: HTMLElement, setDown: (down: boolean) => void) {
  const down = (event: PointerEvent) => {
    event.preventDefault()
    button.setPointerCapture(event.pointerId)
    setDown(true)
    button.classList.add('is-down')
  }
  const up = (event: PointerEvent) => {
    if (button.hasPointerCapture(event.pointerId)) {
      try {
        button.releasePointerCapture(event.pointerId)
      } catch {
        // Pointer may already be released.
      }
    }
    setDown(false)
    button.classList.remove('is-down')
  }
  button.addEventListener('pointerdown', down)
  button.addEventListener('pointerup', up)
  button.addEventListener('pointercancel', up)
  button.addEventListener('lostpointercapture', () => {
    setDown(false)
    button.classList.remove('is-down')
  })
}
