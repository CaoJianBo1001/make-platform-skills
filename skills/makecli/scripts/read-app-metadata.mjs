import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

// A CLI installation can resolve its profile and gateway without querying the App list.
// The GetResource fallback is used only when the combined app info command fails.
async function profileToken(profile) {
  const dir = process.env.MAKE_CLI_CONFIG_DIR || join(homedir(), '.make');
  const contents = await readFile(join(dir, 'credentials'), 'utf8');
  let selected = false;
  let token;
  for (const line of contents.split('\n').map(line => line.trim())) {
    if (line.startsWith('[') && line.endsWith(']')) selected = line.slice(1, -1).trim() === profile;
    else if (selected && /^access_token\s*=/.test(line)) token = line.slice(line.indexOf('=') + 1).trim();
  }
  return token;
}

export async function readAppMetadata(key, config, options, signal) {
  if (!config || typeof config.profile !== 'string' || !config.profile
    || typeof config.tenant_id !== 'string' || typeof config.operator_id !== 'string'
    || (options.profile && options.profile !== config.profile)
    || (options.context && options.context !== config.context)) return;
  const url = new URL(config.make_api_origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash
    || !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) return;
  url.pathname = url.pathname.replace(/\/+$/, '') + '/api/make/meta/v1/app';
  const token = options['access-token'] || process.env.MAKE_ACCESS_TOKEN || await profileToken(config.profile);
  if (!token) return;
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
    'X-Make-Target': 'MakeService.GetResource', 'X-Make-App-Key': key, 'X-Make-Source': 'cli' };
  if (config.tenant_id) headers['X-Tenant-ID'] = config.tenant_id;
  if (config.operator_id) headers['X-Operator-ID'] = config.operator_id;
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ key }),
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  if (!response.ok) return;
  const result = await response.json();
  if (result?.code === 200 && result.data?.type === 'Make.App') return result.data;
}
