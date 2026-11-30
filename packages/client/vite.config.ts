import { defineConfig } from 'vite';

// In dev, Vite serves the client on 5173 and forwards /ws to the game server on 3000.
// In production the server serves the built client itself, on one port.
// (Some launchers hand Vite PORT=5173, its own port; never proxy to ourselves.)
const CLIENT_PORT = 5173;
const envPort = Number(process.env.PORT ?? 3000);
const serverPort = envPort === CLIENT_PORT ? 3000 : envPort;

export default defineConfig({
  server: {
    port: CLIENT_PORT,
    proxy: {
      '/ws': { target: `ws://localhost:${serverPort}`, ws: true },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
