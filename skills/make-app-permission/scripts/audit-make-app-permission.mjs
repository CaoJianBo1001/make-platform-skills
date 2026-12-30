#!/usr/bin/env node
// make-app-permission contract version: 0.4.24
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { calls, closingIndex, codeMask as maskJavaScriptNonCode, escapePattern, identifier, parseCall, requiresGate, skipTypeArguments, splitTopLevel, stripComments, unwrap } from './permission-source-expressions.mjs';
import { principalFilterSignals } from './principal-filter-signals.mjs';
import { verifyFilterEvidence, verifyProjectionRoute } from './principal-filter-conformance.mjs';
import { verifyProjectionBinding, challengeConsumers } from './principal-projection.mjs';
import { RouteCoverageError, runFixedServiceConformance } from './fixed-service-conformance.mjs';
import { accessReloadRisks, normalizeRefreshAlias, runtimeEvidence } from './permission-runtime-signals.mjs';
import { blockEnd, containsScope, importedSource, importedTypeSource, matchesTableEntity, mutated, rowBinding, sameBinding, scopeAt } from './permission-source-bindings.mjs';
import { createContextCanUseResolver, navigationEvidence } from './permission-navigation-signals.mjs';
import { rowOwnerLookup, shadowed } from './permission-row-surfaces.mjs';
import { auditCreatePayloads, defaultCreateCalls } from './create-payload-signals.mjs';
import { auditScopedRouteFeedback } from './scoped-route-feedback-audit.mjs';
import { auditAdministratorFeedback } from './administrator-feedback-audit.mjs';
import { runAdministratorFeedbackConformance } from './administrator-feedback-conformance-suite.mjs';
import { auditReadOnlyWriteSurface, maskTypeDeclarations, permissionKeyBindings } from './readonly-write-surface-audit.mjs';
import { parsePermissionAuditConfig } from './permission-audit-config.mjs';

const USAGE = `Usage:
  node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>" [--config <json-file>] [--feedback-adapter <host-module>] [--filter-adapter <host-module>] [--fixed-service-adapter <host-module>] [--strict-warnings]

Checks Make App single-app permission enforcement, including record operations and operation-specific field states.
Adapter options execute trusted host modules.
Use --filter-adapter for a fixed IAM filter. A wildcard projection can run isolated checks before captures are available (REVIEW_REQUIRED). Passing requires paired evidence.
Use --fixed-service-adapter only for an isolated fixed-page harness. --strict-warnings fails on any unresolved warning.
This audit does not replace Service/UI tests.`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}

const positional = [];
const fileOptions = new Map([
  ['--config', 'JSON file'],
  ['--filter-adapter', 'host module'],
  ['--feedback-adapter', 'host adapter module'],
  ['--fixed-service-adapter', 'host adapter module'],
]);
const options = new Map();
let strictWarnings = false;
for (let i = 0; i < args.length; i++) {
  const option = args[i];
  if (fileOptions.has(option)) {
    const value = args[++i];
    if (value?.startsWith('-')) failUsage(option + ' requires a file');
    if (!value || options.has(option)) failUsage(option + ' requires one ' + fileOptions.get(option));
    options.set(option, value);
  } else if (option === '--strict-warnings') {
    if (strictWarnings) failUsage('Duplicate --strict-warnings');
    strictWarnings = true;
  } else if (option.startsWith('-')) failUsage('Unknown audit option: ' + option);
  else positional.push(option);
}
const configFile = options.get('--config');
const feedbackAdapter = options.get('--feedback-adapter');
const filterAdapter = options.get('--filter-adapter');
const fixedAdapter = options.get('--fixed-service-adapter');
if (positional.length > 1) failUsage('Expected one project root');
const root = path.resolve(positional[0] || process.cwd());
if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) failUsage(`Project root does not exist or is not a directory: ${root}`);
const config = readConfig(configFile);
const readErrors = [];
const uiFiles = sourceRoots(config.uiRoots, ['apps/ui/src', 'apps/ui', 'ui/src', 'src']).flatMap(collectSourceFiles);
const sharedUiRuntimeFiles = config.sharedRoots
  ? sourceRoots(config.sharedRoots, []).flatMap(collectSourceFiles)
  : collectExistingSourceFiles(['apps/packages/permission-runtime/src', 'packages/permission-runtime/src']);
const uiRuntimeFiles = [...new Set([...uiFiles, ...sharedUiRuntimeFiles])].filter(isRuntimeSourceFile);
const serviceFiles = sourceRoots(config.serviceRoots, ['apps/service/src', 'apps/service', 'service/src', 'server/src']).flatMap(collectSourceFiles).filter(isRuntimeSourceFile);
// Read one immutable snapshot. Feedback, read-only surface, and fixed-service checks need the
// original raw source. Permission checks also use a symbol-normalized view.
const {refreshPermissions, ...otherSymbols} = config.symbols ?? {};
const aliases = new Map(Object.entries(otherSymbols).map(([role, name]) => [name, role]));
const uiEntries = uiRuntimeFiles.map(file => ({file: path.relative(root, file), source: readFile(file)}));
const rawService = serviceFiles.map(file => readFile(file));
const uiSources = uiEntries.map(entry => normalizeSymbols(entry.source));
const uiRuntimeText = uiSources.join('\n');
const serviceText = rawService.map(normalizeSymbols).join('\n');
const {signals, pending, surfaces} = runtimeEvidence(uiSources, uiRuntimeFiles);
const failures = [];
const warnings = [];
const reviews = [];
const recordWriteMode = config.recordWriteMode ?? 'read-write';
let readOnlyStatus = 'NOT_REQUESTED';
let verifiedReadOnly = false;
let waiveWriteExistence = false;
let readOnlySummary;
let createSummary;
const createCalls = [...defaultCreateCalls.filter(call=>!config.createCalls?.some(configured=>configured.name === call.name)),...(config.createCalls ?? [])];
const payloads = auditCreatePayloads(uiSources,createCalls);
const serviceSources = rawService.map(stripComments);
const boundTargets = [];
const findings = serviceSources.flatMap((source,index) => principalFilterSignals(source,
  name=>importedSource(serviceSources,serviceFiles,source,name),
  {
    resolveTypeImport: name => importedTypeSource(serviceSources, serviceFiles, source, name),
    observeTarget: bound => boundTargets.push(bound),
    serviceSources,serviceFiles,
  })
  .map(signal => ({ ...signal, sourceIndex:index, file: path.relative(root, serviceFiles[index])+':'+signal.line })));
const candidate = findings.length === 1 && findings[0].kind === 'literal' ? findings[0] : null;

checkSourceRoots();
checkReadOnlyWriteSurface();
const proof = await checkFixedService();
// Only the checks that can consume fixed-page evidence are dependent.
// The preflight failure always remains in failures and blocks the audit.
const dependent = proof.coverageBlocked ? [] : failures;
checkServiceContract();
await checkPrincipalFilters();
checkUiContract();
await checkAdministratorFeedback();
warnings.push(...auditScopedRouteFeedback(uiEntries));

if (strictWarnings && warnings.length) failures.push('strict_warnings: unresolved permission audit warnings');
printResult();
process.exit(failures.length > 0 ? 1 : reviews.length > 0 ? 2 : 0);

function isExecutableCodeFile(file) {
  return /\.(?:[cm]?[jt]s|[jt]sx|vue|svelte)$/i.test(file);
}

function stripAmbientDeclareStatements(code) {
  const mask = maskJavaScriptNonCode(code);
  const chars = code.split('');
  const blank = (start, end) => {
    for (let i = start; i < end; i++) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
    }
  };
  const declRe = /(?:^|[;\n}])([ \t]*(?:export\s+)?declare\s+(?:abstract\s+)?(const\s+enum|const|let|var|function|class|enum|namespace|module|global)\b)/g;
  for (const match of mask.matchAll(declRe)) {
    const start = match.index + match[0].length - match[1].length;
    const kind = match[2].replace(/^const\s+enum$/, 'enum');
    const isBlockKind = ['class', 'enum', 'namespace', 'module', 'global'].includes(kind);
    const isFunctionKind = kind === 'function';
    let cursor = match.index + match[0].length;
    let depth = 0;
    let angleDepth = 0;
    let seenFunctionParams = false;
    let lineStart = start;
    let lastNonEmptyLine = '';
    while (cursor < mask.length) {
      const ch = mask[cursor];
      if (ch === '{') {
        const close = closingIndex(code, cursor);
        if (close >= 0) {
          cursor = close + 1;
          if (isBlockKind && depth === 0 && angleDepth === 0) break;
          continue;
        }
      }
      if ('(['.includes(ch)) {
        if (isFunctionKind && ch === '(' && depth === 0 && angleDepth === 0) seenFunctionParams = true;
        depth++;
      } else if (')]'.includes(ch)) depth = Math.max(0, depth - 1);
      else if (ch === '<' && mask[cursor + 1] !== '=' && mask[cursor + 1] !== '<') angleDepth++;
      else if (ch === '>' && mask[cursor - 1] !== '=' && angleDepth > 0) angleDepth--;
      else if (depth === 0 && angleDepth === 0 && ch === ';') {
        cursor++;
        break;
      } else if (depth === 0 && angleDepth === 0 && ch === '\n') {
        const currentLine = mask.slice(lineStart, cursor).trimEnd();
        if (currentLine.trim().length > 0) lastNonEmptyLine = currentLine;
        const rest = mask.slice(cursor + 1);
        const nextNonEmpty = rest.match(/^[ \t]*(?:\r?\n[ \t]*)*([^\r\n]*)/)?.[1]?.trimStart() ?? '';
        const stillIncompleteHeader = isBlockKind || (isFunctionKind && !seenFunctionParams);
        const continuesFromCurrent = /(?:[:=|&,<+?]|=>)$/.test(lastNonEmptyLine)
          || /(?:^|[^.\w$])(?:extends|implements|infer|keyof|typeof|readonly|unique|asserts|is|new|abstract|async|function|class|enum|namespace|module|global|const|let|var)$/.test(lastNonEmptyLine);
        const continuesOnNext = /^(?:[|&?:.>]|\b(?:extends|implements|is)\b)/.test(nextNonEmpty);
        if (!stillIncompleteHeader && !continuesFromCurrent && !continuesOnNext) break;
        lineStart = cursor + 1;
      }
      cursor++;
    }
    blank(start, cursor);
  }
  return chars.join('');
}

