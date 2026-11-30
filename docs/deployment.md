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
