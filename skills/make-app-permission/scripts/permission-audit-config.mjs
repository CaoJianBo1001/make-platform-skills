// Shared zero-dependency configuration parser for make-app-permission audit
// and executable conformance runners so both enforce the exact same schema,
// defaults, relative-path resolution, and mutual-exclusion rules.
import fs from 'node:fs';
import path from 'node:path';
import { defaultCreateCalls } from './create-payload-signals.mjs';

const ALLOWED_KEYS = ['uiRoots', 'serviceRoots', 'sharedRoots', 'symbols', 'createCalls', 'recordWriteMode'];
const SYMBOL_ROLES = [
  'PermissionProvider',
  'refreshPermissions',
  'canUseEntityOperation',
  'canCreateEntityField',
  'canReadEntityField',
  'canUpdateEntityField',
];

export function parsePermissionAuditConfig(configFile, baseDir = process.cwd()) {
  if (!configFile) return {};
  const resolved = path.resolve(baseDir, configFile);
  let value;
  try {
    value = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read audit config: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Audit config must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!ALLOWED_KEYS.includes(key)) {
      throw new Error(`Unknown audit config key: ${key}`);
    }
  }
  if ('recordWriteMode' in value && value.recordWriteMode !== 'read-write' && value.recordWriteMode !== 'read-only') {
    throw new Error('Invalid recordWriteMode: expected "read-write" or "read-only"');
  }
  if (value.recordWriteMode === 'read-only' && value.createCalls !== undefined) {
    throw new Error('Invalid audit config: recordWriteMode "read-only" cannot be combined with createCalls');
  }
  for (const key of ['uiRoots', 'serviceRoots', 'sharedRoots']) {
    if (key in value && (!Array.isArray(value[key]) || !value[key].length || value[key].some(v => typeof v !== 'string' || !v.trim()))) {
      throw new Error(`${key} must be a nonempty directory array`);
    }
  }
  if (value.symbols !== undefined) {
    if (!value.symbols || Array.isArray(value.symbols) || typeof value.symbols !== 'object') {
      throw new Error('symbols must be an object');
    }
    for (const [role, name] of Object.entries(value.symbols)) {
      if (!SYMBOL_ROLES.includes(role) || typeof name !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(name)) {
        throw new Error(`Invalid audit symbol: ${role}`);
      }
    }
    if (new Set(Object.values(value.symbols)).size !== Object.values(value.symbols).length) {
      throw new Error('Audit symbols must be distinct');
    }
  }
  if (value.createCalls !== undefined) {
    if (!Array.isArray(value.createCalls) || !value.createCalls.length) {
      throw new Error('Invalid createCalls: expected a nonempty array');
    }
    for (const call of value.createCalls) {
      if (!call || typeof call !== 'object' || Array.isArray(call)
        || Object.keys(call).some(key => !['name', 'argument', 'property', 'methodArgument'].includes(key))
        || typeof call.name !== 'string' || !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(call.name)
        || !Number.isInteger(call.argument) || call.argument < 0 || call.argument > 32
        || (call.methodArgument !== undefined && (!Number.isInteger(call.methodArgument)
          || call.methodArgument < 0 || call.methodArgument > 32 || call.methodArgument === call.argument
          || defaultCreateCalls.some(item => item.name === call.name)))
        || (call.property !== undefined && (typeof call.property !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(call.property)))) {
        throw new Error('Invalid createCalls: use name, zero-based argument, optional property and a distinct methodArgument only for custom transports');
      }
    }
    if (new Set(value.createCalls.map(call => call.name)).size !== value.createCalls.length) {
      throw new Error('Invalid createCalls: names must be distinct');
    }
  }
  return value;
}
