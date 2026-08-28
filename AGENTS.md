# Repository instructions

- Follow [RELEASING.md](RELEASING.md) for npm releases.
- Never push a `v*` tag while `main` CI is failing or still running.
- Keep `package.json`, `omt.manifest.json`, and `package-lock.json` synchronized.
- Run `npm ci --registry=https://registry.npmjs.org` and `npm run check` before tagging.
