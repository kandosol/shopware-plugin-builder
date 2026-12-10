// MCP smoke test: starts the image as an MCP server and calls build_plugin for real.
// Usage: node test/mcp-smoke.mjs <image> <workdir with SwbExample> <cache volume>
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [image, workdir, volume] = process.argv.slice(2);
const transport = new StdioClientTransport({
    command: 'docker',
    args: ['run', '-i', '--rm', '-v', `${workdir}:/ext`, '-v', `${volume}:/cache`, image, 'mcp'],
    stderr: 'pipe',
});
let protocolError = null;
transport.onerror = (e) => { protocolError = e; };

const client = new Client({ name: 'swb-smoke', version: '1.0.0' });
await client.connect(transport);

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
const want = ['build_plugin', 'list_shopware_versions', 'package_plugin', 'prepare_shopware_version', 'validate_plugin'];
if (JSON.stringify(names) !== JSON.stringify(want)) throw new Error(`tools: ${names}`);

const versions = await client.callTool({ name: 'list_shopware_versions', arguments: {} });
if (!versions.content[0].text.includes('6.7.0.0 (image)')) throw new Error(versions.content[0].text);

const outside = await client.callTool({ name: 'build_plugin', arguments: { path: '../etc' } });
if (!outside.isError || !/outside/.test(outside.content[0].text)) throw new Error('path escape not blocked');

const notPrepared = await client.callTool({ name: 'build_plugin', arguments: { path: 'SwbExample', shopware_version: '6.7.2.0' } });
if (!notPrepared.isError || !/prepare_shopware_version/.test(notPrepared.content[0].text)) throw new Error('unprepared version not reported: ' + notPrepared.content[0].text);

const tv = Date.now();
const val = await client.callTool({ name: 'validate_plugin', arguments: { path: 'SwbExample' } });
if (!/problems found|No problems/i.test(val.content[0].text)) throw new Error(val.content[0].text);
console.log(`MCP validate_plugin in ${((Date.now() - tv) / 1000).toFixed(1)} s: ${val.content[0].text.split('\n')[0]}`);

const t0 = Date.now();
const res = await client.callTool({ name: 'build_plugin', arguments: { path: 'SwbExample' } });
const text = res.content[0].text;
if (res.isError || !text.startsWith('Build OK')) throw new Error(text);
await client.close();
if (protocolError) throw protocolError;
console.log(`MCP ok: ${names.length} tools, build_plugin in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${text.split('\n')[0]}`);
