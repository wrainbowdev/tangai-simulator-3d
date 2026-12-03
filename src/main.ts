import './style.css'
import { Vector3 } from 'three'
import { TableCamera } from './3d/camera'
import { GameInput } from './3d/input'
import { practice } from './3d/practice'
import { sampleReplay } from './3d/replay'
import { RoomClient } from './3d/room-client'
import { GameScene } from './3d/scene'
import { mountUI } from './3d/ui'
import type { solveShot as SolveShot } from '../shared/3d/physics'
import { matchBoard, other, shotGeometry, SHOT, yawToward } from '../shared/3d/shot'
import type { Board, Player, Shot3D, ShotEvent, ShotResult, TableState } from '../shared/3d/shot'
import type { ReplayRecord, RoomSnapshot } from '../shared/3d/protocol'
import type { Verdict } from '../shared/3d/rules'

const root = document.querySelector<HTMLElement>('#app')!
mountUI(root)

function ui<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T
}

const stage = ui('stage')
const status = ui('status')
const report = ui('report')
const aimButton = ui<HTMLButtonElement>('aim')
const resetButton = ui<HTMLButtonElement>('reset')
const replayButton = ui<HTMLButtonElement>('replay')
const chargeButton = ui<HTMLButtonElement>('charge')
const scenario = ui<HTMLSelectElement>('scenario')
const fixed = ui<HTMLInputElement>('fixed')
const fixedValue = ui<HTMLInputElement>('fixed-value')
const power = ui<HTMLProgressElement>('power')
const viewLabel = ui('view-label')
const outputs = [ui('yaw'), ui('pitch'), ui('offset'), ui('power-value')]
const adjustments = [...root.querySelectorAll<HTMLButtonElement>('[data-adjust]')]
const labels: Record<ShotEvent['kind'], string> = {
  caps: '碰盖', box: '碰盒', wall: '碰挡板', land: '落桌', out: '出界',
}
const practiceMode = ui<HTMLButtonElement>('practice-mode')
const roomMode = ui<HTMLButtonElement>('room-mode')
const roomCode = ui<HTMLInputElement>('room-code')
const readyButton = ui<HTMLButtonElement>('ready')
const verdicts: Record<Verdict, string> = {
  clean: '有效碰盖', miss: '未碰对方盖，犯规',
  'self-out': '本方出界，犯规', 'both-out': '双方出界，犯规',
  'opening-knockout': '首轮禁杀，犯规', knockout: '击落得分',
}
const seatName = (seat: Player) => seat === 0 ? '绿盖' : '橙盖'
const debug = import.meta.env.DEV && new URLSearchParams(location.search).has('debug')

try {
  const physics = await import('../shared/3d/physics')
  await physics.initPhysics()
  start(physics.solveShot)
} catch (error) {
  status.textContent = '无法启动 3D。请检查浏览器的 WebGL 2 与 WebAssembly 支持。'
  console.error(error)
}

