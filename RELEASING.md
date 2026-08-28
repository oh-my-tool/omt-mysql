# Releasing `@oh-my-tool/mysql`

Use the canonical [Oh My Tool release runbook](https://github.com/oh-my-tool/oh-my-tool/blob/main/docs/releasing.md).

Before creating a `v*` tag, run from this repository:

```powershell
npm run version:release -- 0.3.3
npm install --package-lock-only --registry=https://registry.npmjs.org
npm ci --registry=https://registry.npmjs.org
npm run check
```

The versions in `package.json`, `omt.manifest.json`, and the lockfile root
must match. Push the commit, wait for `main` CI to pass, and only then push
the matching annotated tag. Never reuse an npm version after a partial publish.
