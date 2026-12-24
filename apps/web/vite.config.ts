import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  define: { __RELEASE__: JSON.stringify(process.env.ROBOS_VERSION ?? '') },
  cacheDir: 'node_modules/.cache-vite-' + process.getuid?.(),
  build: {
    rollupOptions: {
      output: {
        manualChunks: { react: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query'] },
      },
    },
  },
  plugins: [react(), tailwindcss()],
  server: {
    fs: {
      deny: [
        '**/.env*',
        '**/.git/**',
        '**/.tools/**',
        '**/data*/**/*.mp4',
        '**/data-*/**',
        '**/data/**',
        '**/*.sqlite*',
        '**/*.{crt,pem,key}',
      ],
    },
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:' + (process.env.PORT || 4100), ws: true } },
  },
})
