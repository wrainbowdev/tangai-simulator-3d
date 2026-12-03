import * as T from 'three'
import { BOX_RADIUS, CAP, TABLE, WALL, shotGeometry, walls } from '../../shared/3d/shot'
import type { Player, ShotResult, TableState, Vec3 } from '../../shared/3d/shot'

const tableSightPoints = [
  { x: 0, y: 0, z: 0 },
  ...[-0.28, 0.28].flatMap(x => [-0.20, 0.20].map(z => ({ x, y: 0, z }))),
]

function woodGrain() {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 768
  const c = canvas.getContext('2d')!
  c.fillStyle = '#cc9b65'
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

function makeCap(color: number, stripe: boolean) {
  const group = new T.Group()
  const r = CAP.radius
  const h = CAP.height
  const profile = [
    [0, h / 2], [r - 0.003, h / 2], [r - 0.001, h / 2 - 0.001],
    [r, h / 2 - 0.003], [r, -h / 2 + 0.0015], [r - 0.0015, -h / 2],
    [r - 0.004, -h / 2], [r - 0.004, h / 2 - 0.004], [0, h / 2 - 0.004],
  ].map(([x, y]) => new T.Vector2(x, y))
  const plastic = new T.MeshStandardMaterial({ color, roughness: 0.36, side: T.DoubleSide })
  const cap = new T.Mesh(new T.LatheGeometry(profile, 64), plastic)
  cap.castShadow = true
  cap.receiveShadow = true
  group.add(cap)
  const ribs = new T.InstancedMesh(
    new T.BoxGeometry(0.0013, 0.009, 0.0014),
    new T.MeshStandardMaterial({ color: new T.Color(color).multiplyScalar(0.77), roughness: 0.43 }), 42,
  )
  const dummy = new T.Object3D()
  for (let i = 0; i < ribs.count; i++) {
    const a = i / ribs.count * Math.PI * 2
    dummy.position.set(Math.sin(a) * (r - 0.0004), -0.001, Math.cos(a) * (r - 0.0004))
    dummy.rotation.y = a
    dummy.updateMatrix()
    ribs.setMatrixAt(i, dummy.matrix)
  }
  group.add(ribs)
  const ink = new T.MeshBasicMaterial({ color: 0xfff5df, side: T.DoubleSide })
  const ring = new T.Mesh(new T.RingGeometry(0.022, 0.0235, 40), ink)
  ring.rotation.x = -Math.PI / 2
  ring.position.y = h / 2 + 0.00015
  group.add(ring)
  if (stripe) {
    for (const x of [-0.004, 0.004]) {
      const bar = new T.Mesh(new T.PlaneGeometry(0.0032, 0.018), ink)
      bar.rotation.x = -Math.PI / 2
      bar.position.set(x, ring.position.y, 0)
      group.add(bar)
    }
  } else {
    const dot = new T.Mesh(new T.CircleGeometry(0.006, 26), ink)
    dot.rotation.x = -Math.PI / 2
    dot.position.y = ring.position.y
    group.add(dot)
  }
  return group
}

export class GameScene {
  readonly scene = new T.Scene()
  readonly renderer = new T.WebGLRenderer({ antialias: true, alpha: false })
  private readonly caps = [makeCap(0x2f7265, false), makeCap(0xbf542d, true)]
  private readonly box = new T.Group()
  private readonly boxBody: T.Mesh
  private readonly boxLid: T.Mesh
  private readonly guides = new T.Group()
  private readonly rails: T.Mesh<T.BoxGeometry, T.MeshStandardMaterial>[] = []
  private readonly railBounds: T.Box3[] = []
  private readonly sight = new T.Ray()
  private readonly sightHit = new T.Vector3()
  private readonly arrow = new T.ArrowHelper(new T.Vector3(0, 0, -1), new T.Vector3(), 0.06, 0x236857, 0.015, 0.013)
  private readonly outline = new T.ArrowHelper(new T.Vector3(0, 0, -1), new T.Vector3(), 0.06, 0xfff7e0, 0.017, 0.017)
  private readonly shaft = new T.Mesh(new T.CylinderGeometry(0.0022, 0.0022, 1, 12),
    new T.MeshBasicMaterial({ color: 0x236857, depthTest: false }))
  private readonly strike = new T.Mesh(new T.SphereGeometry(0.0035, 14, 10),
    new T.MeshBasicMaterial({ color: 0xffecad, depthTest: false }))
  private readonly history = new T.Group()

  constructor(host: HTMLElement) {
    const { renderer, scene } = this
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFShadowMap
    renderer.domElement.setAttribute('aria-label', '3D 弹盖球桌')
    host.prepend(renderer.domElement)
    scene.background = new T.Color(0xf0e8d9)
    scene.add(new T.HemisphereLight(0xfff6e6, 0x8d7561, 2.08))
    const key = new T.DirectionalLight(0xfff3dc, 2.25)
    key.position.set(-0.60, 1.25, 0.55)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    key.shadow.camera.left = key.shadow.camera.bottom = -0.65
    key.shadow.camera.right = key.shadow.camera.top = 0.65
    key.shadow.normalBias = 0.0013
    scene.add(key)

    const wood = new T.MeshStandardMaterial({ map: woodGrain(), roughness: 0.57 })
    const trim = new T.MeshStandardMaterial({ color: 0x95623b, roughness: 0.72 })
    const rail = new T.MeshStandardMaterial({ color: 0x9d6b43, roughness: 0.71 })
    const table = new T.Mesh(new T.BoxGeometry(TABLE.width, TABLE.thickness, TABLE.depth),
      [trim, trim, wood, trim, trim, trim])
    table.position.y = -TABLE.thickness / 2
    table.receiveShadow = true
    table.castShadow = true
    scene.add(table)
    for (const w of walls) {
      const mesh = new T.Mesh(new T.BoxGeometry(w.width, WALL.height, w.depth), rail.clone())
      mesh.position.set(w.x, WALL.height / 2, w.z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      scene.add(mesh)
      this.rails.push(mesh)
      this.railBounds.push(new T.Box3().setFromObject(mesh))
    }
    const ground = new T.Mesh(new T.PlaneGeometry(20, 20),
      new T.MeshStandardMaterial({ color: 0xe4d7c3, roughness: 1 }))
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
      new T.MeshStandardMaterial({ color: 0xe4e0d4, roughness: 0.56 }))
    this.boxLid = new T.Mesh(new T.CylinderGeometry(BOX_RADIUS, BOX_RADIUS, 1, 64),
      new T.MeshStandardMaterial({ color: 0xfffcf3, roughness: 0.42 }))
    this.box.add(this.boxBody, this.boxLid)
    this.box.castShadow = true
    this.boxBody.castShadow = this.boxLid.castShadow = true
    this.boxBody.receiveShadow = this.boxLid.receiveShadow = true
    this.guides.add(this.outline, this.arrow, this.shaft, this.strike)
    this.shaft.renderOrder = 2
    for (const [index, a] of [this.outline, this.arrow].entries()) {
      const line = a.line.material as T.LineBasicMaterial
      const cone = a.cone.material as T.MeshBasicMaterial
      line.depthTest = cone.depthTest = false
      a.line.visible = false
      a.line.renderOrder = a.cone.renderOrder = index + 2
    }
    this.strike.renderOrder = 4
    scene.add(this.box, ...this.caps, this.guides, this.history)
  }

  setBoxHeight(height: number) {
    this.boxBody.scale.y = height * 0.72
    this.boxBody.position.y = height * 0.36
    this.boxLid.scale.y = height * 0.24
    this.boxLid.position.y = height * 0.88
  }

  showTable(table: TableState) {
    this.caps.forEach((cap, i) => {
      cap.position.copy(table[i].position)
      cap.quaternion.copy(table[i].rotation)
      cap.visible = cap.position.y > -0.105
    })
  }

  showAim(strike?: ReturnType<typeof shotGeometry>) {
    this.guides.visible = !!strike
    if (!strike) return
    const { point, fingerDirection, fingerStart, length } = strike
    const vector = new T.Vector3().copy(fingerDirection)
    this.strike.position.copy(point)
    const headLength = Math.min(0.015, length * 0.5)
    this.arrow.setLength(length, headLength, 0.013)
    this.outline.setLength(length, headLength * 1.15, 0.017)
    for (const arrow of [this.outline, this.arrow]) {
      arrow.position.copy(fingerStart)
      arrow.setDirection(vector)
    }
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

  showHistory(result?: ShotResult) {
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
    for (const i of [0, 1] as const satisfies readonly Player[]) {
      if (!result.out[i]) addRing(result.final[i].position, CAP.radius + 0.004, i ? 0xb54b30 : 0x286257)
    }
  }
}
