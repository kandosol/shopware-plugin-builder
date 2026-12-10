# shopware-plugin-builder

Kando product (own software, not client work). Docker image that builds Shopware plugin JS fast; see README.md for usage, design and measured times.

- Build: `docker build -t shopware-plugin-builder:dev .` (~5 min). Test: `bash test/e2e.sh` (needs Docker, ~10 min; `TEST_OTHER_CONSTRAINT='~6.6.0'` adds the 6.6 check). Unit tests run inside the image (command in README).
- Only put timings on the website or README that `test/e2e.sh` measured (David's rule).
- Bind mounts from the Claude scratchpad (/tmp/claude-1000/...) appear empty in containers: work under $HOME.
- The CLI must not run with the mounted plugin folder as cwd (Shopware's admin build drops a stray `src/Storefront/.../.vite` there); `run()` in lib/core.js uses a scratch dir.
- Status 2026-12-10: repo private, image not published. Waiting for David: name/registry, public repo, licence, free or offer. Publishing to ghcr needs `write:packages` on the kandosol token.
- More on shopware-cli internals: tech-notes skill, topic shopware-cli.
