# TitanCraftHost network deployment checklist

The current gateway is a **single-default-server beta**, not a multi-customer routing system. It can proxy one configured Java server and one configured Bedrock server. Each customer does not yet receive a distinct hostname or dedicated public port.

## Required public game traffic

- Java clients: inbound **TCP 25565** (or the configured `JAVA_GATEWAY_PORT`).
- Bedrock clients: inbound **UDP 19132** (or the configured `BEDROCK_GATEWAY_PORT`).

The Compose gateway uses host networking and binds these listeners to `0.0.0.0`. The backend API is bound to `127.0.0.1:3000`; keep it private. The gateway health endpoint is loopback-only on port 3001 by default. Never expose the Docker socket or storage-agent socket.

## Preflight

On the authorized dedicated Linux host, from the backend directory:

1. Copy `.env.example` to `.env`.
2. Set a unique private `API_TOKEN` (at least 32 characters); configure the Java and/or Bedrock default server ID from the trusted API server list.
3. Set resource limits to values supported by the actual machine.
4. Run `bash ./network-preflight.sh`.

The script validates the environment, server IDs, port numbers, local port availability, and Docker Compose configuration. It does not open firewall ports or contact the provider control panel.

## Firewall

After the host owner confirms the intended exposure, allow only the game ports required by the chosen editions. For UFW, an administrator may use:

```sh
sudo ufw allow 25565/tcp
sudo ufw allow 19132/udp
sudo ufw status verbose
```

If custom gateway ports are configured, substitute those values. Also configure the hosting provider's network firewall/security group to permit the same inbound TCP/UDP traffic. Do not open API port 3000, health port 3001, SSH to the whole internet, or Docker-related sockets as part of game networking.

## Verify from outside the host

- Check that the gateway logs report the Java TCP and/or Bedrock UDP listeners started.
- From a separate network, connect a Java client to `PUBLIC_IP:25565` and a Bedrock client to `PUBLIC_IP` port `19132` (or the configured ports).
- Test both editions independently, including a cold start/wake test.
- A generic TCP port checker cannot validate Bedrock UDP. Use an actual Bedrock client.
- Confirm DNS records point to the host's public IP if using a domain.
- If the provider uses NAT or does not offer public inbound UDP, obtain the correct forwarding/public-IP arrangement from the host provider.

## Known limitations

- Gateway routing is currently one configured default Java server and one configured default Bedrock server. It is not yet per-customer hostname/port routing.
- No public connectivity is confirmed until a real host, provider firewall, public IP/NAT, and external client tests are completed.
- Do not advertise player counts or sell customer server capacity based only on these configuration files.
- Do not expose a host machine or change firewall rules unless the owner/guardian authorizes the deployment.
