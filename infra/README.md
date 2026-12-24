# infra

Docker Compose and deployment config (§15).

- `docker-compose.yml` and `docker-compose.dev.yml` live at repo root for `docker compose -f ...` usage.
- `portainer/dev-stack.yml` is a Portainer Docker standalone stack for the dev app. Deploy it from this Git repository with Compose path `infra/portainer/dev-stack.yml`; it builds the API and production nginx web images from the checkout, runs migrations and the PBF confluence seed job, then starts the API and static web server.
- The stack joins the external `traefik` network and routes both `https://su-tu.lan.plevka.cz` and `https://su-tu.lan` to the web dev server. The API is served on the same hosts under `/api/v1`, with HTTP redirected to HTTPS.
- This folder holds auxiliary configs (Caddy, tiles, deploy scripts).

See `docs/design.md §15` and `§18.1`.
