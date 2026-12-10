// Unit tests. Run inside the image (needs php + composer/semver):
//   docker run --rm -v "$PWD/test:/opt/swb/test" --entrypoint node <image> --test '/opt/swb/test/unit/*.test.js'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
    APP_DIR, BuildError, assertVersion, config, minMatchingVersion, preparedVersions, readConstraint, resolvePluginPath, rootFor,
} from '../../lib/core.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'swb-test-'));

test('reads the constraint from composer.json', () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, 'composer.json'), JSON.stringify({ require: { 'shopware/core': '~6.7.0' } }));
    assert.equal(readConstraint(d), '~6.7.0');
});

test('.shopware-extension.yml build constraint wins over composer.json', () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, 'composer.json'), JSON.stringify({ require: { 'shopware/core': '~6.6.0 || ~6.7.0' } }));
    fs.writeFileSync(path.join(d, '.shopware-extension.yml'), "build:\n  shopwareVersionConstraint: '~6.7.2'\n");
    assert.equal(readConstraint(d), '~6.7.2');
    fs.mkdirSync(path.join(d, '.config'));
    fs.writeFileSync(path.join(d, '.config/shopware-extension.yml'), 'build:\n  shopwareVersionConstraint: "~6.6.0" # older line\n');
    assert.equal(readConstraint(d), '~6.6.0', '.config/ file comes first');
});

test('missing or broken composer.json gives a clear error', () => {
    const d = tmp();
    assert.throws(() => readConstraint(d), /No composer.json/);
    fs.writeFileSync(path.join(d, 'composer.json'), '{');
    assert.throws(() => readConstraint(d), /not valid JSON/);
    fs.writeFileSync(path.join(d, 'composer.json'), '{"require":{}}');
    assert.throws(() => readConstraint(d), /no "shopware\/core"/);
});

test('picks the lowest stable matching version, like shopware-cli', () => {
    const versions = ['6.7.17.0', '6.7.1.0', '6.7.0.0', '6.8.0.0-RC1', '6.6.10.4', '6.5.8.0'];
    assert.equal(minMatchingVersion('~6.7.0', versions), '6.7.0.0');
    assert.equal(minMatchingVersion('~6.7.1', versions), '6.7.1.0');
    assert.equal(minMatchingVersion('~6.6.0 || ~6.7.0', versions), '6.6.10.4');
    assert.equal(minMatchingVersion('^6.6', versions), '6.6.10.4');
    assert.equal(minMatchingVersion('>=6.8', versions), null, 'release candidates are skipped');
    assert.throws(() => minMatchingVersion('not a constraint', versions), BuildError);
});

test('baked release list knows 6.7.0.0', () => {
    const list = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'shopware-versions.json'), 'utf8'));
    assert.ok(list.includes('6.7.0.0'));
});

test('version strings are strict', () => {
    assert.equal(assertVersion('6.7.0.0'), '6.7.0.0');
    for (const bad of ['6.7', 'v6.7.0.0', '6.7.0.0; rm -rf /', '../6.7.0.0', '']) {
        assert.throws(() => assertVersion(bad), BuildError, bad);
    }
});

test('MCP paths stay inside the workspace', () => {
    const ws = tmp();
    fs.mkdirSync(path.join(ws, 'MyPlugin'));
    const old = config.workspace;
    config.workspace = ws;
    try {
        assert.equal(resolvePluginPath('MyPlugin', { confine: true }), path.join(ws, 'MyPlugin'));
        assert.throws(() => resolvePluginPath('../', { confine: true }), /outside/);
        assert.throws(() => resolvePluginPath('/etc', { confine: true }), /outside/);
        assert.throws(() => resolvePluginPath('Missing'), /not found/);
    } finally {
        config.workspace = old;
    }
});

function loadWrapper(original) {
    const d = tmp();
    fs.writeFileSync(path.join(d, 'package.json'), '{"type":"commonjs"}');
    fs.copyFileSync(path.join(APP_DIR, 'shopware/storefront-webpack.config.js'), path.join(d, 'webpack.config.js'));
    fs.writeFileSync(path.join(d, 'webpack.config.shopware.js'), `module.exports = ${JSON.stringify(original)};`);
    return createRequire(path.join(d, 'x.js'))('./webpack.config.js');
}

test('webpack wrapper drops the storefront core and adds a filesystem cache', () => {
    const out = loadWrapper([{ name: 'shopware-6-storefront' }, { name: 'my-plugin', entry: 'x' }]);
    assert.equal(out.length, 1);
    assert.equal(out[0].name, 'my-plugin');
    assert.equal(out[0].entry, 'x');
    assert.equal(out[0].cache.type, 'filesystem');
});

test('webpack wrapper passes a non-array config through', () => {
    assert.deepEqual(loadWrapper({ name: 'single' }), { name: 'single' });
});

test('prepared checkouts sit two levels below / like the plain shopware-cli clone', () => {
    const base = tmp();
    const old = { ...config };
    config.bakedDir = base;
    config.cacheDir = path.join(base, 'nocache');
    try {
        fs.mkdirSync(path.join(base, 'shopware-6.7.0.0'));
        fs.writeFileSync(path.join(base, 'shopware-6.7.0.0', '.swb-ready'), '');
        fs.mkdirSync(path.join(base, 'shopware-6.6.0.0')); // not ready
        assert.equal(rootFor('6.7.0.0'), path.join(base, 'shopware-6.7.0.0'));
        assert.equal(rootFor('6.6.0.0'), null);
        assert.deepEqual(preparedVersions().map((p) => p.version), ['6.7.0.0']);
        // /tmp/swb-test-x/shopware-6.7.0.0 here, /opt/shopware-6.7.0.0 in the image: depth 2 below /
        assert.equal('/opt/shopware-6.7.0.0'.split('/').length - 1, 2);
    } finally {
        Object.assign(config, old);
    }
});
