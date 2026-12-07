import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applySettings, updateEnv, parseEnv, findKeys, replaceExports, staleKeyNames, MODEL, MCP_URL, ENV_KEY, DENY_TOOLS, QUETTA_EXCLUDE_TOOLS } from '../libexec/qwen-setup.mjs';

const SCRIPT = fileURLToPath(new URL('../libexec/qwen-setup.mjs', import.meta.url));

test('applySettings keeps user providers, MCP servers, hooks and approval mode', () => {
  const cur = {
    model: { name: 'other', baseUrl: 'http://old/v1' },
    modelProviders: { openai: [{ id: 'gpt', baseUrl: 'x' }, { id: MODEL, baseUrl: 'http://old/v1', envKey: 'OLD', generationConfig: { contextWindowSize: 655360 } }] },
    mcpServers: { mine: { command: 'x' } },
    hooks: { Stop: [{ hooks: [] }] },
    tools: { approvalMode: 'yolo' },
    context: { fileName: 'QWEN.md' },
  };
  const { settings: s, changes } = applySettings(cur, { baseUrl: 'https://a/v1', uvx: '/u/uvx' });
  assert.equal(s.model.name, MODEL);
  assert.equal(s.model.baseUrl, 'https://a/v1');
  assert.equal(s.security.auth.selectedType, 'openai');
  assert.equal(s.modelProviders.openai[0].id, 'gpt');
  const p = s.modelProviders.openai[1];
  assert.equal(p.baseUrl, 'https://a/v1');
  assert.equal(p.envKey, ENV_KEY);
  assert.equal(p.generationConfig.contextWindowSize, 655360, 'user tuning wins');
  assert.deepEqual(s.mcpServers.mine, { command: 'x' });
  assert.ok(s.mcpServers['quetta-agents'].args.includes(MCP_URL));
  assert.deepEqual(s.hooks, cur.hooks);
  assert.equal(s.tools.approvalMode, 'yolo');
  assert.deepEqual(s.context.fileName, ['QWEN.md', 'CLAUDE.md', 'AGENTS.md']);
  assert.ok(changes.length >= 5);
  assert.equal(cur.model.name, 'other', 'input is not mutated');
});

test('applySettings is idempotent', () => {
  const once = applySettings({}, { baseUrl: 'https://a/v1', uvx: '/u/uvx' }).settings;
  const twice = applySettings(once, { baseUrl: 'https://a/v1', uvx: '/u/uvx' });
  assert.deepEqual(twice.changes, []);
});

test('applySettings prunes rarely used tools but keeps what the user already listed', () => {
  const cur = {
    permissions: { deny: ['my_tool', 'cron_create'], allow: ['x'] },
    mcpServers: { 'quetta-agents': { command: 'c', args: [], excludeTools: ['quetta_mine'] }, other: { command: 'o' } },
  };
  const { settings: s, changes } = applySettings(cur, { baseUrl: 'https://a/v1' });
  assert.deepEqual(s.permissions.deny.slice(0, 2), ['my_tool', 'cron_create']);
  for (const n of DENY_TOOLS) assert.ok(s.permissions.deny.includes(n), n);
  assert.equal(s.permissions.deny.filter((n) => n === 'cron_create').length, 1);
  assert.deepEqual(s.permissions.allow, ['x']);
  const ex = s.mcpServers['quetta-agents'].excludeTools;
  assert.equal(ex[0], 'quetta_mine');
  for (const n of QUETTA_EXCLUDE_TOOLS) assert.ok(ex.includes(n), n);
  assert.equal(s.mcpServers.other.excludeTools, undefined);
  assert.ok(changes.includes('permissions.deny') && changes.includes('mcpServers.quetta-agents.excludeTools'));
  assert.deepEqual(cur.permissions.deny, ['my_tool', 'cron_create'], 'input is not mutated');
  assert.deepEqual(applySettings(s, { baseUrl: 'https://a/v1' }).changes, []);
});

