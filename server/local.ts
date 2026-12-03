import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { startRooms } from './room'

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
])

const dist = fileURLToPath(new URL('../dist/', import.meta.url))

async function main() {
  const { values } = parseArgs({ options: { host: { type: 'string' }, port: { type: 'string' } } })
  const host = values.host ?? '127.0.0.1'
  const port = Number(values.port ?? 4173)
  const privateIp = isIP(host) === 4 && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)
  const ownAddress = Object.values(networkInterfaces()).flat().some(iface => iface?.address === host && !iface.internal)
  if (host !== '127.0.0.1' && (!privateIp || !ownAddress)) {
    throw new Error('Use 127.0.0.1 or an explicit private IPv4 address belonging to this computer.')
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be 1–65535.')
  const index = await stat(resolve(dist, 'index.html')).catch(() => undefined)
  if (!index?.isFile()) throw new Error('Run npm run build first, or use npm run local to build and start.')
  const origins = new Set(['http://' + host + ':' + port])
  if (host === '127.0.0.1') origins.add('http://localhost:' + port)
  if (port === 80) {
    origins.add('http://' + host)
    if (host === '127.0.0.1') origins.add('http://localhost')
  }
  const allowedHost = (header: string | undefined) => origins.has('http://' + header)
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const error = (code: number, message: string) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message) }
    if (!allowedHost(req.headers.host)) return error(403, 'Host not allowed.')
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD')
      return error(405, 'Method not allowed.')
    }
    let pathname: string
    try { pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://' + host).pathname) }
    catch { return error(400, 'Invalid path.') }
    if (pathname === '/room-ws') return error(426, 'WebSocket upgrade required.')
    if (pathname === '/') pathname = '/index.html'
    if (pathname.includes('\\') || pathname.includes(':') || pathname.includes('\0')) return error(400, 'Invalid path.')
    const file = resolve(dist, '.' + pathname)
    const withinDist = relative(dist, file)
    if (!withinDist || isAbsolute(withinDist) || withinDist === '..' || withinDist.startsWith('..' + sep)) {
      return error(404, 'File not found.')
    }
    const type = mime.get(extname(file))
    const info = type ? await stat(file).catch(() => undefined) : undefined
    if (!type || !info?.isFile()) return error(404, 'File not found.')
    res.writeHead(200, {
      'Content-Type': type, 'Content-Length': info.size,
      'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).on('error', () => res.destroy()).pipe(res)
  })
  await startRooms({
    server,
    acceptOrigin: (origin, requestHost) => allowedHost(requestHost) && (origin === undefined || origin === 'http://' + requestHost),
  })
  server.on('error', error => { console.error(error.message); process.exit(1) })
  server.listen(port, host, () => console.log('TGS3D: http://' + host + ':' + port + '/'))
}

await main().catch((error: Error) => { console.error(error.message); process.exitCode = 1 })
