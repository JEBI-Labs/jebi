# Deployment

This runbook has moved. It described an earlier setup (other hosts, retired contracts) and is no
longer maintained.

- **Running it**: hosts, every environment variable, secrets, key rotation, health checks, security
  headers, limits and incident steps: [operations.md](./operations.md).
- **Web app configuration and commands**: [web.md](./web.md); **extension builds**:
  [extension.md](./extension.md#environment).
- The full step-by-step production runbook (Korean) is part of the developer handover package
  (`docs/handover/04-deployment.md` in the private repository; not included in the public export).
- **Contract addresses** and audit status: [contracts.md](./contracts.md).

Canonical hosts: the site and card links are `https://jebi.app`; `https://api.jebi.app` is an alias of
the same service for API use; `www.jebi.app` redirects to `https://jebi.app`.

## Render start command

The web service `jebi-app` starts with:

```sh
cd apps/web && NODE_OPTIONS=--max-old-space-size=320 ./node_modules/.bin/next start
```

It runs Next directly with a 320 MB heap cap. The earlier `pnpm --filter web start` kept the pnpm
wrapper in memory next to an uncapped Node heap and went over the instance's 512 MB limit. Keep
`NODE_OPTIONS` in the start command (`render.yaml` `startCommand`, and the same text in the Render
dashboard): set as an environment variable it also applies to the build, which then fails.