function start(solveShot: typeof SolveShot) {
  const graphics = new GameScene(stage)
  const camera = new TableCamera(graphics.renderer.domElement)
  let board: Board = practice[0]
  let mode: 'practice' | 'room' = 'practice'
  let replayVersion = 0
  let practiceNeedsReset = false
  let roomTurn: number | undefined
  let table: TableState = board.initial
  let shooter: Player = 0
  let last: ShotResult | undefined
  let playback: { result: ShotResult; start: number; after: TableState } | undefined
  let previous = performance.now()
  const room = new RoomClient({ sync: syncRoom, change: refreshRoom })

  const input = new GameInput({
    enter: enterAim,
    exit: exitAim,
    reset: resetPractice,
    replay: replayLast,
    top: active => { camera.top = active && camera.mode === 'observe' },
    canAim: () => camera.mode === 'aim' && mayAim(),
    canCharge: () => camera.canAim() && mayAim(),
    submit: shoot,
  }, stage, root)

  function mayAim() {
    if (playback) return false
    if (mode === 'practice') return !practiceNeedsReset
    const state = room.state
    return !!state && room.connected && !room.pending && state.phase === 'playing' &&
      state.connected.every(Boolean) && room.ticket?.seat === state.match.turn && performance.now() >= room.nextAt
  }

  function enterAim() {
    if (!mayAim() || camera.mode === 'aim') return
    camera.top = false
    camera.setMode('aim')
    stage.focus({ preventScroll: true })
    if (mode === 'room') room.aim(true)
    status.textContent = '箭头指向手指击打点。按住空格，松手锁定力度。'
  }

  function exitAim() {
    if (camera.mode !== 'aim') return
    input.cancel()
    camera.setMode('observe')
    stage.focus({ preventScroll: true })
    if (mode === 'room') { room.aim(false); refreshRoom() }
    else status.textContent = '按 F 进入瞄准。'
  }

  function resetPractice() {
    if (mode !== 'practice') return
    practiceNeedsReset = false
    input.cancel()
    playback = undefined
    table = board.initial
    if (camera.mode === 'replay') camera.setMode('observe')
    graphics.showHistory(last)
    status.textContent = '已复位。按 F 瞄准，或回放上一杆。'
    stage.focus({ preventScroll: true })
  }

  function loadPractice(index: number) {
    const training = practice[index]
    board = training
    shooter = 0
    last = undefined
    input.aim = { ...training.aim, power: SHOT.minPower }
    graphics.setBoxHeight(board.boxHeight)
    ui('scenario-detail').textContent = training.detail
    report.textContent = ''
    resetPractice()
    status.textContent = '按 F 进入瞄准。'
  }

  function play(result: ShotResult, after: TableState, startTime = performance.now()) {
    input.cancel()
    last = result
    playback = { result, start: startTime, after }
    graphics.showHistory()
    report.textContent = ''
    status.textContent = '播放中…'
    camera.setMode('replay')
  }

  function shoot(shot: Shot3D) {
    graphics.showAim()
    if (mode === 'room') {
      camera.setMode('replay')
      room.shoot(shot)
      return
    }
    const result = solveShot(board, table, shooter, shot)
    practiceNeedsReset = result.out.some(Boolean)
    play(result, result.final)
  }

  function replayLast() {
    if (!last || playback) return
    play(last, table)
    stage.focus({ preventScroll: true })
  }

  function finishReplay() {
    if (!playback) return
    const { result, after } = playback
    table = after
    playback = undefined
    camera.setMode('observe')
    if (mode === 'practice') graphics.showHistory(result)
    else refreshRoom()
    const firstHit = result.events.find(event => event.kind === 'caps' || event.kind === 'wall' || event.kind === 'box')
    const out = result.out.map((value, index) => value ? (index ? '橙盖出界' : '绿盖出界') : '').filter(Boolean)
    if (mode === 'practice') {
      status.textContent = out.length ? out.join(' · ') + '，按 R 复位。' : result.settled ? '本杆已结束。' : '已达到单杆解算时限。'
    }
    report.textContent = [
      firstHit ? labels[firstHit.kind] + ' ' + Math.round(firstHit.time * 1000) + ' ms' : '无碰撞',
      '最高 ' + (result.peak[result.shooter] * 100).toFixed(1) + ' cm',
      '初始自旋 ' + result.spin.toFixed(1) + ' rad/s',
    ].join(' · ')
  }

  function refreshRoom(message?: string) {
    if (mode !== 'room') return
    const state = room.state
    const ticket = room.ticket
    if (!room.connected && camera.mode === 'aim') {
      input.cancel()
      camera.setMode('observe')
    }
    ui('lobby').hidden = !!ticket
    ui('room-game').hidden = !ticket
    if (ticket) ui('active-room').textContent = ticket.code
    if (state && ticket) {
      ui('score-green').textContent = String(state.match.score[0])
      ui('score-orange').textContent = String(state.match.score[1])
      const winner = state.match.winner
      const turn = state.match.turn === ticket.seat ? '轮到你' : '对手回合'
      const summary = state.phase === 'finished' && winner !== null ? seatName(winner) + '获胜'
        : state.phase === 'abandoned' ? '对局结束，席位已离开'
        : state.phase === 'lobby' ? (state.present.every(Boolean) ? '双方准备后开始' : '等待对手加入')
        : playback ? '回放本杆' : !state.connected.every(Boolean) ? '等待对手重连'
        : state.aiming === other(ticket.seat) ? '对手瞄准中' : turn
      ui('turn').textContent = '你是' + seatName(ticket.seat) + ' · ' + summary
      readyButton.hidden = state.phase === 'playing' || state.phase === 'abandoned'
      readyButton.disabled = !!playback || !room.connected
      readyButton.textContent = state.ready[ticket.seat] ? '取消准备' : state.phase === 'finished' ? '再来一局' : '准备'
      if (!message && state.match.verdict && !playback) {
        message = verdicts[state.match.verdict]
      }
    }
    if (message) status.textContent = message
    else if (!ticket) status.textContent = '创建或加入本机私人房间。'
    else if (!room.connected) status.textContent = '正在恢复席位…'
    else if (playback) status.textContent = '播放本杆…'
    else if (!room.pending) status.textContent = state?.phase === 'playing' ? '按 F 瞄准。' : ''
  }

  function syncRoom(state: RoomSnapshot, replay: ReplayRecord | undefined, elapsedMs: number) {
    if (mode !== 'room') return
    const mySeat = room.ticket?.seat
    if (state.match.turnId !== roomTurn) {
      roomTurn = state.match.turnId
      shooter = mySeat ?? state.match.turn
      const own = state.match.table[shooter].position
      const opponent = state.match.table[other(shooter)].position
      input.aim = { yaw: yawToward(own, opponent), pitch: 0, offset: 0, power: SHOT.minPower }
    }
    if (replay && replay.version > replayVersion) {
      replayVersion = replay.version
      last = replay.result
      if (elapsedMs < replay.result.duration * 1000) {
        play(replay.result, state.match.table, performance.now() - elapsedMs)
      }
    } else if (camera.mode === 'aim' && !mayAim()) {
      input.cancel()
      camera.setMode('observe')
    } else if (!playback && !room.pending && camera.mode === 'replay') {
      camera.setMode('observe')
    }
    table = state.match.table
    refreshRoom()
  }

  function selectMode(next: typeof mode, invite?: string) {
    if (next === mode) return
    input.cancel()
    playback = undefined
    last = undefined
    camera.setMode('observe')
    report.textContent = ''
    graphics.showHistory()
    mode = next
    practiceMode.setAttribute('aria-pressed', String(next === 'practice'))
    roomMode.setAttribute('aria-pressed', String(next === 'room'))
    ui('practice-panel').hidden = mode !== 'practice'
    ui('room-panel').hidden = mode !== 'room'
    ui('fixed-control').hidden = resetButton.hidden = mode !== 'practice'
    if (mode === 'room') {
      board = matchBoard
      table = board.initial
      graphics.setBoxHeight(board.boxHeight)
      input.fixedPower = undefined
      room.open(invite)
    } else {
      room.leave()
      replayVersion = 0
      roomTurn = undefined
      const url = new URL(location.href)
      url.searchParams.delete('room')
      history.replaceState(null, '', url)
      updateFixed()
      loadPractice(Number(scenario.value))
    }
  }

  practiceMode.addEventListener('click', () => selectMode('practice'))
  roomMode.addEventListener('click', () => selectMode('room'))
  ui('create-room').addEventListener('click', () => room.create())
  ui('join-room').addEventListener('submit', event => {
    event.preventDefault()
    room.join(roomCode.value)
  })
  readyButton.addEventListener('click', () => room.ready())
  ui('leave-room').addEventListener('click', () => {
    selectMode('practice')
    selectMode('room')
  })
  ui('copy-invite').addEventListener('click', async () => {
    const url = new URL(location.pathname, location.origin)
    url.searchParams.set('room', room.ticket!.code)
    try {
      await navigator.clipboard.writeText(url.href)
      refreshRoom('邀请链接已复制。')
    } catch {
      refreshRoom('请分享房间号 ' + room.ticket!.code + '。')
    }
  })

  function toggleAim() {
    if (camera.mode === 'aim') exitAim()
    else enterAim()
    stage.focus({ preventScroll: true })
  }

  let touchAim: number | undefined
  let lastAimTap = -Infinity
  aimButton.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') touchAim = event.pointerId
  })
  aimButton.addEventListener('pointercancel', () => { touchAim = undefined })
  aimButton.addEventListener('pointerup', event => {
    if (event.pointerId !== touchAim) return
    touchAim = undefined
    const { left, right, top, bottom } = aimButton.getBoundingClientRect()
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) return
    lastAimTap = performance.now()
    toggleAim()
  })
  aimButton.addEventListener('click', event => {
    if (event.detail > 0 && performance.now() - lastAimTap < 500) return
    toggleAim()
  })
  resetButton.addEventListener('click', resetPractice)
  replayButton.addEventListener('click', replayLast)
  for (const [index, item] of practice.entries()) scenario.add(new Option(item.name, String(index)))
  scenario.addEventListener('change', () => loadPractice(Number(scenario.value)))
  const updateFixed = () => {
    fixedValue.disabled = !fixed.checked
    input.fixedPower = fixed.checked ? Number(fixedValue.value) / 100 : undefined
  }
  fixed.addEventListener('change', updateFixed)
  fixedValue.addEventListener('input', updateFixed)
  const size = new ResizeObserver(([box]) => {
    const { width, height } = box.contentRect
    graphics.renderer.setSize(width, height, false)
    camera.resize(width, height)
  })
  size.observe(stage)

  loadPractice(0)
  practiceMode.disabled = false
  roomMode.disabled = false
  scenario.disabled = false
  resetButton.disabled = false
  const invite = new URLSearchParams(location.search).get('room')
  let savedRoom = false
  try { savedRoom = !!sessionStorage.getItem('tgs3d-seat') } catch { /* Optional persistence. */ }
  if (invite || savedRoom) selectMode('room', invite ?? undefined)

  let aimButtonMode: string | undefined
  function tick(now: number) {
    const dt = Math.min(0.05, (now - previous) / 1000)
    previous = now
    input.update(now, dt)
    let draw = table
    if (playback) {
      const elapsed = Math.max(0, (now - playback.start) / 1000)
      if (elapsed >= playback.result.duration) {
        finishReplay()
        draw = table
      } else draw = sampleReplay(playback.result, elapsed)
    }

    const aiming = camera.mode === 'aim'
    const canCharge = aiming && camera.canAim(now) && mayAim()
    const cap = draw[shooter].position
    const strike = aiming || debug ? shotGeometry(cap, input.aim) : undefined
    graphics.showTable(draw)
    graphics.showAim(aiming ? strike : undefined)
    camera.update(now, cap, input.aim.yaw)
    const visibleCaps = draw.map(pose => pose.position).filter(p => p.y >= 0)
    if (aiming && strike) visibleCaps.push(strike.point, strike.fingerStart)
    graphics.showRails(camera.view.position, visibleCaps, dt)
    graphics.renderer.render(graphics.scene, camera.view)
    const aimDisabled = !aiming && !mayAim()
    if (aimButton.disabled !== aimDisabled) aimButton.disabled = aimDisabled
    if (aimButtonMode !== camera.mode) {
      aimButtonMode = camera.mode
      aimButton.innerHTML = aiming ? '退出瞄准 <kbd>Esc</kbd>' : '进入瞄准 <kbd>F</kbd>'
    }
    const view = aiming ? '瞄准视角' : playback ? '击打回放' : camera.top ? '俯视' : '观察视角'
    if (viewLabel.textContent !== view) viewLabel.textContent = view
    if (chargeButton.disabled === canCharge) chargeButton.disabled = !canCharge
    const replayDisabled = !last || !!playback
    if (replayButton.disabled !== replayDisabled) replayButton.disabled = replayDisabled
    for (const button of adjustments) button.disabled = !aiming
    const strength = input.power(now)
    power.value = strength
    const { yaw, pitch, offset } = input.aim
    const angle = Math.round(pitch / Math.PI * 1800)
    const signedAngle = (angle > 0 ? '+' : '') + (angle / 10).toFixed(1) + '°'
    const shownPower = strength === 1 ? 100 : Math.min(99, Math.round(strength * 100))
    const values = [Math.round(yaw / Math.PI * 180) + '°', signedAngle,
      Math.round(offset * 100) + '%', shownPower + '%']
    outputs.forEach((output, i) => {
      if (output.textContent !== values[i]) output.textContent = values[i]
    })
    if (debug) {
      stage.dataset.camera = JSON.stringify([camera.view.position.toArray(), camera.view.quaternion.toArray()])
      stage.dataset.shot = last ? JSON.stringify(last.shot) : ''
      stage.dataset.table = JSON.stringify(draw)
      const project = (point: { x: number; y: number; z: number }) =>
        new Vector3().copy(point).project(camera.view).toArray()
      stage.dataset.strike = JSON.stringify(project(strike!.point))
      stage.dataset.fingerStart = JSON.stringify(project(strike!.fingerStart))
      stage.dataset.rails = JSON.stringify(graphics.railOpacities())
      stage.dataset.target = JSON.stringify(project(draw[other(shooter)].position))
      stage.dataset.events = JSON.stringify(last?.events ?? [])
      stage.dataset.roomVersion = String(room.state?.version ?? 0)
      stage.dataset.turnId = String(room.state?.match.turnId ?? 0)
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
