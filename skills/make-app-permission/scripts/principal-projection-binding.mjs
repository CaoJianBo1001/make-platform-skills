// One bounded class wrapper and one closed module initializer. The result is
// only a candidate: the host must also prove the actual request and decisions.
import {calls, closingIndex, codeMask, declarations, escapePattern, splitTopLevel} from './permission-source-expressions.mjs';
import {mutated,scopeAt} from './permission-source-bindings.mjs';
import {projectionExpression} from './principal-projection.mjs';

const segment = /^(['"])((?:data|meta)\.[A-Za-z][\w-]*\.[A-Za-z][\w-]*)\1$/;
const occurrences = (code,name)=>(code.match(new RegExp('\\b'+escapePattern(name)+'\\b','g'))??[]).length;
const trimTrailing = items=>items.at(-1)==='' ? items.slice(0,-1) : items;
const list = (text,separator=',')=>trimTrailing(splitTopLevel(text,separator));

function projection(text,code,filter,at) {
  // Reject writes, aliases, shadows and references even *after* the class.
  // A module initializer can run before a later method invocation.
  if(occurrences(code,filter)!==2 || /\bSet\b/.test(code.replace(/\bnew\s+Set\b/g,'')))return;
  const decl=/\bconst\s+([a-zA-Z_]\w*)\s*=\s*new\s+Set\s*(?:<\s*string\s*>)?\s*\(\s*\)\s*;\s*for\s*\(\s*const\s+([a-zA-Z_]\w*)\s+of\s*\[/g;
  for(const match of code.slice(0,at).matchAll(decl)){
    const [,set,key]=match;
    if(scopeAt(code,match.index).length)continue;

    const open=match.index+match[0].length-1;
    const end=closingIndex(text,open);
    if(end<0)continue;
    const header=code.slice(end+1).match(/^\s*\)\s*\{/);
    if(!header)continue;
    const begin=end+header[0].length;
    const close=closingIndex(text,begin);
    if(close<0||close>=at)continue;
    const output=text.slice(close+1,at).match(/^\s*const\s+(\w+)\s*=\s*\{\s*expression\s*:\s*"permissionKey in \['"\s*\+\s*\[\s*\.\.\.(\w+)\s*\]\.join\(\s*"','"\s*\)\s*\+\s*"'\]"\s*,?\s*\}\s*;/);
    if(output?.[1]!==filter||output[2]!==set)continue;
    if(hasBrowserInput(text.slice(open+1,end))||
       new RegExp('\\b'+set+'\\.add\\s*\\(\\s*(?:req|request)\\.').test(code))return {untrusted:true};
    if(occurrences(code,set)!==3)continue;
    const keys=list(text.slice(open+1,end)).map(s=>s.match(segment)?.[2]);
    if(!keys.length||!keys.every(Boolean)||new Set(keys).size!==keys.length)continue;
    const body=text.slice(begin+1,close).trim();
    // Split, nest in dimension order, join and insert once. No conditionals
    // or transformations can omit broad deny rules from the wire list.
    const split=body.match(/^const\s*\[\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*\]\s*=\s*(\w+)\.split\(\s*(['"])\.\5\s*\)\s*;\s*/);
    if(!split||split[4]!==key)continue;
    let statement=body.slice(split[0].length);
    const indexes=[];
    for(const dimension of split.slice(1,4)){
      const loop=statement.match(/^for\s*\(\s*const\s+(\w+)\s+of\s*\[\s*(\w+)\s*,\s*(['"])\*\3\s*\]\s*\)\s*/);
      if(!loop||loop[2]!==dimension)break;
      indexes.push(loop[1]);
      statement=statement.slice(loop[0].length);
    }
    if(indexes.length!==3||new Set([set,key,...split.slice(1,4),...indexes]).size!==8)continue;
    const add=statement.match(/^(\w+)\.add\(\s*\[\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*\]\.join\(\s*(['"])\.\5\s*\)\s*\)\s*;$/);
    if(!add||add[1]!==set||indexes.some((v,i)=>add[i+2]!==v))continue;
    try {return {keys,expression:projectionExpression(keys),keyRange:[open,end+1]};} catch {return;}
  }
}

function method(text,code,owner,name){
  const declarations=calls(text,name).filter(m=>/^\s*\{/.test(code.slice(m.end))&&scopeAt(code,m.index).at(-1)===owner);
  if(declarations.length!==1)return;
  const m=declarations[0];
  const start=code.indexOf('{',m.end),end=closingIndex(text,start);
  if(end<0||/(?:\.|\bstatic\s+|\bfunction\s+)$/.test(code.slice(0,m.index)))return;
  const params=trimTrailing(m.args).map(arg=>arg.match(/^([A-Za-z_]\w*)(?:\??\s*:\s*[^=]+)?$/)?.[1]);
  if(params.every(Boolean)&&new Set(params).size===params.length)return {start,end,params,body:text.slice(start+1,end).trim()};
}

function postForwards(post,relay) {
  const [path,target,body]=post.params;
  const statements=list(post.body,';');
  const returned=statements.pop()?.match(/^return[ \t]+([\s\S]+)$/)?.[1];
  if(post.params.length!==3||returned!==post.body.slice(relay.index,relay.end))return;
  const args=trimTrailing(relay.args);
  if(args[0]!==path||!/^(['"])POST\1$/.test(args[1])||
    args[2]?.replace(/\s/g,'')!=='JSON.stringify('+body+')'||args[3]!==target||!/^(['"])application\/json\1$/.test(args[4]))return;
  if(!statements.length)return args.length===5;
  // Optional diagnostics cannot receive the payload or its scope/filter.
  const [read,label]=statements;
  const property=read.match(/^const\s+\w+\s*=\s*(['"])(\w+)\1\s+in\s+(\w+)\s*\?\s*(\w+)\.\2\s*:\s*undefined$/);
  return statements.length===2 && args.length===6 && property?.[3]===body && property[4]===body &&
    !['scope','filter'].includes(property[2]) &&
    label.match(/^const\s+(\w+)\s*=/)?.[1]===args[5] &&
    !new RegExp('\\b(?:'+[body,target,'this','JSON','req','request'].join('|')+')\\b|[=+\\-]{2}|\\b'+path+'\\s*=').test(codeMask(label).replaceAll('===',''));
}

function hasBrowserInput(source) {
  const mask=codeMask(source.replace(/\[\s*(['"])(query|body|params|headers)\1\s*\]/g,'.$2'));
  return /\b(?:req|request)\s*\??\.\s*(?:query|body|params|headers)\b/.test(mask);
}

// Match the IAM destination, independently of how other paths are routed.
function destination(mask,url,path,binding) {
  const properties=mask.match(/^\s*const\s*\{([^{}]*)\}\s*=\s*this\s*;/)?.[1];
  const config=properties&&list(properties).includes('config')?'config':'this.config';
  if(mutated({mask},config,0,mask.length))return false;
  const init=binding(url)?.match(/^new\s+URL\(([\s\S]*)\)$/);
  if(!init)return false;
  const parts=list(init[1]);
  const pieces=list(parts[0]??'','+');
  if(parts.length===2?parts[1]!==config+'.origin':parts.length!==1||pieces.shift()!==config+'.origin')return false;
  if(pieces.length!==2||pieces[1]!==path)return false;
  const base=pieces[0];
  if(/^(['"])\/api\/make\1$/.test(base))return config;
  if(!/^\w+$/.test(base)||occurrences(mask,base)!==2)return false;
  const selected=list(binding(base)??'','?');
  if(selected.length===1)return /^(['"])\/api\/make\1$/.test(selected[0]) && config;
  const conditions=list(selected[0],'||');
  return selected.length===2 && conditions.pop()?.match(/^(\w+)\.startsWith\((['"])\/iam\/\2\)$/)?.[1]===path &&
    conditions.every(item=>/^\w+(?:\.\w+)*$/.test(item)) &&
    /^(['"])\/api\/make\1\s*:/.test(selected[1]) && config;
}

export function fieldsOf(value, keyPattern = /^(?:["'](\w+)["']|(\w+))\s*(?::|$)/) {
  if (!value.startsWith('{') || closingIndex(value, 0) !== value.length - 1) return [];
  return splitTopLevel(value.slice(1, -1), ',').filter(Boolean).map(field => {
    const key = field.match(keyPattern);
    if (!key) return { key: '?', value: field };
    return { key: key[1] ?? key[2], value: field.slice(key[0].length).trim() || field };
  });
}

// Classify the value actually sent, not unrelated reads in the request method.
const unverified = value => hasBrowserInput(value) ? 'untrusted' : false;

// A constructor initializer may supply metadata, never the target set later.
function headerBinding(value = '',appKey,target) {
  const entries = fieldsOf(value,/^(?:["']([\w-]+)["']|(\w+))\s*:/);
  if(!entries.length)return target===undefined && /^\{\s*\}$/.test(value);
  const seen=new Set();
  for(const field of entries) {
    const key=field.key.toLowerCase();
    if(seen.has(key))return false;
    seen.add(key);
    if(key==='x-make-target' ? field.value!==target : !iamMetadataHeader(key,field.value,appKey))return unverified(field.value);
  }
  return target===undefined || seen.has('x-make-target');
}

export const iamHeaders=(value,appKey,target)=>headerBinding(value,appKey,target)===true;

// Supplemental headers cannot prove the target, the identity or the scope.
function iamMetadataHeader(name,value,appKey,contentType) {
  if(name==='cookie')return /^(?:req|request)\.headers\.cookie$/.test(value);
  if(name==='x-forwarded-host')return /^(?:req|request)\.headers\.host$/.test(value);
  if(name==='x-forwarded-proto')return /^(['"])https?\1$/.test(value);
  if(name==='content-type' && value===contentType)return true;
  if(name==='accept'||name==='content-type')return /^(['"])application\/json(?:;\s*charset=utf-8)?\1$/i.test(value);
  if(name==='x-make-source')return /^(['"])app\1$/.test(value);
  if(name==='x-make-app-key')return value===appKey;
  return (name==='x-log-id'||name==='traceparent') &&
    /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(value) && !/\b(?:req|request)\b/.test(value);
}

function requestForwards({body,params},scopeOnly) {
  const [path,verb,payload,target]=params;
  const sends=calls(body,'this\\.fetchImpl');
  if(params.length<5||params.length>7||sends.length!==1)return false;
  const [{args,index}]=sends;
  const url=args[0]?.match(/^(\w+)\.href$/)?.[1];
  if(!url||args.length!==2||!/^\{[\s\S]*\}$/.test(args[1]))return false;
  const fields=list(args[1].slice(1,-1));
  const options=new Map(fields.map(item=>{
    const [key,value=key]=splitTopLevel(item,':');
    return [key,value];
  }));
  if(hasBrowserInput(options.get('body')??''))return 'untrusted';
  const headers=options.get('headers');
  if(fields.length!==5||options.size!==5||options.get('method')!==verb||options.get('body')!==payload||
    !/^[A-Za-z_]\w*$/.test(headers??'')||!/^(['"])manual\1$/.test(options.get('redirect'))||!options.has('signal'))return false;
  const prefix=body.slice(0,index), mask=codeMask(prefix);
  const locals=declarations(body).filter(decl=>decl.index<mask.length&&!scopeAt(mask,decl.index).length);
  const binding=name=>locals.find(item=>item.name===name)?.expression;
  const config=destination(mask,url,path,binding);
  const initial=binding(headers)?.match(/^new Headers\(([\s\S]*)\)$/)?.[1].trim();
  // The projected request binds this.config in its payload and requires wire evidence.
  // A scope-only call cannot assume that a separate config matches the deployment.
  if(scopeOnly && (params.includes('process') || /\b(?:const|let|var)\s+process\b/.test(mask)))return false;
  if(scopeOnly && mutated({mask},'process',0,mask.length))return unverified(prefix);
  const appKey=scopeOnly?'process.env.MAKE_APP_KEY':config+'.appKey';
  if(!config || initial===undefined)return false;
  const metadata=initial ? headerBinding(initial,appKey) : true;
  if(metadata!==true)return metadata;
  const references=new RegExp('(?<![\\w.])('+[url,headers,path,verb,target,payload].join('|')+')\\b','g');
  if(codeMask(options.get('signal')).match(references))return false;
  let bound=false;
  for(const match of mask.matchAll(references)){
    const before=mask.slice(0,match.index),after=prefix.slice(match.index+match[0].length);
    if(match[0]===url){
      if(/\bconst\s+$/.test(before))continue;
      const value=after.match(/^\.searchParams\.set\((['"])appKey\1,\s*([\w.]+)\)\s*;/)?.[2];
      if(value!==appKey)return unverified(value??'');
    }else if(match[0]===headers){
      if(/\bconst\s+$/.test(before))continue;
      const set=after.match(/^\.set\(\s*(['"])([\w-]+)\1\s*,\s*(.+?)\s*\)\s*;/s);
      const key=set?.[2].toLowerCase();
      if(set && iamMetadataHeader(key,set[3],appKey,params[4]))continue;
      if(set && hasBrowserInput(set[3]))return 'untrusted';
      const scope=scopeAt(mask,match.index);
      // A trailing optional argument is absent on this exact call.
      if(!bound && params[6] && scope.some(open=>new RegExp('\\bif\\s*\\(\\s*'+params[6]+'\\s*\\)\\s*$').test(mask.slice(0,open))))continue;
      if(bound || scope.length || !new RegExp(';\\s*(?:if\\s*\\(\\s*'+target+'\\s*\\)\\s*)?$').test(before) ||
        key!=='x-make-target' || set[3].match(/^(['"])MakeService\.\1\s*\+\s*(\w+)$/)?.[2]!==target)return false;
      bound=true;
    }else if(match[0]===verb){
      if(!/[,{\s]\s*$/.test(before)||!/^\s*\}/.test(after))return false;
    }else if(match[0]===target){
      if(!(/\bif\s*\(\s*$/.test(before)||/\+\s*$/.test(before))||!/^\s*\)/.test(after))return false;
    }else if(!/^(?:\.startsWith\(|\.split\(|\s*[,)])/.test(after))return false;
  }
  return bound && !occurrences(mask,payload);
}

export function gatewayBinding(text,code,call){
  if(call.args.length!==3||!/^(['"])\/iam\/v1\/principal\/permission\1$/.test(call.args[0])||
    !/\bthis\.$/.test(code.slice(0,call.index))||
    !/^(['"])GetResource\1$/.test(call.args[1]))return;
  const [owner,start,...rest]=scopeAt(code,call.index);
  if(start===undefined||rest.length||!/(?:^|\s)class\s+\w+\s*$/.test(code.slice(0,owner)))return;
  const post=method(text,code,owner,escapePattern(call.name));
  if(!post)return;
  if(hasBrowserInput(post.body))return {untrusted:true};
  const relay=calls(post.body,'this\\.\\w+').at(-1);
  if(!relay)return;
  const name=relay.name.slice('this.'.length);
  const request=method(text,code,owner,name);
  if(!request)return;
  const payloadFields=fieldsOf(call.args[2]);
  const scopeOnly=payloadFields.length===1 && payloadFields[0].key==='scope';
  const forwarded=requestForwards(request,scopeOnly);
  if(forwarded==='untrusted')return {untrusted:true};
  const names=`(?:${escapePattern(call.name)}|${name})`;
  const replaced=new RegExp(String.raw`\b${names}\s*=|\[\s*(['"])${names}\1\s*\]\s*=`);
  const rebound=new RegExp(String.raw`\bJSON\b(?!\.(?:parse|stringify)\s*\()|\.\s*(?:${names}|fetchImpl)\s*=(?!=)`);
  if(!forwarded||replaced.test(text.slice(owner,closingIndex(text,owner)))||rebound.test(code)||!postForwards(post,relay))return;
  if(scopeOnly)return {bodyIndex:2};
  const entry=code.slice(owner+1,start).match(/\b(\w+)\s*\([^()]*\)\s*$/)?.[1];
  const principal=entry && method(text,code,owner,entry);
  if(!principal||principal.start!==start||principal.params.length!==1||/^(req|request)$/.test(principal.params[0]))return;
  const actor=principal.params[0];
  const before=code.slice(start+1,call.index).replace(new RegExp('\\b'+actor+'(?=\\.tenantId\\b)','g'),'identity');
  if(!/^\s*(?:if\s*\(\s*_\s*\.test\(identity\.tenantId\)\s*\|\|\s*_\s*\.test\(this\.config\.appKey\)\s*\)\s*throw[ \t]+[A-Za-z_$][\w$]*\(\);\s*)?return[ \t]+this\.$/.test(before)||
    !/^\s*;\s*$/.test(code.slice(call.end,principal.end)))return;
  const payload=call.args[2].match(/^\{\s*scope\s*:\s*(['"])make:\/\/\1\s*\+\s*(\w+)\.tenantId\s*\+\s*(['"])\/meta\/app\/\3\s*\+\s*this\.config\.appKey\s*,\s*filter\s*:\s*(\w+)\s*,?\s*\}$/);
  if(payload?.[2]!==actor)return;
  return projection(text,code,payload[4],owner);
}
