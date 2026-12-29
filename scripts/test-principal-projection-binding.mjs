import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyProjectionBinding} from '../skills/make-app-permission/scripts/principal-projection.mjs';
import {principalFilterSignals} from '../skills/make-app-permission/scripts/principal-filter-signals.mjs';

const keys=['data.record.read','data.record.create','data.record.bulkCreate','data.record.update',
  'data.file.download','meta.entity.read','meta.field.read'];
const source=`
const permissionKeys = new Set<string>();
for (const key of ['data.record.read','data.record.create','data.record.bulkCreate','data.record.update',
  'data.file.download','meta.entity.read','meta.field.read']) {
  const [domain, resource, operation] = key.split('.');
  for (const d of [domain, '*']) for (const r of [resource, '*']) for (const op of [operation, '*'])
    permissionKeys.add([d, r, op].join('.'));
}
const permissionFilter = {expression: "permissionKey in ['" + [...permissionKeys].join("','") + "']"};
export class Gateway {
  async request(path:string, method:string, body?:BodyInit, target?:string, contentType?:string) {
    const {config,req}=this;
    const scope=config.preview || path.startsWith('/iam/') ? '/api/make' : '/make';
    const url=new URL(config.origin+scope+path);
    const headers=new Headers();
    if(target) headers.set('X-Make-Target','MakeService.'+target);
    const response=await this.fetchImpl(url.href,{method,headers,body,signal:this.signal,redirect:'manual'});
    return response;
  }
  post(path: string, target: string, body: object) {
    return this.request(path,'POST',JSON.stringify(body),target,'application/json');
  }
  principal(identity:Identity) {
    return this.post('/iam/v1/principal/permission', 'GetResource', {
      scope:'make://'+identity.tenantId+'/meta/app/'+this.config.appKey,
      filter: permissionFilter,
    });
  }
}
`;
const results=text=>principalFilterSignals(text);
const plain=source.replace('filter: permissionFilter,','');
const verified=plain.replace('identity.tenantId','identity.verifiedIdentity.tenantId')
  .replace('this.config.appKey','process.env.MAKE_APP_KEY');
test('仅在网关中解析日志上下文，不改变 IAM 请求归属',()=>{
  for(const sender of [verified,source]) {
    const headers="const headers=new Headers({traceparent:trace.parent});headers.set('X-Log-Id',trace.id);";
    const outside=sender.replace('const headers=new Headers();','const trace=this.trace;'+headers);
    const inside=outside.replace('this.trace',"resolveRequestTrace(req.headers.traceparent,req.headers['x-log-id'])");
    for(const variant of [outside,inside]) assert.deepEqual(results(variant),results(sender));
    const unknown=inside.replace('const response=',"headers.set(name,value);const response=");
    assert.deepEqual(results(unknown).map(s=>s.kind),['review']);
    for(const changed of [
      inside.replace('headers,body,','headers,body:req.headers.payload,'),
      inside.replace('JSON.stringify(body)','JSON.stringify(req.body)'),
      inside.replace('const headers=',"url.searchParams.set('appKey',req.query.appKey);const headers="),
      inside.replace('traceparent:trace.parent',"'X-Make-App-Key':req.headers.appKey"),
    ]) assert.ok(results(changed).some(s=>s.kind==='untrusted'));
  }
});
test('日志与权限请求共用网关也不能改写部署应用来源',()=>{
  const gateway=verified.replace('const headers=',"url.searchParams.set('appKey',process.env.MAKE_APP_KEY);const headers=")
    .replace('new Headers()', "new Headers({'X-Make-App-Key':process.env.MAKE_APP_KEY})");
  assert.deepEqual(results(gateway),[]);
  for(const write of ['process.env.MAKE_APP_KEY=req.query.appKey;', 'Object.assign(process.env,req.query);']){
    assert.equal(results(gateway.replace('const url=',write+'const url='))[0]?.kind,'untrusted');
  }
});
test('不带过滤时仍沿同一传输核实请求体，不能把方法入参推断为已认证租户',()=>{
  assert.deepEqual(results(verified),[]);
  assert.deepEqual(results(verified.replaceAll('post(','send(')),[]);
  for(const name of ['x-make-target','X-MAKE-TARGET']){
    assert.deepEqual(results(verified.replace('X-Make-Target',name)),[]);
    assert.deepEqual(results(source.replace('X-Make-Target',name)),results(source));
  }
  const [issue]=results(plain);
  assert.equal(issue.kind,'review');
  assert.match(issue.reason,/scope/);
  assert.match(results(plain.replace('JSON.stringify(body)','JSON.stringify(other)'))[0].reason,/transport/);
  assert.equal(results(plain.replace('identity.tenantId','req.body.tenantId'))[0].kind,'untrusted');
});

