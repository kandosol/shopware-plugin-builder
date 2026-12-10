# Shopware plugin builder

A Docker image that builds the Administration and Storefront JavaScript of a Shopware 6 plugin in seconds, without a running shop. It wraps the official [shopware-cli](https://github.com/shopware/shopware-cli) and adds three things:

- **A prepared Shopware checkout inside the image.** Plain `shopware-cli extension build` clones Shopware and installs its npm packages on every run. This image has them ready for Shopware 6.7.0.0, and prepares other versions once in a cache volume.
- **Caching.** Only the plugin's own Administration code is built, the Storefront core bundle is skipped, and webpack keeps a filesystem cache in the volume. A repeat build only compiles what changed.
- **An MCP server**, so an AI agent can build, pack and validate plugins.

The built files are the same as from plain shopware-cli: `test/e2e.sh` compares them byte for byte (checked for Shopware 6.7, 6.6 and esbuild mode), and a field test with real plugins matched wherever plain shopware-cli itself gives reproducible output (see below). If no matching release is found, the plugin is an app, or preparing a version fails, it falls back to plain shopware-cli.

Measured on a laptop (Ryzen 7 PRO 5850U, 16 GB RAM) on 2026-12-10 with `test/e2e.sh`, single runs (example plugin with one Administration and one Storefront script):

| Run | Time |
|---|---|
| plain `shopware-cli extension build` (official image) | 107.6 s |
| builder, first build with a new cache volume | 17.7 s |
| builder, second build | 4.0 s |
| builder, after changing the Administration and Storefront JS | 4.3 s |
| builder, without a cache volume | 16.1 s |
| esbuild mode (`enable_es_build_for_admin/storefront`): plain shopware-cli / builder | 25.5 s / 1.9 s |
| builder, first build against a version not in the image (6.7.1.0, prepared into the volume) | 69.6 s |
| the same version, second build | 6.3 s |
| Shopware 6.6 (`~6.6.0`): plain shopware-cli / builder first build / second build | 95.3 s / 48.7 s / 4.8 s |
| `validate` (shopware-cli extension validate, unchanged) | 4.5 s |
| `package` (build + ZIP; shopware-cli packs from a temp copy, so the webpack cache does not apply) | 24.0 s |

Plain shopware-cli times vary a lot with the network (it clones Shopware on every run): 65 s to 400 s for the same kind of plugin in the field test.

Field test with real plugins (Kando's own, Shopware 6.7.0.0, same laptop, 2026-12-10). "First build" is the first build of that plugin with a cache volume that other plugins had already used:

| Plugin | JS | plain shopware-cli | builder first | second | after a JS change | same output |
|---|---|---|---|---|---|---|
| KandoDocumentFilename | Admin | 74.5 s | 3.0 s | 2.9 s | 3.0 s | yes |
| KandoEtsyConnector | Admin | 68.2 s | 3.2 s | 3.0 s | 3.1 s | yes |
| KandoPaymentChangeByState | Admin | 65.5 s | 2.9 s | 2.9 s | 2.8 s | yes |
| KandoQuantitySteps | Admin + Storefront | 99.3 s | 15.3 s | 3.8 s | 4.0 s | yes |
| KandoSerialNumbers | Admin | 68.6 s | 3.3 s | 3.1 s | 2.9 s | yes |
| KandoShippingByCategory | Admin | 65.7 s | 3.2 s | 3.0 s | 2.9 s | yes |
| KandoUsDuties | Admin | 400.4 s | 3.2 s | 2.8 s | 2.6 s | yes |
| KandoVariantImageInheritance | Admin | 66.8 s | 2.9 s | 3.0 s | 2.9 s | yes |

Two things the field test found that are not the builder's doing, since plain shopware-cli behaves the same:

- A Storefront `main.js` that imports SCSS (`import './scss/base.scss'`) fails to build. Storefront styles are compiled by `bin/console theme:compile` in the shop; remove the import from the JS.
- Plugins with lazily loaded Storefront chunks (dynamic `import()`) are not reproducible even with plain shopware-cli: two plain runs give different chunk hashes. The builder's output then differs only in minified variable names and chunk hashes.

Image: 981 MB download, 3.9 GB unpacked.

## Install

```bash
docker pull ghcr.io/kandosol/shopware-plugin-builder
```

Or build the image yourself (a few minutes, prepares Shopware 6.7.0.0). The tag makes all commands below work unchanged:

```bash
git clone https://github.com/kandosol/shopware-plugin-builder.git
cd shopware-plugin-builder
docker build -t ghcr.io/kandosol/shopware-plugin-builder .
```

## Usage

Open a terminal in the folder that contains your plugin folder:

```bash
docker run --rm -v "${PWD}:/ext" -v swb-cache:/cache ghcr.io/kandosol/shopware-plugin-builder build MyPlugin
```

`${PWD}` works in bash, zsh and PowerShell. The volume `swb-cache` keeps the webpack cache and extra Shopware versions between runs; without it every run starts cold. The container runs as root and hands the files it creates back to the owner of your plugin folder, so no `-u` is needed.

Output, like plain shopware-cli:

| Part | Folder |
|---|---|
| Administration | `src/Resources/public/administration/` |
| Storefront | `src/Resources/app/storefront/dist/storefront/js/<plugin-name>/` |

More commands:

```bash
docker run --rm -v "${PWD}:/ext" -v swb-cache:/cache ghcr.io/kandosol/shopware-plugin-builder package MyPlugin    # build + ZIP in dist/
docker run --rm -v "${PWD}:/ext" -v swb-cache:/cache ghcr.io/kandosol/shopware-plugin-builder validate MyPlugin   # shopware-cli extension validate
docker run --rm -v swb-cache:/cache ghcr.io/kandosol/shopware-plugin-builder versions                             # prepared Shopware versions
docker run --rm -v swb-cache:/cache ghcr.io/kandosol/shopware-plugin-builder prepare 6.7.5.0                      # prepare a version ahead of time
docker run --rm -v "${PWD}:/ext" ghcr.io/kandosol/shopware-plugin-builder shopware-cli <args>                     # plain shopware-cli
```

### Which Shopware version

The same rule as shopware-cli: the lowest stable release that matches `build.shopwareVersionConstraint` in `.config/shopware-extension.yml` (or `.shopware-extension.yml`), otherwise `shopware/core` in `composer.json`. `~6.7.0` builds against 6.7.0.0, which is in the image. Another version is cloned and prepared once into the cache volume (a few minutes, needs internet) and is fast from then on. `--version 6.7.5.0` overrides the choice.

### MCP server

The image speaks MCP over stdio. Add it to Claude Code, run from the folder above your plugins:

```bash
claude mcp add shopware-builder -- docker run -i --rm -v "${PWD}:/ext" -v swb-cache:/cache ghcr.io/kandosol/shopware-plugin-builder mcp
```

Tools:

| Tool | Does |
|---|---|
| `build_plugin` | builds a plugin's JS (`path`, optional `shopware_version`) |
| `package_plugin` | builds and packs a ZIP (`path`, optional `output_dir`) |
| `validate_plugin` | runs `shopware-cli extension validate` |
| `list_shopware_versions` | prepared versions and newest releases |
| `prepare_shopware_version` | prepares a version in the cache (takes minutes) |

Paths are relative to the mounted folder and cannot leave it. Jobs run one at a time. There is no network port.

## How it works

`lib/prepare-worker.js` clones the Shopware release tag, replaces the Storefront `webpack.config.js` with `shopware/storefront-webpack.config.js` (which loads Shopware's own config, drops the `shopware-6-storefront` core bundle and adds a filesystem cache), then lets shopware-cli install the npm packages by building `example/SwbExample` once. Builds then run shopware-cli with:

- `SHOPWARE_PROJECT_ROOT` pointing at that checkout, so nothing is cloned or installed,
- `SHOPWARE_ADMIN_BUILD_ONLY_EXTENSIONS=1`, so the Administration core is not rebuilt (plain shopware-cli rebuilds it when it works on a fresh clone),
- `SWB_WEBPACK_CACHE_DIR` in the cache volume.

The checkouts sit at `/opt/shopware-<version>` (image) and `/cache/shopware-<version>` (volume), two levels below `/` like the `/tmp/extensionNNN` clone of plain shopware-cli, and commands run in a working directory three levels deep like the official image's `/var/www/html`: webpack module ids and esbuild file name hashes depend on these relative paths. The volume also keeps shopware-cli's dart-sass download.

Builds of the same Shopware version are serialized with `flock`, because they share `var/plugins.json` in the checkout.

Set `SWB_SKIP_STOREFRONT_CORE=0` or `SWB_WEBPACK_CACHE=0` to switch either change off.

## Develop

```bash
docker build -t shopware-plugin-builder:dev .            # ~5 min, prepares 6.7.0.0
docker build --build-arg SHOPWARE_VERSIONS="6.7.0.0 6.6.10.4" -t shopware-plugin-builder:dev .
bash test/e2e.sh                                          # unit tests, byte-for-byte check, timings, MCP smoke test
SKIP_STOCK=1 bash test/e2e.sh                             # skip the slow reference build
```

Unit tests alone: `docker run --rm -v "$PWD/test:/opt/swb/test" --entrypoint node shopware-plugin-builder:dev --test '/opt/swb/test/unit/*.test.js'`

`example/SwbExample` is a minimal plugin to try the builder on. Its Storefront part includes a CommonJS module on purpose, so the byte-for-byte check also covers webpack module ids.

The image contains Shopware's source code (MIT) and the npm packages of its Administration and Storefront, each under its own license.

MIT licensed (see LICENSE), free to use. Made by [Kando](https://kandosolutions.de/Werkzeuge/Shopware-Plugin-Builder/), David Kan. Not affiliated with shopware AG; Shopware is a trademark of shopware AG.
