import { defineConfig } from 'vite'

const proxy = {
  '/room-ws': { target: 'ws://127.0.0.1:5174', ws: true },
}

export default defineConfig({
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  preview: { host: '127.0.0.1', proxy },
})
