# TitanCraftHost monitoring and recovery

## Recovery layers

- Docker `restart: unless-stopped` keeps the API, gateway, scheduler, and customer game containers configured to return after process exit or host reboot (provided Docker itself is enabled at boot).
- API liveness is `/health`; API readiness is `/health/ready` and also checks Docker access and minimum free data-disk space.
- Gateway exposes a loopback-only `/health` endpoint on port 3001. Compose checks this endpoint.
- A host-side systemd timer runs `monitor.sh` every minute. It starts a stopped API or gateway container and restarts one only after three consecutive failed liveness probes, with a five-minute per-service recovery cooldown.
- The watchdog only targets `titancraft-api` and `titancraft-gateway`; it never restarts customer Minecraft containers. Game containers retain their own Docker restart policy.

## Install on the Linux host

From the repository checkout, as an authorized host administrator:

```bash
sudo install -d -m 0755 /opt/titancrafthost/backend/systemd
sudo install -m 0755 backend/monitor.sh /opt/titancrafthost/backend/monitor.sh
sudo install -m 0644 backend/systemd/titancrafthost-watchdog.service /etc/systemd/system/
sudo install -m 0644 backend/systemd/titancrafthost-watchdog.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now docker.service
sudo systemctl enable --now titancrafthost-watchdog.timer
```

The repository must be deployed at `/opt/titancrafthost` for the supplied unit. If deployed elsewhere, update `ExecStart` before enabling the timer. The Compose project should use the container names shown above. Optional overrides belong in `/etc/default/titancrafthost-watchdog`; do not put API tokens or other secrets there.

## Verify

```bash
systemctl status titancrafthost-watchdog.timer
systemctl list-timers titancrafthost-watchdog.timer
sudo systemctl start titancrafthost-watchdog.service
journalctl -u titancrafthost-watchdog.service -n 50 --no-pager
docker compose ps
curl --fail http://127.0.0.1:3000/health
curl --fail http://127.0.0.1:3000/health/ready
curl --fail http://127.0.0.1:3001/health
```

Do not simulate outages on a live customer host. Rehearse recovery on a disposable host or maintenance window. The watchdog is local host recovery, not external uptime monitoring: it cannot detect power loss, provider/network outages, DNS/TLS expiry, or a whole-host failure. Configure provider-level alerts or an independent external monitor for those cases. Docker socket access is privileged; keep the watchdog host-local and do not expose the Docker API over TCP.
