#!/usr/bin/env node
// swb: command line of the Shopware plugin builder image.
import {
    BuildError, build, config, knownVersions, pack, prepareVersion, preparedVersions, validate,
} from '../lib/core.js';
import { spawnSync } from 'node:child_process';

const HELP = `Shopware plugin builder

Usage (inside the image, plugin folders relative to ${config.workspace}):
  build <plugin> [--version 6.7.0.0]     build Administration and Storefront JS
  package <plugin> [--output dist]       build and pack as ZIP
  validate <plugin>                      run shopware-cli extension validate
  versions [--refresh]                   prepared Shopware versions
  prepare <version>                      prepare a Shopware version in the cache volume
  mcp                                    start the MCP server (stdio)
  shopware-cli <args...>                 run shopware-cli directly

Example:
  docker run --rm -v "\${PWD}:/ext" -v swb-cache:/cache <image> build MyPlugin
`;

function opt(args, name) {
    const i = args.indexOf(name);
    if (i === -1) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
}

const print = (l) => process.stdout.write(l + '\n');

async function main(argv) {
    const [cmd, ...args] = argv;
    switch (cmd) {
        case undefined:
        case 'help':
        case '--help':
        case '-h':
            process.stdout.write(HELP);
            return 0;
        case 'build': {
            const version = opt(args, '--version');
            if (!args.length) throw new BuildError('build needs a plugin folder');
            let ok = true;
            for (const p of args) {
                const r = await build(p, { version, onLine: print });
                print(`${r.ok ? 'OK' : 'FAILED'}: ${p} against ${r.version ? `Shopware ${r.version}` : 'plain shopware-cli'} in ${r.seconds} s${r.cached ? ' (cached)' : r.prepared ? ' (prepared now)' : ' (no cache)'}`);
                ok &&= r.ok;
            }
            return ok ? 0 : 1;
        }
        case 'package': {
            const outputDir = opt(args, '--output');
            const version = opt(args, '--version');
            if (args.length !== 1) throw new BuildError('package needs one plugin folder');
            const r = await pack(args[0], { outputDir, version, onLine: print });
            print(`${r.ok ? 'OK' : 'FAILED'}: ${r.zips.join(', ') || 'no ZIP'} in ${r.seconds} s`);
            return r.ok ? 0 : 1;
        }
        case 'validate': {
            if (args.length !== 1) throw new BuildError('validate needs one plugin folder');
            const r = await validate(args[0], { onLine: print });
            return r.ok ? 0 : 1;
        }
        case 'versions': {
            const refresh = args.includes('--refresh');
            const prepared = preparedVersions();
            print('Prepared (fast builds):');
            prepared.forEach((p) => print(`  ${p.version}  (${p.where})`));
            if (!prepared.length) print('  none');
            const known = await knownVersions({ refresh });
            const stable = known.filter((v) => /^\d+\.\d+\.\d+\.\d+$/.test(v));
            print(`Known Shopware releases: ${stable.length}, newest ${stable[0] || '?'}`);
            return 0;
        }
        case 'prepare': {
            const dest = opt(args, '--dest');
            if (args.length !== 1) throw new BuildError('prepare needs a version, e.g. 6.7.0.0');
            const r = await prepareVersion(args[0], { dest, onLine: print });
            return r.ok ? 0 : 1;
        }
        case 'mcp': {
            const { startMcp } = await import('../lib/mcp.js');
            await startMcp();
            return null;
        }
        case 'shopware-cli':
            return spawnSync(config.cli, args, { stdio: 'inherit' }).status ?? 1;
        default:
            throw new BuildError(`Unknown command "${cmd}". Run with --help.`);
    }
}

main(process.argv.slice(2)).then((code) => {
    if (code !== null) process.exit(code);
}).catch((e) => {
    process.stderr.write(`${e instanceof BuildError ? '' : 'Error: '}${e.message}\n`);
    process.exit(e instanceof BuildError ? 2 : 1);
});