test('构造请求头与逐项设置均须核实应用和格式，未知或重复目标不通过',()=>{
  for (const sender of [verified,source]) {
    const init=value=>sender.replace('new Headers()', 'new Headers('+value+')');
    const appKey=sender===verified?'process.env.MAKE_APP_KEY':'config.appKey';
    const metadata="{'X-Make-App-Key':"+appKey+",Accept:'application/json','X-Make-Source':'app',traceparent:trace.parent,'X-Log-Id':trace.id}";
    for(const value of ['{ }', metadata])assert.deepEqual(results(init(value)),results(sender));
    for (const value of [
      metadata.replace(appKey,"'OtherApp'"), "{'Content-Type':'text/plain'}",
      "{'x-make-target':'MakeService.GetResource'}", "{'X-Make-Target':'other'}", 'opaque',
      "{...extra}", "{[key]:'value'}", "{'Accept':'application/json',accept:'application/json'}",
    ]) reject(init(value),value);
  }
});

for(const method of ['initial','set']) {
  const withLogin=verified.replaceAll('request(', 'send(').replace('new Headers();', method==='initial'
    ? "new Headers({Cookie:req.headers.cookie,'X-FORWARDED-HOST':req.headers.host,'x-forwarded-proto':'https'});"
    : "new Headers();headers.set('cookie',req.headers.cookie);headers.set('X-FORWARDED-HOST',req.headers.host);headers.set('x-forwarded-proto','https');");
  test(method+' 会话转发允许头名大小写和等价请求参数，拒绝替换值',()=>{
    for(const name of ['req','request']) {
      const sender=withLogin.replaceAll(/\breq\b/g,name);
      assert.deepEqual(results(sender),[]);
      if(method==='set') assert.deepEqual(results(sender.replace("headers.set('cookie'", "if ("+name+".headers.cookie) headers.set('cookie'")),[]);
      assert.equal(results(sender.replace(name+'.headers.host',name+'.body.host'))[0]?.kind,'untrusted');
      assert.equal(results(sender.replace('headers,body,','headers,body:'+name+'.headers.cookie,'))[0]?.kind,'untrusted');
    }
    if(method==='set')reject(withLogin.replace(".set('cookie'",".SET('cookie'"),'method case');
  });
  for(const [value,replacement] of [['req.headers.cookie',"'fixed'"],['req.headers.host',"'other'"],["'https'","'ftp'"]]) {
    test(method+' 不能仅凭头名放行 '+value,()=>assert.equal(results(withLogin.replace(value,replacement))[0]?.kind,'review'));
  }
  test(method+' 应用标识和范围必须能证明来自同一部署',()=>{
    const sender=verified.replace('new Headers();', method==='initial'
      ? "new Headers({'X-Make-App-Key':process.env.MAKE_APP_KEY});" : "new Headers();headers.set('X-Make-App-Key',process.env.MAKE_APP_KEY);");
    assert.deepEqual(results(sender),[]);
    assert.equal(results(sender.replace('process.env.MAKE_APP_KEY','config.appKey'))[0]?.kind,'review');
    for(const site of ['const headers=', 'return this.post(']) for(const kind of ['const','let','var']) {
      const shadowed=sender.replace(site,kind+" process={env:{MAKE_APP_KEY:'Other'}};"+site);
      assert.equal(results(shadowed)[0]?.kind,'review',site);
    }
    const scope=app=>sender.replace("'/meta/app/'+process.env.MAKE_APP_KEY","'/meta/app/'+"+app);
    assert.equal(results(scope("'DifferentApp'"))[0]?.kind,'review');
    assert.equal(results(scope('req.query.appKey'))[0]?.kind,'untrusted');
  });
}

