import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { BOX_RADIUS, CAP, TABLE, WALL, shotGeometry, walls } from '../../shared/3d/shot'
import { CAP_COLORS, CAP_ICONS } from '../../shared/3d/profile'
import type { CapIcon, SeatLook } from '../../shared/3d/profile'
import type { Pose, ShotResult, Vec3 } from '../../shared/3d/shot'

const tableSightPoints = [
  { x: 0, y: 0, z: 0 },
  ...[-0.28, 0.28].flatMap(x => [-0.20, 0.20].map(z => ({ x, y: 0, z }))),
]

function woodGrain() {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 768
  const c = canvas.getContext('2d')!
  const stain = c.createLinearGradient(0, 0, 0, canvas.height)
  stain.addColorStop(0, '#b48660')
  stain.addColorStop(0.47, '#c89a70')
  stain.addColorStop(1, '#b08057')
  c.fillStyle = stain
  c.fillRect(0, 0, canvas.width, canvas.height)
  let seed = 118
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < 1200; i++) {
    const x = random() * 1024
    const y = random() * 768
    const length = 12 + random() * 640
    c.strokeStyle = random() > 0.43 ? '#80552d' : '#fce0ac'
    c.globalAlpha = 0.025 + random() * 0.10
    c.lineWidth = random() * 2.8 + 0.25
    c.beginPath()
    c.moveTo(x - length / 2, y)
    c.bezierCurveTo(x - length / 10, y + 3, x + length / 4, y - 3, x + length / 2, y)
    c.stroke()
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return map
}

function studioFloor() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const c = canvas.getContext('2d')!
  const lightPool = c.createRadialGradient(122, 117, 8, 128, 128, 125)
  lightPool.addColorStop(0, '#566573')
  lightPool.addColorStop(0.32, '#3d4856')
  lightPool.addColorStop(1, '#171e29')
  c.fillStyle = lightPool
  c.fillRect(0, 0, 256, 256)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.repeat.set(3, 3)
  map.offset.set(-1, -1)
  return map
}

function makeCap(look: SeatLook) {
  const group = new T.Group()
  const color = CAP_COLORS[look.color].shell
  const r = CAP.radius
  const h = CAP.height
  const half = h / 2
  // Photo-matched render shell: an almost vertical ribbed wall, a softly
  // rolled crown, and a fine flange seated on the very bottom of the cap.
  // Keep this independent of the low-rim physics calibration.
  const lowerWall = r - 0.00065
  const upperWall = r - 0.00087
  const profile = [
    [0, half], [r - 0.00165, half], [r - 0.00115, half - 0.00018],
    [upperWall, half - 0.00065], [upperWall, half - 0.0015],
    [lowerWall, -half + 0.00112], [lowerWall, -half + 0.00078],
    [r - 0.00016, -half + 0.00078], [r, -half + 0.00057],
    [r, -half + 0.00022], [r - 0.00020, -half],
    [r - 0.00185, -half], [r - 0.00205, half - 0.0022], [0, half - 0.0022],
  ].map(([x, y]) => new T.Vector2(x, y))
  const plastic = new T.MeshPhysicalMaterial({
    color, roughness: 0.42, clearcoat: 0.28, clearcoatRoughness: 0.33, side: T.DoubleSide,
  })
  const cap = new T.Mesh(new T.LatheGeometry(profile, 64), plastic)
  cap.castShadow = true
  cap.receiveShadow = true
  group.add(cap)
  const ribs = new T.InstancedMesh(
    new T.BoxGeometry(0.00058, 0.0124, 0.00036),
    new T.MeshStandardMaterial({ color: new T.Color(color).multiplyScalar(0.77), roughness: 0.43 }), 64,
  )
  const dummy = new T.Object3D()
  const ribRadius = (lowerWall + upperWall) / 2 - 0.00002
  for (let i = 0; i < ribs.count; i++) {
    const a = i / ribs.count * Math.PI * 2
    dummy.position.set(Math.sin(a) * ribRadius, 0, Math.cos(a) * ribRadius)
    dummy.rotation.y = a
    dummy.updateMatrix()
    ribs.setMatrixAt(i, dummy.matrix)
  }
  group.add(ribs)
  const ink = new T.MeshBasicMaterial({ color: 0xfff5df, side: T.DoubleSide })
  const ring = new T.Mesh(new T.RingGeometry(r * 0.68, r * 0.73, 40), ink)
  ring.rotation.x = -Math.PI / 2
  ring.position.y = h / 2 + 0.00015
  group.add(ring)
  const symbolInk = ink.clone()
  const symbols = new Map<CapIcon, T.Group>()
  for (const key of Object.keys(CAP_ICONS) as CapIcon[]) {
    const symbol = new T.Group()
    symbol.visible = look.icon === key
    group.add(symbol)
    symbols.set(key, symbol)
    const plane = (width: number, length: number, x: number, angle = 0) => {
      const bar = new T.Mesh(new T.PlaneGeometry(width, length), symbolInk)
      bar.rotation.set(-Math.PI / 2, 0, angle)
      bar.position.set(x, ring.position.y, 0)
      symbol.add(bar)
    }
    if (key === 'bars') {
      for (const x of [-0.004, 0.004]) plane(0.0032, 0.018, x)
    } else if (key === 'cross') {
      plane(0.004, 0.020, 0)
      plane(0.004, 0.020, 0, Math.PI / 2)
    } else {
      const sides = key === 'triangle' ? 3 : key === 'dot' ? 26 : 4
      const dot = new T.Mesh(new T.CircleGeometry(key === 'dot' ? 0.006 : 0.009, sides, key === 'square' ? Math.PI / 4 : Math.PI / 2), symbolInk)
      dot.rotation.x = -Math.PI / 2
      dot.position.y = ring.position.y
      symbol.add(dot)
    }
  }
  return {
    group,
    setLook(next: SeatLook, isDemon: boolean) {
      symbolInk.color.setHex(isDemon ? 0xff4555 : 0xfff5df)
      plastic.color.setHex(CAP_COLORS[next.color].shell)
      ribs.material.color.copy(plastic.color).multiplyScalar(0.77)
      symbols.forEach((symbol, key) => { symbol.visible = key === next.icon })
    },
  }
}

