# TitanCraftHost production hosting and HTTPS runbook

## Status and scope

This document prepares the production deployment. It does not provision a server, purchase a domain, change DNS, open firewall ports, or publish the backend. Those actions require an explicitly approved host/domain and an authorized operator.

The current repository has a static GitHub Pages frontend workflow, while the multi-user backend is designed for a dedicated Linux host with Docker Engine, Docker Compose, Node.js 20+, persistent storage, and an HTTPS reverse proxy. GitHub Pages does not run the Minecraft containers or backend API.

## Required production layout

Use three hostnames under a domain controlled by the project owner:

- `panel.<DOMAIN>`: static frontend on GitHub Pages.
- `api.<DOMAIN>`: backend API on the dedicated Linux host, behind Caddy or another maintained HTTPS reverse proxy.
- `play.<DOMAIN>`: Minecraft game hostname pointing directly to the game host. Do not put ordinary HTTP reverse-proxy/CDN proxying in front of the Java TCP or Bedrock UDP game ports unless the provider explicitly supports those protocols.

Replace `<DOMAIN>` only after the domain is registered and its owner approves the DNS changes.

## 1. Production host requirements

Before deployment, confirm all of the following with the host owner:

- A dedicated, always-on Linux server or VM with a stable public IPv4 address (and IPv6 only if it is correctly configured).
- Docker Engine and Docker Compose plugin.
- Node.js 20+ where required by the host-side storage agent.
- XFS filesystem mounted for world data, with project quotas enabled; complete the storage-agent installation and quota tests.
- Enough CPU, RAM, disk, and bandwidth for the chosen customer limits. Do not copy development limits blindly.
- Persistent, access-controlled storage for the backend data directory and Minecraft worlds.
- A separate backup destination, plus a successful restore drill.
- Host-level monitoring, security updates, and an operator-controlled recovery process.

A GitHub Codespace is a development environment, not a 24/7 production host.

## 2. DNS plan

After the domain is approved and the host's public IP is known, configure DNS at the domain's DNS provider:

| Name | Type | Target | Purpose |
|---|---|---|---|
| `panel` | CNAME | `rrtgcb890-art.github.io` | GitHub Pages frontend |
| `api` | A | production host public IPv4 | HTTPS API reverse proxy |
| `play` | A | production game host public IPv4 | Direct Minecraft connections |

Only add AAAA records when the host has working public IPv6 and its firewall is configured for it. Do not publish private or temporary Codespaces addresses. DNS changes are intentionally not performed by this runbook.

## 3. Frontend: GitHub Pages

The repository's Pages workflow deploys the static site from the `main` branch. Before using a custom panel hostname:

1. Review and merge the intended release into `main`.
2. In the repository's Pages settings, select the GitHub Actions deployment source and configure the approved custom domain.
3. Add the matching DNS record shown by GitHub Pages and wait for DNS propagation.
4. Enable GitHub Pages HTTPS enforcement after the certificate is issued.
5. Verify the panel loads over HTTPS and that all assets use HTTPS.

The current `config.js` points to a temporary GitHub Codespaces API URL. Before production release, change `window.TITANCRAFT_API_BASE` to the approved `https://api.<DOMAIN>` URL. Never put `API_TOKEN`, Docker credentials, or any server secret in frontend files.

## 4. Backend API: HTTPS reverse proxy

Keep the API bound to loopback. The supplied Compose file publishes the API as `127.0.0.1:3000:3000`; preserve this restriction. Never expose port 3000, the Docker socket, or the gateway health endpoint directly to the public internet.

A host-installed Caddy service can terminate HTTPS and proxy only the API hostname to the loopback API:

```caddy
api.<DOMAIN> {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3000
}
```

Caddy can obtain and renew certificates automatically when the approved DNS record points to the host and inbound TCP ports 80 and 443 are reachable. Use a supported, maintained Caddy installation and keep its service running under systemd. Do not start this configuration until the real hostname and host are approved.

After the hostname is chosen, set the private backend `.env` values on the host:

- `CORS_ORIGIN=https://panel.<DOMAIN>` (exact frontend origin only).
- `PUBLIC_GAME_HOST=play.<DOMAIN>`.
- `API_TOKEN` to a newly generated random secret of at least 32 characters, shared only between trusted backend services.
- Keep `ALLOW_REGISTRATION=false` until account security, abuse controls, privacy notice, support, deletion, backup/restore, and legal review are complete.

Keep the real `.env` out of Git, screenshots, browser code, and chat. Do not send tokens or passwords to collaborators.

## 5. Firewall and Minecraft traffic

Only after the host owner approves public exposure, configure the provider firewall and host firewall:

- TCP 80 and 443 to the host for HTTPS certificate issuance and API traffic.
- TCP and UDP 25566–25765 for the configured per-server game-port range; only the matching protocol is used by each server.
- If the legacy default-server gateway is intentionally enabled, its separate TCP 25565 and UDP 19132 listeners also need the corresponding approved rules.

Do not expose API port 3000, gateway health port 3001, Docker's socket, or the storage-agent socket. Confirm that the public host/IP is correct before setting `PUBLIC_GAME_HOST`.

## 6. Release verification checklist

Do not call the service production-ready until an authorized operator completes and records all of these checks:

- [ ] DNS resolves to the approved destinations.
- [ ] `https://panel.<DOMAIN>` loads with a valid certificate and no mixed content.
- [ ] `https://api.<DOMAIN>/health` is reachable through the reverse proxy.
- [ ] `https://api.<DOMAIN>/health/ready` reports ready on the production host.
- [ ] CORS accepts the exact panel origin and rejects unapproved origins.
- [ ] API port 3000 and Docker control interfaces are not publicly reachable.
- [ ] Two separate customer accounts cannot view or control each other's servers.
- [ ] Java TCP and Bedrock UDP connections work from an external network on their allocated ports.
- [ ] Restart/recovery behavior is verified after a host reboot.
- [ ] Backups are copied off-host and a world restore has succeeded on a disposable environment.
- [ ] Monitoring and alert delivery are tested; an on-call owner is identified.
- [ ] Registration remains disabled until the production security review is signed off.

## Current blockers

- No approved production Linux host or provider has been supplied.
- No approved custom domain or DNS zone has been supplied.
- The frontend still targets a temporary Codespaces API URL.
- No production reverse proxy, public HTTPS certificate, or external game connectivity has been verified.
- Storage quota enforcement, multi-user isolation, real Java/Bedrock connectivity, and backup restore still require production-host validation.

This runbook is a deployment plan, not evidence of a live deployment.