test('校验拒绝分支按终止行为核对，不依赖错误工厂名',()=>{
  const guard=statement=>source.replace('return this.post(', "if (/\\s/.test(identity.tenantId) || /\\s/.test(this.config.appKey)) "+statement+";return this.post(");
  for(const name of ['contract','invalidScope','badRequest'])assert.deepEqual(results(guard('throw '+name+'()')),results(source));
  for(const changed of ['invalidScope()', 'throw invalidScope(identity)', 'throw invalidScope(); mutate()'])reject(guard(changed),changed);
});
test('只在请求清单中声明的键不能替代独立消费者，同时保留同文件中的业务引用',()=>{
  const scope='make://tenant/meta/app/books';
  const adapter={permissionKeys:keys,routeTarget:{scope}};
  const wire={fixed:true,projectionObserved:true,projectionKeys:keys,scope};
  const usage='check('+keys.map(key=>JSON.stringify(key)).join(',')+');';
  const bind=(gateway,other)=>{
    const [finding]=results(gateway);
    verifyProjectionBinding({...finding,sourceIndex:1},wire,adapter,[other,gateway]);
  };
  bind(source,usage);
  bind(source+usage,'');
  assert.throws(()=>bind(source,usage.replace('"data.file.download"','')));
  assert.throws(()=>bind(source+"check('data.record.delete');",usage));
});
test('同类三参 post 绑定实际 JSON 请求体，保留决策键与完整有序通配展开',()=>{
  const signals=results(source);
  assert.equal(signals.length,1);
  const [item]=signals;
  assert.equal(item.kind,'projection');
  assert.equal(item.line,source.split('\n').findIndex(row=>row.includes('return this.post('))+1);
  assert.deepEqual(item.keys,keys);
  const patterns=new Set(keys.flatMap(key=>Array.from({length:8},(_,mask)=>
    key.split('.').map((piece,i)=>mask&(4>>i)?'*':piece).join('.'))));
  assert.equal(patterns.size,36);
  const narrower=results(source.replace("'data.record.read',",''));
  assert.deepEqual(narrower[0].keys,keys.slice(1));
  assert.equal(item.expression,"permissionKey in ['"+[...patterns].join("','")+"']");
});

test('封闭展开不接受其他输入、变更、通配遗漏或顺序改变',()=>{
  for(const [from,to] of [
    ["'meta.entity.read'","'data.record.read'"],["'meta.entity.read'","'meta.*.read'"],
    ["'data.file.download'",'env.permission'],["'data.record.read',","'data.record.nonexistent',"],
    ['const permissionKeys','const Set = unknown;const permissionKeys'],
    ["[resource, '*']","['*',resource]"],["[domain, '*']","[domain]"],['[d, r, op]','[r,d,op]'],
    ['permissionKeys.add','if(valid)permissionKeys.add'],['.join("','")','.sort().join("','")'],
    ['export class','const alias=permissionFilter;alias.expression="all";export class'],
    ['export class',"permissionKeys.clear();export class"],
    ['export class',"const JSON = altered; export class"],
    ['export class',"function unrelated(){ permissionFilter.expression = choose(); } export class"],
  ])reject(source.replace(from,to),from);
});

test('必须证明同一类内最终传输的参数次序、URL、目标和实际请求体',()=>{
  for(const [from,to] of [
    ["'GetResource'","'ListResources'"],["'POST'","'GET'"],['return this.post','return next.post'],
    ['target: string, body: object','body: object, target: string'],
    ['post(path: string','post(){} post(path: string'],
    ['return this.request','body.filter=other;return this.request'],
    ['return this.request','return other.request'],
    ['JSON.stringify(body)','JSON.stringify({...body,...options})'],
    ['JSON.stringify(body)','JSON.stringify(override)'],
    ['method,headers,body','method,headers,body,...options'],
    ['method,headers,body','method,headers,body:alternate'],
    ['const response=','body=other;const response='],
    ['this.fetchImpl(url.href','this.fetchImpl(other'],
    ["'MakeService.'+target","'MakeService.ListResources'"],
    ["'MakeService.'+target","'makeservice.'+target"],
    ['new Headers();',"new Headers();headers.set('x-MAKE-Target','other');"],
    ["'/api/make'","'/make'"],
    ['principal(identity:Identity)','} class Second { principal(identity:Identity)'],
    ['return this.post','const permissionFilter=other;return this.post'],
    ['filter: permissionFilter','...options,filter: permissionFilter'],
    ['filter: permissionFilter','filter: permissionFilter, filter: other'],
    ['identity.tenantId','other.tenantId'],['this.config.appKey','otherApp'],
  ])reject(source.replace(from,to),from);
});
function reject(changed,reason){
  assert.notEqual(changed,source,reason);
  const signals=results(changed);
  assert.ok(signals.some(s=>s.kind==='review'||s.kind==='untrusted'),reason);
  assert.ok(!signals.some(s=>s.kind==='projection'),reason);
}

