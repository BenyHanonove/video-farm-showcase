import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import vuetify from 'vite-plugin-vuetify'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [vue(), vuetify({ autoImport: true }), tailwindcss()],
    server: {
      proxy: {
        '/api/channels': {
          target: env.VITE_CHANNELS_API_URL || 'http://localhost:3001',
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/channels/, ''),
        },
        '/api/pitches': {
          target: env.VITE_PITCHES_API_URL || 'http://localhost:3002',
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/pitches/, ''),
        },
        '/api/production': {
          target: env.VITE_PRODUCTION_API_URL || 'http://localhost:3003',
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/production/, ''),
        },
        '/api/insights': {
          target: env.VITE_INSIGHTS_API_URL || 'http://localhost:3004',
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/insights/, ''),
        },
      },
    },
    resolve: {
      alias: {
        '@router': fileURLToPath(new URL('./src/config/router/index.ts', import.meta.url)),
        '@stores': fileURLToPath(new URL('./src/config/store/index.ts', import.meta.url)),
        '@plugins': fileURLToPath(new URL('./src/config/index.ts', import.meta.url)),
        '@env': fileURLToPath(new URL('./src/config/env/env.ts', import.meta.url)),
        '@auth': fileURLToPath(new URL('./src/modules/auth', import.meta.url)),
        '@art-styles': fileURLToPath(new URL('./src/modules/art-styles', import.meta.url)),
        '@channels': fileURLToPath(new URL('./src/modules/channels', import.meta.url)),
        '@pitches': fileURLToPath(new URL('./src/modules/pitches', import.meta.url)),
        '@production': fileURLToPath(new URL('./src/modules/production', import.meta.url)),
        '@insights': fileURLToPath(new URL('./src/modules/insights', import.meta.url)),
        '@prompts': fileURLToPath(new URL('./src/modules/prompts', import.meta.url)),
        '@settings': fileURLToPath(new URL('./src/modules/settings', import.meta.url)),
        '@shared': fileURLToPath(new URL('./src/modules/shared', import.meta.url)),
        '@ui': fileURLToPath(new URL('./src/components/ui', import.meta.url)),
        '@lib': fileURLToPath(new URL('./src/lib', import.meta.url)),
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
  }
})
