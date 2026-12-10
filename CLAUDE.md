# shopware-plugin-builder

Kando product (own software, not client work). Docker image that builds Shopware plugin JS fast; see README.md for usage, design and measured times.

- Build: `docker build -t shopware-plugin-builder:dev .` (~5 min). Test: `bash test/e2e.sh` (needs Docker, ~10 min; `TEST_OTHER_CONSTRAINT='~6.6.0'` adds the 6.6 check). Unit tests run inside the image (command in README).
- Only put measured timings on the website or README (`test/e2e.sh` or the field test with real plugins; David's rule).
- Byte-identical output depends on path depth: Shopware checkouts at `<base>/shopware-<v>` (2 levels below /, like plain CLI's `/tmp/extensionNNN`), CLI cwd 3 levels deep (like `/var/www/html`). Don't move them.
- Field test with real plugins runs outside the repo (`~/.cache/swb-praxis/fieldtest.sh`). Client plugins are private: never name them or their results in this public repo; Kando plugins may be named.
- Bind mounts from the Claude scratchpad (/tmp/claude-1000/...) appear empty in containers: work under $HOME.
- The CLI must not run with the mounted plugin folder as cwd (Shopware's admin build drops a stray `src/Storefront/.../.vite` there); `run()` in lib/core.js uses a scratch dir.
- Published as `ghcr.io/kandosol/shopware-plugin-builder`, MIT, free (David, 2026-12-10). Pushing to ghcr needs `write:packages` on the kandosol token.
- More on shopware-cli internals: tech-notes skill, topic shopware-cli.