test('标准应用标识与链路头不改变三参 IAM 候选及独立取证要求',()=>{
  const log=[
    "headers.set('Accept','application/json');",
    "headers.set('X-Make-Source','app');","headers.set('X-Make-App-Key',config.appKey);",
    "headers.set('X-Log-Id',traceId);","headers.set('traceparent',parent);",
  ];
  const withHeaders=code=>source.replace('new Headers();','new Headers();'+code);
  const expected=results(source);
  for(const statement of [...log,log.join('')])assert.deepEqual(results(withHeaders(statement)),expected,statement);
  assert.deepEqual(results(withHeaders("headers.set('accept', 'application/json; charset=utf-8');")),expected);
  assert.deepEqual(results(withHeaders("headers.set('content-type',contentType);")),expected);
  reject(withHeaders("headers.set('Content-Type','text/plain');"),'wrong content type');
  const renamed=gateway.replace('return await',`
    outgoing.set("accept", "application/json");
    outgoing.set("x-make-source", "app");
    outgoing.set("x-make-app-key", this.config.appKey);
    outgoing.set("x-log-id", this.trace.id);
    outgoing.set("traceparent", this.trace.parent);
    return await`);
  assert.deepEqual(results(renamed),results(gateway));
  const standard=withHeaders(log.join(''));
  for(const [from,to] of [
    ["'Accept'","'X-Make-Target'"],["'application/json'","rewrite(payload)"],
    ["'app'","'other'"],['config.appKey','other.appKey'],['config.appKey','override()'],
    ['traceId','rewrite()'],['parent);','parent,override);'],["'X-Log-Id'",'arbitrary'],
    ["if(target) headers.set('X-Make-Target','MakeService.'+target);",''],
    ["'MakeService.'+target","'MakeService.ListResources'"],['method,headers,body','method,headers,body:other'],
  ])reject(standard.replace(from,to),to);
  assert.equal(results(standard.replace('config.appKey','req.headers.appKey'))[0]?.kind,'untrusted');
});

test('同类转发按实际调用绑定，改名不替代发送、来源和完整过滤对照',()=>{
  const renamed=source.replaceAll('request(', 'dispatch(').replace('principal(', 'load(');
  assert.deepEqual(results(renamed),results(source));
  const plain=renamed.replace('filter: permissionFilter,','');
  assert.match(results(plain)[0].reason,/scope/);
  for(const [before,after] of [
    ['return this.dispatch','this.dispatch=other;return this.dispatch'],
    ['async dispatch','async send'],
    ['JSON.stringify(body)','JSON.stringify(other)'],
  ])reject(renamed.replace(before,after),after);
  assert.equal(results(renamed.replace('JSON.stringify(body)','JSON.stringify(req.body)'))[0].kind,'untrusted');
});

test('不支持的转发签名仍拒绝已确认的浏览器请求体',()=>{
  for(const forwarding of [
    source.replace('body: object)', 'body: object, extra?: string)'),
    source.replace('return this.request','return await this.request'),
    source.replace('return this.request','this.log();return this.request'),
  ]){
    reject(forwarding,'unknown forwarding');
    for(const [from,to] of [['JSON.stringify(body)','JSON.stringify(req.body)'],['method,headers,body','method,headers,body:req.body']])
      assert.ok(results(forwarding.replace(from,to)).some(s=>s.kind==='untrusted'),to);
  }
});

test('浏览器提供的权限、租户、筛选条件和覆盖请求体仍明确拒绝',()=>{
  for(const [from,to] of [
    ['filter: permissionFilter','filter: req.query.filter'],
    ['identity.tenantId','req.body.tenantId'],
    ['filter: permissionFilter','...req.body, filter: permissionFilter'],
    ['JSON.stringify(body)','JSON.stringify(req.body)'],
    ['method,headers,body','method,headers,body:req.body'],
    ['export class','permissionFilter.expression=req.query.expression;export class'],
  ])assert.ok(results(source.replace(from,to)).some(s=>s.kind==='untrusted'),to);
});

test('类字段覆盖、重复目标、重写 URL 和修改传输选项无法获得投影证明',()=>{
  for(const [from,to] of [
    ['  principal(identity','  post=other; principal(identity'],
    ['  principal(identity','  request=other; principal(identity'],
    ['  principal(identity','  static post=other; principal(identity'],
    ['  principal(identity','  ["request"]=other; principal(identity'],
    ['    const response=',"    headers.set('X-Make-Target','other'); const response="],
    ['    const response=',"    const alias=url;alias.pathname='/other'; const response="],
    ['    const response=',"    url.searchParams.set('other','other');const response="],
    ['    const response=',"    const headersOverride = headers; headersOverride.set('X-Make-Target','fake');const response="],
    ['    const response=',"    const replacement='other'; method ||= replacement;const response="],
    ['    const response=',"    const params={url}; params.url.host='elsewhere';const response="],
    ["'GetResource'","getTarget()"],['return this.request','this.request=other;return this.request'],
  ])reject(source.replace(from,to),to);
});

