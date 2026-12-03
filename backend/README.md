# TitanCraftHost multi-user beta backend

This branch adds account sessions and separate server ownership per user to the existing Java/Bedrock provisioning API. It is still a private beta implementation, not a production-ready public hosting service.

## Account and ownership model

- POST /api/auth/register creates an account when ALLOW_REGISTRATION=true.
- POST /api/auth/login returns a random bearer session token and the user's public profile.
- GET /api/auth/me validates the current user session; POST /api/auth/logout revokes it.
- Passwords are stored as salted scrypt hashes. Raw passwords and session tokens are never written to disk.
- Session tokens are stored as SHA-256 hashes and expire after seven days.
- Every server record created by a user stores an immutable ownerId. Server listing, start, stop, logs, and command routes enforce that owner ID. A user who guesses another server ID receives the same 404 response as an unknown ID.
- Users can see only their own servers. Old records without an owner are hidden from user sessions; the trusted internal service credential can still see them for migration and maintenance.
- Default limits: two servers and 2 GB of allocated RAM per user. The host also enforces a global server count, global RAM reservation, and per-container RAM cap.

## Registration is closed by default

ALLOW_REGISTRATION=false is the default. Do not enable public registration until an adult site owner has reviewed the privacy notice, data handling, host security, abuse controls, backups, and local legal requirements. This beta does not yet include email verification, password reset, two-factor authentication, account deletion, billing, customer support, automated backups/restore, or per-volume disk quotas. Do not collect real customer information on an unreviewed deployment.

## Trusted service credential

API_TOKEN remains a private host-to-host credential for the restart scheduler and player-join gateway. It has service-level access across all users' servers. Never put API_TOKEN in frontend JavaScript, browser storage, the website, or a customer console. The website uses session tokens returned by the account endpoints instead. Keep the API on loopback behind a correctly configured HTTPS reverse proxy, and set CORS_ORIGIN to the exact website origin.

## Requirements

- A dedicated Linux host with Docker Engine and Docker Compose.
- Node.js 20+ inside the supplied backend image.
- Publicly reachable TCP and UDP game traffic and sufficient real host resources.
- Persistent, private DATA_DIR storage. Back up servers.json, users.json, sessions.json, and Docker named volumes together.
- An HTTPS reverse proxy; do not expose the Docker socket or the private API directly to the internet.

## Configure

1. Copy this folder to a dedicated, trusted Linux host.
2. Copy .env.example to .env and set a random API_TOKEN of at least 32 characters.
3. Set CORS_ORIGIN to the exact HTTPS website origin and keep ALLOW_REGISTRATION=false initially.
4. Set MAX_SERVERS, MAX_SERVERS_PER_USER, MAX_TOTAL_MEMORY_MB, MAX_MEMORY_PER_USER_MB, and MAX_MEMORY_MB to limits supported by the actual host.
5. Start the API and test account/ownership behavior on a disposable host and world. Only after an adult owner has reviewed the deployment should registration be enabled for a limited private beta.
6. Configure gateway server IDs and start the Compose stack. The gateway currently routes one configured default Java server and one configured default Bedrock server; it does not yet provide per-customer hostname routing.

## Existing auto-wake and restart services

The player-join gateway and 12-hour restart scheduler use the private API_TOKEN. They intentionally operate across all server records as trusted internal services. The scheduler restarts running Minecraft containers; it does not keep a development container or Codespace alive.

## Verification

Run npm install, npm run check, and npm test in this folder. Before any public deployment, also test two independent user accounts against a real disposable Docker host: verify list isolation, guessed-ID start/stop/log/command denial, per-user quotas, session expiry/revocation, container/volume separation, and backup/restore. Bedrock UDP relay behavior still needs real-client end-to-end testing. This file-backed beta should run as one API instance, not multiple replicas.
