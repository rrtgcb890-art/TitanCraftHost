# TitanCraftHost production release gate

This checklist is an acceptance gate, not a claim that the beta is production-ready. Complete every applicable item on a dedicated, authorized Linux host before enabling public registration or accepting customer worlds/payments.

## 1. Player-facing networking — blocking

The current gateway is documented as a single-default-server beta. The selected first routing model is **one unique public port per server**.

- [ ] Allocate a unique public TCP port for every Java server and a unique public UDP port for every Bedrock server.
- [ ] Persist each allocation with the server record; reserve/release ports atomically so concurrent creates cannot collide.
- [ ] Enforce configured allowed port ranges and reject collisions with host services and gateway health/API ports.
- [ ] Route each connection only to the server that owns the allocated port; never trust a client-supplied server ID.
- [ ] Release allocations safely on deletion and recover/reconcile allocations after API or host restart.
- [ ] Publish the exact address/port in the customer's dashboard and server detail API.
- [ ] Test two or more users with multiple Java and Bedrock servers, including simultaneous create/delete, restart, cold-start auto-wake, and cross-customer isolation.
- [ ] Verify Java TCP and Bedrock UDP from real external clients on a separate network. A local port probe or Compose validation is not proof of public reachability.
- [ ] Confirm the hosting provider supports inbound public TCP and UDP on the allocated port ranges; configure host and provider firewalls only with the host owner's approval.

## 2. Accounts and customer isolation — blocking

- [ ] Keep registration disabled until the adult site owner has reviewed privacy, data handling, abuse controls, support, and applicable local requirements.
- [ ] Test two independent accounts against a disposable host: list, inspect, start, stop, restart, console/command, logs, files, and deletion must never cross owner boundaries.
- [ ] Verify per-user server, RAM, CPU, and disk limits under concurrent requests; reject over-quota requests server-side.
- [ ] Verify session expiry, logout revocation, password hashing, rate limits, input validation, and safe error responses.
- [ ] Never expose the trusted API token, Docker socket, storage-agent socket, or internal service endpoints to browser code or customers.
- [ ] Document account recovery, account deletion, support contact, and incident response before inviting real customers.

## 3. Storage, backups, and recovery — blocking

- [ ] Verify the dedicated XFS filesystem and project quota mount on the actual host.
- [ ] Test hard disk limits by writing to a disposable world until the limit is reached; confirm writes are blocked and other worlds remain unaffected.
- [ ] Test quota project-ID allocation, cleanup, deletion, and reprovisioning.
- [ ] Create a backup containing account/session/server metadata and every world; verify backup errors are surfaced rather than silently skipped.
- [ ] Copy backups off-host to separately controlled storage.
- [ ] Restore onto a disposable host and verify world integrity, ownership, quota metadata, and server startup.
- [ ] Record backup retention, restore objectives, and a tested recovery procedure.

## 4. Deployment, availability, and security — blocking

- [ ] Deploy to a dedicated host with persistent storage; do not treat a development Codespace as permanent 24/7 hosting.
- [ ] Put the API behind a correctly configured HTTPS reverse proxy; keep the API private and restrict CORS to the exact website origin.
- [ ] Configure process supervision, boot-time startup, health/readiness checks, restart recovery, disk alerts, resource alerts, and log retention.
- [ ] Test host reboot, API crash, gateway crash, game-container crash, and recovery without losing customer data.
- [ ] Confirm secrets are stored only in protected host configuration and are not committed, logged, or returned by API routes.
- [ ] Run dependency/security review and verify firewall exposure is limited to required website and game traffic.
- [ ] State realistic service availability and maintenance expectations; never promise 100% uptime.

## 5. Final acceptance evidence

- [ ] CI passes on the exact release commit.
- [ ] Backend unit/integration tests and frontend checks pass.
- [ ] Real-host multi-account isolation, quotas, networking, backup, and restore reports are attached to the release.
- [ ] A separate-network Java and Bedrock client test passes for more than one server of each enabled edition.
- [ ] The adult site owner approves the privacy notice, customer onboarding, hosting provider, public exposure, and any paid services.
- [ ] Only after all gates pass: enable limited private-beta registration, monitor closely, and keep a rollback plan ready.

## Current known status

The repository's backend documentation currently describes a single-default-server Java/Bedrock gateway, not per-server public port routing. It also identifies real-host multi-user isolation tests, hard quota lifecycle tests, backup/restore drills, external Bedrock UDP testing, and production hosting as outstanding verification. Treat these as blockers until evidence is recorded; do not infer completion from a successful syntax check, unit test, or container image build.
