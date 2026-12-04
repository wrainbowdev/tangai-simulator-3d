import { chargePower, SHOT } from '../../shared/3d/shot'
import type { Shot3D } from '../../shared/3d/shot'

type Action = 'yawLeft' | 'yawRight' | 'pitchUp' | 'pitchDown' | 'offsetLeft' | 'offsetRight'
const actions: Record<string, Action> = {
  KeyA: 'yawLeft', KeyD: 'yawRight', KeyW: 'pitchUp', KeyS: 'pitchDown',
  KeyQ: 'offsetLeft', KeyE: 'offsetRight',
}

export const neutral: Shot3D = { yaw: 0, pitch: 0, offset: 0, power: SHOT.minPower }
const step = Math.PI / 180
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

type Controls = {
  active: () => boolean
  enter: () => void
  exit: () => void
  reset: () => void
  replay: () => void
  top: (active: boolean) => void
  canAim: () => boolean
  canCharge: () => boolean
  submit: (shot: Shot3D) => void
}

export class GameInput {
  aim = { ...neutral }
  private charge: { source: string; start: number } | undefined
  private readonly held = new Map<string, { action: Action; at: number }>()
  private readonly shifts = new Set<string>()
  fixedPower: number | undefined
  private hasTab = false

  constructor(private readonly controls: Controls, private readonly board: HTMLElement, ui: HTMLElement) {
    window.addEventListener('keydown', event => this.keyDown(event))
    window.addEventListener('keyup', event => this.keyUp(event))
    window.addEventListener('blur', () => this.cancel())
    document.addEventListener('visibilitychange', () => this.cancel())
    board.addEventListener('focusout', () => this.cancel())
    for (const button of ui.querySelectorAll<HTMLButtonElement>('[data-adjust]')) {
      this.bindHold(button, (source, at) => {
        if (!controls.canAim()) return
        const action = button.dataset.adjust as Action
        this.adjust(action, 1, true)
        this.held.set(source, { action, at })
      }, source => { this.held.delete(source) })
      button.addEventListener('click', event => {
        if (event.detail === 0 && controls.canAim()) this.adjust(button.dataset.adjust as Action, 1, true)
      })
    }
    this.bindHold(ui.querySelector<HTMLButtonElement>('#charge')!,
      (source, at) => this.start(source, at), (source, at, cancelled) => {
        if (this.charge?.source !== source) return
        if (cancelled) this.cancel()
        else this.release(source, at)
      })

    let swipe: { id: number; x: number } | undefined
    board.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'touch' || !controls.canAim() || !(event.target instanceof HTMLCanvasElement)) return
      event.target.setPointerCapture(event.pointerId)
      swipe = { id: event.pointerId, x: event.clientX }
    })
    board.addEventListener('pointermove', event => {
      if (swipe?.id !== event.pointerId || !controls.canAim()) return
      this.adjust('yawRight', (event.clientX - swipe.x) * 0.5)
      swipe.x = event.clientX
    })
    for (const event of ['pointercancel', 'lostpointercapture']) {
      board.addEventListener(event, () => { swipe = undefined })
    }
  }

  private bindHold(button: HTMLButtonElement, down: (source: string, at: number) => void,
    up: (source: string, at: number, cancelled: boolean) => void) {
    const blockNativeSelection = (event: Event) => event.preventDefault()
    for (const type of ['contextmenu', 'selectstart', 'dragstart']) {
      button.addEventListener(type, blockNativeSelection)
    }
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      event.preventDefault()
      this.board.focus({ preventScroll: true })
      button.setPointerCapture(event.pointerId)
      down('pointer:' + event.pointerId, event.timeStamp)
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      button.addEventListener(type, event => up('pointer:' + event.pointerId, event.timeStamp, type !== 'pointerup'))
    }
  }

  private keyDown(event: KeyboardEvent) {
    if (!this.controls.active()) return
    if (event.code.startsWith('Shift')) this.shifts.add(event.code)
    const target = event.target as HTMLElement
    if (target.closest('input:not([type]), input[type="text"], select, textarea, [contenteditable="true"]')) return
    const action = actions[event.code]
    if (action && this.controls.canAim()) {
      event.preventDefault()
      if (!event.repeat) {
        this.adjust(action, 1, true)
        this.held.set(event.code, { action, at: performance.now() })
      }
      return
    }
    if (event.code === 'Space') {
      // The fixed-power slider keeps focus while the pointer adjusts it.
      // Space can fire without taking away its arrow-key behavior.
      const fixedSlider = this.fixedPower !== undefined && target.matches('input#fixed-value[type="range"]:enabled')
      if (target.closest('button, input') && target.id !== 'charge' && !fixedSlider) return
      if (!this.controls.canCharge()) return
      event.preventDefault()
      if (!event.repeat) this.start('Space', event.timeStamp)
      return
    }
    if (event.code === 'Tab' && target === this.board && !event.shiftKey) {
      event.preventDefault()
      if (!event.repeat) {
        this.hasTab = true
        this.controls.top(true)
      }
      return
    }
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    switch (event.code) {
      case 'KeyF': this.controls.enter(); break
      case 'Escape': this.controls.exit(); break
      case 'KeyR': this.controls.reset(); break
      case 'KeyV': this.controls.replay(); break
    }
  }

  private keyUp(event: KeyboardEvent) {
    this.shifts.delete(event.code)
    this.held.delete(event.code)
    if (event.code === 'Space' && this.charge?.source === 'Space') {
      event.preventDefault()
      this.release('Space', event.timeStamp)
    }
    if (event.code === 'Tab' && this.hasTab) {
      event.preventDefault()
      this.hasTab = false
      this.controls.top(false)
    }
  }

  private adjust(action: Action, amount: number, tap = false) {
    const factor = amount * (this.shifts.size ? 0.25 : 1)
    const yawDegrees = tap ? 0.5 * amount : 2 * factor
    const aim = this.aim
    switch (action) {
      case 'yawLeft': aim.yaw -= step * yawDegrees; break
      case 'yawRight': aim.yaw += step * yawDegrees; break
      case 'pitchUp': aim.pitch = clamp(aim.pitch + step * factor, -SHOT.maxPitch, SHOT.maxPitch); break
      case 'pitchDown': aim.pitch = clamp(aim.pitch - step * factor, -SHOT.maxPitch, SHOT.maxPitch); break
      case 'offsetLeft': aim.offset = clamp(aim.offset - 0.05 * factor, -SHOT.maxOffset, SHOT.maxOffset); break
      case 'offsetRight': aim.offset = clamp(aim.offset + 0.05 * factor, -SHOT.maxOffset, SHOT.maxOffset); break
    }
    aim.yaw = Math.atan2(Math.sin(aim.yaw), Math.cos(aim.yaw))
  }

  update(now: number, dt: number) {
    if (!this.controls.canAim()) return
    for (const { action, at } of this.held.values()) {
      if (now - at > 165) this.adjust(action, dt * 36)
    }
  }

  private start(source: string, at: number) {
    if (!this.controls.canCharge() || this.charge) return
    this.charge = { source, start: at }
  }

  private release(source: string, at: number) {
    if (this.charge?.source !== source) return
    const power = this.power(at)
    this.charge = undefined
    if (this.controls.canCharge()) this.controls.submit({ ...this.aim, power })
  }

  power(now: number) {
    if (!this.charge) return this.fixedPower ?? 0
    return this.fixedPower ?? chargePower(now - this.charge.start)
  }

  get charging() { return this.charge !== undefined }

  cancel() {
    this.charge = undefined
    this.held.clear()
    this.shifts.clear()
    this.hasTab = false
    this.controls.top(false)
  }
}
