// Resolve bounded route literals from the same source inventory the CLI scanned.
// Do not import or evaluate project code, including a workspace's build output.
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {closingIndex,codeMask,declarations,escapePattern,parseCall,splitTopLevel,stripComments} from './permission-source-expressions.mjs';
import {blockEnd,mutated,namedImports,scopeAt} from './permission-source-bindings.mjs';
import {permissionKeyBindings} from './readonly-write-surface-audit.mjs';

function exportedSource(units,owner,name,specifier) {
  if(specifier.startsWith('.')) {
    const target=resolve(dirname(owner.file),specifier).replace(/\.[jt]sx?$/,'');
    const matches=units.filter(unit=>resolve(unit.file).replace(/\.[jt]sx?$/,'')===target);
    assert.equal(matches.length,1,'missing or ambiguous route source');
    return matches[0];
  }
  // An in-scope workspace may re-export a literal catalogue through its entry.
  const entries=units.filter(unit=>{
    if(!/^index\.[jt]s$/.test(basename(unit.file))||basename(dirname(unit.file))!=='src')return false;
    const file=join(dirname(dirname(unit.file)),'package.json');
    if(!existsSync(file))return false;
    const pkg=JSON.parse(readFileSync(file,'utf8'));
    return pkg.name===specifier&&pkg.exports?.['.']?.import==='./dist/index.js';
  });
  assert.equal(entries.length,1,'unresolved route workspace entry');
  const [entry]=entries;
  const links=[...entry.text.matchAll(/\bexport\s*\{([^}]+)\}\s*from\s*(['"])(\.[^'"]+)\2/g)]
    .filter(m=>entry.mask.startsWith('export',m.index)&&m[1].split(',').some(key=>key.trim()===name));
  assert.equal(links.length,1,'missing or ambiguous route catalogue export');
  return exportedSource(units,entry,name,links[0][3]);
}

const parts = value=>splitTopLevel(value.slice(1,-1),',').filter(Boolean);
const unproven='unverified route binding';
function staticValue(units,consumer,name,kind) {
  const imports=namedImports(consumer.text,consumer.mask).filter(i=>i.names.includes(name));
  assert.ok(imports.length<=1&&(!imports.length||units.every(u=>u.file)),unproven);
  const unit=imports.length?exportedSource(units,consumer,name,imports[0].specifier):consumer;
  const key=escapePattern(name);
  const param=new RegExp('\\b'+key+'\\b');
  for(const params of consumer.mask.matchAll(/\bfunction\s*\w*\s*\(([^()]*)\)|\(([^()]*)\)\s*=>|\b(\w+)\s*=>/g)){
    assert.ok(!param.test(params[1]??params[2]??params[3]),'shadowed route binding');
  }
  const declaration=new RegExp('\\b(export\\s+)?const\\s+'+key+'\\s*(?::\\s*\\w+\\[\\]\\s*)?=\\s*(?=[\\[{])','g');
  const matches=[...unit.mask.matchAll(declaration)];
  assert.equal(matches.length,1,unproven);
  const [m]=matches;
  const start=m.index+m[0].length,end=closingIndex(unit.text,start);
  assert.ok((unit===consumer||m[1])&&scopeAt(unit.mask,m.index).length===0&&unit.text[start]===kind&&end>start,unproven);
  assert.ok(/^[ \t]*(?:as const[ \t]*)?(?:;|\r?\n|$)/.test(unit.text.slice(end+1)),unproven);
  for(const other of units){
    if(!other.mask.includes(name))continue;
    assert.ok(!mutated(other,name,other===unit?end+1:0,other.mask.length),'mutated route binding');
  }
  return unit.text.slice(start,end+1);
}

export function routeLiteral(units,consumer,value,comparison,at) {
  const reference=value.match(/^(\w+)\.(\w+)/);
  if(!reference)return;
  const tail=value.slice(reference[0].length).trimStart();
  if(!/^(?:[,;)}]|$)/.test(tail)&&!(comparison&&/^(?:&&|\|\||\?(?![?.]))/.test(tail)))return;
  const entries=new Map();
  for(const entry of parts(staticValue(units,consumer,reference[1],'{'))){
    const m=entry.match(/^(\w+)\s*:\s*(['"])(\/[\w:./-]*)\2$/);
    assert.ok(m&&!entries.has(m[1]),unproven);
    entries.set(m[1],m[3]);
  }
  const path=entries.get(reference[2]);
  if(!path||!path.includes(':processInstanceId'))return path;
  // The workflow IDs name records, never page types or entities. Only a
  // literal table referenced by matchRoutes may declare this suffix.
  if(comparison||!/\bmatchRoutes\s*\(\s*\[\s*(?:\{\s*path\s*:\s*\w+\.\w+\s*\}\s*,\s*)*\{\s*$/.test(consumer.mask.slice(0,at)))return;
  if(!/\/:processInstanceId(?:\/:taskId)?$/.test(path))return;
  return path.replace(/\/:processInstanceId(\/:taskId)?$/,(_,task)=>task?'/:id/:id':'/:id');
}

// The only supported lookup is a positive branch on the matched result,
// with an unknown-type refusal and an independent creation guard before use.
export function cataloguePaths(units,consumer,path,result,end,input) {
  const {mask,text}=consumer;
  const tail=mask.slice(end+1);
  const branch=tail.match(new RegExp('if\\s*\\(\\s*'+result+'\\s*\\)\\s*\\{'));
  assert.ok(branch,'unbounded route parameter');
  const open=end+branch.index+branch[0].length;
  assert.deepEqual(scopeAt(mask,open),scopeAt(mask,end),'unrelated route type guard');
  const close=closingIndex(text,open);
  // Require one closed lookup. Either denial must terminate without using
  // the selected row. The UI challenge independently checks the true outcome.
  const body=text.slice(open+1,close).trim();
  const lookup=body.match(/^const\s+(\w+)\s*=\s*(\w+)\.find\(\s*(\w+)\s*=>\s*\3\.id\s*===\s*(\w+)\.params\.type\s*\)\s*;/);
  assert.ok(lookup && lookup[4]===result,'unverified route type lookup');
  const [statement,item,catalogue]=lookup;
  const branches=body.slice(statement.length).trim().split(/\s*\belse\b\s*/);
  assert.equal(branches.length,3,'unverified route type guard');
  const simple=part=>part.trim().replace(/^\{\s*([^;]+;)\s*\}$/,'$1');
  const reject=(branch,guard,status)=>{
    const match=branch.match(/^if\s*\(\s*!\s*([\w.]+)\s*\)\s*([\s\S]+)$/);
    if (!match || !guard(match[1])) return false;
    const action=simple(match[2]);
    return /^return(?:\s+null)?\s*;$/.test(action) ||
      action.match(/^\w+\(\s*\{\s*state\s*:\s*(['"])(\w+)\1\s*\}\s*\)\s*;$/)?.[2]===status;
  };
  const start=simple(branches[2].match(/^([\s\S]+?)\breturn\s*;$/)?.[1]??'')
    .match(/^\w+\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*;$/);
  assert.ok(reject(branches[0],name=>name===item,'missing') &&
    reject(branches[1],name=>/^(?:\w+\.)?(?:create|canCreate)$/.test(name),'forbidden') &&
    start?.[1]===item && start[2]===input,'unverified route type guard');
  const parent=scopeAt(mask,end).at(-1);
  const rest=mask.slice(close+1,parent===undefined?undefined:closingIndex(text,parent));
  const early=tail.slice(0,branch.index);
  const use=new RegExp('\\b'+result+'\\b');
  assert.ok(!use.test(early)&&!use.test(rest),'unverified use of route type');
  const ids=parts(staticValue(units,consumer,catalogue,'[')).map(row=>{
    assert.ok(row.startsWith('{')&&row.endsWith('}'),unproven);
    const fields=parts(row).map(field=>{
      const match=field.match(/^(\w+)\s*:\s*([\s\S]+)$/);
      assert.ok(match,unproven);
      return [match[1],match[2]];
    });
    const object=new Map(fields);
    const id=object.get('id')?.match(/^(['"])([\w-]+)\1$/)?.[2];
    assert.ok(id&&object.size===fields.length,unproven);
    return id;
  });
  assert.ok(ids.length&&new Set(ids).size===ids.length,unproven);
  return ids.map(id=>path.replace(':type',id));
}

export function routeUnits(sources,files) {
  return sources.map((source,index)=>{
    const text=stripComments(source);
    // Only files with a relevant call need lexical resolution.
    let bindings;
    return {text,mask:codeMask(text),file:files?.[index],
      bindingAt:(name,at)=>(bindings??=permissionKeyBindings(text)).resolve(name,at)};
  });
}

const routerHook=({text,mask,bindingAt},name,at)=>!bindingAt(name,at)&&namedImports(text,mask).some(i=>
  /^react-router(?:-dom)?$/.test(i.specifier)&&i.names.includes(name));

// React Router supplies both locations to this predicate. Comparing them
// declares no destination. Other pathname expressions are still scanned.
export function comparisonPaths(unit,at,value) {
  const {text,mask}=unit;
  const before=mask.slice(0,at);
  if (/^nextLocation\.pathname\s*(?:&&|\|\||[),;]|$)/.test(value) &&
      /(?<![\w$.])useBlocker\s*\(\s*\(\s*\{\s*currentLocation\s*,\s*nextLocation\s*\}\s*\)\s*=>[\w\s(!&|]*\bcurrentLocation\.$/.test(before) &&
      routerHook(unit,'useBlocker',at)) return [];

  // A local conditional address contributes BOTH paths to coverage.
  const name=value.match(/^(\w+)\s*(?=&&|\|\||\?(?![?.])|[,;)}]|$)/)?.[1];
  if(!name)return;
  const open=scopeAt(mask,at).at(-1);
  const bindings=declarations(text).filter(d=>d.name===name && d.end<at && scopeAt(mask,d.index).at(-1)===open);
  if(bindings.length!==1 || new RegExp('\\b'+name+'\\b|=>').test(before.slice(bindings[0].end)))return;
  const choice=bindings[0].expression.match(/^\w+\s*\?\s*(['"])(\/[\w./-]*)\1\s*:\s*(['"])(\/[\w./-]*)\3$/);
  if(choice)return [choice[2],choice[4]];
}

// A data object's path is not a route when it is a typed member, a local
// pathname bookmark, or a value passed inline to a non-routing UI control.
export function localPath({text,mask},tags,open,at) {
  const before=mask.slice(0,open);
  const value=mask.slice(at);
  if(/\btype\s+\w+\s*=\s*$/.test(before)&&/^path\s*:\s*string\s*[;}]/.test(value))return true;
  const object=mask.slice(open,closingIndex(mask,open)+1);
  if(!object||/\b(?:path\s*:.*\bpath|element|Component|loader|children|action|index|lazy)\s*:|\.\.\./s.test(object))return false;
  if(/\b(?:create\w*Router|matchRoutes|useRoutes|routes?)\b/.test(mask))return false;
  if(/^path\s*:\s*\w+\.pathname\s*[,}]/.test(value)&&
    /(?:\bconst\s+\w+\s*=\s*useRef\s*\(|\b\w+\.current\s*=)\s*$/.test(before))return true;
  if(/^path\s*:(?!\s*_)/.test(value)&&/\b(?:id|\w+Id)\s*:/.test(object)&&
    /^\s*\}\s*\/>/.test(mask.slice(open+object.length))) {
    const inline=text.slice(open,open+object.length);
    return tags.some(tag=>!tag.uncertain&&tag.index<open&&tag.end>at&&!/Route/.test(tag.name)&&
      tag.props.get('current')===inline);
  }
  return false;
}

export function sessionPath(mask,open) {
  const before=mask.slice(0,open);
  const name=before.match(/\bconst\s+(\w+)\s*=\s*$/)?.[1];
  const end=closingIndex(mask,open);
  if(!name||end<0||!/\bpath\s*:\s*string\b[^;]*=>\s*\{\s*(?:const\s+[^;]+;\s*)*const\s+\w+\s*=\s*$/.test(before))return false;
  const object=mask.slice(open,end+1);
  return !/(?:\.\.\.|\b(?:path|element|Component|loader|children|action|index|lazy)\s*:)/.test(object)&&
    /:\s*new\s+\w+\s*\(/.test(object)&&
    new RegExp('\\.current\\s*=\\s*'+escapePattern(name)+'\\s*;').test(mask.slice(end+1))&&
    !/\b(?:create\w*Router|matchRoutes|useRoutes|routes)\b/.test(mask);
}

// An editor can remember a replacement address. Require its encoded record
// builder and include that page in the same bidirectional coverage check.
export function replacementPath(unit,at) {
  const {mask,bindingAt}=unit;
  const owner=mask.slice(0,at).match(/\b(\w+)$/)?.[1];
  if(!owner||!/^\.path\s*=\s*path\s*;/.test(mask.slice(at)))return;
  const call=mask.slice(0,at).match(/\bconst\s+path\s*=\s*(\w+)\s*\(\s*\w+\s*\)\s*;\s*if\s*\([^;]*\b(\w+)\.path\s*===\s*path\)\s*return;\s*\w+$/);
  if(!call||call[2]!==owner)return;
  const builder=bindingAt(call[1],call.index)?.decl;
  const match=builder?.kind==='const' && builder.expression.match(/^\((\w+)\s*:\s*string\)\s*=>\s*(['"])(\/[\w/-]+\/)\2\s*\+\s*encodeURIComponent\(\1\)$/);
  if(!match)return;
  const block=scopeAt(mask,at).at(-1);
  const after=mask.slice(at,blockEnd(mask,block));
  for (const statement of splitTopLevel(after,';').slice(1)) {
    if(/^void\s+/.test(statement)){
      const move=parseCall(statement.slice(4));
      const nav=move && bindingAt(move.name,at)?.decl;
      if(nav?.kind!=='const'||nav.end>=at||!/^useNavigate\s*\(\s*\)$/.test(nav.expression)||
          !routerHook(unit,'useNavigate',nav.index))return;
      const target=move.args[0];
      if(!target.startsWith('{')||closingIndex(target,0)!==target.length-1)return;
      const [pathname,...rest]=parts(target);
      if(!/^pathname\s*:\s*path$/.test(pathname)||!rest.every(field=>/^(?:search|hash)(?:\s*:.+)?$/s.test(field)))return;
      return match[3]+':id';
    }
    if(!/^(?:const\s+|if\s*\([^()]*\)\s*[\w.]+\()/.test(statement) ||
      /\b(?:path|pathname|navigate|return|throw|break|continue)\b|=>/.test(statement))return;
  }
}
