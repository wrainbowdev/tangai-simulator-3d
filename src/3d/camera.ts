import { MathUtils, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { forward } from '../../shared/3d/shot'
import type { Vec3 } from '../../shared/3d/shot'

type Mode = 'observe' | 'aim' | 'replay'
const corner = new Vector3(0.62, 0.50, 0.66)
const transitionMs = 250

export function aimPosition(cap: Vec3, yaw: number, aspect: number) {
  const heading = forward(yaw)
  const distance = aspect < 1.0 ? 0.185 : 0.18
  const height = aspect < 1.0 ? 0.225 : 0.215
  return { x: cap.x - heading.x * distance, y: cap.y + height, z: cap.z - heading.z * distance }
}

export class TableCamera {
  readonly view = new PerspectiveCamera(50, 1, 0.006, 10)
  private readonly orbit = new PerspectiveCamera(50, 1, 0.006, 10)
  private readonly controls: OrbitControls
  private readonly desired = new PerspectiveCamera()
  private readonly previousPosition = new Vector3()
  private readonly previousRotation = new Quaternion()
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)')
  private previousFov = 50
  private replayFov = 50
  private orbitAtViewPosition = false
  private switchedAt = -Infinity
  mode: Mode = 'observe'
  top = false
  placement = false

  constructor(element: HTMLElement) {
    this.orbit.position.copy(corner)
    this.controls = new OrbitControls(this.orbit, element)
    this.controls.target.set(0, 0.005, 0)
    this.controls.maxPolarAngle = Math.PI * 0.48
    this.controls.minDistance = 0.23
    this.controls.maxDistance = 1.8
    this.controls.update()
    this.view.copy(this.orbit)
  }

  resize(width: number, height: number) {
    this.view.aspect = width / Math.max(1, height)
    this.view.updateProjectionMatrix()
    this.orbit.aspect = this.view.aspect
    this.orbit.updateProjectionMatrix()
  }

  setMode(mode: Mode, now = performance.now()) {
    if (mode === this.mode) return
    const before = this.mode
    if (mode === 'replay') {
      const pivotDistance = before === 'observe'
        ? Math.max(this.controls.minDistance, this.view.position.distanceTo(this.controls.target))
        : 0.32
      const direction = this.view.getWorldDirection(new Vector3())
      this.controls.target.copy(this.view.position).addScaledVector(direction, pivotDistance)
      this.orbit.position.copy(this.view.position)
      this.orbit.quaternion.copy(this.view.quaternion)
      this.orbitAtViewPosition = true
      this.replayFov = this.view.fov
    }
    this.mode = mode
    this.previousPosition.copy(this.view.position)
    this.previousRotation.copy(this.view.quaternion)
    this.previousFov = this.view.fov
    this.switchedAt = mode === 'replay' || before === 'replay' ? -Infinity : now
  }

  canAim(now = performance.now()) {
    return this.mode === 'aim' && (this.reduced.matches || now - this.switchedAt >= transitionMs)
  }

  update(now: number, cap: Vec3, yaw: number) {
    this.controls.enabled = this.mode === 'replay' || (this.mode === 'observe' && !this.top && !this.placement)
    const d = this.desired
    const narrow = this.view.aspect < 1.0
    d.fov = this.mode === 'replay' ? this.replayFov
      : this.mode === 'aim' ? (narrow ? 60 : 56) : (narrow ? 58 : 50)
    if (this.mode === 'aim') {
      const heading = forward(yaw)
      const eye = aimPosition(cap, yaw, this.view.aspect)
      d.position.set(eye.x, eye.y, eye.z)
      d.lookAt(cap.x + heading.x * 0.065, cap.y + 0.008, cap.z + heading.z * 0.065)
    } else if (this.mode === 'observe' && (this.top || this.placement)) {
      d.position.set(0, this.placement ? Math.max(0.92, 0.83 / (2 * Math.tan(d.fov * Math.PI / 360) * this.view.aspect) + 0.1) : narrow ? 1.32 : 0.92, 0.0001)
      d.lookAt(0, 0, 0)
    } else {
      d.position.copy(this.orbit.position).multiplyScalar(narrow && !this.orbitAtViewPosition ? 1.24 : 1)
      d.quaternion.copy(this.orbit.quaternion)
    }

    const progress = this.reduced.matches ? 1 : MathUtils.smoothstep(now - this.switchedAt, 0, transitionMs)
    if (progress === 1) {
      this.view.position.copy(d.position)
      this.view.quaternion.copy(d.quaternion)
    } else {
      this.view.position.lerpVectors(this.previousPosition, d.position, progress)
      this.view.quaternion.slerpQuaternions(this.previousRotation, d.quaternion, progress)
    }
    const fov = MathUtils.lerp(this.previousFov, d.fov, progress)
    if (this.view.fov !== fov) {
      this.view.fov = fov
      this.view.updateProjectionMatrix()
    }
  }
}