test('输入来自请求头或作用于顶层权限键时也给出明确拒绝',()=>{
  for(const [from,to] of [
    ['JSON.stringify(body)','JSON.stringify(req.headers.expression)'],
    ['method,headers,body','method,headers,body:req.headers.payload'],
    ['method,headers,body','method,headers,body:req["body"].payload'],
    ["'data.file.download'",'req.query.extra'],
    ['export class','permissionKeys.add(req.query.permission);export class'],
  ])assert.ok(results(source.replace(from,to)).some(s=>s.kind==='untrusted'),to);
});

test('内置构造器或配置来源改变、传输自定义覆盖及未知路径继续要求复核',()=>{
  for(const [from,to] of [
    ['const permissionKeys','function Set(){} const permissionKeys'],
    ['const {config,req}=this','const {config,req}=alternate'],
    ['const headers=new Headers();','const headers=untrusted;'],
    ["    const response=","    if(value) headers.set(name,value); const response="],
    ["signal:this.signal","signal:(headers.clear(),this.signal)"],
  ])reject(source.replace(from,to),to);
  const unrelated="const another=new Set();for (const name of [req.body.other]){another.add(name);}";
  assert.equal(results(unrelated+source)[0].kind,'projection');
});

const gateway=source.slice(0,source.indexOf('export class'))+`
class CatalogClient {
  principal(actor) {
    return this.post('/iam/v1/principal/permission','GetResource',{
      scope:'make://'+actor.tenantId+'/meta/app/'+this.config.appKey,
      filter:permissionFilter
    });
  }
  post(endpoint, operation, input) {
    return this.request(endpoint,'POST',JSON.stringify(input),operation,'application/json');
  }
  async request(route, verb, payload, action, mime) {
    const destination=new URL('/api/make'+route,this.config.origin);
    const outgoing=new Headers();
    outgoing.set('X-Make-Target','MakeService.'+action);
    return await this.fetchImpl(destination.href,{
      method:verb,body:payload,headers:outgoing,redirect:'manual',signal:this.signal
    });
  }
}
`;
test('按实际传参和最终请求绑定，不要求宿主的局部变量、预览分支或 URL 拼接顺序',()=>{
  for(const url of ["'/api/make'+route,this.config.origin","this.config.origin + '/api/make' + route"]){
    const renamed=gateway.replace("'/api/make'+route,this.config.origin",url);
    assert.equal(results(renamed)[0]?.kind,'projection');
    for(const [before,after] of [
      ['actor.tenantId','foreign.tenantId'], ['stringify(input)','stringify(other)'],
      ["'POST',JSON.stringify(input),operation,'application/json'","'POST'"],
      ['return this.request','input.filter=other;return this.request'],
      ['input),operation','input),other'],['body:payload','body:fallback'],
      ['method:verb','method:other'],['headers:outgoing','headers:other'],
      ['this.config.origin','external.origin'],["'/api/make'","'/make'"],
      ['return await','destination.pathname=override; return await'],
      ['return await','const alias=outgoing;rewrite(alias);return await'],
      ['return await','verb=override;return await'],
      ['return await','payload=override;return await'],
      ['return await','outgoing.set("X-Make-Target",wrong);return await'],
      ['outgoing.set','if (false) outgoing.set'],
      ['body:payload','body:payload,...options'],
    ]){
      const changed=renamed.replace(before,after);
      assert.notEqual(changed,renamed);
      reject(changed,after);
    }
    reject(renamed.replace('return this.request',"const alias='filter' in input?input.filter:undefined;const label=alter(alias);return this.request")
      .replace("'application/json'","'application/json',label"),'escaped filter via logging argument');
    assert.equal(results(renamed.replace('body:payload','body:req.body'))[0].kind,'untrusted');
  }
});

test('自定义业务路径和请求异常处理不改变 IAM 目标，错误的 IAM 前缀仍拦截',()=>{
  const conditional=source.replace('config.preview || ','')
    .replace("'/make'","'/internal'").replace('const response=','try { const response=')
    .replace('return response;','return response; } catch(error){throw error;}');
  assert.equal(results(conditional)[0]?.kind,'projection');
  reject(conditional.replace("'/api/make'","'/private'"),'incorrect IAM prefix');
  reject(conditional.replace('{config,req}','{untrusted:config,req}'),'unbound configuration');
  reject(conditional.replace('path.startsWith','changeOrigin(config) || path.startsWith'),'unverified branch side effect');
  reject(conditional.replace('const scope=',"config.origin=external;const scope="),'overwritten origin');
});
