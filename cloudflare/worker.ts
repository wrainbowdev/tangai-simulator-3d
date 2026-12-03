import { initPhysics } from '../shared/3d/physics'
import { demonRoomServer } from '../server/demon-room'
import { duelRoomServer } from '../server/duel-room'
import type { RoomSocket } from '../server/room-socket'

type Socket = WebSocket & { accept(): void }
declare const WebSocketPair: new () => { 0: Socket; 1: Socket }
type Env = { ROOM_HUB: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request): Promise<Response> } } }
const maxPayload = 8192
const maxClients = 256

export class RoomHub {
  private readonly bindDuel = duelRoomServer()
  private readonly bindDemon = demonRoomServer()
  private clients = 0

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname !== '/room-ws' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required.', { status: 426 })
    }
    if (this.clients >= maxClients) return new Response('Rooms are busy.', { status: 503 })
    await initPhysics()
    const pair = new WebSocketPair()
    const socket = pair[1]
    socket.accept()
    this.clients++
    let disposed = false
    const dispose = () => { if (!disposed) { disposed = true; this.clients-- } }
    socket.addEventListener('close', dispose)
    socket.addEventListener('error', () => { dispose(); try { socket.close(1011) } catch {} })
    const adapter: RoomSocket = {
      get readyState() { return socket.readyState },
      send(data) { socket.send(data) },
      close(code, reason) { socket.close(code, reason) },
      on(event, listener) {
        if (event === 'close') {
          const close = () => (listener as () => void)()
          socket.addEventListener('close', close, { once: true })
        } else {
          socket.addEventListener('message', event => {
            if (typeof event.data !== 'string') return socket.close(1003, 'Text only')
            if (new TextEncoder().encode(event.data).byteLength > maxPayload) return socket.close(1009, 'Message too big')
            ;(listener as (data: string) => void)(event.data)
          })
        }
      },
    }
    const bind = url.searchParams.get('mode') === 'demon' ? this.bindDemon : this.bindDuel
    bind(adapter)
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit)
  }
}

export default {
  fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    if (url.pathname !== '/room-ws') return new Response('Not found.', { status: 404 })
    const origin = request.headers.get('Origin')
    if (origin && origin !== url.origin) return new Response('Origin not allowed.', { status: 403 })
    const group = url.searchParams.get('mode') === 'demon' ? 'demon-v1' : 'duel-v1'
    return env.ROOM_HUB.get(env.ROOM_HUB.idFromName(group)).fetch(request)
  },
}
