import { MathUtils, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CAP, WALL, forward, walls } from '../../shared/3d/shot'
import type { Vec3 } from '../../shared/3d/shot'

type Mode = 'observe' | 'aim' | 'replay'
const corner = new Vector3(0.62, 0.50, 0.66)
const transitionMs = 250

export function aimPosition(cap: Vec3, yaw: number, aspect: number) {
  const heading = forward(yaw)
  const distance = aspect < 1.0 ? 0.218 : 0.20
  const height = aspect < 1.0 ? 0.137 : 0.123
  const rail = Math.min(...walls.map(wall => railDistance(cap, heading, wall)))
  let back = Math.min(distance, rail - 0.008)
  let y = cap.y + height - 0.008
  if (back < 0.07) {
    // Raise the sight line from the cap top above the closest edge of the rail.
    back = 0.13
    const top = cap.y + CAP.height / 2
    const rise = (WALL.height + 0.009 - top) * back / Math.max(rail, 0.025)
    y = Math.max(y, top + rise)
  }
  return { x: cap.x - heading.x * back, y, z: cap.z - heading.z * back }
}

function railDistance(cap: Vec3, heading: Vec3, wall: (typeof walls)[number]) {
  let entry = 0
  let exit = Infinity
  for (const axis of ['x', 'z'] as const) {
    const delta = -heading[axis]
    const half = (axis === 'x' ? wall.width : wall.depth) / 2
    const origin = cap[axis] - wall[axis]
    if (Math.abs(delta) < 1e-8) {
      if (Math.abs(origin) > half) return Infinity
      continue
    }
    const a = (-half - origin) / delta
    const b = (half - origin) / delta
    entry = Math.max(entry, Math.min(a, b))
    exit = Math.min(exit, Math.max(a, b))
  }
  return entry <= exit ? entry : Infinity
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
  private switchedAt = -Infinity
  mode: Mode = 'observe'
  top = false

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
    this.mode = mode
    this.previousPosition.copy(this.view.position)
    this.previousRotation.copy(this.view.quaternion)
    this.previousFov = this.view.fov
    this.switchedAt = now
  }

  canAim(now = performance.now()) {
    return this.mode === 'aim' && (this.reduced.matches || now - this.switchedAt >= transitionMs)
  }

  update(now: number, cap: Vec3, yaw: number) {
    this.controls.enabled = this.mode === 'observe' && !this.top
    if (this.controls.enabled) this.controls.update()
    const d = this.desired
    const narrow = this.view.aspect < 1.0
    d.fov = narrow ? 58 : 50
    if (this.mode === 'aim') {
      const heading = forward(yaw)
      const eye = aimPosition(cap, yaw, this.view.aspect)
      d.position.set(eye.x, eye.y, eye.z)
      d.lookAt(cap.x + heading.x * 0.15, cap.y + 0.020, cap.z + heading.z * 0.15)
    } else if (this.top) {
      d.position.set(0, narrow ? 1.32 : 0.92, 0.0001)
      d.lookAt(0, 0, 0)
    } else if (this.mode === 'replay') {
      d.position.set(0.54, narrow ? 0.89 : 0.67, narrow ? 1.0 : 0.63)
      d.lookAt(0, 0, 0)
    } else {
      d.position.copy(this.orbit.position).multiplyScalar(narrow ? 1.24 : 1)
      d.quaternion.copy(this.orbit.quaternion)
    }

    const progress = this.reduced.matches ? 1 : MathUtils.smoothstep(now - this.switchedAt, 0, transitionMs)
    this.view.position.lerpVectors(this.previousPosition, d.position, progress)
    this.view.quaternion.slerpQuaternions(this.previousRotation, d.quaternion, progress)
    const fov = MathUtils.lerp(this.previousFov, d.fov, progress)
    if (this.view.fov !== fov) {
      this.view.fov = fov
      this.view.updateProjectionMatrix()
    }
  }
}
