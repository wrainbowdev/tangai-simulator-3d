import './style.css'
import { Vector3 } from 'three'
import { TableCamera } from './3d/camera'
import { GameInput } from './3d/input'
import { practice } from './3d/practice'
import { sampleReplay } from './3d/replay'
import { DemonRoomClient, RoomClient } from './3d/room-client'
import { GameScene } from './3d/scene'
import { mountUI } from './3d/ui'
import { appendSeatName, mountProfile, paintBadge } from './3d/profile'
import { seatLooks } from '../shared/3d/profile'
import type { solveShot as SolveShot } from '../shared/3d/physics'
import {
  DEMON_BOARD, DEMON_NAMES, DEMON_SEATS, demonFormation, newDemon, placeDemonRevival, placeDemonStart,
  resolveDemonShot, slideDemonSetup,
} from '../shared/3d/demon'
import type { DemonFormation, DemonSeat, DemonState, Four } from '../shared/3d/demon'
import { CAP, matchBoard, other, shotGeometry, SHOT, yawToward } from '../shared/3d/shot'
import type { Board, Player, Pose, Shot3D, ShotEvent, ShotResult, TableState } from '../shared/3d/shot'
import type { DemonReplayRecord, DemonRoomSnapshot } from '../shared/3d/demon-protocol'
import type { ReplayRecord, RoomSnapshot } from '../shared/3d/protocol'
import { validBestOf } from '../shared/3d/rules'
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
const bossMode = ui<HTMLButtonElement>('boss-mode')
const bossFormation = ui<HTMLSelectElement>('boss-formation')
type PlayResult = ShotResult<readonly Pose[], number>
const roomCode = ui<HTMLInputElement>('room-code')
const readyButton = ui<HTMLButtonElement>('ready')
const verdicts: Record<Verdict, string> = {
  clean: '有效碰盖', miss: '未碰对方盖',
  'self-out': '自己出界', 'both-out': '双方出界',
  'opening-knockout': '开局不能击落对手', knockout: '击落得分',
  forfeit: '放弃重解，重新开局', keep: '保留落点', restore: '复位重解',
}
const DUEL_NAMES = ['绿盖', '橙盖'] as const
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
  let mode: 'practice' | 'room' | 'boss' | 'boss-room' = 'practice'
  const inBoss = () => mode === 'boss' || mode === 'boss-room'
  const online = () => mode === 'room' || mode === 'boss-room'
  let playing = false
  let frame = 0
  let replayVersion = 0
  let practiceNeedsReset = false
  let roomTurn: number | undefined
  let table: readonly Pose[] = board.initial
  let shooter = 0
  let last: PlayResult | undefined
  let playback: { result: PlayResult; start: number; after: readonly Pose[]; bossAfter?: DemonState } | undefined
  let boss = newDemon()
  let formationDraft = boss.table
  let previous = performance.now()
  const room = new RoomClient({ sync: syncRoom, change: refreshRoom })
  const demonRoom = new DemonRoomClient({ sync: syncBossRoom, change: refreshBossRoom })
  const profile = mountProfile(root, value => {
    if (mode === 'room') room.profile(value)
    if (mode === 'boss-room') demonRoom.profile(value)
    refreshLooks()
  })
  let looks = seatLooks([profile.value], DUEL_NAMES)

  function refreshLooks() {
    looks = mode === 'room' ? seatLooks(room.state?.profiles ?? [room.ticket?.seat === 1 ? null : profile.value,
      room.ticket?.seat === 1 ? profile.value : null], DUEL_NAMES)
      : mode === 'boss-room' && demonRoom.state
        ? (() => {
          const state = demonRoom.state
          const bySeat = seatLooks(state.profiles ?? [], state.roleBySeat.map(role => DEMON_NAMES[role]))
          return DEMON_SEATS.map(role => bySeat[state.roleBySeat.indexOf(role)])
        })()
        : seatLooks([profile.value], inBoss() ? DEMON_NAMES : DUEL_NAMES)
    graphics.setCapLooks(looks, inBoss() ? 0 : undefined)
    for (const seat of [0, 1]) {
      const tag = ui('cap-tag-' + seat)
      tag.replaceChildren()
      appendSeatName(tag, looks[seat])
      paintBadge(ui('score-glyph-' + seat), looks[seat])
    }
  }

  function setScreen(next: boolean) {
    if (playing === next) return
    playing = next
    ui('back-to-lobby').hidden = !next
    ui('lounge').hidden = next
    ui('match-screen').hidden = !next
    input.cancel()
    if (next) {
      refreshLooks()
      previous = performance.now()
      stage.focus({ preventScroll: true })
      if (!frame) frame = requestAnimationFrame(tick)
    } else {
      cancelAnimationFrame(frame)
      frame = 0
      camera.setMode('observe')
    }
  }

  function showOnlineActions(code?: string, finished = false) {
    ui('match-room-tools').hidden = !code
    ui('match-room-code').textContent = code ?? ''
    ui('match-rematch').hidden = !finished
  }

  function showStatus(message = '') {
    status.textContent = message
    ui('lobby-status').textContent = message
  }
  let bossReplayVersion = 0

  function localBossRole() {
    return demonRoom.ticket ? demonRoom.state?.roleBySeat[demonRoom.ticket.seat] : undefined
  }
  function canPlaceBoss() {
    if (!playing || playback) return false
    return mode === 'boss' || (mode === 'boss-room' && demonRoom.state?.phase === 'playing' &&
      demonRoom.connected && localBossRole() === 0 && demonRoom.state.connected.every(Boolean))
  }

  const input = new GameInput({
    active: () => playing,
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
    if (!playing || playback) return false
    if (mode === 'practice') return !practiceNeedsReset
    if (mode === 'boss') return boss.phase === 'playing'
    if (mode === 'boss-room') return boss.phase === 'playing' && demonRoom.state?.phase === 'playing' &&
      demonRoom.connected && !demonRoom.pending && demonRoom.state.connected.every(Boolean) &&
      localBossRole() === boss.active && performance.now() >= demonRoom.nextAt
    const state = room.state
    return !!state && room.connected && !room.pending && state.phase === 'playing' &&
      !state.match.pendingFoul && state.match.roundWinner === null && state.connected.every(Boolean) && room.ticket?.seat === state.match.turn && performance.now() >= room.nextAt
  }

  function enterAim() {
    if (!mayAim() || camera.mode === 'aim') return
    camera.top = false
    camera.setMode('aim')
    stage.focus({ preventScroll: true })
    if (mode === 'room') room.aim(true)
    if (mode === 'boss-room') demonRoom.aim(true)
    status.textContent = '箭头指向手指击打点。按住空格，松手锁定力度。'
  }

  function exitAim() {
    if (camera.mode !== 'aim') return
    input.cancel()
    camera.setMode('observe')
    stage.focus({ preventScroll: true })
    if (mode === 'room') { room.aim(false); refreshRoom() }
    else if (mode === 'boss-room') { demonRoom.aim(false); refreshBossRoom() }
    else if (inBoss()) status.textContent = boss.message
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

  function play(result: PlayResult, after: readonly Pose[], startTime = performance.now(), bossAfter?: DemonState) {
    input.cancel()
    last = result
    playback = { result, start: startTime, after, bossAfter }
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
    if (mode === 'boss-room') {
      camera.setMode('replay')
      demonRoom.shoot(shot)
      return
    }
    if (mode === 'boss') {
      const resolved = resolveDemonShot(boss, shot)
      if (resolved) play(resolved.result, resolved.state.table, performance.now(), resolved.state)
      return
    }
    const result = solveShot(board, table as TableState, shooter as Player, shot)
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
    const { result, after, bossAfter } = playback
    table = after
    playback = undefined
    camera.setMode('observe')
    if (mode === 'practice') graphics.showHistory(result)
    else if (mode === 'boss-room') refreshBossRoom()
    else if (mode === 'boss') refreshBoss(bossAfter)
    else refreshRoom()
    const firstHit = result.events.find(event => event.kind === 'caps' || event.kind === 'wall' || event.kind === 'box')
    const out = result.out.map((value, index) => value ? looks[index].name + '出界' : '').filter(Boolean)
    if (mode === 'practice') {
      status.textContent = out.length ? out.join(' · ') + '，按 R 复位。' : result.settled ? '本杆已结束。' : '已达到单杆解算时限。'
    }
    report.textContent = [
      firstHit ? labels[firstHit.kind] + ' ' + Math.round(firstHit.time * 1000) + ' ms' : '无碰撞',
      '最高 ' + (result.peak[result.shooter] * 100).toFixed(1) + ' cm',
      '初始自旋 ' + result.spin.toFixed(1) + ' rad/s',
    ].join(' · ')
  }

  function setBossPanelExpanded(expanded: boolean) {
    ui('boss-panel-toggle').setAttribute('aria-expanded', String(expanded))
    ui('boss-panel-content').hidden = !expanded
  }

  function refreshBoss(next?: DemonState) {
    if (!inBoss()) return
    if (next) {
      boss = next
      table = next.phase === 'setup' ? formationDraft : next.table
      shooter = next.active
      const from = table[shooter].position
      const target = DEMON_SEATS.filter(i => i !== shooter && boss.alive[i])
        .map(i => table[i].position)
        .sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z))[0]
      input.aim = { yaw: next.revival === 'warrior' || !target ? 0 : yawToward(from, target),
        pitch: 0, offset: 0, power: SHOT.minPower }
    }
    const activeSession = playing && (mode === 'boss' || demonRoom.state?.phase === 'playing')
    camera.placement = !playback && activeSession && (boss.phase === 'setup' || boss.phase === 'revive-place')
    ui('boss-setup').hidden = !canPlaceBoss() || boss.phase !== 'setup'
    const showRevive = canPlaceBoss() && boss.phase === 'revive-place'
    if (mode === 'boss' && showRevive && ui('boss-revive').hidden) setBossPanelExpanded(true)
    ui('boss-revive').hidden = !showRevive
    ui('boss-round').textContent = boss.phase === 'setup' ? '魔王模式' : '第 ' + boss.bigRound + ' 大回合'
    ui('boss-role').textContent = playback ? '击打回放' : boss.phase === 'finished' ? (boss.winner === 'demon' ? '魔王获胜' : '勇士获胜')
      : boss.phase === 'setup' ? '开局布阵'
      : boss.phase === 'revive-place' ? '魔王选落点'
      : (looks[boss.active].name === DEMON_NAMES[boss.active] ? DEMON_NAMES[boss.active] : DEMON_NAMES[boss.active] + ' · ' + looks[boss.active].name) + ' · ' + boss.shotsRemaining + ' 弹'
    ui('boss-lives').replaceChildren(...DEMON_SEATS.map(i => {
      const badge = document.createElement('span')
      badge.className = boss.alive[i] ? 'up' : 'down'
      appendSeatName(badge, { ...looks[i], name: i === 0 ? '命 ' + boss.lives : '勇' + i },
        boss.reviveAt[i] !== null ? ' / 第' + boss.reviveAt[i] + '回合' : '')
      return badge
    }))
    status.textContent = boss.message
  }

  function refreshBossRoom(message?: string) {
    if (mode !== 'boss-room') return
    const ticket = demonRoom.ticket
    const state = demonRoom.state
    if (state?.phase === 'playing' && ticket) setScreen(true)
    else if (!ticket && playing) setScreen(false)
    showOnlineActions(ticket?.code, state?.phase === 'finished' && !playback)
    refreshBoss()
    ui('boss-lobby').hidden = !!ticket
    ui('boss-room-game').hidden = !ticket
    if (ticket) ui('boss-active-room').textContent = ticket.code
    const ready = ui<HTMLButtonElement>('boss-ready')
    ready.hidden = !state || state.phase === 'playing' || state.phase === 'abandoned'
    ready.disabled = !demonRoom.connected || !!playback
    const localSeat = ticket?.seat
    const role = localBossRole()
    const seats = ui('boss-seats')
    if (state) {
      seats.replaceChildren(...state.roleBySeat.map((role, seat) => {
        const line = document.createElement('span')
        if (state.present[seat]) {
          const current = looks[role]
          appendSeatName(line, current, (current.name === DEMON_NAMES[role] ? '' : ' · ' + DEMON_NAMES[role]) +
            (seat === localSeat ? '（你）' : '') + (state.connected[seat] ? state.ready[seat] ? ' ✓' : '' : ' 离线'))
        } else line.textContent = '空位 ' + (seat + 1)
        return line
      }))
      ready.textContent = localSeat !== undefined && state.ready[localSeat] ? '取消准备' :
        state.phase === 'finished' ? '再来一局' : '准备'
      const picker = ui<HTMLSelectElement>('boss-demon-seat')
      picker.value = String(state.roleBySeat.indexOf(0))
      DEMON_SEATS.forEach(i => {
        const option = picker.options[i]
        option.disabled = !state.present[i]
        option.textContent = '席位 ' + (i + 1) + (state.present[i] && state.profiles?.[i]?.name ? ' · ' + state.profiles[i]!.name : '')
      })
    } else seats.textContent = ''
    const idle = state?.phase === 'lobby' || state?.phase === 'finished'
    const host = state?.present.findIndex(Boolean)
    ui('boss-seat-options').hidden = localSeat !== host || localSeat === undefined || !idle
    const warriorOrder = state && idle && localSeat !== undefined && (localSeat === host || role !== 0)
      ? state.roleBySeat.map((role, seat) => ({ role, seat })).filter(s => s.role !== 0 && state.present[s.seat])
        .sort((a, b) => a.role - b.role).map(s => s.seat as DemonSeat)
      : []
    ui('boss-order').hidden = warriorOrder.length < 2
    const orderList = ui('boss-order-list')
    const orderKey = warriorOrder.join(',')
    if (orderList.dataset.order !== orderKey) {
      orderList.dataset.order = orderKey
      orderList.innerHTML = warriorOrder.map((seat, i) =>
        '<div><span>勇士 ' + (i + 1) + ' · 席位 ' + (seat + 1) + '</span>' +
        '<button type="button" data-order="' + i + '" data-step="-1" aria-label="勇士 ' + (i + 1) + ' 前移"' +
        (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" data-order="' + i + '" data-step="1" aria-label="勇士 ' + (i + 1) + ' 后移"' +
        (i === warriorOrder.length - 1 ? ' disabled' : '') + '>↓</button></div>').join('')
    }
    ui('boss-you').textContent = ui('boss-match-you').textContent = role === undefined ? '' : '你的身份：' + DEMON_NAMES[role]
    if (role !== undefined && state?.phase === 'lobby') ui('boss-role').textContent = DEMON_NAMES[role] + '（你）'
    if (state?.phase === 'abandoned') { ui('boss-role').textContent = '对局结束'; camera.placement = false }
    if (message) status.textContent = message
    else if (!ticket) status.textContent = '创建或加入 4 人魔王房。'
    else if (!demonRoom.connected) status.textContent = '正在恢复席位…'
    else if (state?.phase === 'lobby') status.textContent = '等待四位玩家到齐并准备。'
    else if (state?.phase === 'abandoned') status.textContent = '有玩家离开，房间已结束。'
    else if (state && !state.connected.every(Boolean)) status.textContent = '等待掉线玩家重连…'
    else if (playback) status.textContent = '播放本杆…'
    else if (demonRoom.pending) status.textContent = '等待房间确认出手…'
    else if (state?.aiming !== null && state?.aiming !== undefined && role !== state.aiming)
      status.textContent = DEMON_NAMES[state.aiming] + '瞄准中…'
    else if ((boss.phase === 'setup' || boss.phase === 'revive-place') && role !== 0)
      status.textContent = boss.phase === 'setup' ? '等待魔王摆棋。' : '等待魔王选择复活点。'
    ui('lobby-status').textContent = status.textContent
    if (!playback && !demonRoom.pending && camera.mode === 'replay') camera.setMode('observe')
    if (camera.mode === 'aim' && !mayAim()) { input.cancel(); camera.setMode('observe') }
  }

  function syncBossRoom(state: DemonRoomSnapshot, replay: DemonReplayRecord | undefined, elapsed: number) {
    if (mode !== 'boss-room') return
    refreshLooks()
    if (boss.turnId !== state.match.turnId || boss.phase !== state.match.phase || boss.bigRound !== state.match.bigRound) {
      if (state.match.phase === 'setup') formationDraft = state.match.table
      refreshBoss(state.match)
    }
    if (replay && replay.version > bossReplayVersion) {
      bossReplayVersion = replay.version
      last = replay.result
      if (elapsed < replay.result.duration * 1000) play(replay.result, state.match.table, performance.now() - elapsed)
    }
    refreshBossRoom()
  }

  function startBoss() {
    input.cancel()
    playback = undefined
    last = undefined
    report.textContent = ''
    graphics.showHistory()
    setBossPanelExpanded(true)
    bossFormation.value = 'line'
    const next = newDemon()
    formationDraft = next.table
    graphics.setBoxHeight(DEMON_BOARD.boxHeight)
    camera.setMode('observe')
    refreshBoss(next)
    if (playing) stage.focus({ preventScroll: true })
  }

  function reviveAt(x: number, z: number) {
    if (!canPlaceBoss()) return
    const next = placeDemonRevival(boss, x, z)
    if (!next) { status.textContent = '请选择桌面内、圆柱以外的落点。'; return }
    if (mode === 'boss-room') demonRoom.revive(x, z)
    else refreshBoss(next)
    stage.focus({ preventScroll: true })
  }

  const canvas = graphics.renderer.domElement
  function tablePoint(event: PointerEvent) {
    const rectangle = canvas.getBoundingClientRect()
    const ray = new Vector3(2 * (event.clientX - rectangle.left) / rectangle.width - 1,
      1 - 2 * (event.clientY - rectangle.top) / rectangle.height, .5)
      .unproject(camera.view).sub(camera.view.position)
    return camera.view.position.clone().addScaledVector(ray, -camera.view.position.y / ray.y)
  }
  let placing: { pointer: number; seat: DemonSeat } | undefined
  canvas.addEventListener('pointerdown', event => {
    if (!inBoss() || !canPlaceBoss() || playback || event.button !== 0) return
    const p = tablePoint(event)
    if (boss.phase === 'revive-place') {
      reviveAt(p.x, p.z)
      return
    }
    if (boss.phase !== 'setup' || !canPlaceBoss()) return
    const seat = DEMON_SEATS.find(i => Math.hypot(formationDraft[i].position.x - p.x, formationDraft[i].position.z - p.z) < CAP.radius + 0.012)
    if (seat === undefined) return
    placing = { pointer: event.pointerId, seat }
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', event => {
    if (!inBoss() || !canPlaceBoss() || boss.phase !== 'setup' || placing?.pointer !== event.pointerId) return
    const p = tablePoint(event)
    formationDraft = slideDemonSetup(formationDraft, placing.seat, p.x, p.z)
    table = formationDraft
  })
  for (const kind of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(kind, () => { placing = undefined })

  function refreshRoom(message?: string) {
    if (mode !== 'room') return
    const state = room.state
    const ticket = room.ticket
    if (state?.phase === 'playing' && ticket) setScreen(true)
    else if (!ticket && playing) setScreen(false)
    showOnlineActions(ticket?.code, state?.phase === 'finished' && !playback)
    if (!room.connected && camera.mode === 'aim') {
      input.cancel()
      camera.setMode('observe')
    }
    ui('lobby').hidden = !!ticket
    ui('room-game').hidden = !ticket
    if (ticket) ui('active-room').textContent = ticket.code
    readyButton.disabled = !room.connected
    readyButton.hidden = !state || state.phase === 'playing' || state.phase === 'rps' || state.phase === 'abandoned'
    ui('duel-format').hidden = state?.phase !== 'lobby' && state?.phase !== 'finished'
    ui('duel-rps').hidden = state?.phase !== 'rps'
    ui('duel-next-round').hidden = true
    ui('duel-decision').hidden = true
    if (state && ticket) {
      const match = state.match
      const format = ui<HTMLSelectElement>('duel-best-of')
      format.value = String(match.bestOf)
      format.disabled = ticket.seat !== state.present.findIndex(Boolean) || !room.connected
      const rps = state.rps
      if (state.phase === 'rps' && rps) {
        const submitted = rps.submitted[ticket.seat]
        const waiting = !state.connected.every(Boolean)
        ui('rps-status').textContent = waiting ? '等待玩家重新连接。'
          : submitted ? '已出拳，等待对方。' : rps.lastResult?.winner === null ? '上轮平局，请重新出拳。' : '赢的人先弹。'
        for (const gesture of ['rock', 'paper', 'scissors']) ui<HTMLButtonElement>('rps-' + gesture).disabled = waiting || submitted
      }

      ui('score-green').textContent = String(match.score[0])
      ui('score-orange').textContent = String(match.score[1])
      const target = match.targetWins
      ui('duel-round').textContent = match.bestOf === 1 ? '' :
        '第 ' + match.roundNumber + ' 局 · 局分 ' + match.wins.join(' : ') + ' · ' + target + ' 胜'
      const detached = !state.connected.every(Boolean)
      const finishedPoint = match.roundWinner !== null && match.winner === null
      const myTurn = match.turn === ticket.seat
      const nextRound = ui<HTMLButtonElement>('duel-next-round')
      nextRound.hidden = !finishedPoint || !!playback
      nextRound.disabled = detached
      nextRound.textContent = state.ready[ticket.seat] ? '取消准备' : '准备下一小局'
      const pending = match.pendingFoul
      const deciding = !!pending && pending.decider === ticket.seat
      const inResnooker = match.inResnooker && myTurn
      const live = state.phase === 'playing' && !playback && !detached && match.roundWinner === null
      ui('duel-decision').hidden = !live || (!pending && !inResnooker)
      ui('duel-decision-title').textContent = pending ? deciding ? '对手空杆' : '等待对手选择' : '重解'
      ui('duel-decision-text').textContent = pending ? deciding ? '保留现有位置继续打，或复位让对手重解。'
        : '对手可以保留落点，或恢复出杆前的位置。' : '按 F 瞄准重解，也可以放弃并让对手得分。'
      ui('duel-keep').hidden = ui('duel-reset').hidden = !deciding
      ui('duel-forfeit').hidden = !!pending || !inResnooker

      const winner = match.winner
      const turn = myTurn ? '轮到你' : '对手回合'
      const opening = !match.openingShots ? '' : match.openingShots === 2 ? ' · 先手开局' : ' · 后手开局'
      const summary = playback ? '回放本杆'
        : state.phase === 'finished' && winner !== null ? looks[winner].name + '获胜'
        : state.phase === 'abandoned' ? '对局结束，席位已离开'
        : state.phase === 'lobby' ? (state.present.every(Boolean) ? '双方准备后开始' : '等待对手加入')
        : state.phase === 'rps' ? '猜拳定先手' : detached ? '等待对手重连'
        : finishedPoint ? looks[match.roundWinner!].name + '赢下本局'
        : pending ? deciding ? '由你选择是否复位' : '等待对手选择是否复位'
        : state.aiming === other(ticket.seat) ? '对手瞄准中'
        : turn + opening
      ui('turn').textContent = '你是' + looks[ticket.seat].name + ' · ' + summary
      ui('duel-seats').replaceChildren(...DUEL_NAMES.map((_, seat) => {
        const line = document.createElement('span')
        if (state.present[seat]) appendSeatName(line, looks[seat],
          (seat === ticket.seat ? '（你）' : '') + (state.connected[seat] ? state.ready[seat] ? ' ✓' : '' : ' 离线'))
        else line.textContent = '等待玩家'
        return line
      }))
      readyButton.disabled = !!playback || !room.connected
      readyButton.textContent = state.ready[ticket.seat] ? '取消准备' : state.phase === 'finished' ? '再来一局' : '准备'
      if (!message && match.verdict && !playback && state.phase === 'playing') {
        const award = match.award
        message = verdicts[match.verdict] || ''
        if (award) message += ' · ' + looks[award.player].name + ' +' + award.points + ' 分'
        else if (match.openingShots > 0 && match.verdict !== 'clean') message += ' · 复位重弹，不扣分'
      }
    }
    if (message) showStatus(message)
    else if (!ticket) showStatus('创建房间，或输入朋友分享的房间号。')
    else if (!room.connected) showStatus('正在恢复席位…')
    else if (playback) showStatus('播放本杆…')
    else if (!room.pending) showStatus(state?.phase === 'rps' ? '双方出拳后进入球桌。' :
      state?.phase === 'playing' ? '按 F 瞄准。' :
      state?.phase === 'abandoned' ? '对局结束，席位已离开。' :
      state?.phase === 'finished' && state.match.winner !== null ? looks[state.match.winner].name + '获胜' :
      state?.present.every(Boolean) ? '双方准备后开始' : '等待对手加入')
  }

  function syncRoom(state: RoomSnapshot, replay: ReplayRecord | undefined, elapsedMs: number) {
    if (mode !== 'room') return
    refreshLooks()
    const mySeat = room.ticket?.seat
    if (state.match.turnId !== roomTurn) {
      roomTurn = state.match.turnId
      const localShooter = mySeat ?? state.match.turn
      shooter = localShooter
      const own = state.match.table[localShooter].position
      const opponent = state.match.table[other(localShooter)].position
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

  function selectMode(next: typeof mode, invite?: string, force = false) {
    if (next === mode && !force && !invite) return
    const old = mode
    mode = next
    setScreen(false)
    input.cancel()
    playback = undefined
    last = undefined
    camera.setMode('observe')
    camera.placement = false
    report.textContent = ''
    graphics.showHistory()
    if (old === 'boss-room') { demonRoom.leave(); bossReplayVersion = 0 }
    if (old === 'room') { room.leave(); replayVersion = 0; roomTurn = undefined }
    if (!invite && (old === 'room' || old === 'boss-room')) {
      const url = new URL(location.href)
      url.searchParams.delete('room')
      url.searchParams.delete('mode')
      history.replaceState(null, '', url)
    }
    practiceMode.setAttribute('aria-pressed', String(next === 'practice'))
    roomMode.setAttribute('aria-pressed', String(next === 'room'))
    bossMode.setAttribute('aria-pressed', String(inBoss()))
    ui('practice-panel').hidden = ui('practice-entry').hidden = mode !== 'practice'
    ui('room-entry').hidden = mode !== 'room'
    ui('match-room-tools').hidden = !online()
    ui('match-rematch').hidden = true
    ui('duel-decision').hidden = ui('duel-next-round').hidden = true
    ui('fixed-control').hidden = resetButton.hidden = mode !== 'practice'
    ui('boss-panel').hidden = ui('boss-turn').hidden = !inBoss()
    ui('boss-entry').hidden = !inBoss()
    ui('boss-match-you').hidden = mode !== 'boss-room'
    ui('boss-room-panel').hidden = mode !== 'boss-room'
    ui('boss-local-entry').hidden = ui('boss-local-actions').hidden = ui('boss-panel-toggle').hidden = mode !== 'boss'
    ui('boss-pass-play').setAttribute('aria-pressed', String(mode === 'boss'))
    ui('boss-online-play').setAttribute('aria-pressed', String(mode === 'boss-room'))
    refreshLooks()
    showStatus()
    if (mode === 'room') {
      board = matchBoard
      table = board.initial
      graphics.setBoxHeight(board.boxHeight)
      input.fixedPower = undefined
      room.open(invite, profile.value)
    } else if (inBoss()) {
      input.fixedPower = undefined
      startBoss()
      if (mode === 'boss-room') demonRoom.open(invite, profile.value)
    } else {
      updateFixed()
      loadPractice(Number(scenario.value))
    }
  }

  ui('enter-practice').addEventListener('click', () => {
    setScreen(true)
    loadPractice(Number(scenario.value))
  })
  ui('enter-boss').addEventListener('click', () => {
    setScreen(true)
    startBoss()
  })
  ui('back-to-lobby').addEventListener('click', () => {
    // Returning mid-game leaves the online seat. Rematch keeps the seat and reopens the room lobby.
    if (online() && (mode === 'room' ? room.state : demonRoom.state)?.phase === 'playing' &&
      !window.confirm('离开会结束当前联机对局。返回大厅？')) return
    selectMode(mode, undefined, true)
    const modeButton = inBoss() ? bossMode : mode === 'room' ? roomMode : practiceMode
    modeButton.focus()
  })
  ui('match-rematch').addEventListener('click', () => {
    setScreen(false)
    if (mode === 'room') { refreshRoom(); readyButton.focus() }
    else { refreshBossRoom(); ui('boss-ready').focus() }
  })
  bossMode.addEventListener('click', () => { if (!inBoss()) selectMode('boss') })
  ui('boss-panel-toggle').addEventListener('click', () => setBossPanelExpanded(ui('boss-panel-content').hidden))
  ui('boss-reset').addEventListener('click', startBoss)
  ui('boss-pass-play').addEventListener('click', () => selectMode('boss'))
  ui('boss-online-play').addEventListener('click', () => selectMode('boss-room'))
  ui('boss-create').addEventListener('click', () => demonRoom.create(profile.value))
  ui('boss-join').addEventListener('submit', event => {
    event.preventDefault()
    demonRoom.join(ui<HTMLInputElement>('boss-room-code').value, profile.value)
  })
  ui('boss-ready').addEventListener('click', () => demonRoom.ready())
  ui('boss-demon-seat').addEventListener('change', event => {
    demonRoom.chooseDemon(Number((event.target as HTMLSelectElement).value) as DemonSeat)
  })
  ui('boss-random-demon').addEventListener('click', () => demonRoom.chooseDemon('random'))
  ui('boss-order-list').addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-order]')
    const list = ui('boss-order-list')
    if (!button || !list.dataset.order) return
    const order = list.dataset.order.split(',').map(Number) as DemonSeat[]
    const from = Number(button.dataset.order), to = from + Number(button.dataset.step)
    if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return
    const previous = order[from]
    order[from] = order[to]
    order[to] = previous
    demonRoom.setWarriorOrder(order)
  })
  ui('boss-leave').addEventListener('click', () => selectMode('boss-room', undefined, true))
  ui('boss-copy').addEventListener('click', async () => {
    const ticket = demonRoom.ticket
    if (!ticket) return
    const url = new URL(location.pathname, location.origin)
    url.searchParams.set('room', ticket.code)
    url.searchParams.set('mode', 'demon')
    try {
      await navigator.clipboard.writeText(url.href)
      refreshBossRoom('邀请链接已复制。')
    } catch { refreshBossRoom('请分享魔王房间号 ' + ticket.code + '。') }
  })
  bossFormation.addEventListener('change', () => {
    if (boss.phase !== 'setup' || !canPlaceBoss()) return
    formationDraft = demonFormation(bossFormation.value as DemonFormation)
    table = formationDraft
    status.textContent = boss.message
  })
  ui('boss-confirm').addEventListener('click', () => {
    if (!canPlaceBoss()) return
    const xs = formationDraft.map(p => p.position.x) as Four<number>
    const zs = formationDraft.map(p => p.position.z) as Four<number>
    const next = placeDemonStart(boss, xs, zs)
    if (!next) { status.textContent = '四枚盖子不能重叠，必须在底线边连成一组。'; return }
    if (mode === 'boss-room') demonRoom.placeStart(xs, zs)
    else refreshBoss(next)
    stage.focus({ preventScroll: true })
  })
  ui('boss-revive-default').addEventListener('click', () => reviveAt(0, .18))
  practiceMode.addEventListener('click', () => selectMode('practice'))
  roomMode.addEventListener('click', () => selectMode('room'))
  ui('create-room').addEventListener('click', () => room.create(profile.value))
  ui('join-room').addEventListener('submit', event => {
    event.preventDefault()
    room.join(roomCode.value, profile.value)
  })
  readyButton.addEventListener('click', () => room.ready())
  ui<HTMLSelectElement>('duel-best-of').addEventListener('change', event => {
    const count = Number((event.currentTarget as HTMLSelectElement).value)
    if (validBestOf(count)) room.bestOf(count)
  })
  for (const choice of ['rock', 'paper', 'scissors'] as const) ui('rps-' + choice).addEventListener('click', () => room.rps(choice))
  ui('duel-next-round').addEventListener('click', () => room.ready())
  ui('duel-keep').addEventListener('click', () => room.foulDecision('keep'))
  ui('duel-reset').addEventListener('click', () => room.foulDecision('reset'))
  ui('duel-forfeit').addEventListener('click', () => room.forfeitResnooker())
  ui('leave-room').addEventListener('click', () => selectMode('room', undefined, true))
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
    if (!width || !height) return
    graphics.renderer.setSize(width, height, false)
    camera.resize(width, height)
  })
  size.observe(stage)

  loadPractice(0)
  refreshLooks()
  showStatus()
  practiceMode.disabled = false
  roomMode.disabled = false
  bossMode.disabled = false
  scenario.disabled = false
  resetButton.disabled = false
  const params = new URLSearchParams(location.search)
  const invite = params.get('room')
  let savedRoom = false, savedBoss = false
  try {
    savedRoom = !!sessionStorage.getItem('tgs3d-seat')
    savedBoss = !!sessionStorage.getItem('tgs3d-demon-seat')
  } catch { /* Optional persistence. */ }
  if (invite ? params.get('mode') === 'demon' : savedBoss) selectMode('boss-room', invite ?? undefined)
  else if (invite || savedRoom) selectMode('room', invite ?? undefined)

  let aimButtonMode: string | undefined
  function tick(now: number) {
    if (!playing) { frame = 0; return }
    const dt = Math.min(0.05, (now - previous) / 1000)
    previous = now
    input.update(now, dt)
    let draw = table
    let hollow = inBoss() && boss.revival === 'warrior'
    if (playback) {
      const elapsed = Math.max(0, (now - playback.start) / 1000)
      if (elapsed >= playback.result.duration) {
        finishReplay()
        draw = table
      } else {
        draw = sampleReplay(playback.result, elapsed)
        hollow = inBoss() && (playback.result.obstacleRemainedHollow === true ||
          elapsed < (playback.result.obstacleClosedAt ?? 0))
      }
    }

    const aiming = camera.mode === 'aim'
    const strength = input.power(now)
    const canCharge = aiming && camera.canAim(now) && mayAim()
    const cap = draw[shooter].position
    const strike = aiming || debug ? shotGeometry(cap, input.aim) : undefined
    graphics.setBoxHollow(hollow)
    graphics.showTable(draw)
    graphics.showAim(aiming ? strike : undefined)
    graphics.showChargeArc(cap, input.aim.yaw, canCharge && input.charging ? strength : undefined)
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
    power.value = strength
    const { yaw, pitch, offset } = input.aim
    const angle = Math.round(pitch / Math.PI * 1800)
    const signedAngle = (angle > 0 ? '+' : '') + (angle / 10).toFixed(1) + '°'
    const shownPower = strength === 1 ? 100 : Math.min(99, Math.round(strength * 100))
    const values = [(Math.round(yaw / Math.PI * 1800) / 10).toFixed(1) + '°', signedAngle,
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
      stage.dataset.chargeArc = JSON.stringify(graphics.chargeArcProgress())
      stage.dataset.target = JSON.stringify(project(draw[inBoss() ? (shooter + 1) % 4 : other(shooter as Player)].position))
      stage.dataset.demon = inBoss() ? JSON.stringify(boss) : ''
      stage.dataset.events = JSON.stringify(last?.events ?? [])
      stage.dataset.roomVersion = String((mode === 'boss-room' ? demonRoom.state : room.state)?.version ?? 0)
      stage.dataset.turnId = String((mode === 'boss-room' ? demonRoom.state : room.state)?.match.turnId ?? 0)
    }
    frame = requestAnimationFrame(tick)
  }
}