function stripNonRuntimeTypeAndEmptyModuleSyntax(source, file) {
  let code = maskTypeDeclarations(stripComments(source ?? ''), file);
  code = stripAmbientDeclareStatements(code);
  code = code
    .replace(/\bimport\s+type\s+[\s\S]*?from\s*(['"])[^'"]+\1\s*;?/g, ' ')
    .replace(/\bimport\s*\{(?:\s*type\s+[^,}]+,?)+\s*\}\s*from\s*(['"])[^'"]+\1\s*;?/g, ' ')
    .replace(/\bexport\s+type\s+\*(?:\s+as\s+[A-Za-z_$][\w$]*)?\s+from\s*(['"])[^'"]+\1\s*;?/g, ' ')
    .replace(/\bexport\s+type\s*\{[^}]*\}(?:\s*from\s*(['"])[^'"]+\1)?\s*;?/g, ' ')
    .replace(/\bexport\s*\{(?:\s*type\s+[^,}]+,?)+\s*\}(?:\s*from\s*(['"])[^'"]+\1)?\s*;?/g, ' ')
    .replace(/\bexport\s*\{\s*\}\s*;?/g, ' ')
    .replace(/['"](?:use strict|use client|use server)['"]\s*;?/g, ' ')
    .replace(/[;\s]+/g, '');
  return code;
}

function hasExecutableSource(files, sources) {
  return files.some((file, index) =>
    isExecutableCodeFile(file)
    && stripNonRuntimeTypeAndEmptyModuleSyntax(sources[index] ?? '', file).length > 0);
}

function checkReadOnlyWriteSurface() {
  if (recordWriteMode !== 'read-only') return;
  const uiAppFiles = uiFiles.filter(isRuntimeSourceFile);
  const uiAppSources = uiAppFiles.map(file => uiEntries[uiRuntimeFiles.indexOf(file)]?.source ?? '');
  const hasUiRuntime = hasExecutableSource(uiAppFiles, uiAppSources);
  const hasServiceRuntime = hasExecutableSource(serviceFiles, rawService);
  if (!hasUiRuntime || !hasServiceRuntime || readErrors.length > 0) {
    readOnlyStatus = 'REJECTED_MISSING_SOURCE';
    readOnlySummary = 'record write mode: read-only REJECTED (missing, empty, or unreadable UI/Service runtime sources)';
    return;
  }
  // Always scan RAW production sources (never symbol-normalized UI text) so config.symbols
  // cannot mask mutation calls such as createRecord.
  const serviceEntries = serviceFiles.map((file, index) => ({
    file: path.relative(root, file),
    source: rawService[index],
  }));
  const surface = auditReadOnlyWriteSurface(uiEntries, serviceEntries);
  readOnlyStatus = surface.status;
  if (surface.status === 'VERIFIED_READ_ONLY') {
    verifiedReadOnly = true;
    waiveWriteExistence = true;
    readOnlySummary = 'record write mode: read-only (verified zero business record write surfaces: ui=0, service=0)';
    return;
  }
  if (surface.status === 'UNPROVEN') {
    waiveWriteExistence = true;
    readOnlySummary = `record write mode: read-only UNPROVEN (unverified write candidates: ui=${surface.uiUnproven.length}, service=${surface.serviceUnproven.length}; review required — not a pass)`;
    for (const candidateItem of surface.unproven) {
      reviews.push(
        `read_only_write_surface_unproven: ${candidateItem.file}:${candidateItem.line}: ${candidateItem.detail}; cannot auto-verify read-only mode without proving this boundary does not write business records`,
      );
    }
    return;
  }
  readOnlySummary = `record write mode: read-only REJECTED (detected business record write surfaces: ui=${surface.uiFindings.length}, service=${surface.serviceFindings.length})`;
  for (const finding of surface.findings) {
    failures.push(
      `read_only_host_has_write_surface: ${finding.file}:${finding.line}: ${finding.detail}; strict read-only mode requires zero business-record write paths in UI and Service`,
    );
  }
}

async function checkFixedService() {
  if (!fixedAdapter) return {};
  console.log('fixed-service conformance: checking mounted routes, access recovery and actual create call');
  try {
    const call = payloads.sites[0];
    if (payloads.checked !== 1 || payloads.reviews.length || call.origin === 'missing argument') {
      throw new Error('unbound create');
    }
    const site = {file:uiRuntimeFiles[call.fileIndex],property:call.property,
      line:uiSources[call.fileIndex].slice(0,call.index).split('\n').length};
    const adapter = await import(pathToFileURL(path.resolve(root,fixedAdapter)).href);
    const pages = uiEntries.map(entry => entry.source);
    const scope=findings.length===1 && findings[0].configured && !filterAdapter ? findings[0] : undefined;
    const result = await runFixedServiceConformance(adapter, {
      scopeSite:scope && {file:serviceFiles[scope.sourceIndex],line:scope.line},
      sources: [...pages, ...rawService], pages, pageFiles:uiRuntimeFiles, site, expression: candidate?.expression,
    });
    const iam=result.projectionObserved || candidate ? 'filtered IAM' : 'scope-only IAM';
    console.log('mounted scenarios only: '+iam+' observed, cross-page navigation and row replacement checked');
    if(result.scopeBound!==false) {
      console.log('fixed-service conformance: gateway, createFields, create, routes, navigation, read revoke and schema refresh passed');
    }
    console.log('record deletion: '+(result.noDelete ? 'absent in source and mounted routes, DELETE rejected' : 'static checks required'));
    return result;
  } catch (error) {
    if(error instanceof RouteCoverageError) {
      const site=error.cause?.site;
      const where=site ? ' ('+path.relative(root,site.file)+':'+site.line+')' : '';
      failures.push('fixed_service_conformance_failed: fixed route coverage unproven; behavior checks not run'+where);
      return {coverageBlocked:true};
    }
    failures.push('fixed_service_conformance_failed: verify the trusted module, fixed routes, single create site, IAM and Schema, denied requests and recovery');
    return {};
  }
}

async function checkAdministratorFeedback() {
  const result = auditAdministratorFeedback(uiEntries);
  if (!result.detected && !feedbackAdapter) return;
  if (!feedbackAdapter) {
    failures.push(...result.failures);
    failures.push('administrator_feedback_behavior_missing: permission notices require --feedback-adapter <host-module>; source keywords or package verification cannot prove host contact wiring');
    return;
  }
  const absolute = path.resolve(root, feedbackAdapter);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
    failures.push('administrator_feedback_adapter_missing: the configured host adapter must be an existing file');
    return;
  }
  try {
    const adapter = await import(pathToFileURL(absolute).href);
    if (typeof adapter.mountAdministratorFeedback !== 'function') throw new Error('export mountAdministratorFeedback from a thin production-UI adapter');
    const report = await runAdministratorFeedbackConformance(adapter.mountAdministratorFeedback);
    if (report.failures.length) {
      failures.push(...result.failures);
      failures.push(...report.failures.map(failure => `administrator_feedback_behavior_failed: ${failure}`));
    } else {
      console.log(`administrator feedback conformance: ${report.passed}/${report.total} passed`);
    }
  } catch (error) {
    failures.push(`administrator_feedback_adapter_invalid: ${error.message}`);
  }
}

function checkSourceRoots() {
  for (const err of readErrors) {
    failures.push(`source_file_unreadable: ${err}`);
  }
  const uiAppFiles = uiFiles.filter(isRuntimeSourceFile);
  const uiAppSources = uiAppFiles.map(file => uiEntries[uiRuntimeFiles.indexOf(file)]?.source ?? '');
  if (uiAppFiles.length === 0 || !hasExecutableSource(uiAppFiles, uiAppSources)) {
    failures.push('no_ui_source: cannot find non-empty UI runtime source under apps/ui/src, apps/ui, ui/src, or src');
  }
  if (serviceFiles.length === 0 || !hasExecutableSource(serviceFiles, rawService)) {
    failures.push('no_service_source: single-app permission enforcement requires a non-empty Service proxy to Make IAM');
  }
}

function checkServiceContract() {
  if (!serviceText) return;

  if (!/principal\/permission/.test(serviceText)) {
    failures.push('service_permission_route_missing: Service must expose /principal/permission, normally /api/make/app/principal/permission');
  }
  if (!/\/api\/make\/app\b/.test(serviceText) && /principal\/permission/.test(serviceText)) {
    warnings.push('published_permission_prefix_not_obvious: could not find /api/make/app prefix for the published permission route');
  }
  if (!/\/iam\/v1\/principal\/permission/.test(serviceText)) {
    failures.push('iam_upstream_path_missing: Service must call Make IAM /iam/v1/principal/permission through make-gateway');
  }
  const iamUpstreamPaths = serviceText.matchAll(
    /(?:https?:\/\/[^/\s'"`]+)?(\/(?:api\/)?make\/iam\/v1\/principal\/permission)/g,
  );
  if ([...iamUpstreamPaths].some(([, upstreamPath]) => upstreamPath.startsWith('/make/'))) {
    failures.push('iam_upstream_wrong_make_scope: IAM principal permission must use /api/make/iam/v1/principal/permission, not /make/iam/v1/principal/permission');
  }
  if (/(?:makeIamGatewayScope|iamGatewayScope|IAM_SCOPE)\s*=\s*[`'"]\/make[`'"]/.test(serviceText)) {
    failures.push('iam_upstream_wrong_make_scope: IAM gateway scope must be /api/make, not /make');
  }
  if (!/\/api\/make\b/.test(serviceText) || !/(makeIamGatewayScope|IAM_SCOPE|gatewayScope|api\/make)/.test(serviceText)) {
    warnings.push('iam_api_make_scope_not_obvious: could not find an explicit /api/make scope for IAM upstream');
  }
  const joined = boundTargets.length > 0 && boundTargets.every(Boolean);
  if (!proof.gateway && ((!joined && !/MakeService\.GetResource/.test(serviceText)) || !/X-Make-Target/i.test(serviceText))) {
    dependent.push('iam_target_header_missing: verify X-Make-Target: MakeService.GetResource on the actual IAM request');
  }
  if (!/meta\/app/.test(serviceText) || !/appKey/.test(serviceText)) {
    failures.push('app_scope_missing: Service must build scope make://<tenantId>/meta/app/<appKey>');
  }
  if (hasUpstreamPlatformPermissionFilter(serviceText)) {
    failures.push('upstream_platform_permission_filter: App-scoped IAM requests must not filter on make.platform.* permission keys');
  }
  if (!/(cookie|authorization)/i.test(serviceText)) {
    warnings.push('login_context_forwarding_not_obvious: could not find Cookie or Authorization forwarding in Service IAM code');
  }
  if (!/(x-forwarded-host|X-Forwarded-Host)/i.test(serviceText)) {
    warnings.push('forwarded_host_not_obvious: could not find forwarded host handling for gateway calls');
  }
  if (!waiveWriteExistence && !/createFields/.test(serviceText)) {
    failures.push('create_fields_contract_missing: Service schema normalization must preserve createFields independently from visible fields');
  }
  if (/createFields\s*:\s*[^,;\n]*(?:\?\?|\|\|)\s*(?:[^,;\n]*\.)?fields\b/.test(serviceText)) {
    failures.push('create_fields_fallback_to_visible_fields: missing createFields must be empty, not fall back to fields');
  }
}

async function checkProjection(finding) {
  const where=finding.file;
  if(!filterAdapter || !proof.projectionObserved) {
    reviews.push('permission_filter_requires_review: '+where+': require fixed-page wire observation and an independent filter adapter');
    return;
  }
  // A correctly formed request does not prove that the upstream filter
  // preserves all grants. Only versioned production pairs can finish the gate.
  let stage='binding';
  try {
    const adapter=await import(pathToFileURL(path.resolve(root,filterAdapter)).href);
    const sources=[...serviceSources,...uiEntries.map(entry=>stripComments(entry.source))];
    verifyProjectionBinding(finding,proof,adapter,sources);
    const {expression,keys}=finding;
    console.log('permission filter binding: '+keys.length+' operations, '+expression.split(',').length+' projected keys; source and fixed-page wire match');
    stage='route';
    const success={code:200,data:{scope:proof.scope,principal:'user:fixture',permissions:[]}};
    await verifyProjectionRoute(adapter.exerciseRoute,adapter.routeTarget,expression,success);
    stage='consumers';
    await challengeConsumers(keys,proof.scope,adapter.decisions);
    console.log('permission filter checks: route, errors and isolated consumer controls passed');
    stage='evidence';
    const current=structuredClone(await adapter.currentTarget());
    if(current===undefined) {
      reviews.push('permission_filter_requires_review: '+where+': missing independently versioned IAM and policy targets and full/filtered captures; include empty grants, wildcard denials and multi-valued field access');
      return;
    }
    if(current.scope!==proof.scope || current.gatewayOrigin!==adapter.routeTarget.gatewayOrigin ||
      current.appOrigin!==adapter.routeTarget.appOrigin)throw new Error('target changed');
    await verifyFilterEvidence(adapter,expression,proof.scope,keys,current);
    console.log('permission filter conformance: PASS');
  } catch {
    failures.push('permission_filter_'+stage+'_failed: '+where+': verify the bound source, route, consumers and versioned full/filtered evidence');
  }
}

async function checkPrincipalFilters() {
  if(findings.length===1 && findings[0].kind==='projection')return checkProjection(findings[0]);
  // A fixed-page challenge verifies only the wire shape. Even an IAM handler
  // missed by static discovery still needs independent decision evidence.
  if (proof.projectionObserved && !findings.length) {
    reviews.push('permission_filter_requires_review: observed wildcard projection without a bound production filter — prove IAM decisions, field states, wildcard denials and error paths equivalent');
  }
  if (!findings.length && /permissionKey\s+in\s+\[/.test(serviceText) && !/permissionKeys/.test(serviceText)) {
    warnings.push('permission_filter_maybe_defaulted: unbound permission expression, verify the actual IAM request');
  }
  if (filterAdapter && !findings.length) {
    failures.push('permission_filter_not_bound: no matching production IAM request');
  }
  if (proof.scopeBound!==undefined) {
    const where=findings[0].file;
    if (proof.scopeBound) console.log('scope-only IAM deployment and authenticated tenant bound at '+where);
    else failures.push('fixed_service_conformance_failed: '+where+': verify the principal route, authenticated tenant, deployment App and source map');
    return;
  }
  for (const finding of findings) {
    if (finding.kind === 'untrusted') {
      failures.push('untrusted_permission_filter: ' + finding.file + ': never take IAM scope, keys or expressions from browser input');
    } else if (!filterAdapter || !candidate) {
      const evidence = finding.kind === 'literal' ? ' — prove IAM decisions, field states, wildcard denials and error paths equivalent' : '';
      reviews.push('permission_filter_requires_review: ' + finding.file + ': ' + finding.reason + evidence);
    }
  }
  if (!candidate || !filterAdapter || failures.length) return;
  console.log('permission filter conformance: checking production request and paired responses');
  try {
    const adapter = await import(pathToFileURL(path.resolve(root, filterAdapter)).href);
    await verifyFilterEvidence(adapter, candidate.expression, proof.scope);
    console.log('permission filter conformance: PASS');
  } catch {
    failures.push('permission_filter_evidence_failed: verify the production route, target revisions and full versus filtered IAM results');
  }
}

function hasUpstreamPlatformPermissionFilter(source) {
  const platformPermissionKey = String.raw`['\"\x60]make\.platform(?:\.[^'\"\x60]+)?['\"\x60]`;
  const hasInlineFilter = new RegExp(
    String.raw`\bpermissionKeys?\s*:\s*\[[^\]]*${platformPermissionKey}`,
    's',
  ).test(source)
    || new RegExp(
      String.raw`\b(?:body|payload|request)\s*\.\s*permissionKeys?\s*=\s*\[[^\]]*${platformPermissionKey}`,
      's',
    ).test(source)
    || new RegExp(
      String.raw`\bpermissionKey\s+in\s+\[[^\]]*${platformPermissionKey}`,
      's',
    ).test(source);
  if (hasInlineFilter) return true;

  const platformPermissionAliases = [...source.matchAll(new RegExp(
    String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\[[^\]]*${platformPermissionKey}`,
    'gs',
  ))].map((match) => match[1]);
  return platformPermissionAliases.some((alias) =>
    new RegExp(
      String.raw`\b(?:body|payload|request)\s*=\s*\{[^{}]{0,500}?\bpermissionKeys?\s*:\s*${alias}\b`,
      's',
    ).test(source)
    || new RegExp(
      String.raw`\b(?:body|payload|request)\s*\.\s*permissionKeys?\s*=\s*${alias}\b`,
      's',
    ).test(source));
}

function checkUiContract() {
  if (!uiRuntimeText) return;

  if (!/principal\/permission/.test(uiRuntimeText)) {
    failures.push('ui_permission_api_missing: UI must call the Service principal permission endpoint');
  }
  if (!/(PermissionProvider|MdmPermissionProvider)/.test(uiRuntimeText)) {
    failures.push('permission_provider_missing: UI must provide app-level permission context after auth');
  }
  if (!/refreshPermissions/.test(uiRuntimeText) && !signals.refresh) {
    failures.push('refresh_permissions_missing: verify refreshPermissions for explicit access recovery. Ordinary list refresh must reuse current access.');
  }
  checkProviderOrder();
  for (const [index, source] of uiSources.entries()) {
    for (const risk of accessReloadRisks(source)) {
      reviews.push(`access_reload_requires_review: ${path.relative(root, uiRuntimeFiles[index])}: ${risk}. Verify actual permission and Schema counts on A -> B -> A and explicit recovery.`);
    }
  }

  for (const key of waiveWriteExistence ? ['read'] : ['read', 'create', 'update', 'delete']) {
    if (key === 'delete' && proof.noDelete) continue;
    if (!new RegExp(`data\\.record\\.${key}`).test(uiRuntimeText)) {
      (key==='delete' ? dependent : failures).push(`operation_key_missing_${key}: UI permission model must include data.record.${key}`);
    }
  }
  if (!/meta\.entity\.read/.test(uiRuntimeText)) {
    failures.push('entity_metadata_permission_key_missing: UI permission model must include meta.entity.read for entity navigation and routes');
  }
  if (!/meta\.field\.read/.test(uiRuntimeText)) {
    failures.push('field_permission_key_missing_read: UI permission model must include meta.field.read');
  }

  if (!/(canUseEntityOperation|canUse.*Operation|has.*Permission)/.test(uiRuntimeText)) {
    failures.push('operation_helper_missing: UI must have a helper to evaluate entity operation permission');
  }
  if (!/(canReadEntityField|visibleFieldsForEntity|visibleFieldKeys|META_FIELD_READ|meta\.field\.read)/.test(uiRuntimeText)) {
    failures.push('field_visibility_helper_missing: UI must evaluate field visibility from meta.field.read');
  }
  if (!waiveWriteExistence && !/(canUpdateEntityField|editableFieldKeysForEntity|editableFieldNames|DATA_RECORD_UPDATE|data\.record\.update)/.test(uiRuntimeText)) {
    failures.push('field_edit_helper_missing: UI must evaluate field editability from the record operation and fieldAccess');
  }
  if (uiSources.flatMap((source, index) => extractNamedFunctionSources(source, 'canUpdateEntityField', uiRuntimeFiles[index])).some(hasMetadataUpdateCall)) {
    failures.push('business_field_edit_uses_metadata_update: business field edit must use the record update operation and its fieldAccess, without metadata fallback grants');
  }
  if (!waiveWriteExistence && !/(canCreateEntityField|creatableFieldKeysForEntity)/.test(uiRuntimeText)) {
    failures.push('create_field_permission_helper_missing: UI must evaluate create fields from data.record.create and createFields');
  }
  if (
    ['canUseEntityOperation', 'canCreateEntityField', 'canReadEntityField', 'canUpdateEntityField']
      .some((functionName) => namedFunctionAlwaysReturnsTrue(uiRuntimeText, functionName))
  ) {
    failures.push('permission_helper_unconditional_allow: permission helpers must evaluate current access instead of returning true unconditionally');
  }
  const stringificationFiles = findFieldAccessStateStringificationFiles(uiEntries);
  if (stringificationFiles.length > 0) {
    failures.push(
      `field_access_state_stringified: validate fieldAccess members explicitly; preserve supported array semantics instead of coercing arrays to text (${stringificationFiles.join(', ')})`,
    );
  }
  const createFieldHelperSources = uiSources.flatMap((source, index) =>
    extractNamedFunctionSources(source, 'canCreateEntityField', uiRuntimeFiles[index]));
  const realCreateFieldHelpers = createFieldHelperSources.filter(fn => !isFailClosedFalseHelper(fn));
  const validCreateFieldHelpers = realCreateFieldHelpers.filter(
    fn => hasNonDiagnosticPermissionKey(fn, /^(?:DATA_RECORD_CREATE|(['"`])data\.record\.create\1)$/),
  );
  const hasBrokenCreateFieldHelper = realCreateFieldHelpers.some(
    fn => !hasNonDiagnosticPermissionKey(fn, /^(?:DATA_RECORD_CREATE|(['"`])data\.record\.create\1)$/)
      && !isSelfDelegatingHelper(fn, 'canCreateEntityField'),
  );
  if ((!waiveWriteExistence && validCreateFieldHelpers.length === 0)
    || (realCreateFieldHelpers.length > 0 && (validCreateFieldHelpers.length === 0 || hasBrokenCreateFieldHelper))) {
    failures.push('create_field_permission_key_missing: create-field permission must use data.record.create');
  }
  if (createFieldHelperSources.some(fn => hasNonDiagnosticPermissionKey(fn, /^(?:META_FIELD_(?:CREATE|UPDATE)|(['"`])meta\.field\.(?:create|update)\1)$/))) {
    failures.push('create_field_permission_uses_wrong_field_dimension: metadata field operations do not grant record creation');
  }
  if (!waiveWriteExistence && !proof.createFields && !/createFields/.test(uiRuntimeText)) {
    dependent.push('create_fields_contract_missing: UI schema and create form must preserve and consume createFields');
  }
  if (/createFields\s*(?:\?\?\s*|\|\|\s*)(?:[^;\n]*\.)?fields\b/.test(uiRuntimeText)) {
    failures.push('create_fields_fallback_to_visible_fields: missing createFields must produce an empty create form');
  }
  if (hasEditableFieldsRuntimeConsumption(uiRuntimeText)) {
    failures.push('create_form_uses_editable_fields: create forms must use createFields, not editableFields');
  }
  if (/\b(?:createFormFields|writableFormFields)\s*=\s*(?:visibleFields|editableFields|updateEditableFields)\b/.test(uiRuntimeText)) {
    failures.push('create_form_uses_visible_fields: create form fields must derive from createFields, not visible/editable fields');
  }
  if (/\btarget\w*(?:Display)?Fields\s*=\s*[^;\n]*\bcreateFields\b/i.test(uiRuntimeText)) {
    failures.push('lookup_target_uses_create_fields: Lookup target display fields must come from visible fields, not target createFields');
  }
  const actionBlocks = extractDirectBraceBlocks(uiRuntimeText);
  if (hasRecordEntryEditableFieldCountGate(uiRuntimeText, actionBlocks, {
    actionKeyPattern: '(?:create|new)',
    fieldOperationPattern: 'canCreate\\w*(?:Cell|Field)\\w*',
    jsxEntryPattern: 'onCreate',
    operationPattern: 'canCreate\\w*',
  })) {
    failures.push('create_entry_depends_on_editable_fields: create entry must depend on data.record.create only');
  }
  if (/\bonCreate\s*=\s*\{[^}]{0,1000}\b(?:creatable\w*|createFormFields|createSchemaFields)\s*\.\s*(?:length|size)/is.test(uiRuntimeText)) {
    failures.push('create_entry_depends_on_creatable_fields: create entry must depend on data.record.create only');
  }
  if (hasRecordEntryEditableFieldCountGate(uiRuntimeText, actionBlocks, {
    actionKeyPattern: 'edit',
    fieldOperationPattern: '(?:canUpdate|canEdit)\\w*(?:Cell|Field)\\w*',
    jsxEntryPattern: 'onEdit',
    operationPattern: '(?:canUpdate\\w*|canEdit\\w*)',
  })) {
    failures.push('edit_entry_depends_on_editable_fields: edit entry must depend on data.record.update only');
  }
  const navigation = navigationEvidence(uiSources.map((source, index) => ({
    source, file: uiRuntimeFiles[index], surfaces: surfaces[index],
  })));
  const location = ({file, line}) => path.relative(root, file) + ':' + line;
  for (const site of navigation.unverified) {
    failures.push('entity_navigation_flow_unverified: ' + location(site) + ': verify ' +
      site.props.join(', ') + ' through to rendered entries; a separate filtered collection cannot prove meta.entity.read for this menu');
  }
  if (!proof.routes && !hasRouteGuardSignal(uiRuntimeText)) {
    dependent.push('route_guard_missing: UI must block direct URL access to schema-missing objects and unauthorized fixed routes');
  }
  if (!proof.routes && !hasEntityRouteGuardSignal(uiRuntimeText)) {
    dependent.push('entity_route_not_gated_by_meta_entity_read: dynamic entity routes must require meta.entity.read');
  }
  if (navigation.missingGates.length || (!navigation.unverified.length && !navigation.verified
    && (navigation.hasEntries || (!proof.navigation && !signals.navigation)))) {
    const sites=navigation.missingGates.map(location);
    failures.push('entity_navigation_not_gated_by_meta_entity_read: '+(sites.length ? sites.join(', ')+': ' : '')
      +(proof.navigation ? 'unproven menu binding at this source site — ' : '')
      +'verify meta.entity.read at the rendered entity navigation, including its final targets');
  }
  if (!hasReadGateSignal(uiRuntimeText)) {
    failures.push('read_gate_missing: list/detail loading must be gated by data.record.read');
  }
  if (hasRecordReadGatedTableHeaders(uiRuntimeText)) {
    failures.push('table_headers_tied_to_record_read: authorized columns must derive from meta.field.read; replace denied business content rather than emptying its columns');
  }
  if (!signals.rows && !pending.some(tags=>tags.length) && !proof.revoke) {
    dependent.push('record_rows_not_cleared_on_read_revoke: denied data.record.read must render an empty row set and clear cached record values');
  }
  checkRowSites();
  if (!waiveWriteExistence) {
    if (!/DATA_RECORD_CREATE|data\.record\.create/.test(uiRuntimeText) || !/(onCreate|openCreate|canCreate)/.test(uiRuntimeText)) {
      failures.push('create_gate_missing: create entry/handler must be gated by create permission');
    }
    if (!/DATA_RECORD_UPDATE|data\.record\.update/.test(uiRuntimeText) || !/(onEdit|openEdit|canUpdate|onCellEditCommit)/.test(uiRuntimeText)) {
      failures.push('update_gate_missing: edit/cell edit must be gated by update permission');
    }
    const deleteControl = /(onDelete|deleteRecord|canDelete)/.test(uiRuntimeText);
    if (!deleteControl && !/['"]DELETE['"]|\bDeleteResource\b/.test(uiRuntimeText + '\n' + serviceText)) {
      if (!proof.noDelete) dependent.push('delete_surface_unverified: no recognized delete operation; verify UI and Service absence with negative tests, do not add a delete action or grant just for audit');
    } else if (!deleteControl || !/DATA_RECORD_DELETE|data\.record\.delete/.test(uiRuntimeText)) {
      failures.push('delete_gate_missing: verify the delete entry and submission require data.record.delete');
    }
    if (!/(filter.*Editable|editableFieldNames|editableFieldKeys|hiddenFields|formModel\.fields)/is.test(uiRuntimeText)) {
      failures.push('payload_field_filter_not_obvious: form/custom-page submit payload must filter unauthorized fields');
    }
    const behavioral = proof.createSite ? payloads.failures.length : 0;
    createSummary = `create calls: checked=${payloads.checked}; filtered=${payloads.checked - payloads.failures.length - payloads.reviews.length}; unproven=${payloads.failures.length-behavioral}; review=${payloads.reviews.length}`;
    if (proof.createSite) createSummary += '; behavioral='+behavioral;
    for (const call of config.createCalls ?? []) {
      if (!payloads.recognizedNames.includes(call.name)) failures.push(`configured_create_call_not_found: ${call.name} must identify an actual production call`);
    }
    if (!payloads.checked) {
      failures.push('create_call_not_recognized: no production create call was recognized; check source roots and configure createCalls for the actual create boundary before reviewing payload filtering');
    } else if (payloads.failures.length && !proof.createSite) {
      dependent.push('create_payload_filter_not_obvious: the recognized create calls include payloads whose allowlisted source could not be proved locally');
      for (const call of payloads.failures) {
        const line = uiSources[call.fileIndex].slice(0,call.index).split('\n').length;
        dependent.push(`create_payload_unverified_call: ${path.relative(root,uiRuntimeFiles[call.fileIndex])}:${line}: ${call.name}: payload argument[${call.argument}] (${call.origin})${call.property ? ` property ${call.property}` : ''} source unproven; raw inputs, imported builders and cross-callback sources require production-call evidence; this is not proof of an authorization defect`);
      }
    }
    for (const call of payloads.reviews) reviews.push(`create_payload_branch_requires_review: ${path.relative(root,uiRuntimeFiles[call.fileIndex])}: ${call.name} consumes a filtered payload plus an unproven branch or transform; verify its production inputs and outgoing fields with host tests`);
  }
  if (!/refreshPermissions[\s\S]{0,500}(refresh|loadPage|fetch|close)/.test(uiRuntimeText) && !signals.refresh) {
    warnings.push('refresh_order_not_obvious: verify that explicit access recovery invalidates old access, then reloads permission and Schema before resuming authorized reads');
  }
  if (
    !proof.schemaRefresh && /refreshPermissions/.test(uiRuntimeText)
    && !signals.refresh
    && !/(?:refreshSchema|reloadSchema|invalidateSchema|clearSchema)\s*\(|(?:schemaGeneration|accessGeneration|permissionGeneration)\s*(?:\+\+|[+]?=|:)/.test(uiRuntimeText)
  ) {
    dependent.push('permission_refresh_does_not_refresh_schema: permission refresh must invalidate or reload permission-trimmed schema');
  }
}

// Inspect actual non-diagnostic calls and comparisons; comments, console/logger logs,
// and built-in error messages cannot satisfy or trigger permission-key rules.
function stripDiagnosticCalls(source) {
  const executable = stripComments(source);
  const chars = executable.split('');
  for (const call of calls(executable, identifier + '(?:\\.' + identifier + ')*')) {
    if (/^(?:console|logger|log)\.(?:trace|debug|info|warn|error|log)$/.test(call.name)
      || /^(?:Error|TypeError|RangeError|SyntaxError|ReferenceError)$/.test(call.name)) {
      for (let i = call.index; i < call.end; i++) {
        if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
      }
    }
  }
  return chars.join('');
}

function isFailClosedFalseHelper(fnSource) {
  const cleaned = stripComments(fnSource).trim();
  const code = maskJavaScriptNonCode(cleaned);
  const arrow = code.indexOf('=>');
  if (arrow >= 0) {
    const rhs = cleaned.slice(arrow + 2).trim().replace(/[;,]$/, '').trim();
    if (rhs === 'false') return true;
    if (rhs.startsWith('{') && rhs.endsWith('}')) {
      return /^return\s+false\s*;?$/.test(rhs.slice(1, -1).trim());
    }
    return false;
  }
  const open = code.indexOf('{');
  if (open >= 0 && cleaned.endsWith('}')) {
    return /^return\s+false\s*;?$/.test(cleaned.slice(open + 1, -1).trim());
  }
  return false;
}

function isSelfDelegatingHelper(fnSource, functionName) {
  const cleaned = stripDiagnosticCalls(fnSource);
  const code = maskJavaScriptNonCode(cleaned);
  // Extract only the body after the helper's own header so the header itself is not counted as a call.
  const arrow = code.indexOf('=>');
  let bodyStart = code.indexOf('{');
  if (arrow >= 0 && (bodyStart < 0 || arrow < bodyStart)) {
    bodyStart = arrow + 2;
  }
  if (bodyStart < 0) return false;
  const body = cleaned.slice(bodyStart);
  const bodyCode = maskJavaScriptNonCode(body);
  const escaped = escapePattern(functionName);
  const selfCalls = calls(body, `(?:${identifier}\\.)*${escaped}`);
  if (!selfCalls.some(call => !isDiagnosticCallArgument(bodyCode.slice(0, call.index)))) return false;
  // Must not smuggle a wrong permission key into the delegation call.
  return !hasNonDiagnosticPermissionKey(
    body,
    /^(?:META_FIELD_(?:CREATE|UPDATE|READ)|DATA_RECORD_(?:READ|UPDATE|DELETE)|(['"`])(?:meta\.field\.(?:create|update|read)|data\.record\.(?:read|update|delete))\1)$/,
  );
}

function hasNonDiagnosticPermissionKey(source, keyTokenRegex) {
  const cleaned = stripDiagnosticCalls(source);
  const code = maskJavaScriptNonCode(cleaned);

  const bindings = permissionKeyBindings(cleaned);
  const resolvesAliasToKey = (name, atPos, depth = 0) => {
    if (depth > 5) return false;
    const binding = bindings.resolve(name, atPos);
    if (!binding) return keyTokenRegex.test(name);
    const decl = binding.decl;
    if (!decl || decl.kind !== 'const' || decl.end > atPos || !decl.expression) return false;
    const rhs = unwrap(decl.expression);
    return /^[A-Za-z_$][\w$]*$/.test(rhs)
      ? resolvesAliasToKey(rhs, decl.index, depth + 1)
      : keyTokenRegex.test(rhs);
  };

  const matchesTokenOrAliasAt = (expr, exprAbsStart) => {
    const value = unwrap(expr);
    if (/^['"`]/.test(value) && keyTokenRegex.test(value)) return true;
    const valueOffset = exprAbsStart + Math.max(0, expr.indexOf(value));
    if (/^[A-Za-z_$][\w$]*$/.test(value) && resolvesAliasToKey(value, valueOffset)) return true;
    const argMask = maskJavaScriptNonCode(value);
    for (const idMatch of argMask.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
      const after = argMask.slice(idMatch.index + idMatch[0].length);
      if (/^\s*=>/.test(after)) continue;
      const before = argMask.slice(0, idMatch.index);
      if (/\.\s*$/.test(before)) continue;
      if (/^\s*:(?!:)/.test(after) && /[{,]\s*$/.test(before)) continue;
      const idAbsPos = valueOffset + idMatch.index;
      if (bindings.scopes.some(s => idAbsPos >= s.headerStart && idAbsPos < s.bodyStart)) continue;
      if (resolvesAliasToKey(idMatch[0], idAbsPos)) return true;
    }
    const litMatch = value.match(/(['"`])(data\.record\.create|meta\.field\.(?:create|update))\1/);
    return Boolean(litMatch && keyTokenRegex.test(litMatch[0]));
  };

  if (calls(cleaned, identifier + '(?:\\.' + identifier + ')*').some(call => {
    const open = cleaned.indexOf('(', call.index);
    if (bindings.scopes.some(scope => scope.headerStart === open)) return false;
    if (isDiagnosticCallArgument(code.slice(0, call.index))) return false;
    let argCursor = open + 1;
    return call.args.some(arg => {
      const foundPos = argCursor > 0 ? cleaned.indexOf(arg, argCursor) : -1;
      const argAbsPos = foundPos >= 0 ? foundPos : call.index;
      if (foundPos >= 0) argCursor = foundPos + arg.length;
      return matchesTokenOrAliasAt(arg, argAbsPos);
    });
  })) {
    return true;
  }
  const consumedExprRe = /(?:===?|!==?|\breturn\b)\s*([A-Za-z_$][\w$]*|(['"`])(?:data\.record\.create|meta\.field\.(?:create|update))\2)|([A-Za-z_$][\w$]*|(['"`])(?:data\.record\.create|meta\.field\.(?:create|update))\4)\s*(?:===?|!==?)/g;
  for (const match of cleaned.matchAll(consumedExprRe)) {
    const token = match[1] ?? match[3];
    if (!token || isDiagnosticCallArgument(code.slice(0, match.index))) continue;
    if (/^[A-Za-z_$]/.test(token) && code.slice(match.index, match.index + match[0].length).indexOf(token) < 0) continue;
    if (/^[A-Za-z_$]/.test(token) ? resolvesAliasToKey(token, match.index) : keyTokenRegex.test(token)) return true;
  }
  return false;
}

// Inspect actual call arguments; guidance comments and diagnostic text are not grants.
function hasMetadataUpdateCall(source) {
  const executable = stripComments(source);
  const code = maskJavaScriptNonCode(executable);
  return calls(executable, identifier + '(?:\\.' + identifier + ')*').some(call => {
    if (/^(?:console|logger|log)\.(?:trace|debug|info|warn|error|log)$/.test(call.name)
      || /^(?:Error|TypeError|RangeError|SyntaxError|ReferenceError)$/.test(call.name)
      || isDiagnosticCallArgument(code.slice(0, call.index))) return false;
    return call.args.some(argument => /^(?:META_FIELD_UPDATE|(['"`])meta\.field\.update\1)$/.test(unwrap(argument)));
  });
}

function namedFunctionAlwaysReturnsTrue(text, functionName) {
  const escapedName = escapePattern(functionName);
  const patterns = [
    new RegExp(String.raw`\bfunction\s+${escapedName}\s*\([^)]*\)\s*\{\s*return\s+true\s*;?\s*\}`),
    new RegExp(String.raw`\b(?:const|let|var)\s+${escapedName}\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*true\s*;?`),
    new RegExp(String.raw`\b(?:const|let|var)\s+${escapedName}\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{\s*return\s+true\s*;?\s*\}`),
  ];

  return patterns.some((pattern) => pattern.test(text));
}

function findFieldAccessStateStringificationFiles(entries) {
  return entries.filter(({source}) => isFieldAccessPermissionSource(source) && hasFieldAccessStateStringification(source))
    .map(({file}) => file);
}

function isFieldAccessPermissionSource(source) {
  return /\bfieldAccess\b/.test(source)
    && /(?:can(?:Create|Read|Update).*Field|canUseEntityField|evaluateField|resolveFieldPermission|normalizeFieldAccess)/.test(source);
}

function hasFieldAccessStateStringification(source) {
  const fieldAccessIdentifier = String.raw`(?:fieldAccess(?:Value|State|States)?|accessState(?:s)?|rawAccess(?:Value|State|States)?)`;
  const fieldAccessExpression = String.raw`(?:(?:[A-Za-z_$][\w$]*\s*(?:\?\.)?\s*\.\s*)?fieldAccess\b[^,;)\n]{0,100}|\b${fieldAccessIdentifier}\b)`;
  const directPatterns = [
    new RegExp(String.raw`\bString\s*\(\s*${fieldAccessExpression}`, 'i'),
    new RegExp(String.raw`\b(?:toText|asText|normalizeText|coerceText|stringifyValue)\s*\(\s*${fieldAccessExpression}`, 'i'),
    new RegExp(String.raw`\$\{\s*${fieldAccessExpression}[^}]*\}`, 'i'),
    new RegExp(String.raw`${fieldAccessExpression}\s*(?:\?\.)?\s*\.\s*(?:toString|join)\s*\(`, 'i'),
  ];
  const codeSource = maskJavaScriptNonCode(source);
  if (
    directPatterns.some((pattern) => (
      findPatternMatches(codeSource, pattern).some((match) => (
        !isDiagnosticCallArgument(codeSource.slice(0, match.index ?? 0))
      ))
    ))
  ) {
    return true;
  }

  const normalizationFunctionNames = new Set();
  const functionNamePattern = String.raw`([A-Za-z_$][\w$]*(?:Field_?Access|Access_?State)[\w$]*)`;
  const declarations = [
    new RegExp(String.raw`\bfunction\s+${functionNamePattern}\s*\(`, 'gi'),
    new RegExp(
      String.raw`\b(?:const|let|var)\s+${functionNamePattern}\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>`,
      'gi',
    ),
  ];
  for (const declaration of declarations) {
    for (const match of source.matchAll(declaration)) {
      normalizationFunctionNames.add(match[1]);
    }
  }

  return [...normalizationFunctionNames].some((functionName) => (
    extractNamedFunctionSources(source, functionName).some((functionSource) => (
      hasResultAffectingStateStringification(functionSource)
    ))
  ));
}

function hasResultAffectingStateStringification(functionSource) {
  const stateValue = String.raw`(?:value|input|rawValue|access)`;
  const patterns = [
    new RegExp(String.raw`\bString\s*\(\s*${stateValue}\b`, 'i'),
    new RegExp(
      String.raw`\b(?:toText|asText|normalizeText|coerceText|stringifyValue)\s*\(\s*${stateValue}\b`,
      'i',
    ),
    new RegExp(String.raw`\$\{\s*${stateValue}\b`, 'i'),
    new RegExp(
      String.raw`\b${stateValue}\s*(?:\?\.)?\s*\.\s*(?:toString|join)\s*\(`,
      'i',
    ),
  ];

  const codeSource = maskJavaScriptNonCode(functionSource);
  return patterns.some((pattern) => {
    return findPatternMatches(codeSource, pattern).some((match) => {
      const matchIndex = match.index ?? 0;
      const prefix = codeSource.slice(0, matchIndex);
      if (isReturnExpressionResult(prefix)) return true;
      if (isArrowExpressionResult(prefix)) return true;
      if (isInsideControlCondition(prefix)) return true;

      const assignedName = findAssignedName(prefix);
      if (assignedName && variableAffectsFunctionResult(codeSource, matchIndex, assignedName)) {
        return true;
      }

      const mutationTarget = findMutationTarget(prefix);
      return Boolean(
        mutationTarget
        && variableAffectsFunctionResult(codeSource, matchIndex, mutationTarget),
      );
    });
  });
}

function findPatternMatches(source, pattern) {
  const matcher = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`);
  return [...source.matchAll(matcher)];
}

function isDiagnosticCallArgument(prefix) {
  return findOpenGroupingContexts(prefix).some((group) => (
    group.character === '('
    && /\b(?:console|logger|log|[A-Za-z_$][\w$]*(?:Logger|Log))\s*(?:\?\.)?\.\s*(?:trace|debug|info|warn|error|log)\s*$/is.test(
      group.beforeOpening,
    )
  ));
}

function isInsideControlCondition(prefix) {
  return findOpenGroupingContexts(prefix).some((group) => (
    group.character === '('
    && /\b(?:if|switch|while|for)\s*$/.test(group.beforeOpening)
  ));
}

function findOpenGroupingContexts(prefix) {
  const source = maskJavaScriptNonCode(prefix);
  const closingToOpening = new Map([
    [')', '('],
    [']', '['],
    ['}', '{'],
  ]);
  const groupingStack = [];

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '(' || character === '[' || character === '{') {
      groupingStack.push({
        character,
        beforeOpening: source.slice(0, index).trimEnd(),
      });
      continue;
    }

    const expectedOpening = closingToOpening.get(character);
    if (expectedOpening && groupingStack.at(-1)?.character === expectedOpening) {
      groupingStack.pop();
    }
  }

  return groupingStack;
}

function isReturnExpressionResult(prefix) {
  const returnMatches = [...prefix.matchAll(/\breturn\b/gi)];
  const lastReturn = returnMatches.at(-1);
  if (!lastReturn) return false;

  const resultMarker = '__QFEI_STATE_STRINGIFICATION__';
  const expressionPrefix = `${prefix.slice(
    (lastReturn.index ?? 0) + lastReturn[0].length,
  )}${resultMarker}`;
  const boundarySource = maskJavaScriptNonCode(expressionPrefix);
  const firstTokenIndex = boundarySource.search(/\S/);
  if (
    firstTokenIndex < 0
    || /[\r\n]/.test(boundarySource.slice(0, firstTokenIndex))
  ) {
    return false;
  }

  const closingToOpening = new Map([
    [')', '('],
    [']', '['],
    ['}', '{'],
  ]);
  const openingCharacters = new Set(closingToOpening.values());
  const groupingStack = [];

  for (let index = firstTokenIndex; index < boundarySource.length; index += 1) {
    const character = boundarySource[index];
    if (openingCharacters.has(character)) {
      groupingStack.push(character);
      continue;
    }
    const expectedOpening = closingToOpening.get(character);
    if (expectedOpening && groupingStack.at(-1) === expectedOpening) {
      groupingStack.pop();
      continue;
    }
    if (groupingStack.length > 0) continue;
    if (character === ';') return false;
    if (character !== '\n' && character !== '\r') continue;

    const nextIndex = character === '\r' && boundarySource[index + 1] === '\n'
      ? index + 2
      : index + 1;
    if (!expressionContinuesAcrossLine(boundarySource.slice(0, index), boundarySource.slice(nextIndex))) {
      return false;
    }
    index = nextIndex - 1;
  }

  return true;
}

function expressionContinuesAcrossLine(beforeLineBreak, afterLineBreak) {
  const before = beforeLineBreak.trimEnd();
  const after = afterLineBreak.trimStart();
  if (!before || !after) return false;

  if (/(?:\+\+|--)$/.test(before)) return false;
  if (
    /(?:=>|\?\?|\|\||&&|\*\*|===|!==|==|!=|<=|>=|<<|>>>?|[+\-*/%&|^<>=?:,.])$/.test(before)
    || /\b(?:as|satisfies|in|instanceof|new|typeof|void|delete|await|yield|keyof)$/.test(before)
  ) {
    return true;
  }

  if (/^(?:\+\+|--)/.test(after)) return false;
  return /^(?:\?\.|[.([`? :,]|\?\?|\|\||&&|\*\*|===|!==|==|!=|<=|>=|<<|>>>?|[+\-*/%&|^<>=]|(?:as|satisfies|in|instanceof)\b)/.test(
    after,
  );
}

function isArrowExpressionResult(prefix) {
  const arrowIndex = prefix.lastIndexOf('=>');
  if (arrowIndex < 0) return false;
  const expressionPrefix = prefix.slice(arrowIndex + 2).trimStart();
  return !expressionPrefix.startsWith('{');
}

function findAssignedName(prefix) {
  const declaration = prefix.match(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;]*$/s,
  );
  if (declaration) return declaration[1];

  const assignment = prefix.match(
    /(?:^|[;{}])\s*([A-Za-z_$][\w$]*)\s*=\s*[^;]*$/s,
  );
  return assignment?.[1] ?? null;
}

function findMutationTarget(prefix) {
  return prefix.match(
    /\b([A-Za-z_$][\w$]*)\s*(?:\?\.)?\s*\.\s*(?:push|unshift|splice)\s*\([^;]*$/s,
  )?.[1] ?? null;
}

function variableAffectsFunctionResult(functionSource, matchIndex, variableName) {
  const escapedName = escapePattern(variableName);
  const suffix = functionSource.slice(matchIndex);
  const returnUse = new RegExp(String.raw`\breturn\b[^;}]*(?:\b${escapedName}\b)`, 's');
  const branchUse = new RegExp(
    String.raw`\b(?:if|switch|while)\s*\([^)]*\b${escapedName}\b`,
    's',
  );
  return returnUse.test(suffix) || branchUse.test(suffix);
}

function hasEditableFieldsRuntimeConsumption(text) {
  const directDerivation = /\b(?:create\w*Fields|fieldsForCreate)\s*=\s*[^;\n]*(?:\.editableFields\b|\[['"]editableFields['"]\])/i;
  const passedToPermissionOrFormLogic = /(?:canCreateEntityField|creatableFieldKeysForEntity|buildCreate\w*)\s*\([^)]*(?:\.editableFields\b|\[['"]editableFields['"]\])/is;

  return directDerivation.test(text)
    || passedToPermissionOrFormLogic.test(text);
}

function findEnclosingGroups(code, pos) {
  const stack = [];
  const closeToOpen = { ')': '(', ']': '[', '}': '{' };
  for (let i = 0; i < pos; i++) {
    const ch = code[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push({ ch, index: i });
    } else if (closeToOpen[ch] && stack.at(-1)?.ch === closeToOpen[ch]) {
      stack.pop();
    }
  }
  return stack;
}

function isInsideGenericTypeArgs(text, code, pos) {
  for (let i = 0; i < pos; i++) {
    if (code[i] !== '<') continue;
    let prev = i - 1;
    while (prev >= 0 && /\s/.test(code[prev])) prev--;
    if (prev < 0 || !/[\w$]/.test(code[prev])) continue;
    const afterGeneric = skipTypeArguments(text, code, i);
    if (afterGeneric > pos) return true;
    if (afterGeneric > i) i = afterGeneric - 1;
  }
  return false;
}

function isInsideTypeLiteral(text, code, pos, groups) {
  if (isInsideGenericTypeArgs(text, code, pos)) return true;
  for (let g = groups.length - 1; g >= 0; g--) {
    const group = groups[g];
    if (group.ch !== '{') continue;
    let before = code.slice(0, group.index).trimEnd();
    // Unwrap enclosing union/intersection/parenthesized type prefixes like `({ ... } | null)`
    while (/(?:[|&(])$/.test(before)) before = before.slice(0, -1).trimEnd();
    if (/\b(?:as|satisfies|interface|type)\s*$/.test(before)) return true;
    if (before.endsWith(':')) {
      const beforeColon = before.slice(0, -1).trimEnd();
      // Return type `): { ... }`, variable type `const x: { ... } =`, or parameter type `(x: { ... })`
      if (beforeColon.endsWith(')')) return true;
      if (/\b(?:const|let|var)\s+[A-Za-z_$][\w$]*$/.test(beforeColon)) return true;
      if (g > 0 && groups[g - 1].ch === '(') return true;
    }
  }
  return false;
}

function skipOptionalReturnType(text, code, start, terminators) {
  let cursor = start;
  while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
  if (code[cursor] !== ':') return cursor;
  cursor++;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  while (cursor < code.length) {
    const ch = code[cursor];
    if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0) {
      if (terminators.includes('=>') && ch === '=' && code[cursor + 1] === '>') {
        return cursor;
      }
      if (terminators.includes('{') && ch === '{') {
        const close = closingIndex(text, cursor);
        if (close >= 0) {
          let afterBrace = close + 1;
          while (afterBrace < code.length && /\s/.test(code[afterBrace])) afterBrace++;
          if (code[afterBrace] === '{' || code[afterBrace] === '|' || code[afterBrace] === '&' || code[afterBrace] === '[') {
            cursor = close + 1;
            continue;
          }
        }
        return cursor;
      }
      if (ch === ';' || ch === ')' || ch === ']' || ch === '}' || ch === ',' || (ch === '=' && code[cursor + 1] !== '>')) {
        return -1;
      }
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') { if (--parenDepth < 0) return -1; }
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') { if (--bracketDepth < 0) return -1; }
    else if (ch === '{') braceDepth++;
    else if (ch === '}') { if (--braceDepth < 0) return -1; }
    else if (ch === '<' && code[cursor + 1] !== '=' && code[cursor + 1] !== '<') angleDepth++;
    else if (ch === '>' && code[cursor - 1] !== '=' && angleDepth > 0) angleDepth--;
    cursor++;
  }
  return -1;
}

function parseFunctionExprBody(text, code, start, exprStart) {
  let cursor = exprStart;
  while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
  if (/^async\b/.test(code.slice(cursor))) {
    cursor += 5;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
  }
  // 1. `function [name][<T>](...)[: ReturnType] { ... }`
  if (/^function\b/.test(code.slice(cursor))) {
    cursor += 8;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    if (code[cursor] === '*') {
      cursor++;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    }
    const optName = code.slice(cursor).match(/^[A-Za-z_$][\w$]*/);
    if (optName) {
      cursor += optName[0].length;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    }
    if (code[cursor] === '<') {
      const afterGeneric = skipTypeArguments(text, code, cursor);
      if (afterGeneric < 0) return null;
      cursor = afterGeneric;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    }
    if (code[cursor] !== '(') return null;
    const closeParen = closingIndex(text, cursor);
    if (closeParen < 0) return null;
    cursor = skipOptionalReturnType(text, code, closeParen + 1, ['{']);
    if (cursor < 0 || code[cursor] !== '{') return null;
    return text.slice(start, findMatchingBraceEnd(code, cursor));
  }
  // 2. Single-param arrow: `param => ...`
  const singleParam = code.slice(cursor).match(/^([A-Za-z_$][\w$]*)\s*=>/);
  if (singleParam) {
    const afterArrow = cursor + singleParam[0].length;
    let bodyStart = afterArrow;
    while (bodyStart < code.length && /\s/.test(code[bodyStart])) bodyStart++;
    if (code[bodyStart] === '{') return text.slice(start, findMatchingBraceEnd(code, bodyStart));
    return text.slice(start, findArrowExpressionEnd(code, bodyStart));
  }
  // 3. Parenthesized/generic arrow: `[<T>](...)[: ReturnType] => ...`
  if (code[cursor] === '<') {
    const afterGeneric = skipTypeArguments(text, code, cursor);
    if (afterGeneric < 0) return null;
    cursor = afterGeneric;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
  }
  if (code[cursor] !== '(') return null;
  const closeParen = closingIndex(text, cursor);
  if (closeParen < 0) return null;
  cursor = skipOptionalReturnType(text, code, closeParen + 1, ['=>']);
  if (cursor < 0 || code[cursor] !== '=' || code[cursor + 1] !== '>') return null;
  let bodyStart = cursor + 2;
  while (bodyStart < code.length && /\s/.test(code[bodyStart])) bodyStart++;
  if (code[bodyStart] === '{') return text.slice(start, findMatchingBraceEnd(code, bodyStart));
  return text.slice(start, findArrowExpressionEnd(code, bodyStart));
}

function extractNamedFunctionSources(text, functionName, file = 'source.ts') {
  const stripped = maskTypeDeclarations(stripComments(text), file);
  const code = maskJavaScriptNonCode(stripped);
  const escapedName = escapePattern(functionName);
  const sources = [];

  for (const match of code.matchAll(new RegExp(`\\b${escapedName}\\b`, 'g'))) {
    const nameIndex = match.index ?? 0;
    const beforeName = code.slice(0, nameIndex);
    const trimmedBefore = beforeName.trimEnd();
    // Skip property accesses (`obj.canCreateEntityField`).
    if (trimmedBefore.endsWith('.')) continue;

    const groups = findEnclosingGroups(code, nameIndex);
    if (isInsideTypeLiteral(stripped, code, nameIndex, groups)) continue;

    // Form A: `function canCreateEntityField[<T>](...)[: ReturnType] { ... }`
    if (/\bfunction\s*\*?\s*$/.test(trimmedBefore)) {
      let cursor = nameIndex + functionName.length;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
      if (code[cursor] === '<') {
        const afterGeneric = skipTypeArguments(stripped, code, cursor);
        if (afterGeneric < 0) continue;
        cursor = afterGeneric;
        while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
      }
      if (code[cursor] !== '(') continue;
      const closeParen = closingIndex(stripped, cursor);
      if (closeParen < 0) continue;
      cursor = skipOptionalReturnType(stripped, code, closeParen + 1, ['{']);
      if (cursor >= 0 && code[cursor] === '{') {
        sources.push(stripped.slice(nameIndex, findMatchingBraceEnd(code, cursor)));
      }
      continue;
    }

    // Form B: `(const|let|var) canCreateEntityField[: Type] = <fn-or-arrow>`
    if (/\b(?:const|let|var)\s*$/.test(trimmedBefore)) {
      let cursor = nameIndex + functionName.length;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
      if (code[cursor] === ':') {
        cursor++;
        let depth = 0;
        let foundEq = false;
        while (cursor < code.length) {
          const ch = code[cursor];
          if ('([{<'.includes(ch)) depth++;
          else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
          else if (ch === '>' && code[cursor - 1] !== '=') depth = Math.max(0, depth - 1);
          else if (depth === 0 && ch === '=' && code[cursor + 1] !== '>' && code[cursor + 1] !== '=') {
            foundEq = true;
            break;
          } else if (depth === 0 && ch === ';') {
            break;
          }
          cursor++;
        }
        if (!foundEq) continue;
      }
      if (code[cursor] !== '=' || code[cursor + 1] === '=' || code[cursor + 1] === '>') continue;
      const extracted = parseFunctionExprBody(stripped, code, nameIndex, cursor + 1);
      if (extracted) sources.push(extracted);
      continue;
    }

    // Forms C & D only occur inside a `{ ... }` object literal or class body (never inside `(` call/condition parens).
    const enclosing = groups.at(-1);
    if (!enclosing || enclosing.ch !== '{') continue;

    let cursor = nameIndex + functionName.length;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor++;

    // Form C: Object property `canCreateEntityField: <fn-or-arrow>`
    if (code[cursor] === ':' && code[cursor + 1] !== ':') {
      if (!/[{,]\s*$/.test(trimmedBefore)) continue;
      const extracted = parseFunctionExprBody(stripped, code, nameIndex, cursor + 1);
      if (extracted) sources.push(extracted);
      continue;
    }

    // Form D: Object / class method shorthand `[modifiers] canCreateEntityField[<T>](...)[: ReturnType] { ... }`
    let prefixBeforeModifiers = trimmedBefore;
    const modRe = /(?:^|[^.\w$])(?:public|private|protected|static|readonly|override|async)\s*$/;
    while (modRe.test(prefixBeforeModifiers)) {
      prefixBeforeModifiers = prefixBeforeModifiers.replace(/\b(?:public|private|protected|static|readonly|override|async)\s*$/, '').trimEnd();
    }
    const validMemberStart = /[{,;}\n]$/.test(prefixBeforeModifiers)
      || (/\n[ \t]*$/.test(beforeName)
        && !/(?:[?:=(&|!+\-*/,.[\]]|=>|\b(?:return|await|new|throw|case|yield|typeof|void|delete|in|of|instanceof))$/.test(prefixBeforeModifiers));
    if (!validMemberStart) continue;

    if (code[cursor] === '<') {
      const afterGeneric = skipTypeArguments(stripped, code, cursor);
      if (afterGeneric < 0) continue;
      cursor = afterGeneric;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    }
    if (code[cursor] !== '(') continue;
    const closeParen = closingIndex(stripped, cursor);
    if (closeParen < 0) continue;
    cursor = skipOptionalReturnType(stripped, code, closeParen + 1, ['{']);
    if (cursor >= 0 && code[cursor] === '{') {
      sources.push(stripped.slice(nameIndex, findMatchingBraceEnd(code, cursor)));
    }
  }

  return sources;
}

function findArrowExpressionEnd(code, start) {
  let depth = 0;
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) return i;
      depth -= 1;
    } else if (depth === 0 && (ch === ';' || ch === ',')) {
      return i + 1;
    }
  }
  return code.length;
}

function findMatchingBraceEnd(text, openingIndex) {
  let depth = 0;
  for (let index = openingIndex; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}') depth -= 1;
    if (depth === 0) return index + 1;
  }
  return text.length;
}

function checkProviderOrder() {
  const appText = uiSources.filter((_, i) => /(?:^|[/\\])App\.[jt]sx?$/.test(uiRuntimeFiles[i])).join('\n') || uiRuntimeText;
  const authIndex = appText.search(/AuthGate|AuthProvider|useAuth/);
  const permissionIndex = appText.search(/PermissionProvider|MdmPermissionProvider/);
  const schemaIndex = appText.search(/SchemaProvider|MdmSchemaProvider/);
  const routerIndex = appText.search(/AppRouter|RouterProvider|Routes/);

  if (permissionIndex < 0) return;
  if (authIndex >= 0 && authIndex > permissionIndex) {
    failures.push('provider_order_wrong: PermissionProvider must mount inside/after auth');
  }
  if (schemaIndex >= 0 && schemaIndex < permissionIndex) {
    failures.push('provider_order_wrong: SchemaProvider must mount inside/after PermissionProvider');
  }
  if (routerIndex >= 0 && schemaIndex >= 0 && routerIndex < schemaIndex) {
    failures.push('provider_order_wrong: router should mount after schema and permission providers');
  }
}

function hasRouteGuardSignal(text) {
  return (
    /(findObjectByKey|schema\.(objects|entities)|objectsByKey|entitiesByKey)/.test(text)
    && /(objectKey|entityKey)/.test(text)
    && /(Result|Forbidden|forbidden|not[- ]?found|404|Navigate|redirect)/i.test(text)
  ) || (
    /(routeGuard|canEnterRoute|authorizedRoute|ProtectedRoute)/.test(text)
    && /(Permission|permission|schema)/.test(text)
  );
}

function hasEntityRouteGuardSignal(text) {
  const named = names => names.flatMap(name => extractNamedFunctionSources(text, name));
  const dynamic = named(['ObjectRoutePage', 'EntityRoutePage']);
  const preferred = dynamic.length ? dynamic : named(['SchemaObjectPage', 'ObjectRouteGuard', 'EntityRouteGuard']);
  const sources = preferred.length ? preferred : [text];
  const entityGateVariable = String.raw`(?:can|has)(?:View|Read|Access|Use)\w*(?:Entity|Object|Metadata)\w*`;
  const directGuard = new RegExp(
    String.raw`\bif\s*\(\s*!\s*can(?:UseEntityOperation|Use.*Operation|Has.*Permission)\([^)]*(?:META_ENTITY_READ|meta\.entity\.read)[^)]*\)\s*\)\s*(?:\{\s*)?return\s+<(?:Result|Forbidden|Navigate|Redirect)`,
    'is',
  );
  const variableGuard = new RegExp(
    String.raw`\b(?:const|let)\s+(${entityGateVariable})\s*=\s*can(?:UseEntityOperation|Use.*Operation|Has.*Permission)\([^;\n]*(?:META_ENTITY_READ|meta\.entity\.read)[^;\n]*;[\s\S]{0,240}\bif\s*\(\s*!\s*\1\s*\)\s*(?:\{\s*)?return\s+<(?:Result|Forbidden|Navigate|Redirect)`,
    'is',
  );
  const protectedRoute = new RegExp(
    String.raw`\breturn\s*(?:\(\s*)?<(?:ProtectedRoute|AuthorizedRoute|RouteGuard)\b(?=[^>]*\b(?:permissionKey|permission)\s*=\s*\{?[^>]*(?:META_ENTITY_READ|meta\.entity\.read))(?=[^>]*\b(?:entityKey|objectKey)\s*=\s*\{?[^>]*(?:object|entity)\s*\.\s*(?:entityKey|key))[^>]*>`,
    'is',
  );

  // A guard on an unrelated page must not cover a known dynamic route.
  return (!preferred.length && signals.route) || sources.some((source) => (
    directGuard.test(source)
      || variableGuard.test(source)
      || protectedRoute.test(source)
  ));
}

function hasReadGateSignal(text) {
  return (
    /(canRead|DATA_RECORD_READ|data\.record\.read)/.test(text)
    && /(enabled\s*:|onDataLoad=\{[^}]*\?|openDetail|fetchEntityRecord|fetch.*Detail)/s.test(text)
  );
}


function hasRecordReadGatedTableHeaders(text) {
  // Column authorization stays independent. Whole-content guards may unmount the table.
  const recordReadGate = String.raw`(?:can\w*(?:Read|View)\w*Record\w*|DATA_RECORD_READ|data\.record\.read)`;
  const visibleColumns = String.raw`(?:visible\w*(?:Fields|Columns|Headers)|fieldsFor(?:List|Table)|table\w*(?:Fields|Columns|Headers))`;
  const column = String.raw`\b(?:columns|fields|headers)\s*=\s*\{[^}]{0,220}`;
  const direct = (first, second) => new RegExp(`${column}${first}[^}]{0,220}${second}`, 'is').test(text);
  const derived = new RegExp(String.raw`\b(?:const|let)\s+\w*(?:Columns|Fields|Headers)\w*\s*=\s*[^;\n]*${recordReadGate}`, 'is');
  return direct(recordReadGate, visibleColumns) || direct(visibleColumns, recordReadGate) || derived.test(text);
}

function checkRowSites() {
  const ownersFor = rowOwnerLookup(surfaces, uiRuntimeFiles);
  const resolveContextCanUse = createContextCanUseResolver(
    uiRuntimeFiles.map((file, i) => ({ file, source: uiSources[i], surfaces: surfaces[i] })),
  );
  const location=(index,line)=>path.relative(root,uiRuntimeFiles[index])+':'+line;
  for (const [index,tables] of pending.entries()) {
    const {source: text, timelines} = surfaces[index];
    const site=tag=>location(index,text.slice(0,tag.index).split('\n').length);
    for (const tag of timelines) {
      reviews.push('timeline_access_requires_review: '+site(tag)+': verify this timeline locator, Service authorization, reset and late response isolation');
    }
    if (!tables.length) continue;
    for (const tag of unprovenRowSites(surfaces[index],tables,index,resolveContextCanUse)) {
      const {owners=[], unresolved=[]}=ownersFor(index,tag) ?? {};
      const locations = sites => sites.map(owner=>location(owner.index,owner.line)).join(', ');
      if (owners.length && !unresolved.length) {
        reviews.push('record_row_owner_requires_review: '+site(tag)+': verify read authorization, field projection, virtual source disposal and late responses at every caller: '+locations(owners));
      } else {
        failures.push('record_rows_not_cleared_on_read_revoke: '+site(tag)+': unproven row source for '+tag.name+' — verify read authorization, current fields, cached rows and late responses at this render site'
          + (proof.revoke ? ' and its upstream owners' : '')
          + (unresolved.length ? ' — unverified callers: '+locations(unresolved) : ''));
      }
    }
  }
}

function unprovenRowSites({source: text, writes: mask, declarations: bindings}, tables, fileIndex, resolveContextCanUse = () => []) {
  if (shadowed(mask,'canUseEntityOperation')) return tables;
  const verified = tag => {
    // The local row expression alone cannot prove a virtual source's lifecycle.
    if (tag.props.has('virtualSource')) return false;
    const rows = rowBinding(tag);
    if (!rows) return false;
    const tagScope = scopeAt(mask,tag.index);
    const scope = tagScope.at(-1);
    const endAt = at => blockEnd(text, scopeAt(mask, at).at(-1));
    const paramShadowedBeforeTag = (varName, declIndex) => {
      const declScopeLen = scopeAt(mask, declIndex).length;
      const re = new RegExp(String.raw`\b${escapePattern(varName)}\b`);
      if (tagScope.slice(declScopeLen).some(open => {
        const header = mask.slice(Math.max(0, open - 200), open);
        const sig = header.match(/\(([^()]*)\)\s*(?::[^;{}=]+)?(?:=>\s*)?$/)?.[1]
          ?? header.match(/\b([\w$]+)\s*=>\s*$/)?.[1];
        return Boolean(sig && re.test(sig));
      })) return true;
      // Also guard expression-bodied arrows inside JSX blocks: items.map(canRead => <RecordTable ... />)
      const between = mask.slice(declIndex, tag.index);
      for (const m of between.matchAll(/(?:\(([^()]*)\)|\b([\w$]+))\s*=>\s*(?!\{)/g)) {
        const sig = m[1] ?? m[2];
        if (sig && re.test(sig)) {
          const arrowStart = declIndex + m.index + m[0].length;
          if (tag.index >= arrowStart && containsScope(scopeAt(mask, declIndex + m.index), tagScope)) return true;
        }
      }
      return false;
    };
    const enclosingLocal = bindings.filter(item=>item.end < tag.index
      && containsScope(scopeAt(mask,item.index), tagScope)
      && !paramShadowedBeforeTag(item.name, item.index));
    const latestByName = new Map();
    for (const item of enclosingLocal) latestByName.set(item.name, item);
    const local = [...latestByName.values()];
    const extractOpCall = (expression, start, allowedOp) => {
      const call = parseCall(expression);
      if (!call) return null;
      if (call.name === 'canUseEntityOperation' && call.args.length === 3 && allowedOp.test(call.args[2])) {
        return { access: call.args[0], entity: call.args[1], authorityKey: `access:${unwrap(call.args[0])}`, isHook: false };
      }
      if (call.args.length === 2 && allowedOp.test(call.args[1])) {
        const match = resolveContextCanUse(fileIndex, start).find(
          binding => binding.callName === call.name
            && !mutated({mask}, binding.ownerVar, start, endAt(start))
            && !paramShadowedBeforeTag(binding.ownerVar, start),
        );
        if (match) {
          return { access: match.accessExpr, entity: call.args[0], authorityKey: match.authorityKey, isHook: true };
        }
      }
      return null;
    };
    const metadata = local
      .map(item => extractOpCall(item.expression, item.index, /^(?:META_ENTITY_READ|(['"])meta\.entity\.read\1)$/))
      .filter(Boolean);
    const stable = (value, start) => {
      const root = unwrap(value).match(/^([\w$]+)(?:\s*\.\s*[\w$]+)*$/)?.[1];
      return root ? !mutated({mask}, root, start, endAt(start)) && !paramShadowedBeforeTag(root, start) : /^(['"])[\w$-]+\1$/.test(value);
    };
    const readOperation = (expression, start) => {
      const op = extractOpCall(expression, start, /^(?:DATA_RECORD_READ|(['"])data\.record\.read\1)$/);
      if (!op) return false;
      if (!op.isHook && !stable(op.access, start)) return false;
      if (!stable(op.entity, start) || !matchesTableEntity(tag, op.entity)) return false;
      if (tag.props.has('access') && (!op.access || !sameBinding(tag.props.get('access'), op.access))) return false;
      if (!metadata.length) return true;
      const relevant = tag.props.has('entityKey') || tag.props.has('objectKey')
        ? metadata.filter(meta => sameBinding(meta.entity, op.entity)) : metadata;
      return relevant.length > 0 && relevant.every(meta => sameBinding(meta.entity, op.entity) && (
        op.isHook && meta.isHook
          ? meta.authorityKey === op.authorityKey
          : Boolean(meta.access && op.access && sameBinding(meta.access, op.access))
      ));
    };
    const gates = local.filter(item=>requiresGate(item.expression, atom=>readOperation(atom, item.index))
      && !mutated({mask},item.name,item.end,endAt(item.index)));
    const requiresRead = (condition, start) => requiresGate(condition, atom =>
      readOperation(atom, start) || gates.some(item=>item.name === atom && item.end <= start));
    const rowStore = value => {
      const bound = local.find(item => item.name === value)?.expression ?? value;
      const choice = splitTopLevel(unwrap(bound), '?');
      const input = choice.length === 2 ? splitTopLevel(choice[1], ':')[0] : bound;
      const source = local.find(item => item.name === input)?.expression ?? input;
      return unwrap(source).match(/^([\w$]+)\.(?:rows|items|data|records)$/)?.[1];
    };
    const gatedChoice = (expression, start, fallback) => {
      const choice = splitTopLevel(unwrap(expression), '?');
      if (choice.length !== 2) return;
      const parts = splitTopLevel(choice[1], ':');
      if (parts.length === 2 && fallback.test(parts[1]) && requiresRead(choice[0], start)) return parts;
    };
    // A disabled table must not retain an independent loader.
    if (tag.props.has('onDataLoad')) {
      const loader = tag.props.get('onDataLoad');
      const parts = loader && gatedChoice(loader, tag.index, /^(?:undefined|null)$/);
      if (!parts) return false;
      const store = rowStore(rows);
      if (store && unwrap(parts[0]).match(/^([\w$]+)\.[\w$]+$/)?.[1] !== store) return false;
    }
    const guarded = (expression, start) => Boolean(gatedChoice(expression, start, /^\[\s*\]$/));
    if (guarded(rows, tag.index)) return true;
    const bound = rows.match(/^([A-Za-z_$][\w$]*)(?:\s*\.\s*(rows|data|items|records))?$/);
    if (!bound) return false;
    const [, name, property] = bound;
    if (!property) {
      const definitions = local.filter(item=>item.name === name);
      return definitions.length === 1 && guarded(definitions[0].expression, definitions[0].index)
        && !mutated({mask},name,definitions[0].end,endAt(definitions[0].index));
    }
    // A React state setter schedules another render. It cannot change the
    // rows captured by this one. Only a directly cleared store remains here.
    const clear = String.raw`\b${escapePattern(name)}\s*\??\.\s*(?:clear|reset)\s*\(`;
    return gates.some(gate => {
      const pattern=new RegExp(String.raw`\bif\s*\(\s*!\s*${escapePattern(gate.name)}\s*\)\s*\{?\s*${clear}`,'i');
      const match=pattern.exec(mask.slice(gate.end,tag.index));
      if (!match) return false;
      const start=gate.end+match.index;
      return containsScope(scopeAt(mask,start), tagScope) && !mutated({mask},name,start+match[0].length,endAt(start));
    });
  };
  return tables.filter(tag=>!verified(tag));
}

function hasRecordEntryEditableFieldCountGate(text, blocks, {
  actionKeyPattern, fieldOperationPattern, jsxEntryPattern, operationPattern,
}) {
  const operation = String.raw`\(*\s*(${operationPattern})\s*\)*`;
  const editableFieldCount = String.raw`(?:Boolean\s*\(\s*)?\(*\s*\w*editable\w*\s*\.\s*(?:length|size)(?:\s*>\s*0)?\s*\)*`;
  const fieldOperation = new RegExp(`^(?:${fieldOperationPattern})$`, 'i');
  const patterns = [
    new RegExp(String.raw`${operation}\s*&&\s*${editableFieldCount}`, 'gi'),
    new RegExp(String.raw`${editableFieldCount}\s*&&\s*${operation}`, 'gi'),
  ];
  const gated = expression => patterns.some(pattern =>
    [...expression.matchAll(pattern)].some(gate => !fieldOperation.test(gate[1])));
  const entry = new RegExp(String.raw`\b(?:${jsxEntryPattern})\s*=\s*\{([^}]{0,1000})\}`, 'gi');
  for (const match of text.matchAll(entry)) if (gated(match[1])) return true;

  const actionKey = new RegExp(String.raw`\b(?:key|id|type)\s*:\s*['"](?:${actionKeyPattern})['"]`, 'i');
  const visibility = /\b(?:visible|enabled)\s*:\s*([^,}]{0,500})/gi;
  return blocks.some(action => actionKey.test(action)
    && [...action.matchAll(visibility)].some(match => gated(match[1])));
}

// Keep quoted action keys, but never associate an action with its child's visibility.
function extractDirectBraceBlocks(text) {
  const blocks = [];
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const end = text[i + 1] === '/' ? '\n' : '*/';
      const close = text.indexOf(end, i + 2);
      if (close < 0) break;
      i = close + end.length - 1;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      while (++i < text.length && text[i] !== ch) {
        if (text[i] === '\\') i++;
      }
    } else if (ch === '{') {
      const parent = stack.at(-1);
      if (parent) parent.parts.push(text.slice(parent.cursor, i), ' ');
      stack.push({cursor: i, parts: []});
    } else if (ch === '}' && stack.length) {
      const {cursor, parts} = stack.pop();
      parts.push(text.slice(cursor, i + 1));
      blocks.push(parts.join(''));
      if (stack.length) stack.at(-1).cursor = i + 1;
    }
  }
  return blocks;
}

function failUsage(message) {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

function firstExisting(candidates) {
  for (const candidate of candidates) {
    const absolute = path.join(root, candidate);
    if (fs.existsSync(absolute) && fs.statSync(absolute).isDirectory()) {
      return absolute;
    }
  }
  return null;
}

function collectExistingSourceFiles(candidates) {
  return candidates.flatMap((candidate) => {
    const absolute = path.join(root, candidate);
    return fs.existsSync(absolute) ? collectSourceFiles(absolute) : [];
  });
}

function collectSourceFiles(start) {
  if (!start) return [];
  const files = [];
  const stack = [start];
  while (stack.length > 0) {
    const current = stack.pop();
    let stat;
    try {
      stat = fs.statSync(current);
    } catch (error) {
      readErrors.push(`${path.relative(root, current)}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (stat.isDirectory()) {
      if (shouldSkipDir(path.basename(current))) continue;
      let children;
      try {
        children = fs.readdirSync(current);
      } catch (error) {
        readErrors.push(`${path.relative(root, current)}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      for (const child of children) {
        stack.push(path.join(current, child));
      }
      continue;
    }
    if (stat.isFile() && isSourceFile(current)) {
      files.push(current);
    }
  }
  return files.sort();
}

function shouldSkipDir(name) {
  return new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', '.turbo']).has(name);
}

function isSourceFile(file) {
  return /\.(?:[cm]?[jt]s|[jt]sx|json|html|vue|svelte)$/i.test(file);
}

function isRuntimeSourceFile(file) {
  const basename = path.basename(file);
  return !/\.d\.[cm]?ts$/i.test(basename)
    && !/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(basename)
    && !/\.(?:stories|story|mock|fixture)\.[cm]?[jt]sx?$/i.test(basename)
    && !/(?:^|[/\\])(?:__tests__|test|tests|__mocks__|mocks?|__fixtures__|fixtures?)(?:[/\\]|$)/i.test(file);
}

function readFile(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    readErrors.push(`${path.relative(root, file)}: ${error instanceof Error ? error.message : String(error)}`);
    return '';
  }
}

function printResult() {
  console.log(`make-app-permission audit: ${root}`);
  console.log(`sources: ${uiRuntimeFiles.length} UI/shared, ${serviceFiles.length} Service${configFile ? '; explicit config' : ''}`);
  if (readOnlySummary) console.log(readOnlySummary);
  if (createSummary) console.log(createSummary);
  if (failures.length > 0) {
    console.log('status: FAIL');
    console.log('\nFailures:');
    for (const failure of failures) console.log(`- ${failure}`);
    if (proof.coverageBlocked && dependent.length) {
      console.log('\nDependent static diagnostics (still blocking):');
      for (const issue of dependent) console.log(`- ${issue}`);
    }
  } else if (reviews.length > 0) {
    console.log('status: REVIEW_REQUIRED');
  } else {
    console.log('status: PASS');
  }
  if (reviews.length > 0) {
    console.log('\nReview required (not an audit pass):');
    for (const review of reviews) console.log(`- ${review}`);
  }
  if (warnings.length > 0) {
    console.log('\nWarnings:');
    for (const warning of warnings) console.log(`- ${warning}`);
  }
}

function readConfig(file) {
  if (!file) return {};
  try {
    return parsePermissionAuditConfig(file, root);
  } catch (error) {
    failUsage(error instanceof Error ? error.message : String(error));
  }
}

function sourceRoots(configured, defaults) {
  if (!configured) return [firstExisting(defaults)].filter(Boolean);
  return configured.map(dir => {
    const absolute = path.resolve(root, dir);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) failUsage(`Configured source directory does not exist: ${dir}`);
    return absolute;
  });
}

function normalizeSymbols(input) {
  const source = normalizeRefreshAlias(input,refreshPermissions);
  if (!aliases.size) return source;
  // Replace code identifiers only. Literal permission keys and comments are unchanged.
  const code = maskJavaScriptNonCode(source);
  return source.replace(/[A-Za-z_$][\w$]*/g, (name, offset) =>
    aliases.has(name) && code.slice(offset, offset + name.length) === name ? aliases.get(name) : name);
}