const chargeArcSegments = 120
const chargeArcAngle = 2 * Math.PI / 3

function makeChargeArc(opacity: number) {
  const mesh = new T.Mesh(
    new T.RingGeometry(CAP.radius + 0.0045, CAP.radius + 0.0075,
      chargeArcSegments, 1, Math.PI / 6, chargeArcAngle),
    new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false, toneMapped: false }),
  )
  mesh.rotation.x = -Math.PI / 2
  return mesh
}

export class GameScene {
  readonly scene = new T.Scene()
  readonly renderer = new T.WebGLRenderer({ antialias: true, alpha: false })
  private readonly caps = [
    makeCap({ name: '', color: 'teal', icon: 'dot' }), makeCap({ name: '', color: 'amber', icon: 'bars' }),
    makeCap({ name: '', color: 'blue', icon: 'triangle' }), makeCap({ name: '', color: 'violet', icon: 'diamond' }),
  ]
  private readonly capColors: number[] = [CAP_COLORS.teal.shell, CAP_COLORS.amber.shell, CAP_COLORS.blue.shell, CAP_COLORS.violet.shell]
  private readonly box = new T.Group()
  private readonly boxHollow = new T.Mesh(
    new T.CylinderGeometry(BOX_RADIUS, BOX_RADIUS, 1, 64, 1, true),
    new T.MeshBasicMaterial({ color: 0xf3f6f4, side: T.DoubleSide, transparent: true, opacity: 0.20, depthWrite: false }),
  )
  private readonly boxBody: T.Mesh
  private readonly boxLid: T.Mesh
  private readonly guides = new T.Group()
  private readonly chargeArc = new T.Group()
  private readonly chargeTrack = makeChargeArc(0.27)
  private readonly chargeFill = makeChargeArc(1)
  private readonly rails: T.Mesh<RoundedBoxGeometry, T.MeshStandardMaterial>[] = []
  private readonly railBounds: T.Box3[] = []
  private readonly sight = new T.Ray()
  private readonly sightHit = new T.Vector3()
  private readonly arrow = new T.ArrowHelper(new T.Vector3(0, 0, -1), new T.Vector3(), 0.06, 0xffffff, 0.015, 0.013)
  private readonly shaft = new T.Mesh(new T.CylinderGeometry(0.0022, 0.0022, 1, 12),
    new T.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, depthWrite: false }))
  private readonly strike = new T.Mesh(new T.SphereGeometry(0.0035, 14, 10),
    new T.MeshBasicMaterial({ color: 0xffecad, depthTest: false, transparent: true, depthWrite: false }))
  private readonly history = new T.Group()

  constructor(host: HTMLElement) {
    const { renderer, scene } = this
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFShadowMap
    renderer.toneMapping = T.NeutralToneMapping
    renderer.toneMappingExposure = 1.03
    renderer.domElement.setAttribute('aria-label', '3D 弹盖球桌')
    host.prepend(renderer.domElement)
    // A high, warm key establishes contact; a cooler, non-shadowed fill keeps the
    // playable faces legible even when a tall board obscures the key.
    const backdrop = new T.Color(0x1f2936)
    scene.background = backdrop
    scene.fog = new T.Fog(backdrop, 1.25, 3.7)
    scene.add(new T.HemisphereLight(0xe9f3ff, 0x9b7a64, 1.38))
    const key = new T.DirectionalLight(0xffe6c5, 2.65)
    key.position.set(-0.43, 1.47, 0.86)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    key.shadow.camera.left = key.shadow.camera.bottom = -0.68
    key.shadow.camera.right = key.shadow.camera.top = 0.68
    key.shadow.camera.near = 0.75
    key.shadow.camera.far = 2.55
    key.shadow.radius = 3.2
    key.shadow.bias = -0.00012
    key.shadow.normalBias = 0.00055
    key.shadow.intensity = 0.76
    const fill = new T.DirectionalLight(0xc7e2ff, 0.66)
    fill.position.set(0.82, 0.72, 0.42)
    const rim = new T.DirectionalLight(0xffdfbd, 0.38)
    rim.position.set(0.26, 0.92, -0.85)
    scene.add(key, fill, rim)

    const grain = woodGrain()
    const wood = new T.MeshPhysicalMaterial({
      map: grain, roughness: 0.49, clearcoat: 0.24, clearcoatRoughness: 0.42,
    })
    const trim = new T.MeshStandardMaterial({ color: 0x775238, roughness: 0.65 })
    const rail = new T.MeshStandardMaterial({ color: 0x9c8d83, map: grain, roughness: 0.7 })
    const table = new T.Mesh(new RoundedBoxGeometry(TABLE.width, TABLE.thickness, TABLE.depth, 2, 0.0018),
      [trim, trim, wood, trim, trim, trim])
    table.position.y = -TABLE.thickness / 2
    table.receiveShadow = true
    table.castShadow = true
    scene.add(table)
    for (const w of walls) {
      const mesh = new T.Mesh(new RoundedBoxGeometry(w.width, WALL.height, w.depth, 2, 0.002), rail.clone())
      mesh.position.set(w.x, WALL.height / 2, w.z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      scene.add(mesh)
      this.rails.push(mesh)
      this.railBounds.push(new T.Box3().setFromObject(mesh))
    }
    const ground = new T.Mesh(new T.PlaneGeometry(15, 15),
      new T.MeshStandardMaterial({ map: studioFloor(), roughness: 1 }))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.19
    ground.receiveShadow = true
    scene.add(ground)
    for (const x of [-0.32, 0.32]) for (const z of [-0.22, 0.22]) {
      const leg = new T.Mesh(new T.BoxGeometry(0.045, 0.175, 0.045), trim)
      leg.position.set(x, -0.105, z)
      leg.castShadow = true
      scene.add(leg)
    }

    this.boxBody = new T.Mesh(new T.CylinderGeometry(BOX_RADIUS, BOX_RADIUS, 1, 64),
      new T.MeshStandardMaterial({ color: 0xd7d6d1, roughness: 0.55 }))
    this.boxLid = new T.Mesh(new T.CylinderGeometry(BOX_RADIUS, BOX_RADIUS, 1, 64),
      new T.MeshPhysicalMaterial({ color: 0xf8f5ef, roughness: 0.43, clearcoat: 0.17 }))
    this.box.add(this.boxBody, this.boxLid, this.boxHollow)
    this.boxHollow.visible = false
    this.box.castShadow = true
    this.boxBody.castShadow = this.boxLid.castShadow = true
    this.boxBody.receiveShadow = this.boxLid.receiveShadow = true
    this.guides.add(this.arrow, this.shaft, this.strike)
    this.shaft.renderOrder = 2
    this.arrow.line.visible = false
    const arrowHead = this.arrow.cone.material as T.MeshBasicMaterial
    arrowHead.depthTest = false
    arrowHead.transparent = true
    arrowHead.depthWrite = false
    this.arrow.cone.renderOrder = 3
    this.strike.renderOrder = 4
    this.chargeTrack.renderOrder = 1
    this.chargeFill.renderOrder = 2
    this.chargeArc.add(this.chargeTrack, this.chargeFill)
    this.chargeArc.visible = false
    scene.add(this.box, ...this.caps.map(cap => cap.group), this.guides, this.history, this.chargeArc)
  }

  setBoxHeight(height: number) {
    this.boxHollow.position.y = height / 2
    this.boxHollow.scale.y = height
    this.boxBody.scale.y = height * 0.72
    this.boxBody.position.y = height * 0.36
    this.boxLid.scale.y = height * 0.24
    this.boxLid.position.y = height * 0.88
  }

  setBoxHollow(hollow: boolean) {
    this.boxBody.visible = this.boxLid.visible = !hollow
    this.boxHollow.visible = hollow
  }

  setCapLooks(looks: readonly SeatLook[], demonRole?: number) {
    looks.forEach((look, i) => {
      this.caps[i]?.setLook(look, i === demonRole)
      this.capColors[i] = CAP_COLORS[look.color].shell
    })
  }

  showTable(table: readonly Pose[]) {
    this.caps.forEach(({ group: cap }, i) => {
      if (!table[i]) { cap.visible = false; return }
      cap.position.copy(table[i].position)
      cap.quaternion.copy(table[i].rotation)
      cap.visible = cap.position.y > -0.105
    })
  }

  showChargeArc(cap: Vec3, yaw: number, power?: number) {
    this.chargeArc.visible = power !== undefined
    if (power === undefined) return
    this.chargeArc.position.set(cap.x, cap.y + CAP.height / 2 + 0.009, cap.z)
    this.chargeArc.rotation.y = -yaw
    // RingGeometry uses two indexed triangles per angular segment.
    this.chargeFill.geometry.setDrawRange(0, 6 * Math.round(chargeArcSegments * T.MathUtils.clamp(power, 0, 1)))
  }

  chargeArcProgress() {
    return this.chargeArc.visible ? this.chargeFill.geometry.drawRange.count / (6 * chargeArcSegments) : null
  }

  showAim(strike?: ReturnType<typeof shotGeometry>) {
    this.guides.visible = !!strike
    if (!strike) return
    const { point, fingerDirection, fingerStart, length } = strike
    const vector = new T.Vector3().copy(fingerDirection)
    this.strike.position.copy(point)
    const headLength = Math.min(0.015, length * 0.5)
    this.arrow.setLength(length, headLength, 0.013)
    this.arrow.position.copy(fingerStart)
    this.arrow.setDirection(vector)
    const shaftLength = length - headLength
    this.shaft.scale.y = shaftLength
    this.shaft.position.copy(fingerStart).addScaledVector(vector, shaftLength / 2)
    this.shaft.quaternion.copy(this.arrow.quaternion)
  }

  showRails(eye: T.Vector3, subjects: Vec3[], dt: number) {
    const targets = [...subjects, ...tableSightPoints]
    this.sight.origin.copy(eye)
    for (const [index, rail] of this.rails.entries()) {
      const bounds = this.railBounds[index]
      const blocksView = bounds.containsPoint(eye) || targets.some(target => {
        this.sight.direction.copy(target).sub(eye)
        const distance = this.sight.direction.length()
        if (!distance) return false
        this.sight.direction.multiplyScalar(1 / distance)
        const hit = this.sight.intersectBox(bounds, this.sightHit)
        return hit !== null && hit.distanceToSquared(eye) < distance ** 2
      })
      const targetOpacity = blocksView ? 0.14 : 1
      const opacity = T.MathUtils.damp(rail.material.opacity, targetOpacity, 22, dt)
      rail.material.opacity = Math.abs(opacity - targetOpacity) < 0.005 ? targetOpacity : opacity
      const transparent = rail.material.opacity < 1
      if (rail.material.transparent !== transparent) {
        rail.material.transparent = transparent
        rail.material.depthWrite = !transparent
        rail.material.needsUpdate = true
        rail.castShadow = !transparent
      }
    }
  }

  railOpacities() {
    return this.rails.map(rail => rail.material.opacity)
  }

  showHistory(result?: ShotResult<readonly Pose[], number>) {
    for (const child of [...this.history.children]) {
      const mesh = child as T.Mesh<T.BufferGeometry, T.Material>
      mesh.geometry.dispose()
      mesh.material.dispose()
      this.history.remove(mesh)
    }
    if (!result) return
    const addRing = (at: Vec3, radius: number, color: number) => {
      const ring = new T.Mesh(new T.RingGeometry(radius - 0.002, radius, 40),
        new T.MeshBasicMaterial({ color, side: T.DoubleSide, transparent: true, opacity: 0.68 }))
      ring.rotation.x = -Math.PI / 2
      ring.position.set(at.x, 0.0015, at.z)
      this.history.add(ring)
    }
    const hit = result.events.find(event => ['caps', 'box', 'wall'].includes(event.kind))
    if (hit) addRing(hit.point, 0.015, 0xfff4cc)
    for (let i = 0; i < result.final.length; i++) {
      if (!result.out[i]) addRing(result.final[i].position, CAP.radius + 0.004, this.capColors[i])
    }
  }
}
