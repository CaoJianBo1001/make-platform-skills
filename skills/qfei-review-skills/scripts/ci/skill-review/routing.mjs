const shared = ['policy-business-jobs.md', 'policy-sql-queries.md', 'prompt-concurrency.md'];
const sql = 'style-sql.md';
const styles = [
  [/\.py$/, 'style-python.md'],
  [/\.java$/, 'style-java.md'],
  [/(?:\.go|(?:^|\/)go\.(?:mod|sum|work(?:\.sum)?))$/, 'style-go.md'],
  [/\.(?:[jt]sx?|[mc][jt]s)$/, 'style-ts-react-node.md'],
  [/\.(?:sql|ddl|dml)$|mapper\.xml$|(?:^|\/)(?:mappers?|mybatis)\/.*\.xml$/i, sql],
];
const makeStyles = [
  [/\.(?:ba|z)?sh$/i, 'make-shell.md'],
  [/\.css$/i, 'make-styles.md'],
  [/\.(?:avif|gif|ico|jpe?g|png|svg|webp|woff2?|ttf|otf)$/i, 'make-assets.md'],
];
const nonCode =
  /\.(?:mdx?|rst|adoc|txt|jsonc?|ya?ml|toml|xml|ini|properties|csv|html?)$|[-_]LICENSE$|(?:^|\/)(?:README|LICENSE|\.gitignore|\.editorconfig)$/i;

const makeRoot = /^(?:skills|scripts|ci)\//;
const component = 'prompt-mr-shared-component-regression.md';
// Include route definitions in the same release fingerprint as the rule text.
// RegExp instances alone would serialize to {}.
const route = (pattern) => Object.freeze({ source: pattern.source, flags: pattern.flags });
const routes = (pairs) =>
  Object.freeze(pairs.map(([pattern, name]) => Object.freeze({ ...route(pattern), name })));
export const organizationRouting = Object.freeze({
  styles: routes(styles),
  makeStyles: routes(makeStyles),
  makeRoot: route(makeRoot),
  nonCode: route(nonCode),
  shared: Object.freeze(shared),
  sql,
  component,
});

function requirements({ path, embeddedSql, sharedComponent }) {
  if (typeof path !== 'string' || !path.trim()) throw Error('missing review path');
  const makeFile = makeRoot.test(path);
  const style =
    styles.find(([pattern]) => pattern.test(path))?.[1] ??
    (makeFile ? makeStyles.find(([pattern]) => pattern.test(path))?.[1] : undefined);
  const required = new Set(['general', style ?? (nonCode.test(path) ? 'nonCode' : 'unmapped')]);
  if (embeddedSql === true) required.add(sql);
  if (style || embeddedSql === true) for (const name of shared) required.add(name);
  if (sharedComponent === true) required.add(component);
  return [...required];
}

// Only trusted change metadata can add SQL or shared component checks.
export function selectReviewRules(bundle, changes) {
  const rules = { id: bundle.id, version: bundle.version };
  const paths = changes.flatMap((change) =>
    change.previousPath && change.previousPath !== change.path
      ? [change, { ...change, path: change.previousPath }]
      : [change],
  );
  const coverage = paths.map((change) => {
    const required = requirements(change);
    const applied = [],
      missing = [];
    for (const name of required) {
      const common = name === 'general' || name === 'nonCode';
      const body = common ? bundle[name] : bundle.scoped?.[name];
      if (name === 'unmapped' || typeof body !== 'string' || !body.trim()) {
        missing.push(name);
        continue;
      }
      applied.push(name);
      if (common) rules[name] = body;
      else (rules.scoped ??= {})[name] = body;
    }
    return { path: change.path, required, applied, missing };
  });
  return { rules, coverage };
}
