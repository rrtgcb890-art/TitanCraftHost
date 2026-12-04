# TitanCraftHost multi-user beta backend

This backend provisions Java and Bedrock Minecraft servers through Docker and includes account sessions, per-user ownership, a player-join auto-wake gateway, and a 12-hour restart scheduler. It remains a private beta, not a production public hosting service.

## Accounts and ownership

- `POST /api/auth/register` creates an account only when `ALLOW_REGISTRATION=true`; registration is disabled by default.
- `POST /api/auth/login` returns a bearer session token. `GET /api/auth/me` validates it and `POST /api/auth/logout` revokes it.
- Passwords use salted scrypt hashes. Session tokens are persisted only as SHA-256 hashes and expire after seven days.
- Each user-created server has an immutable owner ID. Listing and all server operations enforce ownership; another user's guessed server ID receives the same 404 as an unknown ID. The private service credential can access all records for gateway, scheduler, and maintenance use.
- Defaults limit each user to two servers and 2 GB of allocated RAM, with host-wide server and RAM limits as well as a per-container memory cap.

Before enabling registration, an adult site owner must review privacy, data handling, host security, abuse controls, backups, and applicable legal requirements. This beta does not provide email verification, password reset, two-factor authentication, billing, account deletion, customer support, or production abuse response.

## Auto-wake and restart services

The gateway accepts traffic for one configured default Java server and one configured default Bedrock server. It requests a start through the private API, waits for readiness, then forwards Java TCP connections or relays queued Bedrock UDP packets. Pending clients and packet queues are bounded, wake requests are deduplicated and cooled down, and startup has a timeout. It does not route multiple customers by hostname.

The restart scheduler restarts running Minecraft servers every 12 hours by default. Both services use the private `API_TOKEN` and therefore have service-level access across server records. Never put this token in frontend code, browser storage, or a customer console. The scheduler does not keep a Codespace or development container alive.

## Host requirements and setup

- Use a dedicated Linux host with Docker Engine and Compose, Node.js 20+, sufficient real resources, and reachable TCP/UDP game traffic.
- Managed Minecraft containers use immutable multi-platform image digests retrieved from Docker Hub tag metadata on 2026-12-04 instead of mutable `latest` tags. To update an image, review the upstream release and its published manifest digest and supported architectures, change the corresponding pin in `server.js`, then run the test suite and build before deployment.
- The Compose file keeps the API on `127.0.0.1:3000`; do not expose the Docker socket or private API directly to the internet. Use a correctly configured HTTPS reverse proxy if remote API access is required. Only after that endpoint is live and verified should the static site `config.js` be set to its HTTPS origin; the repository default is intentionally blank and must never point at a temporary Codespaces URL.
- Set a random `API_TOKEN` of at least 32 characters, `CORS_ORIGIN` to the exact HTTPS website origin, and resource limits (`MAX_SERVERS`, `MAX_SERVERS_PER_USER`, `MAX_TOTAL_MEMORY_MB`, `MAX_MEMORY_PER_USER_MB`, and `MAX_MEMORY_MB`) appropriate for the host.
- Configure `JAVA_DEFAULT_SERVER_ID` and/or `BEDROCK_DEFAULT_SERVER_ID` for the gateway. Public game traffic should reach gateway ports TCP 25565 and UDP 19132 (or the configured alternatives); newly created game containers bind their dynamically assigned ports to loopback.
- Set `DOCKER_GID` to the Docker group ID printed by `getent group docker | cut -d: -f3`. Start with `docker compose up -d --build`.

## Hard per-world disk quotas

Server creation fails closed unless the root-owned storage agent provisions a world directory and an XFS project hard-block quota before Docker creates the container. Each world is bind-mounted from its own host directory; named Docker volumes and free-space readiness checks do not enforce customer quotas.

- Provide a dedicated XFS filesystem mounted at `/srv` with `prjquota` (or `pquota`) enabled. The installer refuses unsupported filesystems or mounts.
- Install `xfsprogs`, Node.js 20+, Docker Engine/Compose, copy the repository to `/opt/titancrafthost`, then run `sudo ./backend/install-storage-agent.sh`.
- Set `MAX_SERVER_DISK_GB`, `DEFAULT_SERVER_DISK_GB`, and `DOCKER_GID` in `backend/.env` to values supported by the host. The Compose service mounts the storage-agent socket for the API.
- If XFS project quotas are unavailable, the agent is down, or provisioning fails, creation returns an error instead of falling back to unbounded storage.
- Before production, verify writes stop at the hard quota, inspect usage with `xfs_quota -x -c 'report -p -h' /srv`, and test reprovisioning and backup/restore. Safe deletion and project-ID cleanup still require an operational lifecycle procedure.

## Backups, health, and verification

- Back up `servers.json`, `users.json`, `sessions.json`, and each managed world directory together. Run `sudo ./backup.sh` from this folder; it briefly stops services and managed servers. Copy archives off-host and test restores on a disposable host.
- `GET /health` checks process liveness. `GET /health/ready` checks Docker access and at least `MIN_FREE_DISK_GB` free on `DATA_DIR`; Compose waits on readiness.
- In this folder, run `npm run check`, `npm test`, and `docker compose config --quiet`.
- Before any public deployment, test two independent accounts for list isolation, guessed-ID operation denial, per-user quotas, session expiry/revocation, separate worlds, and backup/restore. Bedrock UDP relay and hard quota enforcement need real-host testing. Run this file-backed API as a single instance, not multiple replicas.
