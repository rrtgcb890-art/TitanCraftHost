# TitanCraftHost server backend (single-owner beta)

This is a **backend starter**, not a deployed hosting service. It provisions actual Java and Bedrock containers through Docker on a Linux machine. It is deliberately single-owner/admin-token only; it is not ready for public multi-user signup or commercial hosting.

## Requirements
- Linux host with Docker Engine and Compose plugin
- Publicly reachable game ports: TCP for Java, UDP for Bedrock
- A domain + HTTPS reverse proxy for the API (never expose the API over plain public HTTP)
- Enough RAM, disk, CPU and bandwidth for the selected server instances

## Start on a Linux host
1. Copy this folder to the host.
2. Run `cp .env.example .env`.
3. Replace `API_TOKEN` with a long random secret (at least 32 characters). Keep it private. Do not commit `.env`.
4. Set `CORS_ORIGIN` to the exact website origin.
5. Review `MAX_SERVERS` and `MAX_MEMORY_MB` to match the host's real capacity.
6. Run `docker compose up -d --build`.
7. Put an HTTPS reverse proxy in front of port 3000. The compose file binds the API to localhost only.
8. Keep the host firewall closed except for HTTPS to the proxy and the allocated Minecraft game ports.

The API mounts the Docker socket, which grants powerful control over the host. Run it only on a dedicated, trusted machine, keep the API private, and never share the token. Do not use a shared school/family device or a machine containing personal files.

## API
Send `Authorization: Bearer YOUR_API_TOKEN`:
- `GET /health` — health check (no token)
- `GET /api/servers` — list managed instances
- `POST /api/servers` — JSON: `{ "name":"My World", "edition":"Java", "version":"1.21.11", "software":"Paper", "memoryMb":1024 }`
- `POST /api/servers/:id/start`
- `POST /api/servers/:id/stop`
- `GET /api/servers/:id/logs`
- `POST /api/servers/:id/command` — JSON: `{ "command":"list" }` (Java only)

The response includes the allocated host port. Give players the host's public IP/domain and that port. Bedrock uses UDP; Java uses TCP. A firewall/security group must allow the allocated port range. Configure a fixed, published port range before public deployment if your provider requires it.

## Important limitations
- This is an early single-admin provisioning layer. It does not implement customer accounts, per-user authorization, billing, quotas per customer, backups, restore, panel integration, or safe public self-service.
- The host must have outbound access to download Docker images and server files.
- The initial implementation uses random host ports. Confirm your provider allows those port mappings and expose the allocated ports safely.
- Bedrock software is Vanilla only in this first backend.
- Do not promise unlimited players, 70 GB RAM, 520 GB disk, or 24/7 uptime unless the real host has those resources and operational support.
- Test on a disposable machine before putting any valuable world data on it.
