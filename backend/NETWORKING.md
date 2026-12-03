# TitanCraftHost per-server public game ports and auto-wake

TitanCraftHost allocates one unique public port number to every server. Java routes use TCP and Bedrock routes use UDP. The numeric port is unique across both editions.

## Architecture

- The API reserves a port before creating a server and persists it in the server record.
- Minecraft containers stay on Docker's private bridge network. Their native game ports are exposed inside Docker but are not published on host ports.
- The gateway runs with host networking, owns every allocated public port, and refreshes the service-authenticated server list.
- Each server gets its own listener. On the first Java TCP connection or Bedrock UDP packet, the gateway coalesces wake requests, starts that server through the private API if stopped, waits for its edition-specific readiness marker, and forwards traffic to its private Docker bridge IP and native port.
- Java uses TCP 25565 inside its container; Bedrock uses UDP 19132. Internal addresses are returned only to the trusted gateway service identity, never customer sessions.
- The gateway bounds pending Java connections, Bedrock client sessions, packet queues, and concurrent wake jobs. Per-server cooldowns prevent repeated start requests.
- A stopped server's public listener remains active; the next player connection can wake it.

## Ports and firewall

- Default public range: \`25566–25765\`.
- Java uses TCP on its allocated port; Bedrock uses UDP on its allocated port. The gateway binds to `PUBLIC_PORT_BIND_IP` (default `0.0.0.0`); set a specific host interface address if needed.
- Open the selected range for both TCP and UDP at the host/provider firewall when offering both editions.
- \`PUBLIC_GAME_HOST\` only controls the hostname displayed to customers; it does not configure DNS or firewall rules.
- Do not expose API port 3000, gateway health port 3001, Docker sockets, or storage-agent sockets.

## Configuration

The gateway uses the same private \`API_TOKEN\` as the backend. The service-authenticated \`GET /api/servers\` response includes internal Docker addresses only for this service identity. Never place the token in browser code or share it with customers.

\`\`\`env
PUBLIC_PORT_RANGE_START=25566
PUBLIC_PORT_RANGE_END=25765
PUBLIC_PORT_BIND_IP=0.0.0.0
GATEWAY_HEALTH_PORT=3001
GATEWAY_REFRESH_MS=5000
WAKE_TIMEOUT_MS=180000
WAKE_COOLDOWN_MS=30000
MAX_PENDING_JAVA_CLIENTS=128
MAX_BEDROCK_CLIENTS=2048
MAX_QUEUED_BEDROCK_PACKETS=16
MAX_CONCURRENT_WAKE_JOBS=20
PUBLIC_GAME_HOST=play.example.com
\`\`\`

The gateway health endpoint is bound to loopback. Compose keeps the API bound to loopback. Host networking lets the gateway bind public game ports and reach Docker bridge IPs on the host.

## Verification before launch

1. Run \`npm run check\`, \`npm test\`, and \`docker compose config -q\`.
2. Confirm the public port range is free and open in provider and host firewalls.
3. Create multiple Java and Bedrock servers and verify unique ports.
4. Stop each test server and connect from a separate network with real Java TCP and Bedrock UDP clients; verify the correct server wakes and receives traffic.
5. Verify simultaneous joins cause only one start request per server.
6. Verify customer sessions cannot start or inspect another customer's server.
7. Reboot the host and verify gateway listeners are rebuilt from persisted records.
8. Port release after server deletion remains part of the separate port-lifecycle task.

No public connectivity, production readiness, or 24/7 availability is claimed until checks pass on the actual authorized host.