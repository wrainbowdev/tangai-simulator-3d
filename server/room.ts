import type { IncomingMessage, Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { initPhysics } from '../shared/3d/physics'
import { demonRoomServer } from './demon-room'
import { duelRoomServer } from './duel-room'

type RoomOptions = { server?: Server; acceptOrigin?: (origin: string | undefined, host: string | undefined) => boolean }

export async function startRooms({ server, acceptOrigin }: RoomOptions = {}) {
  await initPhysics()
  const ws = new WebSocketServer({
    ...(server ? { server } : { host: '127.0.0.1', port: 5174 }), path: '/room-ws', maxPayload: 8192,
    verifyClient: acceptOrigin ? ({ req }: { req: IncomingMessage }) => acceptOrigin(req.headers.origin, req.headers.host) : undefined,
  })
  const bindDemon = demonRoomServer()
  const bindDuel = duelRoomServer()
  ws.on('connection', (socket, request) => {
    socket.on('error', () => socket.terminate())
    const query = request.url?.split('?')[1] ?? ''
    if (new URLSearchParams(query).get('mode') === 'demon') return bindDemon(socket)
    return bindDuel(socket)
  })
  const heartbeat = setInterval(() => {
    for (const socket of ws.clients) {
      if (socket.readyState !== WebSocket.OPEN) continue
      if (awaitPong.has(socket)) socket.terminate()
      else { awaitPong.add(socket); socket.ping() }
    }
  }, 15_000)
  const awaitPong = new WeakSet<WebSocket>()
  ws.on('connection', socket => socket.on('pong', () => awaitPong.delete(socket)))
  ws.on('close', () => clearInterval(heartbeat))
  return ws
}
