# TitanCraftHost backend and player-join auto-wake

This is an early **single-owner beta**, not a public multi-customer hosting service. It provisions Java and Bedrock containers through Docker and includes an optional player-join gateway.

## What auto-wake does

1. **Player detector / gateway:** listens on the public Java TCP port and Bedrock UDP port.
2. **Wake controller:** the first incoming connection/datagram requests a start through the private backend API. Concurrent joins share one wake operation.
3. **Readiness monitor:** polls the backend and server logs until the Minecraft process reports ready (Java's \`Done (...s)!\`; Bedrock's startup marker).
4. **Connection router:** Java TCP connections are held until ready, then proxied to the server. Bedrock RakNet UDP packets are briefly queued and relayed through a per-client UDP socket.
5. **Failure and abuse controls:** bounded pending clients, bounded UDP queues, wake de-duplication, per-server wake cooldown, startup timeout, and private API access.

The first release supports **one configured default Java server and one configured default Bedrock server**. It does not yet route multiple servers by hostname/subdomain. A server must be stopped before join traffic can wake it; automatic idle-sleep scheduling is not included.

## Requirements

- A dedicated Linux host with Docker Engine and Docker Compose.
- Node.js 20+ inside the supplied backend image.
- Publicly reachable TCP and UDP game traffic.
- Enough real RAM, disk, CPU, and bandwidth for the worlds and gateway.
- An HTTPS reverse proxy for the private API if remote API access is ever required. The Compose file keeps the API bound to loopback.

## Configure

1. Copy this folder to the trusted Linux host.
2. Run \`cp .env.example .env\`.
3. Set \`API_TOKEN\` to a random secret of at least 32 characters. Keep it private.
4. Set the exact website origin in \`CORS_ORIGIN\`.
5. Start the API once with the gateway disabled only if needed to create your servers, then use \`GET /api/servers\` to obtain each server's 12-character ID.
6. Set \`JAVA_DEFAULT_SERVER_ID\` and/or \`BEDROCK_DEFAULT_SERVER_ID\` in \`.env\`. The gateway refuses to start if both are empty.
7. Start the stack with \`docker compose up -d --build\`.

The API token is shared privately with the gateway through the host-only environment file. Do not put it in frontend JavaScript, a GitHub Pages repository, or a public URL.

## Network layout

- Open **TCP 25565** for Java and **UDP 19132** for Bedrock (or the custom gateway ports you configure).
- Keep the backend API on \`127.0.0.1:3000\`; do not expose it publicly.
- The gateway uses host networking and has no Docker socket.
- Newly created Minecraft containers bind their randomly allocated backend ports to \`127.0.0.1\`, so public players must enter through the gateway ports.
- Keep the host firewall closed to other ports. Confirm the provider firewall and host firewall agree.

Existing containers created before the loopback-binding change may still have public port bindings. Inspect and safely recreate them during a planned maintenance window if needed; back up worlds first.

## Test

Run \`npm test\` and \`npm run check\` in the backend folder. After configuration, check \`http://127.0.0.1:3001/health\` on the host. Stop a test server through the authenticated API, then connect to the gateway address from a separate network. The first connection waits while the container starts; first boot can take several minutes while images/world files initialize.

Review API and gateway logs with \`docker compose logs -f titancraft-api titancraft-gateway\`.

## Important security and scope limits

- The API mounts the Docker socket, which grants powerful control over the host. Run it only on a dedicated, trusted machine; never share the token.
- Do not use a shared school/family device or a machine containing personal files.
- This is still a single-admin beta. It has no customer accounts, per-user authorization, billing, customer quotas, automated backups/restore, abuse review, or production support.
- Bedrock UDP relay behavior must be tested with the exact server version and real clients before public use. A successful container start is not a guarantee that every network path/provider permits UDP.
- Do not promise 24/7 uptime or unlimited resources. Codespaces and short-lived development containers are not production game hosts.
- Test on a disposable world before moving valuable world data.