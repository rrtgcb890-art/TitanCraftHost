# TitanCraft — Minecraft Hosting Panel

A responsive Minecraft hosting control panel for Java and Bedrock servers, with a multi-user beta backend.

## What's included

- Dashboard and server management UI.
- Java and Bedrock server options.
- Docker-based backend server provisioning.
- Optional player-join auto-wake gateway for one configured Java server and one configured Bedrock server.
- Account sessions, per-user server ownership, and per-user resource limits in the private-beta backend.

## Important: hosting is not automatic

GitHub Pages serves only the static frontend; it cannot run Minecraft server processes. Real hosting requires a dedicated Linux machine with Docker, sufficient resources, public game networking, and a secured backend.

The multi-user backend is still a private beta, not a production public hosting service. Account registration is disabled by default. See [backend/README.md](backend/README.md) for setup, the auto-wake flow, network requirements, and security limitations. Never expose the backend service token or Docker credentials in browser code.

## Run the frontend locally

Open \`index.html\` in a browser, or run:

\`\`\`bash
python3 -m http.server 8000
\`\`\`

Then visit \`http://localhost:8000\`.


## Frontend API configuration

The public frontend intentionally ships without a default API endpoint. After the backend is deployed behind a trusted HTTPS reverse proxy, set `window.TITANCRAFT_API_BASE` in `config.js` to that approved API origin. Until then, sign-in and registration remain unavailable rather than sending account credentials to a temporary Codespaces or development URL. Never place `API_TOKEN` or other secrets in `config.js`.
