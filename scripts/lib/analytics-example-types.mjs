import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// 使用与运行时验收相同的 npm exec 制品，不改动安装目录或宿主的编译配置。
export async function verifyExampleTypes(root, source) {
  const modules = resolve(root, '../..');
  const directory = await mkdtemp(join(tmpdir(), 'analytics examples '));
  try {
    await symlink(modules, join(directory, 'node_modules'), 'junction');
    const file = join(directory, 'examples.mts');
    await writeFile(file, source + `
      const distribution: import('@qfei-design/make-app-analytics').CountDistributionSpec = amountDistribution;
      const display: import('@qfei-design/make-app-analytics/echarts').ChartDisplayOptions = countDisplay;
      const week: import('@qfei-design/make-app-analytics').AnalysisTimeContext = weekPresentationProps.timeContext;
    `);
    execFileSync(process.execPath, [
      join(modules, 'typescript/bin/tsc'), '--strict', '--noEmit', '--target', 'ES2022',
      '--module', 'ESNext', '--moduleResolution', 'Bundler', file,
    ], { stdio: 'inherit' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
