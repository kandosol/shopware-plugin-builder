// MCP server (stdio) for the Shopware plugin builder: lets an AI agent build, pack and
// validate plugins in the mounted folder. stdout belongs to the protocol, so build output
// is collected and returned in the tool result, never printed.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
    BuildError, VERSION_RE, build, config, knownVersions, pack, prepareVersion, preparedVersions, validate,
} from './core.js';

const MAX_LINES = 120;

function tail(output) {
    const lines = output.trimEnd().split('\n');
    return lines.length > MAX_LINES
        ? `... (${lines.length - MAX_LINES} earlier lines cut)\n${lines.slice(-MAX_LINES).join('\n')}`
        : lines.join('\n');
}

// One job at a time: builds share the prepared Shopware checkout and the webpack cache.
let queue = Promise.resolve();
function serial(fn) {
    const job = queue.then(fn, fn);
    queue = job.catch(() => {});
    return job;
}

function wrap(fn) {
    return async (args) => {
        try {
            return await serial(() => fn(args));
        } catch (e) {
            return { isError: true, content: [{ type: 'text', text: e instanceof BuildError ? e.message : `Error: ${e.message}` }] };
        }
    };
}

const version = z.string().regex(VERSION_RE, 'Shopware version like 6.7.0.0');
const pluginPath = z.string().min(1).describe(`Plugin folder, relative to the mounted folder ${config.workspace}`);

export function createServer() {
    const server = new McpServer({ name: 'shopware-plugin-builder', version: '0.1.0' });

    server.registerTool('build_plugin', {
        title: 'Build plugin JS',
        description: 'Builds the Administration and Storefront JavaScript of a Shopware plugin with shopware-cli. '
            + 'The Shopware version comes from the plugin\'s shopware/core constraint unless given. '
            + 'Output lands in the plugin (src/Resources/public/administration, src/Resources/app/storefront/dist). '
            + 'If the needed Shopware version is not prepared, it says so: call prepare_shopware_version first.',
        inputSchema: { path: pluginPath, shopware_version: version.optional() },
    }, wrap(async ({ path, shopware_version }) => {
        const r = await build(path, { version: shopware_version, confine: true, prepare: 'never' });
        if (r.notPrepared) return { isError: true, content: [{ type: 'text', text: r.output }], structuredContent: { ok: false, shopware_version: r.version, not_prepared: true } };
        const head = `${r.ok ? 'Build OK' : 'Build FAILED'}: ${path} against ${r.version ? `Shopware ${r.version}` : 'plain shopware-cli'} in ${r.seconds} s`
            + (r.cached ? ' (cached)' : r.prepared ? ' (Shopware version prepared first)' : ' (no cache)');
        return {
            isError: !r.ok,
            content: [{ type: 'text', text: `${head}\n\n${tail(r.output)}` }],
            structuredContent: { ok: r.ok, shopware_version: r.version || 'plain shopware-cli', seconds: r.seconds, cached: r.cached },
        };
    }));

    server.registerTool('package_plugin', {
        title: 'Build and pack plugin as ZIP',
        description: 'Builds the plugin and packs it as a ZIP (shopware-cli extension package --disable-git). '
            + 'Returns the ZIP path inside the mounted folder.',
        inputSchema: { path: pluginPath, output_dir: z.string().optional().describe('Folder for the ZIP, default "dist"') },
    }, wrap(async ({ path, output_dir }) => {
        const r = await pack(path, { outputDir: output_dir, confine: true });
        const zips = r.zips.map((z) => z.replace(config.workspace + '/', ''));
        return {
            isError: !r.ok,
            content: [{ type: 'text', text: `${r.ok ? 'ZIP ready' : 'Packaging FAILED'}: ${zips.join(', ') || 'none'} in ${r.seconds} s\n\n${tail(r.output)}` }],
            structuredContent: { ok: r.ok, zips, seconds: r.seconds },
        };
    }));

    server.registerTool('validate_plugin', {
        title: 'Validate plugin',
        description: 'Runs shopware-cli extension validate (composer.json, PHPStan, PHP-CS-Fixer, Prettier). Changes nothing in the code.',
        inputSchema: { path: pluginPath },
    }, wrap(async ({ path }) => {
        const r = await validate(path, { confine: true });
        return {
            isError: false,
            content: [{ type: 'text', text: `${r.ok ? 'No problems found' : 'Problems found'} (${r.seconds} s)\n\n${tail(r.output)}` }],
            structuredContent: { ok: r.ok, seconds: r.seconds },
        };
    }));

    server.registerTool('list_shopware_versions', {
        title: 'List Shopware versions',
        description: 'Shows which Shopware versions are prepared for fast builds and the newest known releases.',
        inputSchema: { refresh: z.boolean().optional().describe('Fetch the release list from Packagist first') },
        annotations: { readOnlyHint: true },
    }, wrap(async ({ refresh }) => {
        const prepared = preparedVersions().map((p) => ({ version: p.version, where: p.where }));
        const known = (await knownVersions({ refresh: !!refresh })).filter((v) => VERSION_RE.test(v));
        const text = `Prepared: ${prepared.map((p) => `${p.version} (${p.where})`).join(', ') || 'none'}\n`
            + `Newest releases: ${known.slice(0, 10).join(', ')}`;
        return { content: [{ type: 'text', text }], structuredContent: { prepared, newest: known.slice(0, 10) } };
    }));

    server.registerTool('prepare_shopware_version', {
        title: 'Prepare a Shopware version',
        description: 'Downloads and prepares one Shopware version in the cache volume so builds against it are fast. '
            + 'Takes a few minutes and needs internet.',
        inputSchema: { version },
    }, wrap(async ({ version: v }) => {
        const r = await prepareVersion(v);
        return {
            isError: !r.ok,
            content: [{ type: 'text', text: `${r.ok ? `Shopware ${v} is prepared` : `Preparing ${v} FAILED`}\n\n${tail(r.output)}` }],
            structuredContent: { ok: r.ok },
        };
    }));

    return server;
}

export async function startMcp() {
    const server = createServer();
    await server.connect(new StdioServerTransport());
}
