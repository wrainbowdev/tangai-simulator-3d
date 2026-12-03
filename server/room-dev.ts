import { startRooms } from './room'

try {
  const ws = await startRooms()
  ws.on('listening', () => console.log('TGS 3D room server on ws://127.0.0.1:5174/room-ws'))
  ws.on('error', error => { console.error(error); process.exitCode = 1 })
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
