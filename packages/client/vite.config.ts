import { defineConfig } from 'vite';

// In dev, Vite serves the client on 5173 and forwards /ws to the game server on 3000.
// In production the server serves the built client itself, on one port.
// CLIENT_PORT and GAME_SERVER_PORT move them (say, next to a server already on 3000); PORT is
// also read as the game server's port, but some launchers hand Vite PORT=its own port, and
// we never proxy to ourselves.
const clientPort = Number(process.env.CLIENT_PORT ?? 5173);
const envPort = Number(process.env.GAME_SERVER_PORT ?? process.env.PORT ?? 3000);
const serverPort = envPort === clientPort ? 3000 : envPort;

export default defineConfig({
  server: {
    port: clientPort,
    strictPort: true,
    proxy: {
      '/ws': { target: `ws://localhost:${serverPort}`, ws: true },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
