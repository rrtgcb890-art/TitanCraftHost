# TitanCraft — Minecraft Hosting Panel

A responsive Minecraft hosting control-panel frontend for Java and Bedrock server profiles.

## What's included
- Overview dashboard and server list
- Create Java or Bedrock server profiles
- Version and software selectors
- View and delete saved profiles
- Backend API URL setting
- Mobile-friendly layout

## Run locally
Open `index.html` in a browser, or run a static file server:

```bash
python -m http.server 8000
```

Then visit `http://localhost:8000`.

## Important: real hosting is not included yet
This repository is the website frontend. GitHub Pages cannot run Minecraft server processes. The current create action saves a profile in the browser's local storage; it does **not** create a live server.

To become an Aternos-like hosting service, you still need:
1. A Linux VPS or dedicated machine with enough CPU, RAM, disk and bandwidth.
2. A secure backend API and database with user authentication.
3. A server manager/agent that provisions isolated Java/Bedrock instances and controls start/stop/restart.
4. Queueing, quotas, monitoring, backups, abuse prevention and network/firewall configuration.
5. API integration in this frontend. Never expose machine credentials or admin API keys in browser JavaScript.

Do not connect a public website to an unauthenticated server-management API.

## Deploy the frontend
The repository can be deployed as a static site using GitHub Pages or another static hosting provider. For GitHub Pages, enable Pages in repository settings and select GitHub Actions as the deployment source. A private repository's Pages availability depends on the GitHub plan; making it public is optional and should be a deliberate choice.

## License
Add a license before redistributing or accepting contributions.
