import { expect, test } from '@playwright/test'
import { WebSocket } from 'ws'
import type { DemonSeat } from '../shared/3d/demon'
import type { DemonReplayRecord, DemonRoomAction, DemonRoomSnapshot, Four } from '../shared/3d/demon-protocol'
import type { ClientMessage, RoomMessage } from '../shared/3d/protocol'

type Message = RoomMessage<DemonRoomSnapshot, DemonReplayRecord, DemonSeat>
type Action = ClientMessage | DemonRoomAction

async function connect(url: URL) {
  const socket = new WebSocket(url)
  const queue: Message[] = []
  socket.on('message', data => queue.push(JSON.parse(data.toString()) as Message))
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  const receive = async <K extends Message['type']>(type: K, predicate?: (message: Extract<Message, { type: K }>) => boolean) => {
    const find = () => queue.findIndex(m => m.type === type && (!predicate || predicate(m as Extract<Message, { type: K }>)))
    await expect.poll(find).toBeGreaterThanOrEqual(0)
    return queue.splice(find(), 1)[0] as Extract<Message, { type: K }>
  }
  return {
    send(action: Action) { socket.send(JSON.stringify(action)) },
    receive,
    close: () => new Promise<void>(resolve => { socket.once('close', () => resolve()); socket.close() }),
    terminate: () => socket.terminate(),
  }
}

test('four seats share a chosen Demon, authoritative setup and replay, and resume a disconnected seat', async ({ baseURL }) => {
  const url = new URL('/room-ws?mode=demon', baseURL!)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const clients = await Promise.all(seatNumbers.map(() => connect(url)))
  const [host, warrior, demon, guest, overflow] = clients
  try {
    host.send({ type: 'create_3d' })
    const home = await host.receive('seat_3d')
    expect(home.seat).toBe(0)
    warrior.send({ type: 'join_3d', code: home.code })
    expect((await warrior.receive('seat_3d')).seat).toBe(1)
    demon.send({ type: 'join_3d', code: home.code })
    const token = await demon.receive('seat_3d')
    expect(token.seat).toBe(2)
    guest.send({ type: 'join_3d', code: home.code })
    expect((await guest.receive('seat_3d')).seat).toBe(3)
    overflow.send({ type: 'join_3d', code: home.code })
    expect((await overflow.receive('error_3d')).code).toBe('room-unavailable')

    warrior.send({ type: 'choose_demon_3d', seat: 1 })
    expect((await warrior.receive('error_3d')).code).toBe('role')
    host.send({ type: 'choose_demon_3d', seat: 2 })
    await host.receive('snapshot_3d', ({ state }) => state.roleBySeat[2] === 0)
    warrior.send({ type: 'demon_warrior_order_3d', order: [3, 1, 0] })
    const reorder = await host.receive('snapshot_3d', ({ state }) => state.roleBySeat[3] === 1)
    expect(reorder.state.roleBySeat).toEqual([3, 2, 0, 1])
    for (const p of [host, warrior, demon]) p.send({ type: 'ready_3d' })
    const before = await guest.receive('snapshot_3d', ({ state }) => state.ready.slice(0, 3).every(Boolean))
    expect(before.state.phase).toBe('lobby')
    guest.send({ type: 'ready_3d' })
    const setup = await demon.receive('snapshot_3d', ({ state }) => state.phase === 'playing' && state.match.phase === 'setup')
    const xs = setup.state.match.table.map(cap => cap.position.x) as Four<number>
    const zs = setup.state.match.table.map(cap => cap.position.z) as Four<number>
    const place = { type: 'place_demon_start_3d', xs, zs, turnId: setup.state.match.turnId } as const
    host.send(place)
    expect((await host.receive('error_3d')).code).toBe('placement-turn')
    demon.send({ ...place, xs: [0, 0, 0, 0] })
    expect((await demon.receive('error_3d')).code).toBe('placement')
    demon.send(place)
    const started = await host.receive('snapshot_3d', ({ state }) => state.match.phase === 'playing')
    expect(started.state.match.table).toEqual(setup.state.match.table)

    const shot = { type: 'shoot_3d', turnId: started.state.match.turnId,
      shotId: 'first-demon-shot', shot: { yaw: 0, pitch: 0, offset: 0, power: 0.4 } } as const
    host.send(shot)
    expect((await host.receive('error_3d')).code).toBe('turn')
    demon.send(shot)
    const results = await Promise.all([host, warrior, demon, guest].map(p => p.receive('shot_result_3d')))
    const [first] = results
    expect(first.replay.result.frames[0].table).toHaveLength(4)
    expect(first.replay.result.shooter).toBe(0)
    expect(first.state.accepted[2]).toBe(shot.shotId)
    expect(first.state.match.turnId).toBe(started.state.match.turnId + 1)
    for (const replay of results.slice(1)) {
      expect(replay.replay).toEqual(first.replay)
      expect(replay.state).toEqual(first.state)
    }
    demon.send(shot)
    expect((await demon.receive('shot_ack_3d')).version).toBe(first.state.version)

    await demon.close()
    const disconnected = await guest.receive('snapshot_3d', ({ state }) => !state.connected[2] && state.match.turnId === first.state.match.turnId)
    expect(disconnected.state.present[2]).toBe(true)
    overflow.send({ type: 'resume_3d', code: token.code, token: token.token })
    expect((await overflow.receive('seat_3d')).seat).toBe(2)
    const resumed = await overflow.receive('snapshot_3d', ({ state }) => state.connected.every(Boolean))
    expect(resumed.state.match).toEqual(first.state.match)
    expect(resumed.state.roleBySeat).toEqual(first.state.roleBySeat)
    overflow.send({ type: 'leave_3d' })
    const ended = await guest.receive('snapshot_3d', ({ state }) => state.phase === 'abandoned')
    expect(ended.state.present[2]).toBe(false)
  } finally {
    clients.forEach(client => client.terminate())
  }
})

const seatNumbers = [0, 1, 2, 3, 4] as const
