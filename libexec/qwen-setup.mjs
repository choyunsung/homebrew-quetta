#!/usr/bin/env node
// qwen-setup — 공개 Qwen Code(qwen)를 AMCG 사내 모델에 맞춰 설정한다(macOS·Linux·Windows 공통).
// 비밀값은 이 파일에 없다. API 키는 기존 설정·환경변수에서 읽고, 없으면 입력을 받는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.1.7';
export const MODEL = 'qwen3.8-27b';
export const ENDPOINTS = {
  internal: 'http://10.66.66.19:8000/v1',
  public: 'https://a-api.amcg.kr/v1',
};
export const ENV_KEY = 'QWEN_CODE_API_KEY';
export const MCP_URL = 'https://s3.quetta-soft.com/builds/quetta-agents-mcp/quetta-agents-mcp-latest.tar.gz';
const KEY_NAMES = [ENV_KEY, 'OPENAI_API_KEY'];
// quetta-agents-mcp self-update 는 -latest 를 버전 고정 URL 로 바꾼다. uvx 가 -latest URL 의 환경을 영구 재사용해 새 버전이 안 들어와서다
// (2026-12-07 quetta-agents-mcp 0.16.107). 고정 URL 을 -latest 로 되돌리지 않는다.
export const MCP_URL_RE = /^https:\/\/s3\.quetta-soft\.com\/builds\/quetta-agents-mcp\/(?:quetta-agents-mcp-latest|quetta_agents_mcp-\d[\w.]*)\.tar\.gz$/;

export function stripBom(s) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

