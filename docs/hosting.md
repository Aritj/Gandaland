# Hosting Gandaland for friends

Gandaland is one process on one port: it serves the game in the browser and runs the matches.
Whoever hosts runs it; everyone else just opens a link. Players only need a browser.

**Latency**: the host's connection matters most. Host on a machine with a wired connection
near your friends, not on the far side of the world.

## 1. Run it

**With Node.js** (22 or newer, plus pnpm):

```sh
pnpm install
pnpm build
pnpm start        # http://localhost:3000
```

On Windows PowerShell with the default script policy, use `pnpm.cmd`.

**With Docker** (no Node.js needed):

```sh
docker compose up -d --build     # http://localhost:3000
docker compose logs -f           # watch it
docker compose down              # stop
```

Settings are environment variables: put them in a `.env` file in the repo root (copy
[.env.example](../.env.example)) for `pnpm start`, or under `environment:` in
[docker-compose.yml](../docker-compose.yml) for Docker. Open `/healthz` to check it's up.

**Set `ACCESS_PASSWORD`** whenever the server is reachable from the internet. Players then
need it once to connect at all, and lobby passwords still work on top of it.

## 2. Let your friends in

Pick one. They're ordered from "same house" to "open to the internet".

### Same network (LAN)

When the server starts it logs every address it listens on, for example
`http://192.168.0.101:3000`. Friends on the same Wi-Fi open that. If it doesn't load, allow
Node.js (or Docker) through your firewall for private networks.

### Tailscale (private, no router setup)

[Tailscale](https://tailscale.com) puts your machines on a private network.

1. Install Tailscale on your computer and sign in.
2. Invite friends to your tailnet, or share just this machine with them (Tailscale's "Share"
   feature). They install Tailscale too.
3. They open `http://<your-machine-name>:3000` (or your Tailscale IP, `100.x.y.z`).

Nothing is exposed to the internet. To give a public HTTPS link instead (no Tailscale needed
for your friends), `tailscale funnel 3000` turns on Tailscale Funnel for the port.

### Cloudflare Tunnel (public HTTPS link, no router setup)

With [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)
installed:

```sh
cloudflared tunnel --url http://localhost:3000
```

It prints an `https://something.trycloudflare.com` link: send that to your friends. It works
until you stop the command (a new link each time). For a fixed address on your own domain, set
up a named tunnel. WebSockets work through tunnels out of the box. Set `ACCESS_PASSWORD`.

### ngrok (public HTTPS link, no router setup)

With [ngrok](https://ngrok.com) installed and signed in:

```sh
ngrok http 3000
```

Share the `https://….ngrok-free.app` (or similar) link it shows. Set `ACCESS_PASSWORD`.

### Port forwarding (direct, needs router access)

1. Give the host machine a fixed local IP (in your router's DHCP settings).
2. Forward TCP port 3000 on the router to that IP, port 3000.
3. Friends open `http://<your public IP>:3000` (search "what is my IP").

This exposes the server directly: set `ACCESS_PASSWORD`, and consider HTTPS through a reverse
proxy (below). Some internet providers block incoming connections (CGNAT); use a tunnel then.

## 3. Optional: HTTPS with a reverse proxy

Behind a domain name, a reverse proxy adds HTTPS. It must pass WebSocket upgrades through on
`/ws`.

**Caddy** (gets certificates automatically; WebSockets just work):

```
game.example.com {
  reverse_proxy localhost:3000
}
```

**nginx**:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_read_timeout 1h;
}
```

## Good to know

- **Don't expose the dev server** (`pnpm dev`, port 5173). Use `pnpm build` + `pnpm start` or
  Docker for anything other people connect to.
- **Dropped connections**: a player whose connection drops (or who reloads the page) keeps
  their place in the lobby and match for `RECONNECT_GRACE_SECONDS` (30 by default) and is put
  back automatically. Restarting the server ends all lobbies and matches.
- **Limits**: `MAX_PLAYERS`, `MAX_LOBBIES` and the per-connection message rate limit
  (`MSG_RATE`, `MSG_BURST`) protect the host. The defaults suit a group of friends.
- **Performance**: one match of 8 players uses very little CPU. `TICK_RATE` (default 30) is the
  simulation rate; raising it costs CPU and bandwidth for slightly snappier play.
- **Updating**: `git pull`, then `pnpm install && pnpm build` and restart (or
  `docker compose up -d --build`).
