# TitanCraftHost per-server public game ports

TitanCraftHost allocates one unique public port number to every newly created server. Java servers use TCP; Bedrock servers use UDP. The numeric port is unique across both editions, so two customer servers never receive the same port.

## Allocation and container networking

- Default allocation range: `25566–25765` (`PUBLIC_PORT_RANGE_START` and `PUBLIC_PORT_RANGE_END`).
- The API reserves a port before creating a container, persists it with the server record, and skips ports already used by existing or concurrently pending creations.
- Docker publishes the server's native game port directly on the allocated host port. Java uses TCP and Bedrock uses UDP.
- `PUBLIC_PORT_BIND_IP` defaults to `0.0.0.0`. Set it to a specific host interface address when the host has multiple interfaces. Do not bind publicly until the host owner has approved the exposure.
- `PUBLIC_GAME_HOST` is an optional public IP/DNS name returned to the customer UI. It does not configure DNS or open a firewall.
- If the configured range is exhausted, server creation fails closed; it does not reuse an occupied port.

## Host configuration

On the authorized Linux host, configure the following in the private `.env` file (never commit the real `.env`):

```env
PUBLIC_PORT_RANGE_START=25566
PUBLIC_PORT_RANGE_END=25765
PUBLIC_PORT_BIND_IP=0.0.0.0
PUBLIC_GAME_HOST=play.example.com
```

Replace the example hostname with the actual public IP or DNS name. Configure the provider firewall and host firewall to allow the selected range: Java requires inbound TCP; Bedrock requires inbound UDP. If you want edition-specific firewall rules, the host firewall can allow TCP and UDP on the same range; only the server's matching protocol is listening on each allocated port. Do not expose API port 3000, gateway health port 3001, Docker sockets, or storage-agent sockets.

## Player connection details

The authenticated server API response includes `connectAddress` with the configured public host (or `null` until configured), unique port, and protocol. Example format: `play.example.com:25566` for Java or `play.example.com` with port `25567` for Bedrock. The dashboard should show the protocol-specific port and must not display an internal Docker address.

## Legacy default gateway

The existing optional auto-wake gateway remains a legacy single-default-server path on TCP `25565` and/or UDP `19132`. Per-server allocated ports are direct Docker publications and do not currently use per-server gateway auto-wake. A stopped server therefore needs to be started from the panel before players can join. Do not configure the legacy gateway ports inside the allocated range.

## Verify before launch

1. Confirm the selected range is free on the host and is allowed by the provider firewall.
2. Run `docker compose config -q` and the backend test suite.
3. Create one Java and one Bedrock test server; confirm each receives a different port number and the correct TCP/UDP mapping.
4. Verify from a separate network with real Java and Bedrock clients. A generic TCP checker cannot validate Bedrock UDP.
5. Stop one server and confirm its port is no longer accepting connections; restart it from the panel and reconnect.
6. Test parallel server creation to verify no duplicate allocation.

No public connectivity or production readiness is claimed until these checks pass on the actual host.
