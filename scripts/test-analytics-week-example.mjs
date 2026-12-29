import { verifyWeekExample } from './lib/analytics-week-example.mjs';

const root = process.env.MAKE_ANALYTICS_WEEK_PACKAGE_ROOT;
if (root) await verifyWeekExample(root, process.argv.includes('--expect-unsupported'));
else console.info('weekly example: 配置模块已执行；未提供制品目录，跳过周展示运行时验收');
