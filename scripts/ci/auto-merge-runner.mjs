import { appendFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { merge, plan, target } from './auto-merge-beta.mjs';

const prefix = 'https://api.github.com/repos/' + target.repository;
const maxArchive = 16 * 1024 * 1024;

// Stream only the root summary to stdout in the read-only job. Never unpack
// files, import code, or pass the token or a signed URL to the archive reader.
const readSummary = `
import io, sys, zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    [entry] = [item for item in archive.infolist() if item.filename == "summary.json"]
    if entry.file_size > 262144:
        raise ValueError()
    sys.stdout.buffer.write(archive.read(entry))
`;

function downloadLocation(response) {
  const location = response.headers.get('location');
  if (response.status !== 302 || !location || new URL(location).protocol !== 'https:')
    throw Error('未取得 GitHub 报告下载地址');
  return location;
}

export function client(token, send = fetch) {
  const log = (message) => console.info('[beta] ' + message);
  async function request(path, body) {
    const method = body ? 'PUT' : 'GET';
    const response = await send(prefix + path, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok && !(response.status === 302 && path.endsWith('/zip')))
      throw Error(method + ' ' + path.split('?')[0] + ' HTTP ' + response.status);
    return response;
  }
  const get = async (path) => (await request(path)).json();
  async function list(path, field) {
    const rows = [];
    for (let page = 1; page <= 31; page++) {
      const data = await get(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
      const batch = field ? data[field] : data;
      if (!Array.isArray(batch)) throw Error('GitHub 列表格式错误');
      rows.push(...batch);
      if (batch.length < 100 || (field && data.total_count === rows.length)) {
        if (field && data.total_count !== rows.length) throw Error('GitHub 列表不完整');
        return rows;
      }
    }
    throw Error('超出可核验的分页范围');
  }

  async function summary(run) {
    const artifacts = await list('/actions/runs/' + run.id + '/artifacts', 'artifacts');
    const reports = artifacts.filter((a) => a.name === 'platform-ci-report-' + run.run_attempt);
    const [report] = reports;
    if (
      reports.length !== 1 ||
      report.expired !== false ||
      report.workflow_run?.id !== run.id ||
      !Number.isSafeInteger(report.id) ||
      !(report.size_in_bytes > 0 && report.size_in_bytes <= maxArchive)
    )
      throw Error('本轮 CI 报告缺失、重复、过期或过大');
    const redirect = await request('/actions/artifacts/' + report.id + '/zip');
    const location = downloadLocation(redirect);
    const response = await send(location, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error('CI 报告下载失败');
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > maxArchive) throw Error('CI 报告超出限制');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (
      length !== report.size_in_bytes ||
      report.digest !== 'sha256:' + createHash('sha256').update(bytes).digest('hex')
    )
      throw Error('CI 报告校验失败');
    const data = execFileSync('python3', ['-I', '-S', '-c', readSummary], {
      input: bytes,
      env: { PATH: process.env.PATH },
      maxBuffer: 262144,
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 10000,
    });
    return JSON.parse(data);
  }
  return {
    get,
    list,
    summary,
    log,
    merge: async (pr, sha) => (await request('/pulls/' + pr + '/merge', { sha })).json(),
  };
}

export async function runWorkflow(mode, env, send) {
  if (
    env.GITHUB_REPOSITORY !== target.repository ||
    env.GITHUB_REPOSITORY_ID !== String(target.repositoryId) ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    !['schedule', 'workflow_run'].includes(env.GITHUB_EVENT_NAME) ||
    !env.GITHUB_TOKEN
  )
    throw Error('仅允许主仓默认分支的 CI 完成事件或定时复查');
  const api = client(env.GITHUB_TOKEN, send);
  if (mode === 'plan') {
    const event = env.GITHUB_EVENT_NAME === 'schedule' ? null : JSON.parse(readFileSync(env.GITHUB_EVENT_PATH));
    const candidates = await plan(api, event);
    appendFileSync(env.GITHUB_OUTPUT, 'candidates=' + JSON.stringify(candidates) + '\n');
  } else if (mode === 'merge') {
    await merge(api, JSON.parse(env.BETA_CANDIDATE));
  } else throw Error('未知的合并任务');
}

if (import.meta.main) {
  try {
    await runWorkflow(process.argv[2], process.env);
  } catch (error) {
    // Do not print response bodies, request headers, signed links or archive contents.
    const reason = /^(GET|PUT) \/[\w/-]+ HTTP \d+$/.test(error.message) ? error.message : error.name;
    console.error('[beta] 核验或合并失败，已停止', reason);
    process.exitCode = 1;
  }
}