test('applySettings with pruneTools false leaves tools alone and adds no excludeTools without the MCP', () => {
  const kept = applySettings({}, { baseUrl: 'https://a/v1', pruneTools: false }).settings;
  assert.equal(kept.permissions, undefined);
  const noMcp = applySettings({}, { baseUrl: 'https://a/v1' }).settings;
  assert.deepEqual(noMcp.permissions.deny, DENY_TOOLS);
  assert.equal(noMcp.mcpServers, undefined);
});

test('updateEnv replaces only named keys and keeps comments', () => {
  const t = '# c\nexport OPENAI_MODEL=old\nOTHER=1\n';
  const out = updateEnv(t, { OPENAI_MODEL: MODEL, NEW: 'v' });
  assert.equal(out, '# c\nOPENAI_MODEL=' + MODEL + '\nOTHER=1\nNEW=v\n');
  assert.deepEqual(parseEnv('﻿A="b"\n'), { A: 'b' });
});

function run(args, env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], { env });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });
}

test('end to end: writes settings and .env, then --check reports no drift; bad JSON is left alone', async () => {
  const srv = http.createServer((req, res) => {
    res.statusCode = req.headers.authorization === 'Bearer good' ? 200 : 401;
    res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/v1';
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-'));
  fs.mkdirSync(path.join(home, '.qwen'));
  fs.writeFileSync(path.join(home, '.qwen', '.env'), 'OPENAI_API_KEY=good\nKEEP=1\n');
  fs.writeFileSync(path.join(home, '.qwen', 'settings.json'), '﻿{"mcpServers":{"mine":{"command":"x"}}}');
  fs.mkdirSync(path.join(home, '.quetta'));
  fs.writeFileSync(path.join(home, '.quetta', 'settings.json'), '{broken');
  const env = { PATH: path.dirname(process.execPath), HOME: home };
  try {
    const r1 = await run(['--home', home, '--endpoint', url], env);
    assert.equal(r1.code, 0, r1.out);
    const s = JSON.parse(fs.readFileSync(path.join(home, '.qwen', 'settings.json'), 'utf8'));
    assert.equal(s.model.baseUrl, url);
    assert.deepEqual(s.mcpServers, { mine: { command: 'x' } }, 'no quetta MCP without ~/.quetta-mcp.env');
    const e = parseEnv(fs.readFileSync(path.join(home, '.qwen', '.env'), 'utf8'));
    assert.equal(e[ENV_KEY], 'good');
    assert.equal(e.KEEP, '1');
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(home, '.qwen', '.env')).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(path.join(home, '.quetta', 'settings.json'), 'utf8'), '{broken');
    assert.ok(fs.readdirSync(path.join(home, '.qwen')).some((f) => f.startsWith('settings.json.bak-qwen-setup-')));
    const r2 = await run(['--home', home, '--endpoint', url, '--check'], env);
    assert.match(r2.out, /\.qwen 맞음/);
    assert.equal(r2.code, 1, 'broken .quetta/settings.json still counts as drift');
    fs.writeFileSync(path.join(home, '.qwen', '.env'), 'OPENAI_API_KEY=bad\n');
    fs.writeFileSync(path.join(home, '.qwen', 'settings.json'), '{}');
    const r3 = await run(['--home', home, '--endpoint', url], env);
    assert.equal(r3.code, 2, r3.out);
    assert.match(r3.out, /통과하는 API 키가 없습니다/);
  } finally {
    srv.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('refuses to write through a symlinked settings.json', async () => {
  if (process.platform === 'win32') return;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-'));
  const target = path.join(home, 'target.json');
  fs.writeFileSync(target, '{}');
  fs.mkdirSync(path.join(home, '.qwen'));
  fs.symlinkSync(target, path.join(home, '.qwen', 'settings.json'));
  const srv = http.createServer((req, res) => res.end('{}'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/v1';
  const r = await run(['--home', home, '--endpoint', url], { PATH: path.dirname(process.execPath), HOME: home, [ENV_KEY]: 'k' });
  srv.close();
  assert.notEqual(r.code, 0);
  assert.match(r.out, /심볼릭 링크라 쓰지 않습니다/);
  assert.equal(fs.readFileSync(target, 'utf8'), '{}');
  fs.rmSync(home, { recursive: true, force: true });
});

test('skips a symlinked .qwen directory', async () => {
  if (process.platform === 'win32') return;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-'));
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-other-'));
  fs.symlinkSync(elsewhere, path.join(home, '.qwen'));
  const srv = http.createServer((req, res) => res.end('{}'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/v1';
  const r = await run(['--home', home, '--endpoint', url], { PATH: path.dirname(process.execPath), HOME: home, [ENV_KEY]: 'k' });
  srv.close();
  assert.match(r.out, /심볼릭 링크라 건너뜁니다/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
});

test('findKeys collects every distinct candidate in order', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-'));
  fs.writeFileSync(path.join(d, '.env'), 'OPENAI_API_KEY=a\nQWEN_CODE_API_KEY=b\n');
  fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ env: { OPENAI_API_KEY: 'a', QWEN_CODE_API_KEY: 'c' } }));
  assert.deepEqual(findKeys([d], { OPENAI_API_KEY: 'z' }).map((c) => c.key), ['z', 'b', 'a', 'c']);
  fs.rmSync(d, { recursive: true, force: true });
});

test('a rejected first key falls through to a later one that works', async () => {
  const srv = http.createServer((req, res) => {
    res.statusCode = req.headers.authorization === 'Bearer good' ? 200 : 401;
    res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/v1';
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-'));
  fs.mkdirSync(path.join(home, '.qwen'));
  fs.writeFileSync(path.join(home, '.qwen', '.env'), 'OPENAI_API_KEY=stale\nQWEN_CODE_API_KEY=good\n');
  try {
    const r = await run(['--home', home, '--endpoint', url], { PATH: path.dirname(process.execPath), HOME: home });
    assert.equal(r.code, 0, r.out);
    const e = parseEnv(fs.readFileSync(path.join(home, '.qwen', '.env'), 'utf8'));
    assert.equal(e.OPENAI_API_KEY, 'good');
  } finally {
    srv.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Windows keeps the python -m launcher form and repairs the console-script form', () => {
  const bad = { mcpServers: { 'quetta-agents': { command: 'C:/u/uvx.exe', args: ['--python', '3.11', '--with', 'mcp<2.0.0', '--from', MCP_URL, 'quetta-agents-mcp'] } } };
  const fixed = applySettings(bad, { baseUrl: 'https://a/v1', uvx: 'C:/u/uvx.exe', platform: 'win32' }).settings;
  assert.deepEqual(fixed.mcpServers['quetta-agents'].args.slice(-3), ['python', '-m', 'quetta_agents_mcp.server']);
  const again = applySettings(fixed, { baseUrl: 'https://a/v1', uvx: 'C:/u/uvx.exe', platform: 'win32' });
  assert.ok(!again.changes.includes('mcpServers.quetta-agents'));
  const mac = applySettings(fixed, { baseUrl: 'https://a/v1', uvx: '/u/uvx', platform: 'darwin' });
  assert.ok(!mac.changes.includes('mcpServers.quetta-agents'), 'python -m form is accepted elsewhere too');
});

test('replaceExports swaps only stale key exports and keeps quotes, comments and references', () => {
  const rc = [
    'export PATH=/x:$PATH',
    'export OPENAI_API_KEY="old" # qwen',
    "export QWEN_CODE_API_KEY='good'",
    'export OPENAI_API_KEY=$MY_KEY',
    '# export OPENAI_API_KEY=old',
    'OPENAI_API_KEY=old',
  ].join('\n');
  const { text, names } = replaceExports(rc, 'good');
  assert.deepEqual(names, ['OPENAI_API_KEY']);
  const lines = text.split('\n');
  assert.equal(lines[1], 'export OPENAI_API_KEY="good" # qwen');
  assert.equal(lines[3], 'export OPENAI_API_KEY=$MY_KEY');
  assert.equal(lines[4], '# export OPENAI_API_KEY=old');
  assert.equal(lines[5], 'OPENAI_API_KEY=old', 'not an export, left alone');
  assert.equal(replaceExports(text, 'good').names.length, 0, 'idempotent');
});

test('staleKeyNames lists inherited key variables that differ from the working key', () => {
  assert.deepEqual(staleKeyNames({ OPENAI_API_KEY: 'old', QWEN_CODE_API_KEY: 'good' }, 'good'), ['OPENAI_API_KEY']);
  assert.deepEqual(staleKeyNames({}, 'good'), []);
});

test('end to end: a stale key exported from the shell rc is fixed and reported in the current window', { skip: process.platform === 'win32' }, async () => {
  const srv = http.createServer((req, res) => {
    res.statusCode = req.headers.authorization === 'Bearer good' ? 200 : 401;
    res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/v1';
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-'));
  fs.mkdirSync(path.join(home, '.qwen'));
  fs.writeFileSync(path.join(home, '.qwen', '.env'), 'QWEN_CODE_API_KEY=good\n');
  fs.writeFileSync(path.join(home, '.zshrc'), 'alias ll=ls\nexport OPENAI_API_KEY=old\n', { mode: 0o640 });
  const env = { PATH: path.dirname(process.execPath), HOME: home, OPENAI_API_KEY: 'old' };
  try {
    const c1 = await run(['--home', home, '--endpoint', url, '--check'], env);
    assert.equal(c1.code, 1, c1.out);
    assert.match(c1.out, /\.zshrc: export OPENAI_API_KEY/);
    const r = await run(['--home', home, '--endpoint', url], env);
    assert.equal(r.code, 0, r.out);
    assert.equal(fs.readFileSync(path.join(home, '.zshrc'), 'utf8'), 'alias ll=ls\nexport OPENAI_API_KEY=good\n');
    assert.equal(fs.statSync(path.join(home, '.zshrc')).mode & 0o777, 0o640);
    assert.ok(fs.readdirSync(home).some((f) => f.startsWith('.zshrc.bak-qwen-setup-')));
    assert.match(r.out, /새 터미널 창/);
    const c2 = await run(['--home', home, '--endpoint', url, '--check'], { ...env, OPENAI_API_KEY: 'good' });
    assert.equal(c2.code, 0, c2.out);
  } finally {
    srv.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a version-pinned quetta-agents-mcp URL is kept, not reverted to -latest', () => {
  const pinned = 'https://s3.quetta-soft.com/builds/quetta-agents-mcp/quetta_agents_mcp-0.16.107.tar.gz';
  const cur = { mcpServers: { 'quetta-agents': { command: 'C:/u/uvx.exe', args: ['--python', '3.11', '--with', 'mcp<2.0.0', '--from', pinned, 'python', '-m', 'quetta_agents_mcp.server'] } } };
  const r = applySettings(cur, { baseUrl: 'https://a/v1', uvx: 'C:/u/uvx.exe', platform: 'win32' });
  assert.ok(!r.changes.includes('mcpServers.quetta-agents'), r.changes.join(','));
  assert.ok(r.settings.mcpServers['quetta-agents'].args.includes(pinned));
  const bad = { mcpServers: { 'quetta-agents': { command: 'C:/u/uvx.exe', args: ['--python', '3.11', '--with', 'mcp<2.0.0', '--from', pinned, 'quetta-agents-mcp'] } } };
  const fixed = applySettings(bad, { baseUrl: 'https://a/v1', uvx: 'C:/u/uvx.exe', platform: 'win32' });
  assert.ok(fixed.changes.includes('mcpServers.quetta-agents'));
  assert.ok(fixed.settings.mcpServers['quetta-agents'].args.includes(pinned), 'repair keeps the pinned URL');
  const other = applySettings({ mcpServers: { 'quetta-agents': { command: 'x', args: ['--from', 'https://evil.example/quetta_agents_mcp-9.tar.gz', 'mcp<2.0.0', 'quetta-agents-mcp'] } } }, { baseUrl: 'https://a/v1', uvx: '/u/uvx', platform: 'darwin' });
  assert.ok(other.settings.mcpServers['quetta-agents'].args.includes(MCP_URL), 'unknown hosts are replaced');
});
