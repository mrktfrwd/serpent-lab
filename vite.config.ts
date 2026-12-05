import { defineConfig } from 'vite';
const codespaces = process.env.CODESPACES ? { allowedHosts: true as const } : {};
export default defineConfig({
  base: './',
  server: { port: 5210, host: true, ...codespaces },
  preview: { port: 4210, host: true, ...codespaces },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { main: 'index.html', explorer: 'explorer.html' },
      output: {
        manualChunks: (id) => (/node_modules\/(three|three-mesh-bvh)\//.test(id) ? 'three' : undefined),
      },
    },
  },
});
