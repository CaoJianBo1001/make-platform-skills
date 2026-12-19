import path from 'node:path';
import { closingIndex, codeMask, escapePattern, stripComments } from './permission-source-expressions.mjs';

// A bounded signal only. Every reference to a local fragment or component must be covered.
const shell = /<([A-Z][\w.]*(?:Shell|Layout))\b[^>]*>([\s\S]*?)<\/\1\s*>/gu;
const feedback = /<[A-Z][\w.]*\b[^>]*\bscope\s*=\s*(?:["']resource["']|\{[^}]*["']resource["'][^}]*\})[^>]*>/gu;
const within = (page,index) => page.shells.some(m=>index >= m.index && index < m.index + m[0].length);
const moduleName = file => path.posix.normalize(file.replaceAll('\\','/')).replace(/\.[cm]?[jt]sx?$/u,'');

function owner(page,index) {
  const functions = page.code.matchAll(/\b(export\s+)?function\s+([A-Z]\w*)\s*\(/gu);
  for (const m of functions) {
    if (m.index>index) break;
    const end=closingIndex(page.source,m.index+m[0].length-1);
    if (end<0) continue;
    const start=page.code.indexOf('{',end);
    if (start>=0 && start<index && closingIndex(page.source,start)>index) return {name:m[2],exported:!!m[1]};
  }
}

function guardedFragment(page,index) {
  const start=page.code.lastIndexOf(';',index)+1;
  const match=/\bconst\s+(\w+)\s*=\s*[^;]*$/u.exec(page.code.slice(start,index));
  if (!match) return false;
  const end=page.code.indexOf(';',index);
  if (end<0) return false;
  const name=escapePattern(match[1]);
  const refs=[...page.code.matchAll(new RegExp('\\b'+name+'\\b','gu'))];
  return refs.length>1 && refs[0].index<index && refs.slice(1).every(ref=>ref.index>end && within(page,ref.index));
}

function siblingDialog(page,index) {
  // Only the first, unconditional shell of the same returned fragment counts.
  return page.shells.some(m=>{
    const after=m.index+m[0].length;
    if (index<after || !/\breturn\s*\(?\s*<>\s*$/u.test(page.code.slice(0,m.index))) return false;
    const suffix=page.code.slice(after,index);
    if (!/^\s*(?:\{[^;{}<>]*&&\s*)?<(?:Modal|Dialog)\b/u.test(suffix)) return false;
    return !/<\/(?:Modal|Dialog)\s*>|;\s*return\b/u.test(suffix);
  });
}

function guardedParent(page,index,pages,depth=0) {
  const component=owner(page,index);
  if (!component) return false;
  const name=escapePattern(component.name);
  let found=false;
  for (const parent of pages) {
    const importLines=[...parent.source.matchAll(/\bimport\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gu)];
    const fromChild=importLines.filter(m=>moduleName(path.posix.join(path.posix.dirname(parent.file),m[2]))===page.file);
    const bindings=fromChild.flatMap(m=>m[1].split(',').map(s=>s.trim())).filter(n=>n.split(/\s+/u)[0]===component.name);
    if (bindings.some(n=>n!==component.name)) return false;
    if (parent===page || bindings.length) {
      // An alias, re-export or component value passed as a prop has unknown consumers.
      const mentions=parent.code.matchAll(new RegExp('\\b'+name+'\\b','gu'));
      for (const ref of mentions) {
        if (fromChild.some(m=>ref.index>=m.index && ref.index<m.index+m[0].length)) continue;
        if (/(?:<\/?|\bfunction\s+)$/u.test(parent.code.slice(0,ref.index))) continue;
        return false;
      }
    }
    const uses=[...parent.code.matchAll(new RegExp('<'+name+'\\b','gu'))];
    if (!uses.length) continue;
    if (parent===page) {
      if (!uses.every(m=>within(parent,m.index))) return false;
      found=true;
      continue;
    }
    // Standalone JSX fixtures may supply a same-name component without an import.
    if (component.exported ? !bindings.length : path.posix.basename(page.file)!==component.name || importLines.length) return false;
    if (!uses.every(m=>within(parent,m.index) || (depth===0 && guardedParent(parent,m.index,pages,1)))) return false;
    found=true;
  }
  return found;
}

export function auditScopedRouteFeedback(sources) {
  const pages=sources.map(({file,source})=>{
    const text=stripComments(source),code=codeMask(source);
    return {file:moduleName(file),source:text,code,shells:[...code.matchAll(shell)]};
  });
  return pages.flatMap((page,i)=>{
    const unresolved=[...page.source.matchAll(feedback)].some(m=>page.code[m.index]==='<' &&
      !within(page,m.index) && !siblingDialog(page,m.index) && !guardedFragment(page,m.index) && !guardedParent(page,m.index,pages));
    return unresolved ? ['resource_route_shell_unverified: '+sources[i].file+': resource feedback may replace the App shell; verify direct URL denial keeps navigation/header and makes zero protected requests'] : [];
  });
}
