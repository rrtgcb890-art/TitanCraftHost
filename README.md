# TitanCraft — Minecraft Hosting Panel

A responsive Minecraft hosting control-panel frontend for Java and Bedrock server profiles.

## What's included

- Dashboard and server profile UI.
- Java and Bedrock server profile options.
- Backend starter under \`backend/\` for Docker-based server provisioning.
- Optional player-join auto-wake gateway for one default Java server and one default Bedrock server.

## Important: hosting is not automatic

GitHub Pages serves only the static frontend; it cannot run Minecraft server processes. Real hosting requires a dedicated Linux machine with Docker, sufficient resources, public game networking, and a secured backend.

The backend is an early single-owner beta, not a public multi-user hosting platform. See [backend/README.md](backend/README.md) for setup, the auto-wake flow, network requirements, and security limitations. Never expose backend API tokens or Docker credentials in browser code.

## Run the frontend locally

Open \`index.html\` in a browser, or run:

\`\`\`bash
python3 -m http.server 8000
\`\`\`

Then visit \`http://localhost:8000\`.