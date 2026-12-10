// Core of the Shopware plugin builder: pick the Shopware version, find or prepare a
// cached Shopware checkout for it, and run shopware-cli against that checkout.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP_DIR = path.resolve(HERE, '..');

export const config = {
    bakedDir: process.env.SWB_BAKED_DIR || '/opt',
    cacheDir: process.env.SWB_CACHE_DIR || '/cache',
    workspace: process.env.SWB_WORKSPACE || '/ext',
    cli: process.env.SWB_SHOPWARE_CLI || 'shopware-cli',
    php: process.env.SWB_PHP || 'php',
    versionsUrl: 'https://repo.packagist.org/p2/shopware/core.json',
};

export const VERSION_RE = /^\d+\.\d+\.\d+\.\d+$/;

export class BuildError extends Error {}

export function assertVersion(v) {
    if (typeof v !== 'string' || !VERSION_RE.test(v)) {
        throw new BuildError(`Not a Shopware version: ${JSON.stringify(v)} (expected e.g. 6.7.0.0)`);
    }
    return v;
}

// ---------------------------------------------------------------- plugin

/** Reads the Shopware version constraint the way shopware-cli does: build.shopwareVersionConstraint
 *  in the extension config (first file found) wins, then shopware/core in composer.json. */
export function readConstraint(pluginDir) {
    for (const name of ['.config/shopware-extension.yml', '.shopware-extension.yml', '.shopware-extension.yaml']) {
        const file = path.join(pluginDir, name);
        if (fs.existsSync(file)) {
            const m = fs.readFileSync(file, 'utf8').match(/^\s+shopwareVersionConstraint:\s*['"]?([^'"\n#]+?)['"]?\s*(?:#.*)?$/m);
            if (m) return m[1].trim();
            break;
        }
    }
    const composerFile = path.join(pluginDir, 'composer.json');
    if (!fs.existsSync(composerFile)) {
        throw new BuildError(`No composer.json in ${pluginDir}. Is this the plugin folder?`);
    }
    let composer;
    try {
        composer = JSON.parse(fs.readFileSync(composerFile, 'utf8'));
    } catch (e) {
        throw new BuildError(`composer.json in ${pluginDir} is not valid JSON: ${e.message}`);
    }
    const c = composer?.require?.['shopware/core'];
    if (!c) throw new BuildError(`composer.json in ${pluginDir} has no "shopware/core" in "require".`);
    return c;
}

/** Resolves a plugin path. With confine=true (MCP) it must stay inside the workspace. */
export function resolvePluginPath(p, { confine = false } = {}) {
    if (typeof p !== 'string' || p === '') throw new BuildError('Plugin path is missing.');
    const abs = path.resolve(config.workspace, p);
    if (confine) {
        const ws = fs.realpathSync(config.workspace);
        const real = fs.existsSync(abs) ? fs.realpathSync(abs) : abs;
        if (real !== ws && !real.startsWith(ws + path.sep)) {
            throw new BuildError(`Path ${p} is outside the mounted folder ${config.workspace}.`);
        }
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
        throw new BuildError(`Plugin folder not found: ${abs}. Mount the folder above the plugin to ${config.workspace}.`);
    }
    return abs;
}

// ---------------------------------------------------------------- versions

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function cacheWritable() {
    try {
        fs.mkdirSync(config.cacheDir, { recursive: true });
        fs.accessSync(config.cacheDir, fs.constants.W_OK);
        return true;
    } catch { return false; }
}

/** Known Shopware versions: the list baked into the image, refreshed from Packagist if asked. */
export async function knownVersions({ refresh = false } = {}) {
    const cached = path.join(config.cacheDir, 'shopware-versions.json');
    const baked = path.join(APP_DIR, 'shopware-versions.json');
    if (refresh) {
        const res = await fetch(config.versionsUrl, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new BuildError(`Packagist answered ${res.status}`);
        const data = await res.json();
        const list = (data.packages?.['shopware/core'] || []).map((p) => p.version_normalized).filter(Boolean);
        if (list.length && cacheWritable()) fs.writeFileSync(cached, JSON.stringify(list));
        return list;
    }
    return readJson(cached) || readJson(baked) || [];
}

export function minMatchingVersion(constraint, versions) {
    try {
        return execFileSync(config.php, [path.join(APP_DIR, 'php/resolve.php'), constraint], {
            input: JSON.stringify(versions), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
        }).trim();
    } catch (e) {
        if (e.status === 1) return null;
        throw new BuildError(`Cannot read the constraint "${constraint}": ${String(e.stderr || e.message).trim()}`);
    }
}

/** Resolves the version to build against, refreshing the version list once if nothing matches. */
export async function resolveVersion(constraint) {
    let v = minMatchingVersion(constraint, await knownVersions());
    if (!v) {
        try { v = minMatchingVersion(constraint, await knownVersions({ refresh: true })); } catch { /* offline */ }
    }
    if (!v) throw new BuildError(`No released Shopware version matches "${constraint}".`);
    return v;
}

// Shopware checkouts live at <base>/shopware-<version>, two levels below /, like the
// /tmp/extensionNNN clone of plain shopware-cli. Webpack derives module ids from paths
// relative to the checkout, so the same depth gives byte-identical bundles.
const ROOT_PREFIX = 'shopware-';
const rootBases = () => [[config.bakedDir, 'image'], [config.cacheDir, 'cache']];
export const rootPath = (base, version) => path.join(base, ROOT_PREFIX + version);

export function rootFor(version) {
    assertVersion(version);
    for (const [base] of rootBases()) {
        const dir = rootPath(base, version);
        if (fs.existsSync(path.join(dir, '.swb-ready'))) return dir;
    }
    return null;
}

export function preparedVersions() {
    const out = [];
    for (const [base, where] of rootBases()) {
        if (!fs.existsSync(base)) continue;
        for (const name of fs.readdirSync(base)) {
            const v = name.startsWith(ROOT_PREFIX) ? name.slice(ROOT_PREFIX.length) : '';
            if (VERSION_RE.test(v) && fs.existsSync(path.join(base, name, '.swb-ready'))) out.push({ version: v, where, path: path.join(base, name) });
        }
    }
    return out;
}

// ---------------------------------------------------------------- running

/** Runs a command, collecting output. onLine gets every output line (for live logs).
 *  Without cwd it runs in a throwaway folder: the admin build writes a stray
 *  src/Storefront/Resources/public/administration/.vite into its working directory,
 *  which must not end up in the user's mounted folder. */
export async function run(cmd, args, { env = {}, cwd, onLine } = {}) {
    if (cwd) return runIn(cmd, args, { env, cwd, onLine });
    // Three levels deep like /var/www/html, the working directory of the official image:
    // esbuild puts paths relative to it into its file name hashes.
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'swb-cwd-'));
    const cwdDir = path.join(scratch, 'html');
    fs.mkdirSync(cwdDir);
    try {
        return await runIn(cmd, args, { env, cwd: cwdDir, onLine });
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}

function runIn(cmd, args, { env, cwd, onLine }) {
    return new Promise((resolve) => {
        const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '';
        const feed = (chunk) => {
            const s = chunk.toString();
            output += s;
            if (onLine) s.split('\n').forEach((l) => l && onLine(l));
        };
        child.stdout.on('data', feed);
        child.stderr.on('data', feed);
        child.on('error', (e) => resolve({ code: 127, output: output + e.message }));
        child.on('close', (code) => resolve({ code, output }));
    });
}

/** Hands everything root created under a folder back to the folder's owner.
 *  The container runs as root, so without this new files and folders would be root-owned. */
export function giveBack(dir) {
    let st;
    try { st = fs.statSync(dir); } catch { return; }
    if (st.uid === 0 || process.getuid?.() !== 0) return;
    try {
        execFileSync('find', [dir, '-user', '0', '-exec', 'chown', '-h', `${st.uid}:${st.gid}`, '{}', '+'], { stdio: 'ignore' });
    } catch { /* e.g. Docker Desktop mounts, where ownership is not real anyway */ }
}

function lockFile(name) {
    const dir = cacheWritable() ? path.join(config.cacheDir, 'locks') : os.tmpdir();
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${name}.lock`);
}

/** Runs a command under an exclusive lock (flock), so two builds never share var/plugins.json. */
function locked(name, cmd, args, opts) {
    return run('flock', [lockFile(name), cmd, ...args], opts);
}

function buildEnv(version, root) {
    const env = {
        SHOPWARE_PROJECT_ROOT: root,
        SHOPWARE_ADMIN_BUILD_ONLY_EXTENSIONS: '1',
        NPM_CONFIG_UPDATE_NOTIFIER: 'false',
    };
    if (cacheWritable()) {
        env.SWB_WEBPACK_CACHE_DIR = path.join(config.cacheDir, 'webpack', version);
        // shopware-cli downloads dart-sass into the user cache dir: keep it in the volume.
        env.XDG_CACHE_HOME = path.join(config.cacheDir, 'xdg');
    }
    return env;
}

/**
 * Builds the Administration and Storefront JS of one plugin.
 * Returns { ok, version, root, cached, seconds, output }.
 */
/** Finds the prepared root for a plugin, or explains why the plain CLI has to do it. */
async function pickRoot(dir, version) {
    if (!version && fs.existsSync(path.join(dir, 'manifest.xml'))) {
        return { fallback: 'This is an app (manifest.xml), building with plain shopware-cli.' };
    }
    let v;
    try {
        v = version ? assertVersion(version) : await resolveVersion(readConstraint(dir));
    } catch (e) {
        if (e instanceof BuildError) return { fallback: `${e.message} Building with plain shopware-cli.` };
        throw e;
    }
    return { version: v, root: rootFor(v) };
}

/**
 * Builds the Administration and Storefront JS of one plugin.
 * prepare: 'auto' prepares a missing Shopware version first (minutes), 'never' refuses
 * (MCP: avoids client timeouts), 'plain' falls back to plain shopware-cli.
 * Returns { ok, version, root, cached, prepared, notPrepared, seconds, output }.
 */
export async function build(pluginPath, { version, prepare = 'auto', onLine, confine = false } = {}) {
    const dir = resolvePluginPath(pluginPath, { confine });
    const started = Date.now();
    const pick = await pickRoot(dir, version);
    let { root } = pick;
    const v = pick.version || null;
    let prepared = false;
    let output = '';
    const note = (l) => { output += l + '\n'; onLine?.(l); };

    if (pick.fallback) note(pick.fallback);
    if (v && !root) {
        if (prepare === 'never') {
            return { ok: false, notPrepared: true, version: v, root: null, cached: false, prepared: false, seconds: secs(started),
                output: `Shopware ${v} is not prepared yet. Call prepare_shopware_version with ${v} first (takes a few minutes), then build again.` };
        }
        if (prepare === 'auto') {
            note(`Shopware ${v} is not prepared yet. Preparing it once (takes a few minutes)...`);
            const p = await prepareVersion(v, { onLine });
            output += p.output;
            if (p.ok) { root = p.root; prepared = true; } else note(`Preparing ${v} failed, building with plain shopware-cli instead.`);
        }
    }

    const args = ['extension', 'build', dir, '--no-update-hint'];
    const res = root
        ? await locked(`build-${v}`, config.cli, args, { env: buildEnv(v, root), onLine })
        // Plain shopware-cli: clones Shopware into a temp folder, slow but always works.
        : await run(config.cli, args, { onLine });
    giveBack(dir);
    output += res.output;
    return { ok: res.code === 0, version: v, root, cached: !!root && !prepared, prepared, seconds: secs(started), output };
}

/** Builds and packs the plugin as a ZIP (shopware-cli extension package --disable-git). */
export async function pack(pluginPath, { outputDir, version, onLine, confine = false } = {}) {
    const dir = resolvePluginPath(pluginPath, { confine });
    const out = path.resolve(config.workspace, outputDir || 'dist');
    if (confine) resolveInside(out);
    const started = Date.now();
    const { version: v, root, fallback } = await pickRoot(dir, version);
    if (fallback) onLine?.(fallback);
    const args = ['extension', 'package', dir, '--disable-git', '--output-directory', out, '--no-update-hint'];
    const res = root
        ? await locked(`build-${v}`, config.cli, args, { env: buildEnv(v, root), onLine })
        : await run(config.cli, args, { onLine });
    giveBack(path.dirname(out));
    giveBack(dir);
    const zips = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => f.endsWith('.zip')).map((f) => path.join(out, f)) : [];
    return { ok: res.code === 0, version: v || null, cached: !!root, seconds: secs(started), zips, output: res.output };
}

function resolveInside(abs) {
    const ws = fs.realpathSync(config.workspace);
    if (abs !== ws && !abs.startsWith(ws + path.sep)) throw new BuildError(`Path ${abs} is outside ${config.workspace}.`);
}

/** Runs shopware-cli extension validate. */
export async function validate(pluginPath, { onLine, confine = false } = {}) {
    const dir = resolvePluginPath(pluginPath, { confine });
    const started = Date.now();
    const res = await run(config.cli, ['extension', 'validate', dir, '--no-update-hint'], { onLine });
    giveBack(dir);
    return { ok: res.code === 0, seconds: secs(started), output: res.output };
}

// ---------------------------------------------------------------- prepare

/**
 * Prepares a Shopware checkout for fast builds: clone the release tag, swap in the
 * storefront webpack wrapper, then let shopware-cli install the npm packages by building
 * the bundled example plugin once. Ends with a .swb-ready marker.
 */
export async function prepareVersion(version, { dest, onLine } = {}) {
    assertVersion(version);
    const base = dest || config.cacheDir;
    const target = rootPath(base, version);
    if (fs.existsSync(path.join(target, '.swb-ready'))) return { ok: true, root: target, output: 'already prepared\n' };
    fs.mkdirSync(base, { recursive: true });
    const res = await run('flock', [lockFile(`prepare-${version}`), process.execPath, path.join(APP_DIR, 'lib/prepare-worker.js'), version, target], { onLine });
    const ok = res.code === 0 && fs.existsSync(path.join(target, '.swb-ready'));
    return { ok, root: ok ? target : null, output: res.output };
}

function secs(start) {
    return Math.round((Date.now() - start) / 100) / 10;
}
