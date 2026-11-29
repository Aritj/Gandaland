import { defineConfig } from 'vite';

// In dev, Vite serves the client on 5173 and forwards /ws to the game server on 3000.
// In production the server serves the built client itself, on one port.
const serverPort = Number(process.env.PORT ?? 3000);

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: `ws://localhost:${serverPort}`, ws: true },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
