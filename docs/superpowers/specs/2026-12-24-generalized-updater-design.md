# Generalized Portainer Updater Design

## Intent

Use one Portainer webhook service for all projects. Existing `gde-su` updates keep working. `su-tu` gets the same image-publish to stack-redeploy flow.

## Current State

- `rplevka/portainer-webhook` runs as Portainer stack `gde-su-updater` (id 56), fixed to `STACK_NAME=gde-su` and endpoint 2.
- `rplevka/gde` builds `ghcr.io/rplevka/gde:latest` and calls `POST /webhook/restart`.
- `su-tu` stack `su-tu-dev` (id 81) builds API/migrate/seed from local source and mounts host `dist` into nginx. It has no GHCR images.

## Chosen Approach

- Keep the existing bearer-token auth and `/health`.
- Add `POST /webhook/restart/<stack_name>` to the updater. `POST /webhook/restart` stays as a compatibility route using `STACK_NAME`.
- Use Portainer's `RepullImageAndRedeploy: true` flag when updating the target stack, preserving stack file and environment variables.
- Replace `su-tu` deploy placeholder with a GitHub Actions workflow that builds and pushes `ghcr.io/rplevka/su-tu-api:latest` and `ghcr.io/rplevka/su-tu-web:latest`, then calls the updater webhook when `vars.WEBHOOK_URL` is configured.
- Switch `su-tu-dev` stack 81 to those images. Keep DB volume, Redis, env vars, ports, and Traefik routes.
- Reuse updater stack 56 and its public webhook host. Add `WEBHOOK_URL` variable and `WEBHOOK_TOKEN` secret in `su-tu`.

## Rejected Alternatives

- Separate updater per project: duplicates containers, secrets, and maintenance.
- Portainer GitOps conversion: risky for stack 81 because it uses local secrets and persistent volumes, and it still needs an image pipeline.

## Non-Goals

- No changes to `gde` workflow or `gde-su` stack configuration.
- No registry webhook listener or new public service.

## Rollout Order

1. Update and test `portainer-webhook`, merge, wait for GHCR image build, redeploy stack 56, verify `/health`.
2. Merge `su-tu` workflow/images PR while `WEBHOOK_URL` is unset. Build and push API and web images.
3. Switch stack 81 to image-based compose with `RepullImageAndRedeploy: true`; verify DB volume and live endpoints.
4. Set `WEBHOOK_URL` and `WEBHOOK_TOKEN`, dispatch deploy workflow, verify updater redeploys stack 81 and live endpoints return 200.
