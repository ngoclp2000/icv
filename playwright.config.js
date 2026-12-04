import { defineConfig } from '@playwright/test'

const baseURL = 'http://localhost:3100'
export default defineConfig({
  testDir: './tests',
  use: {
    baseURL,
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        // Both peers run on the same host, including runners with loopback only.
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
      ],
    },
  },
  webServer: {
    command: 'node server/index.mjs',
    env: { PORT: '3100', ICE_SERVERS: '[]' },
    url: baseURL + '/healthz',
  },
})
