// Prepares one Shopware version for fast builds. Called under a lock by core.prepareVersion
// and by the Dockerfile. Usage: node prepare-worker.js <version> <target-dir>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_DIR, assertVersion, config, run } from './core.js';

const [version, target] = process.argv.slice(2);
assertVersion(version);
if (!target) throw new Error('usage: prepare-worker.js <version> <target-dir>');

const log = (s) => process.stdout.write(`[prepare ${version}] ${s}\n`);
const ready = path.join(target, '.swb-ready');

async function main() {
    if (fs.existsSync(ready)) { log('already prepared'); return; }
    fs.rmSync(target, { recursive: true, force: true });

    log('cloning Shopware sources');
    let r = await run('git', ['-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth=1', '-b', `v${version}`, 'https://github.com/shopware/shopware.git', target]);
    if (r.code !== 0) throw new Error(`git clone failed:\n${r.output}`);
    for (const p of ['.git', 'tests', 'adr', 'changelog']) fs.rmSync(path.join(target, p), { recursive: true, force: true });

    const sf = path.join(target, 'src/Storefront/Resources/app/storefront');
    if (fs.existsSync(path.join(sf, 'webpack.config.js'))) {
        fs.renameSync(path.join(sf, 'webpack.config.js'), path.join(sf, 'webpack.config.shopware.js'));
        fs.copyFileSync(path.join(APP_DIR, 'shopware/storefront-webpack.config.js'), path.join(sf, 'webpack.config.js'));
    }

    // Let shopware-cli install the npm packages exactly the way it expects them,
    // by building the example plugin once against this checkout.
    log('installing npm packages (shopware-cli build of the example plugin)');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'swb-prepare-'));
    fs.cpSync(path.join(APP_DIR, 'example/SwbExample'), path.join(tmp, 'SwbExample'), { recursive: true });
    r = await run(config.cli, ['extension', 'build', path.join(tmp, 'SwbExample'), '--no-update-hint'], {
        env: {
            SHOPWARE_PROJECT_ROOT: target,
            SHOPWARE_ADMIN_BUILD_ONLY_EXTENSIONS: '1',
            SWB_WEBPACK_CACHE: '0',
            NPM_CONFIG_UPDATE_NOTIFIER: 'false',
        },
        onLine: (l) => process.stdout.write(`  ${l}\n`),
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    if (r.code !== 0) throw new Error('example build failed, see output above');

    fs.rmSync(path.join(target, 'var/cache'), { recursive: true, force: true });
    fs.writeFileSync(ready, JSON.stringify({ version, prepared: new Date().toISOString() }) + '\n');
    log('ready');
}

main().catch((e) => {
    process.stderr.write(`[prepare ${version}] FAILED: ${e.message}\n`);
    fs.rmSync(target, { recursive: true, force: true });
    process.exit(1);
});