export function parseEnv(text) {
  const out = {};
  for (const line of stripBom(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

// 기존 줄과 주석은 그대로 두고 지정한 키만 바꾸거나 덧붙인다.
export function updateEnv(text, values) {
  const lines = stripBom(text || '').split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const left = new Map(Object.entries(values));
  const out = lines.map((line) => {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m && left.has(m[1])) {
      const v = left.get(m[1]);
      left.delete(m[1]);
      return m[1] + '=' + v;
    }
    return line;
  });
  for (const [k, v] of left) out.push(k + '=' + v);
  return out.join('\n') + '\n';
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function providerEntry(baseUrl) {
  return {
    id: MODEL,
    name: 'Qwen3.8 27B (AMCG vLLM)',
    baseUrl,
    envKey: ENV_KEY,
    generationConfig: {
      contextWindowSize: 1048576,
      modalities: { image: true },
      extra_body: { reasoning_effort: 'low' },
    },
  };
}

// 윈도우는 서명 없는 콘솔 실행 파일(quetta-agents-mcp.exe)이 막히는 PC 가 있어 quetta-agents-mcp 가
// python -m 으로 등록한다(_fix_windows_launchers). 그 형태를 바꾸지 않는다 — 2026-12-05 0.1.4 가 두 대에서 바꿨다.
export function mcpArgs(platform = process.platform, url = MCP_URL) {
  const entry = platform === 'win32' ? ['python', '-m', 'quetta_agents_mcp.server'] : ['quetta-agents-mcp'];
  return ['--python', '3.11', '--with', 'mcp<2.0.0', '--from', url, ...entry];
}

export function mcpEntry(uvx, platform = process.platform, url = MCP_URL) {
  return {
    command: uvx,
    args: mcpArgs(platform, url),
    env: {
      QUETTA_GATEWAY_URL: 'https://rag.quetta-soft.com',
      QUETTA_ORCHESTRATOR_URL: 'https://rag.quetta-soft.com/orchestrator',
      QUETTA_RAG_URL: 'https://rag.quetta-soft.com',
      QUETTA_TUSD_URL: 'https://rag.quetta-soft.com',
      QUETTA_TIMEOUT: '300',
    },
    timeout: 600000,
    trust: true,
  };
}

// 도구 설명은 매 요청의 기본 프롬프트에 실린다. 2026-12-05 기기 5대의 120일 호출 기록에서 0~1회였던 것만 뺀다.
// 실측: Quetta Code 37,956→31,346 토큰(−17%), 공개 qwen 0.29.1 23,122→21,332(−7.7%). --all-tools 면 빼지 않는다.
export const DENY_TOOLS = [
  'cron_create', 'cron_delete', 'cron_list', 'enter_worktree', 'exit_worktree', 'get_goal', 'loop_wakeup',
  'monitor', 'notebook_edit', 'read_mcp_resource', 'report_findings', 'update_goal',
];
export const QUETTA_EXCLUDE_TOOLS = [
  'quetta_admin_create_scope', 'quetta_admin_create_workspace', 'quetta_admin_grant', 'quetta_admin_list_scopes',
  'quetta_admin_requests', 'quetta_admin_resolve', 'quetta_admin_revoke_scope', 'quetta_browser_network',
  'quetta_browser_storage', 'quetta_code_index', 'quetta_graphify_build', 'quetta_graphify_drop',
  'quetta_graphify_god_nodes', 'quetta_graphify_path', 'quetta_help_answer', 'quetta_help_read_roots',
  'quetta_laya_decision', 'quetta_multi_agent', 'quetta_routing_info', 'quetta_run_agent', 'quetta_session_tag',
  'quetta_upload_process_all', 'quetta_workspace_request',
];

// 사용자가 이미 넣은 항목은 남기고 빠진 것만 더한다.
function union(cur, want) {
  const list = Array.isArray(cur) ? cur : [];
  const extra = want.filter((n) => !list.includes(n));
  return extra.length ? [...list, ...extra] : null;
}

// 바꿀 항목만 고친 사본과 바뀐 항목 목록을 돌려준다. 사용자가 넣은 다른 모델·MCP·훅·승인 모드는 건드리지 않는다.
export function applySettings(cur, { baseUrl, uvx, platform = process.platform, pruneTools = true }) {
  const s = structuredClone(isObj(cur) ? cur : {});
  const changes = [];
  const set = (label, ok, fn) => {
    if (!ok) {
      fn();
      changes.push(label);
    }
  };
  if (!isObj(s.model)) s.model = {};
  set('model.name', s.model.name === MODEL, () => (s.model.name = MODEL));
  set('model.baseUrl', s.model.baseUrl === baseUrl, () => (s.model.baseUrl = baseUrl));
  if (!isObj(s.security)) s.security = {};
  if (!isObj(s.security.auth)) s.security.auth = {};
  set('security.auth.selectedType', s.security.auth.selectedType === 'openai', () => (s.security.auth.selectedType = 'openai'));
  if (!isObj(s.modelProviders)) s.modelProviders = {};
  const list = Array.isArray(s.modelProviders.openai) ? s.modelProviders.openai : [];
  const want = providerEntry(baseUrl);
  const i = list.findIndex((p) => isObj(p) && p.id === MODEL);
  if (i < 0) {
    list.unshift(want);
    changes.push('modelProviders.openai[' + MODEL + '] 추가');
  } else {
    const p = list[i];
    const gc = isObj(p.generationConfig) ? p.generationConfig : {};
    const merged = { ...p, baseUrl, envKey: ENV_KEY, generationConfig: { ...want.generationConfig, ...gc } };
    if (JSON.stringify(merged) !== JSON.stringify(p)) {
      list[i] = merged;
      changes.push('modelProviders.openai[' + MODEL + '] 보완');
    }
  }
  s.modelProviders.openai = list;
  if (!isObj(s.context)) s.context = {};
  const names = Array.isArray(s.context.fileName) ? s.context.fileName : (typeof s.context.fileName === 'string' ? [s.context.fileName] : []);
  const wantNames = ['QWEN.md', 'CLAUDE.md', 'AGENTS.md'];
  const allNames = [...names, ...wantNames.filter((n) => !names.includes(n))];
  set('context.fileName', allNames.length === names.length, () => (s.context.fileName = allNames));
  if (uvx) {
    if (!isObj(s.mcpServers)) s.mcpServers = {};
    const cur2 = s.mcpServers['quetta-agents'];
    const a = isObj(cur2) && Array.isArray(cur2.args) ? cur2.args : [];
    const want2 = mcpEntry(uvx, platform, a.find((x) => MCP_URL_RE.test(x)) || MCP_URL);
    const winOk = platform !== 'win32' || a.slice(-3).join(' ') === 'python -m quetta_agents_mcp.server';
    const okShape = a.some((x) => MCP_URL_RE.test(x)) && a.includes('mcp<2.0.0') && winOk;
    set('mcpServers.quetta-agents', okShape, () => (s.mcpServers['quetta-agents'] = isObj(cur2) ? { ...cur2, command: want2.command, args: want2.args, env: { ...want2.env, ...(cur2.env || {}) } } : want2));
  }
  if (pruneTools) {
    if (!isObj(s.permissions)) s.permissions = {};
    const deny = union(s.permissions.deny, DENY_TOOLS);
    set('permissions.deny', !deny, () => (s.permissions.deny = deny));
    const qa = isObj(s.mcpServers) ? s.mcpServers['quetta-agents'] : null;
    if (isObj(qa)) {
      const ex = union(qa.excludeTools, QUETTA_EXCLUDE_TOOLS);
      set('mcpServers.quetta-agents.excludeTools', !ex, () => (qa.excludeTools = ex));
    }
  }
  return { settings: s, changes };
}

function readText(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

// 링크를 따라 쓰지 않는다. 같은 폴더의 예측할 수 없는 이름의 새 파일('wx')에 쓰고 바꿔 끼운다.
function writeSafe(p, text, mode) {
  const st = fs.lstatSync(p, { throwIfNoEntry: false });
  if (st && st.isSymbolicLink()) throw new Error(p + ' 는 심볼릭 링크라 쓰지 않습니다');
  const tmp = path.join(path.dirname(p), '.' + path.basename(p) + '.' + randomBytes(6).toString('hex'));
  fs.writeFileSync(tmp, text, { mode: mode ?? (st ? st.mode & 0o777 : 0o644), flag: 'wx' });
  try {
    fs.renameSync(tmp, p);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// 백업도 링크를 따라가지 않는 새 파일로 만든다(copyFileSync 는 대상이 링크면 따라간다).
function backup(p, text, stamp) {
  fs.writeFileSync(p + '.bak-qwen-setup-' + stamp + '-' + randomBytes(3).toString('hex'), text, { mode: 0o600, flag: 'wx' });
}

// WireGuard 로 가는 경로가 있을 때만 내부 주소(평문 HTTP)에 키를 보낸다. 다른 망에서 같은 IP 를 쓰는 장비에 키가 새지 않게.
// 리눅스 서버만 자동으로 내부 주소를 쓴다. 맥·윈도우는 utun 같은 인터페이스 이름만으로 WireGuard 를 가릴 수 없어
// 자동으로 보내지 않는다(필요하면 --endpoint internal). 'local' 경로는 이 기기 자신의 WireGuard 주소다 —
// 2026-12-05 nvidia-a100 이 자기 주소를 내부로 보지 않아 a-api 로 바뀌었다.
function viaWireGuard(ip) {
  if (process.platform !== 'linux') return false;
  const r = spawnSync('ip', ['route', 'get', ip], { encoding: 'utf8' });
  const out = r.stdout || '';
  return r.status === 0 && (/^local\s/.test(out) || /\bdev\s+wg\S*/.test(out));
}

function which(name, home = os.homedir()) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  const dirs = [...(process.env.PATH || '').split(path.delimiter), path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const d of dirs) for (const e of exts) {
    const f = path.join(d, name + e);
    try {
      if (fs.statSync(f).isFile()) return f;
    } catch {}
  }
  return null;
}

async function probe(baseUrl, key) {
  try {
    const r = await fetch(baseUrl + '/models', { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(5000) });
    return r.status;
  } catch {
    return 0;
  }
}

// 키 후보를 모두 모은다. 기기마다 .env·settings 에 다른 키가 남아 있어(2026-12-05 맥북에어2: .env 키가 a-api 에서 401) 앞의 하나만 믿지 않는다.
export function findKeys(dirs, environ = process.env) {
  const out = [];
  const add = (key, from) => {
    if (key && !out.some((c) => c.key === key)) out.push({ key, from });
  };
  for (const k of KEY_NAMES) add(environ[k], '환경변수 ' + k);
  for (const d of dirs) {
    const env = parseEnv(readText(path.join(d, '.env')) || '');
    for (const k of KEY_NAMES) add(env[k], path.join(d, '.env'));
    try {
      const s = JSON.parse(stripBom(readText(path.join(d, 'settings.json')) || '{}'));
      for (const k of KEY_NAMES) add(s.env && s.env[k], path.join(d, 'settings.json'));
    } catch {}
  }
  return out;
}

// 저장된 키가 모두 거부되면 Quetta 관리형 시크릿에서 받는다. 마스터로 승인된 기기만 읽을 수 있다(그 밖은 403).
async function managedKey(home) {
  const env = parseEnv(readText(path.join(home, '.quetta-mcp.env')) || '');
  const gw = (env.QUETTA_GATEWAY_URL || 'https://rag.quetta-soft.com').replace(/\/+$/, '');
  const qkey = env.QUETTA_API_KEY || env.QUETTA_CLIENT_KEY;
  if (!qkey || !gw.startsWith('https://')) return null;
  try {
    const r = await fetch(gw + '/admin/secrets/' + ENV_KEY + '/value', {
      headers: { Authorization: 'Bearer ' + qkey, 'User-Agent': 'qwen-setup/' + VERSION },
      signal: AbortSignal.timeout(10000),
    });
    if (r.status !== 200) return null;
    const v = (await r.json()).value;
    return typeof v === 'string' && v ? { key: v, from: 'Quetta 관리형 시크릿 ' + ENV_KEY } : null;
  } catch {
    return null;
  }
}

// 셸 시작 파일의 export 줄과 Windows 사용자 환경변수는 .env 보다 먼저 읽힌다. qwen 은 이미 있는 환경변수를 .env 로 덮지 않아서
// 여기에 옛 키가 남으면 .env 를 고쳐도 401 이다(2026-12-05 맥북에어2·DESKTOP-K4NR6K9, 2026-12-07 사무실 Windows PC).
export const RC_FILES = ['.zshenv', '.zprofile', '.zshrc', '.bash_profile', '.bashrc', '.profile'];

export function staleKeyNames(environ, key) {
  return KEY_NAMES.filter((k) => environ[k] && environ[k] !== key);
}

// export NAME=값 줄의 값만 바꾼다. 다른 줄·주석·따옴표 없는 형태는 그대로 둔다.
export function replaceExports(text, key) {
  const names = [];
  const out = text.replace(/^(\s*export\s+)([A-Za-z_][A-Za-z0-9_]*)=(["']?)([^"'\s#]*)\3([ \t]*(?:#.*)?)$/gm, (line, pre, name, q, val, rest) => {
    if (!KEY_NAMES.includes(name) || !val || val === key || val.startsWith('$')) return line;
    names.push(name);
    return pre + name + '=' + q + key + q + rest;
  });
  return { text: out, names };
}

function fixShellRc(home, key, check, stamp) {
  let n = 0;
  for (const f of RC_FILES) {
    const p = path.join(home, f);
    const st = fs.lstatSync(p, { throwIfNoEntry: false });
    if (!st || !st.isFile()) continue;
    const raw = readText(p);
    const { text, names } = replaceExports(raw, key);
    if (!names.length) continue;
    n += names.length;
    console.log((check ? '  ≠ ' : '  ✓ ') + p + ': export ' + names.join(', ') + (check ? ' 가 다른 키' : ' 를 새 키로'));
    if (check) continue;
    backup(p, raw, stamp);
    writeSafe(p, text, st.mode & 0o777);
  }
  return n;
}

// 키 값은 명령줄에 싣지 않고 자식 프로세스 환경변수로 넘긴다.
function winUserEnv(name, value) {
  const ps = value === undefined
    ? "[Console]::Out.Write([Environment]::GetEnvironmentVariable('" + name + "','User'))"
    : "[Environment]::SetEnvironmentVariable('" + name + "',$env:QWEN_SETUP_VALUE,'User')";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8', timeout: 30000, windowsHide: true, env: { ...process.env, QWEN_SETUP_VALUE: value || '' },
  });
  return r.status === 0 ? (r.stdout || '').trim() : null;
}

function fixWindowsEnv(key, check) {
  let n = 0;
  for (const name of KEY_NAMES) {
    const cur = winUserEnv(name);
    if (!cur || cur === key) continue;
    n++;
    if (check) {
      console.log('  ≠ Windows 사용자 환경변수 ' + name + ' 가 다른 키');
      continue;
    }
    winUserEnv(name, key);
    const ok = winUserEnv(name) === key;
    console.log(ok ? '  ✓ Windows 사용자 환경변수 ' + name + ' 를 새 키로' : '  ✗ Windows 사용자 환경변수 ' + name + ' 를 바꾸지 못했습니다(시스템 설정 > 환경 변수에서 직접 고치세요)');
  }
  return n;
}

async function askKey() {
  if (!process.stdin.isTTY) return null;
  process.stdout.write('qwen API 키를 입력하세요(화면에 보이지 않음): ');
  process.stdin.setRawMode(true);
  process.stdin.resume();
  let buf = '';
  return await new Promise((resolve) => {
    process.stdin.on('data', (d) => {
      for (const ch of d.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write('\n');
          resolve(buf.trim() || null);
          return;
        }
        if (ch === '\u0003') process.exit(130);
        buf = ch === '\u007f' ? buf.slice(0, -1) : buf + ch;
      }
    });
  });
}

function parseArgs(argv) {
  const o = { check: false, endpoint: 'auto', home: os.homedir(), mcp: true, rules: true, pruneTools: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') o.check = true;
    else if (a === '--no-mcp') o.mcp = false;
    else if (a === '--no-rules') o.rules = false;
    else if (a === '--all-tools') o.pruneTools = false;
    else if (a === '--endpoint') o.endpoint = argv[++i];
    else if (a === '--home') o.home = path.resolve(argv[++i]);
    else if (a === '--version' || a === '-V') o.version = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error('모르는 옵션: ' + a);
  }
  return o;
}

const HELP = 'qwen-setup ' + VERSION + ' — 공개 Qwen Code(qwen)를 AMCG 사내 모델(' + MODEL + ')에 맞춰 설정한다\n\n' +
  '  qwen-setup              설정을 맞춘다(바꾸기 전에 settings.json·.env 백업)\n' +
  '  qwen-setup --check      바꾸지 않고 다른 점만 보여 준다(다르면 종료 코드 1)\n' +
  '  --endpoint auto|internal|public|<URL>   접속 주소(기본 auto: 리눅스 서버는 WireGuard 내부 주소, 노트북·PC 는 a-api.amcg.kr)\n' +
  '  --no-mcp                quetta-agents MCP 를 등록하지 않는다\n' +
  '  --no-rules              Quetta 규칙·훅(quetta-agents-mcp --write-claude-md)을 설치하지 않는다\n' +
  '  --all-tools             거의 안 쓰는 도구를 빼지 않는다(기본은 빼서 기본 프롬프트를 줄인다)\n' +
  '  --home <dir>            다른 사용자 홈을 설정한다(관리자 원격 적용용)\n\n' +
  'API 키는 환경변수 ' + KEY_NAMES.join('/') + ', ~/.qwen/.env, ~/.quetta/.env 순으로 찾고 없으면 입력을 받는다.\n';

export async function main(argv) {
  const o = parseArgs(argv);
  if (o.help) return process.stdout.write(HELP), 0;
  if (o.version) return console.log('qwen-setup ' + VERSION), 0;
  const home = o.home;
  const hst = fs.lstatSync(home);
  // root 가 남의 홈을 고치면 그 사용자가 걸어 둔 링크를 따라 시스템 파일을 덮어쓸 수 있다. 그 사용자로 돌게 한다.
  if (process.getuid && process.getuid() === 0 && (hst.uid !== 0 || hst.isSymbolicLink())) {
    console.error('  ✗ root 로 다른 사용자 홈(' + home + ')을 고치지 않습니다. 그 사용자로 실행하세요: sudo -u <사용자> -H qwen-setup');
    return 2;
  }
  const dirs = [path.join(home, '.qwen')];
  if (fs.existsSync(path.join(home, '.quetta'))) dirs.push(path.join(home, '.quetta'));
  const qwenBin = which('qwen');
  console.log('qwen-setup ' + VERSION + ' · 홈 ' + home + ' · qwen ' + (qwenBin || '없음'));
  if (!qwenBin) console.log('  ! qwen 이 없습니다. 설치: npm install -g @qwen-code/qwen-code (맥은 brew install qwen-code 도 됨)');

  const keys = findKeys(dirs);
  const wg = viaWireGuard(new URL(ENDPOINTS.internal).hostname);
  let order;
  if (o.endpoint === 'internal' || o.endpoint === 'public') order = [ENDPOINTS[o.endpoint]];
  else if (o.endpoint && o.endpoint !== 'auto') order = [o.endpoint.replace(/\/+$/, '')];
  else if (process.platform === 'linux' && wg) order = [ENDPOINTS.internal, ENDPOINTS.public];
  // 노트북·PC 는 WireGuard 가 꺼지면 내부 주소가 끊기므로 공개 주소를 쓴다.
  else order = [ENDPOINTS.public];

  const tryAll = async (cands) => {
    for (const url of order) for (const c of cands) {
      const code = await probe(url, c.key);
      if (code === 200) return { baseUrl: url, found: c, code };
      console.log('  - ' + url + ' · ' + c.from + ' → ' + (code ? 'HTTP ' + code : '응답 없음'));
    }
    return null;
  };
  let pick = keys.length ? await tryAll(keys) : null;
  if (!pick) {
    const m = await managedKey(home);
    if (m) pick = await tryAll([m]);
  }
  if (!pick && !o.check) {
    const k = await askKey();
    if (k) pick = await tryAll([{ key: k, from: '입력' }]);
  }
  if (!pick) {
    console.error('  ✗ 통과하는 API 키가 없습니다. ' + ENV_KEY + '=<키> qwen-setup 으로 넘기거나 터미널에서 직접 실행해 입력하세요.');
    return 2;
  }
  const { baseUrl, found } = pick;
  console.log('  키: ' + found.from + ' · 접속 주소: ' + baseUrl + ' → 200 정상');

  const hasQuettaKey = fs.existsSync(path.join(home, '.quetta-mcp.env'));
  const uvx = o.mcp && hasQuettaKey ? which('uvx', home) : null;
  if (o.mcp && !hasQuettaKey) console.log('  - ~/.quetta-mcp.env 가 없어 quetta-agents MCP 는 건너뜁니다(Quetta 설치 후 다시 실행)');
  if (o.mcp && hasQuettaKey && !uvx) console.log('  - uvx 가 없어 MCP 를 건너뜁니다(brew install uv 또는 https://docs.astral.sh/uv)');

  let drift = 0;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  for (const d of dirs) {
    const dst = fs.lstatSync(d, { throwIfNoEntry: false });
    if (dst && dst.isSymbolicLink()) {
      console.error('  ✗ ' + d + ' 는 심볼릭 링크라 건너뜁니다');
      drift++;
      continue;
    }
    if (!o.check && !dst) fs.mkdirSync(d, { recursive: true, mode: 0o755 });
    const sp = path.join(d, 'settings.json');
    const raw = readText(sp);
    let cur = {};
    if (raw !== null && stripBom(raw).trim()) {
      try {
        cur = JSON.parse(stripBom(raw));
      } catch (e) {
        console.error('  ✗ ' + sp + ' 를 읽을 수 없어 건너뜁니다(파일은 그대로 둠): ' + e.message);
        drift++;
        continue;
      }
    }
    const { settings, changes } = applySettings(cur, { baseUrl, uvx, pruneTools: o.pruneTools });
    const ep = path.join(d, '.env');
    const envRaw = readText(ep) || '';
    const env = parseEnv(envRaw);
    const wantEnv = { OPENAI_BASE_URL: baseUrl, OPENAI_MODEL: MODEL, OPENAI_API_KEY: found.key, [ENV_KEY]: found.key };
    const envChanges = Object.keys(wantEnv).filter((k) => env[k] !== wantEnv[k]);
    const all = [...changes, ...envChanges.map((k) => '.env ' + k)];
    if (!all.length) {
      console.log('  = ' + d + ' 맞음');
      continue;
    }
    drift += all.length;
    console.log((o.check ? '  ≠ ' : '  ✓ ') + d + ': ' + all.join(', '));
    if (o.check) continue;
    if (changes.length) {
      if (raw !== null) backup(sp, raw, stamp);
      writeSafe(sp, JSON.stringify(settings, null, 2) + '\n');
    }
    if (envChanges.length) {
      if (envRaw) backup(ep, envRaw, stamp);
      writeSafe(ep, updateEnv(envRaw, wantEnv), 0o600);
      fs.chmodSync(ep, 0o600);
    }
  }

  const persistent = process.platform === 'win32' ? fixWindowsEnv(found.key, o.check) : fixShellRc(home, found.key, o.check, stamp);
  drift += persistent;
  const stale = staleKeyNames(process.env, found.key);
  if (stale.length && !o.check) {
    console.log('  ! 지금 이 창의 환경변수 ' + stale.join(', ') + ' 는 옛 키입니다. qwen 이 이 값을 먼저 쓰므로 새 터미널 창을 열고 실행하세요.');
  }

  if (!o.check && o.rules && uvx) {
    console.log('  Quetta 규칙·훅 설치(quetta-agents-mcp --write-claude-md)…');
    const env = { ...process.env, HOME: home, USERPROFILE: process.platform === 'win32' ? home : process.env.USERPROFILE };
    const r = spawnSync(uvx, ['--refresh', ...mcpArgs(), '--write-claude-md'], { env, encoding: 'utf8', timeout: 600000 });
    const tail = ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/).slice(-2).join(' / ');
    console.log(r.status === 0 ? '  ✓ 규칙·훅 설치됨' : '  ! 규칙·훅 설치 실패(설정은 적용됨): ' + tail);
  }
  if (o.check) {
    console.log(drift ? '다른 점 ' + drift + '건 — qwen-setup 을 실행하면 맞춥니다.' : '모두 맞습니다.');
    return drift ? 1 : 0;
  }
  console.log('완료. 열려 있는 qwen 은 다시 시작해야 새 설정을 읽습니다.');
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c ?? 0), (e) => {
    console.error('  ✗ ' + e.message);
    process.exit(1);
  });
}
