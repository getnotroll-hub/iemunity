import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

// Content-Security-Policy untuk build produksi. Renderer tak pernah menghubungi rangkaian sendiri (semua fetch
// melalui proses utama), jadi tiada connect-src ke luar. 'unsafe-inline' hanya untuk style (atribut style React).
// Mod dev dikecualikan: Vite menyuntik skrip inline untuk HMR yang akan disekat.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' file: blob: data:",
  "connect-src 'self' file: blob: data:",
  "worker-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'"
].join('; ')

const cspPlugin = () => ({
  name: 'iemunity-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }
  ]
})

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react(), cspPlugin()],
    // 0 = jangan sebarkan aset kecil sebagai data: URL — worklet EQ mesti dimuat sebagai fail sebenar (CSP tak benarkan data: untuk skrip)
    build: { assetsInlineLimit: 0 },
    resolve: {
      alias: {
        '@': resolve('src/renderer/src')
      }
    }
  }
})
