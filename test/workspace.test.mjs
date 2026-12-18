import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assemble, options } from '../server.mjs';
import { githubApi } from '../lib/github.mjs';
import { githubFixture, fixtureRepo, fixtureId, fixtureSecret, required } from '../ops/fixture.mjs';

async function freePort() {
  const temp = createServer().listen(0,'127.0.0.1');
  await new Promise((resolve,reject) => temp.once('listening',resolve).once('error',reject));
  const {port} = temp.address();
  await new Promise(resolve => temp.close(resolve));
  return port;
}
async function harness(t, path = ':memory:', fake = githubFixture(), githubOptions = {required}, labs = {}) {
  const port = await freePort();
  const origin = 'http://127.0.0.1:'+port;
  const github = githubApi({repo:fixtureRepo,token:'tests',request:fake.request,base:'develop',checksApp:'github-actions',...githubOptions});
  const app = assemble({origin,host:'127.0.0.1:'+port,port,repo:fixtureRepo,repoId:fixtureId,base:'develop',intervals:false,
    dbPath:path,ownerPassword:'test-mors-2026',ownerGitHub:'mors-fixture',github,required:githubOptions.required,webhookSecret:fixtureSecret,...labs});
  await new Promise((resolve,reject) => app.server.listen(port,'127.0.0.1',resolve).once('error',reject));
  t.after(() => app.close());
  async function request(path, method='GET', body, cookie, extra={}) {
    const response = await fetch(origin+path,{
      method,headers:{origin,...(body != null ? {'content-type':'application/json'} : {}),...(cookie ? {cookie} : {}),...extra},
      ...(body != null ? {body:Buffer.isBuffer(body) ? body : JSON.stringify(body)} : {})
    });
    const raw = Buffer.from(await response.arrayBuffer());
    const value = response.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(raw) : null;
    return { code:response.status,value,raw,headers:response.headers };
  }
  function good(result, code) {
    assert.equal(result.code,code ?? 200,JSON.stringify(result.value));
    return result.value;
  }
  async function login(id) {
    const result = await request('/api/login','POST',{id,password:'test-'+id+'-2026'});
    good(result);
    return result.headers.get('set-cookie').split(';')[0];
  }
  const owner = await login('mors');
  for (const [id,name,role] of [['andrey','Андрей','member'],['slava','Слава','tech'],['artur','Артур','lead']]) {
    if (app.workspace.people().some(x => x.id === id)) continue;
    good(await request('/api/members','POST',{id,name,role,github:id+'-fixture',password:'test-'+id+'-2026'},owner),201);
  }
  const cookies = {owner,andrey:await login('andrey'),slava:await login('slava'),artur:await login('artur')};
  const post = (who,path,data={}) => request('/api'+path,'POST',data,cookies[who]);
  const makeTask = async data => good(await post('artur','/tasks',{title:'Тестовая задача',criteria:'Игрок видит результат',...data}),201);
  const fetchTask = id => app.workspace.task(id);
  const change = (who,id,action,data={},rev=fetchTask(id).rev) => post(who,`/tasks/${id}/${action}`,{rev,...data});
  const token = async (who) => good(await post(who,'/tokens',{label:'test-'+who}),201).token;
  const rpc = (token,method,params) => request('/mcp','POST',{jsonrpc:'2.0',id:1,method,params},null,{authorization:'Bearer '+token,accept:'application/json, text/event-stream'});
  const call = (token,name,args={}) => rpc(token,'tools/call',{name,arguments:args});
  function value(result) {
    const r = good(result).result;
    assert.equal(r.isError,undefined,JSON.stringify(r));
    return JSON.parse(r.content[0].text);
  }
  const webhook = (pr,event,delivery,extra) => {
    const n = fake.notification(pr,event,delivery,extra);
    return request('/webhooks/github','POST',n.raw,null,n.headers);
  };
  const handoff = id => change('andrey',id,'handoff',{head:fetchTask(id).pr.head,confirmed:true});
  const approve = (who,id,other={}) => {
    const {pr} = fetchTask(id);
    return change(who,id,'approve',{head:pr.head,base:pr.baseHead,note:'Проверены критерии и изменения.',...other});
  };
  async function attached(data,override) {
    const task = await makeTask({assignee:'andrey',reviewer:'slava',...data});
    const pr = fake.newPR(task,'andrey-fixture',{check:'passed',...override});
    await webhook(pr);
    await app.sync.work();
    return { task:fetchTask(task.id),pr };
  }
  return { ...app, fake, cookies, request, post, login, good, makeTask, fetchTask, change, token, rpc, call, value, webhook, handoff, approve, attached };
}

test('рабочий сайт привязывает шесть настоящих логинов к лабораториям, другие установки подключаются отдельно', () => {
  const production = {PUBLIC_ORIGIN:'https://platform.mognum.pro'};
  const config = options(production);
  assert.equal(config.labSitesRoot,'/srv/mognum-dev/sites');
  assert.deepEqual(config.labMembers,{artur:'artur',mors:'nikita',vanya:'ivan',slava:'slava',andrey:'andrey',dima:'dima'});
  assert.deepEqual(options({...production,LAB_MEMBERS:'{}'}).labMembers,{});
  assert.equal(options({}).labSitesRoot,undefined);
  assert.deepEqual(options({PUBLIC_ORIGIN:'https://staging.example.org'}).labMembers,{});
});

test('персональные лаборатории: публикация по действующему ключу только в свой каталог', async t => {
  const root = await mkdtemp(join(tmpdir(),'mognum-labs-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const members = {artur:'artur',mors:'nikita',andrey:'andrey',slava:'slava',ivan:'ivan',dima:'dima'};
  for (const dir of [...Object.values(members),'shared']) await mkdir(join(root,dir));
  await writeFile(join(root,'shared','index.html'),'shared build');
  const h = await harness(t,':memory:',githubFixture(),{required},{labSitesRoot:root,labMembers:members});
  for (const id of ['ivan','dima','guest']) {
    h.good(await h.post('owner','/members',{id,name:id,role:'member',password:'test-'+id+'-2026'}),201);
    h.cookies[id]=await h.login(id);
  }
  const encode = (path,bytes) => ({path,data:Buffer.from(bytes).toString('base64')});
  const jpeg = Buffer.from([255,216,255,217]);
  const build = text => [encode('index.html','<title>'+text+'</title>'), encode('assets/game.bin',[0,255,1,7]),encode('lab-preview.jpg',jpeg)];
  const dashboard = async () => h.good(await h.request('/api/state','GET',null,h.cookies.artur));
  const initial = await dashboard();
  assert.equal(Date.parse(initial.releaseAt),Date.UTC(2026,11,13,21));
  assert.ok(initial.labs.every(lab => lab.published === false && !lab.preview));
  const keys = new Map(), versions = new Map();
  const exportUrl = '/api/me/lab/github-snapshot';
  assert.equal((await h.request(exportUrl)).code,401);
  assert.equal((await h.request(exportUrl,'GET',null,h.cookies.guest)).code,403);
  assert.equal((await h.request(exportUrl,'GET',null,h.cookies.artur)).code,404);
  for (const [member,lab] of Object.entries(members)) {
    const key = await h.token(member==='mors'?'owner':member);
    keys.set(lab,key);
    const info = h.value(await h.call(key,'get_my_lab'));
    assert.equal(info.url,'https://'+lab+'.mognum.pro/');
    assert.equal(info.revision,'empty');
    const args = {expectedRevision:'empty',files:build(lab)};
    for (const target of ['dev',lab==='slava'?'nikita':'slava']) {
      assert.equal(h.good(await h.call(key,'publish_my_lab',{...args,lab:target})).result.isError,true);
    }
    const published = h.value(await h.call(key,'publish_my_lab',args));
    assert.deepEqual(h.value(await h.call(key,'publish_my_lab',args)),published);
    versions.set(lab,published.revision);
    const index = await readFile(join(root,lab,'index.html'),'utf8');
    assert.ok(index.includes('./mognum-builds/'+published.revision+'/index.html'));
    const dir = join(root,lab,'mognum-builds',published.revision);
    assert.equal(await readFile(join(dir,'index.html'),'utf8'),'<title>'+lab+'</title>');
    assert.deepEqual(await readFile(join(dir,'assets/game.bin')),Buffer.from([0,255,1,7]));
  }
  const key = keys.get('slava'), base = versions.get('slava');
  for (const [member,lab] of Object.entries(members)) {
    const snapshot = await h.request(exportUrl+'?lab=other','GET',null,h.cookies[member === 'mors' ? 'owner' : member]);
    assert.equal(snapshot.code,200);
    assert.match(snapshot.headers.get('content-disposition'),/mognum-lab\.mjs/);
    const data = JSON.parse(snapshot.raw.toString().match(/^const embedded = (.+);$/m)[1]);
    assert.deepEqual(data,{lab,revision:versions.get(lab),files:build(lab).sort((a,b)=>a.path.localeCompare(b.path))});
  }
  const {preview} = (await dashboard()).labs.find(lab => lab.name === 'Слава');
  assert.ok(preview.endsWith(base));
  assert.equal((await h.request(preview)).code,401);
  const shot = await h.request(preview,'GET',null,h.cookies.artur);
  assert.equal(shot.headers.get('content-type'),'image/jpeg');
  assert.deepEqual(shot.raw,jpeg);
  const denied = async files => assert.equal(h.good(await h.call(key,'publish_my_lab',{expectedRevision:base,files})).result.isError,true);
  await denied([encode('other.html','missing entry')]);
  await denied([encode('index.html','new'),encode('../other.html','invalid path')]);
  await denied([encode('index.html','new'),encode('assets','file'),encode('assets/file','nested')]);
  await denied([{path:'index.html',data:'invalid base64'}]);
  assert.equal(h.value(await h.call(key,'get_my_lab')).revision,base);
  const race = await Promise.all(['one','two'].map(label => h.call(key,'publish_my_lab',{expectedRevision:base,files:build(label)})));
  assert.equal(race.filter(response=>!h.good(response).result.isError).length,1);
  const current=h.value(await h.call(key,'get_my_lab')).revision;
  assert.notEqual(current,base);
  assert.equal((await h.request(preview,'GET',null,h.cookies.artur)).code,404);
  assert.ok((await dashboard()).labs.find(lab => lab.name === 'Слава').preview.endsWith(current));
  assert.equal(h.good(await h.call(key,'publish_my_lab',{expectedRevision:base,files:build('outdated')})).result.isError,true);
  assert.equal(h.value(await h.call(key,'get_my_lab')).revision,current);
  for (const [lab,otherKey] of keys) {
    if (lab!=='slava') assert.equal(h.value(await h.call(otherKey,'get_my_lab')).revision,versions.get(lab));
  }
  assert.deepEqual(await readdir(join(root,'shared')),['index.html']);
  assert.equal(await readFile(join(root,'shared','index.html'),'utf8'),'shared build');
  const guest=await h.token('guest');
  assert.ok(!h.good(await h.rpc(guest,'tools/list')).result.tools.some(tool=>tool.name==='publish_my_lab'));
  assert.equal(h.good(await h.call(guest,'publish_my_lab',{expectedRevision:'empty',files:build('guest')})).result.isError,true);
  const args={expectedRevision:current,files:build('unauthorized')};
  const {id}=h.good(await h.request('/api/tokens','GET',null,h.cookies.slava))[0];
  h.good(await h.post('slava','/tokens/revoke',{id}));
  assert.equal((await h.call(key,'publish_my_lab',args)).code,401);
  assert.equal((await h.call('invalid','publish_my_lab',args)).code,401);
  // Human admin content must survive adoption and retries.
  await writeFile(join(root,'artur','index.html'),'manual');
  assert.equal(h.good(await h.call(keys.get('artur'),'publish_my_lab',{expectedRevision:versions.get('artur'),files:build('auto')})).result.isError,true);
  assert.equal(await readFile(join(root,'artur','index.html'),'utf8'),'manual');
  for (const scope of ['dev','review','docs']) {
    h.store.run("UPDATE tokens SET scope=? WHERE member='ivan' AND scope!='human'",scope);
    assert.ok(!h.good(await h.rpc(keys.get('ivan'),'tools/list')).result.tools.some(tool=>tool.name==='publish_my_lab'));
    assert.equal(h.good(await h.call(keys.get('ivan'),'publish_my_lab',args)).result.isError,true);
  }
  h.store.run("UPDATE tokens SET expires=0 WHERE member='artur' AND scope='agent'");
  assert.equal((await h.call(keys.get('artur'),'publish_my_lab',args)).code,401);
  h.good(await h.post('owner','/members/dima',{active:false}));
  assert.equal((await h.call(keys.get('dima'),'publish_my_lab',args)).code,401);
});

test('сверка PR с отключённым Checks API сохраняет человеческое ревью', async t => {
  const config = options({GITHUB_CHECKS_MODE:'off', GITHUB_TOKEN:'fixture', GITHUB_WEBHOOK_SECRET:fixtureSecret});
  assert.deepEqual(config.required,[]);
  assert.throws(() => options({GITHUB_CHECKS_MODE:'unknown'}),/GITHUB_CHECKS_MODE/);
  const fake = githubFixture();
  let checksRequests = 0;
  const h = await harness(t,':memory:',fake,{required:config.required, request:(url, opts) => {
    if (url.includes('/check-runs')) checksRequests++;
    return fake.request(url, opts);
  }});
  const {task,pr} = await h.attached();
  assert.equal(task.pr.checks,'disabled');
  assert.equal(task.status,'review');
  assert.equal((await h.approve('andrey',task.id)).code,403);
  h.good(await h.approve('slava',task.id));
  assert.equal(h.fetchTask(task.id).status,'approved');
  h.fake.commit(pr);
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'review');
  h.fake.merge(pr,'slava-fixture');
  assert.equal((await h.sync.refresh(pr.number)).status,'done');
  assert.equal(checksRequests,0);
});

test('вход, пароль, cookie, CSRF, роли и доступ к API',async t => {
  const h=await harness(t);
  assert.equal((await h.request('/api/state')).code,401);
  assert.equal((await h.request('/api/login','POST',{id:'mors',password:'wrong'})).code,401);
  assert.equal((await h.request('/api/login','POST',{id:'mors',password:'test-mors-2026'},null,{origin:'https://other.example'})).code,403);
  assert.equal((await h.post('andrey','/members',{id:'extra'})).code,403);
  assert.equal((await h.post('artur','/members',{id:'extra',role:'tech'})).code,400);
  const a=await h.request('/api/login','POST',{id:'andrey',password:'test-andrey-2026'});
  assert.match(a.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
  const created=h.good(await h.post('andrey','/tasks',{
    title:'Задача участника',
    criteria:'Критерий подтверждён',
    priority:'high',
    tag:'Интерфейс',
  }),201);
  assert.equal(created.title,'Задача участника');
  assert.equal(created.author,'andrey');
  assert.equal(created.priority,'high');
  assert.equal(created.tag,'Интерфейс');
  const proposed={type:'task',requestId:'human-task-proposal',title:'Предложение от человека',criteria:'Условие'};
  assert.equal((await h.post('andrey','/inbox',proposed)).code,400);
  assert.equal((await h.post('andrey','/proposals',proposed)).code,404);
  assert.equal(h.workspace.list('entry').length,0);
  assert.equal((await h.post('andrey','/password',{current:'wrong',password:'new-password-123'})).code,401);
  h.good(await h.post('andrey','/password',{current:'test-andrey-2026',password:'new-password-123'}));
  assert.equal((await h.request('/api/state','GET',null,a.headers.get('set-cookie').split(';')[0])).code,401);
  h.good(await h.post('andrey','/logout'));
  assert.equal((await h.request('/api/state','GET',null,h.cookies.andrey)).code,401);
});
test('повтор создания с тем же ключом возвращает одну карточку',async t => {
  const h=await harness(t);
  const input={title:'Проверка повтора',criteria:'Одна карточка',requestId:'create-once'};
  const responses=await Promise.all([h.post('andrey','/tasks',input),h.post('andrey','/tasks',input)]);
  const [first,second]=responses.map(response=>h.good(response,201));
  assert.equal(first.id,second.id);
  assert.equal(h.workspace.tasks().length,1);
  assert.equal((await h.post('andrey','/tasks',{...input,title:'Другое название'})).code,409);
  assert.equal(h.workspace.tasks().length,1);
});

test('снимок возвращает 304 только для актуального состояния вошедшего пользователя', async t => {
  const h = await harness(t);
  const state = (who, tag) => h.request('/api/state','GET',null,h.cookies[who],
    tag ? {'if-none-match':tag} : {});
  const first = await state('andrey');
  h.good(first);
  const tag = first.headers.get('etag');
  assert.match(tag,/^"[a-f0-9]{64}"$/);
  const unchanged = await state('andrey',tag);
  assert.equal(unchanged.code,304);
  assert.equal(unchanged.raw.length,0);
  assert.equal(unchanged.headers.get('etag'),tag);
  assert.equal((await state('owner',tag)).code,200);
  assert.equal((await state('unauthenticated',tag)).code,401);

  const { task } = await h.attached();
  const linked = await state('andrey',tag);
  assert.equal(h.good(linked).tasks[0].status,'review');
  const linkedTag = linked.headers.get('etag');
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  t.mock.timers.tick(10 * 60_000);
  assert.equal(h.good(await state('andrey',linkedTag)).tasks[0].status,'stale');
});
test('редактирование меняет поля задачи и переназначает исполнителя с новой веткой',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey',reviewer:'slava',tag:'Меню',priority:'normal'});
  h.good(await h.change('artur',task.id,'edit',{
    title:'Обновлённое название',
    summary:'Новое описание',
    criteria:'Новый критерий',
    tag:'Интерфейс',
    due:'2026-12-20',
    priority:'high',
    risk:'technical',
    reviewer:'artur',
    assignee:'slava',
    delegated:true,
  }));
  const updated=h.fetchTask(task.id);
  assert.equal(updated.title,'Обновлённое название');
  assert.equal(updated.summary,'Новое описание');
  assert.equal(updated.criteria,'Новый критерий');
  assert.equal(updated.tag,'Интерфейс');
  assert.equal(updated.due,'2026-12-20');
  assert.equal(updated.priority,'high');
  assert.equal(updated.risk,'technical');
  assert.equal(updated.reviewer,'artur');
  assert.equal(updated.assignee,'slava');
  assert.equal(updated.delegated,true);
  assert.equal(updated.attempt,2);
  assert.match(updated.branch,/\/T-\d{3}-interfeys-work-2$/);
});
test('два человека берут одну задачу, возврат освобождает её и меняет попытку',async t => {
  const h=await harness(t);
  const task=await h.makeTask({tag:'Меню',due:'2026-12-12'});
  const outcomes=await Promise.all([h.change('andrey',task.id,'claim',{},task.rev),h.change('slava',task.id,'claim',{},task.rev)]);
  assert.deepEqual(outcomes.map(i=>i.code).sort(),[200,409]);
  const first=h.fetchTask(task.id);
  assert.match(first.branch,/\/T-001-menyu-work$/);
  h.good(await h.change(first.assignee,task.id,'release'));
  const other=first.assignee==='andrey'?'slava':'andrey';
  h.good(await h.change(other,task.id,'claim'));
  const second=h.fetchTask(task.id);
  assert.equal(second.assignee,other);
  assert.equal(second.attempt,2);
  assert.notEqual(second.branch,first.branch);
  assert.equal(second.history.length,3);
  assert.equal((await h.makeTask()).id,2);
});
test('карточка сохраняет материалы, срок, приоритет, обсуждение и вложения',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey',reviewer:'slava',tag:'Рыбалка',due:'2026-12-12',priority:'high',delegated:true,
    links:[{url:'https://example.com/mockup',label:'Макет'}]});
  h.good(await h.change('andrey',task.id,'result',{body:'Результат работы',mentions:['slava'],
    files:[{name:'source.txt',data:Buffer.from('fixture').toString('base64')}]}));
  const draft=h.workspace.list('entry')[0];
  assert.equal(h.fetchTask(task.id).comments.length,0);
  assert.equal((await h.request('/api/files/'+draft.attachments[0].id,'GET',null,h.cookies.slava)).code,404);
  h.good(await h.post('andrey',`/inbox/${draft.id}/resolve`,{action:'accept'}));
  const result=h.fetchTask(task.id);
  assert.equal(result.due,'2026-12-12');
  assert.equal(result.priority,'high');
  assert.equal(result.delegated,true);
  assert.equal(result.links[0].label,'Макет');
  assert.deepEqual(result.comments[0].mentions,['slava']);
  const file='/api/files/'+result.comments[0].files[0].id;
  assert.equal((await h.request(file)).code,401);
  const download=await h.request(file,'GET',null,h.cookies.slava);
  assert.equal(download.raw.toString(),'fixture');
  assert.match(download.headers.get('content-disposition'),/^attachment/);
});
test('MCP оставляет решение ревью и настройки аккаунта человеку',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey',delegated:true});
  const key=await h.token('andrey');
  const init=h.good(await h.rpc(key,'initialize',{protocolVersion:'2025-11-25'})).result;
  assert.equal(init.protocolVersion,'2025-11-25');
  assert.match(init.instructions,/только по явной просьбе пользователя/);
  const tools=h.good(await h.rpc(key,'tools/list')).result.tools.map(tool=>tool.name);
  assert.ok(tools.includes('suggest_task'));
  assert.ok(tools.includes('propose_document_change'));
  assert.ok(tools.includes('claim_task'));
  assert.ok(tools.includes('release_task'));
  for (const method of ['approve_task','lead_approve_task','update_account','submit_work_report','submit_review_report']) {
    assert.equal(tools.includes(method),false);
    assert.equal(h.good(await h.call(key,method,{taskId:task.id})).result.isError,true);
  }
  assert.equal((await h.request('/api/tasks/'+task.id+'/release','POST',{rev:task.rev},null,{
    authorization:'Bearer '+key,
  })).code,401);
  assert.equal(h.fetchTask(task.id).status,'active');
  assert.equal(h.value(await h.call(key,'list_assignments'))[0].delegated,true);
  assert.match(h.value(await h.call(key,'get_task',{taskId:task.id})).url,/#task\/1$/);
  const tokens=h.good(await h.request('/api/tokens','GET',null,h.cookies.andrey));
  h.good(await h.post('andrey','/tokens/revoke',{id:tokens[0].id}));
  assert.equal((await h.rpc(key,'ping')).code,401);
});
test('MCP конкурентно берёт задачу, возвращает сводку и сохраняет ограничения возврата',async t => {
  const h=await harness(t);
  const task=await h.makeTask({title:'Проверка задания',due:'2026-12-15',reviewer:'slava',priority:'high'});
  const agent=await h.token('andrey');
  const other=await h.token('slava');
  const input={taskId:task.number,rev:task.rev,requestId:'claim-1'};
  const [claimed,loser]=await Promise.all([
    h.call(agent,'claim_task',input),
    h.call(other,'claim_task',{...input,requestId:'claim-2'}),
  ]);
  const owner=h.fetchTask(task.id).assignee;
  const winningKey=owner==='andrey' ? agent : other;
  const losingKey=owner==='andrey' ? other : agent;
  const brief=h.value(owner==='andrey' ? claimed : loser);
  assert.equal(h.good(owner==='andrey' ? loser : claimed).result.isError,true);
  assert.equal(brief.createdBy.id,'artur');
  assert.equal(brief.assignedBy.id,owner);
  assert.equal(brief.reviewer.id,'slava');
  assert.equal(brief.due,'2026-12-15');
  assert.equal(brief.criteria,task.criteria);
  assert.deepEqual(brief.checks,{required,status:null,head:null});
  assert.match(brief.branch,/T-001-work$/);
  const original=owner==='andrey' ? input : {...input,requestId:'claim-2'};
  assert.deepEqual(h.value(await h.call(winningKey,'claim_task',original)),brief);
  const release={taskId:task.id,rev:h.fetchTask(task.id).rev,requestId:'release-1'};
  assert.equal(h.good(await h.call(losingKey,'release_task',release)).result.isError,true);
  const pr=h.fake.newPR(h.fetchTask(task.id),owner+'-fixture',{check:'passed'});
  await h.sync.refresh(pr.number);
  assert.equal(h.good(await h.call(winningKey,'release_task',{...release,rev:h.fetchTask(task.id).rev})).result.isError,true);
  pr.state='closed';
  await h.sync.refresh(pr.number);
  const closed={...release,rev:h.fetchTask(task.id).rev};
  const returned=h.value(await h.call(winningKey,'release_task',closed));
  assert.equal(returned.status,'backlog');
  assert.equal(returned.assignee,null);
  assert.deepEqual(h.value(await h.call(winningKey,'release_task',closed)),returned);
  assert.match(h.value(await h.call(losingKey,'claim_task',{taskId:task.id,rev:h.fetchTask(task.id).rev,requestId:'claim-next'})).branch,/T-001-work-2$/);
  assert.equal(h.good(await h.call(winningKey,'claim_task',original)).result.isError,true);
});
test('имя ветки использует slug агента или категорию + work, без -1 на первой попытке',async t => {
  const h=await harness(t);
  const agent=await h.token('slava');
  const t1=await h.makeTask({title:'Хаб и HUD',tag:'Полёт и ловля'});
  const b1=h.value(await h.call(agent,'claim_task',{taskId:t1.number,rev:t1.rev,requestId:'slug-1',slug:'hub-suggestion'}));
  assert.equal(b1.branch,'slava/T-001-hub-suggestion');
  h.value(await h.call(agent,'release_task',{taskId:t1.number,rev:h.fetchTask(t1.id).rev,requestId:'slug-rel-1'}));
  const b1Retry=h.value(await h.call(agent,'claim_task',{taskId:t1.number,rev:h.fetchTask(t1.id).rev,requestId:'slug-2'}));
  assert.equal(b1Retry.branch,'slava/T-001-hub-suggestion-2');

  const t2=await h.makeTask({title:'Ловля с крыши',tag:'Полёт и ловля'});
  const b2=h.value(await h.call(agent,'claim_task',{taskId:t2.number,rev:t2.rev,requestId:'cat-1'}));
  assert.equal(b2.branch,'slava/T-002-polet-i-lovlya-work');
});

test('предложения задач попадают во входящие и создаются только после решения',async t => {
  const h=await harness(t);
  const key=await h.token('andrey');
  const item=h.value(await h.call(key,'suggest_task',{
    title:'Новая механика',
    body:'Игрок видит эффект.',
    criteria:'Есть подтверждение в игре.',
    requestId:'proposal',
    tag:'Интерфейс',
    due:'2026-12-20',
    priority:'high',
    reviewer:'slava',
    assignee:'andrey',
    risk:'technical',
    delegated:true,
    links:[{url:'https://example.com/mockup',label:'Макет'}],
  }));
  assert.equal(h.workspace.tasks().length,0);
  assert.equal((await h.post('artur',`/inbox/${item.id}/resolve`,{action:'accept'})).code,404);
  const decided=h.good(await h.post('andrey',`/inbox/${item.id}/resolve`,{action:'accept'}));
  const task=h.fetchTask(decided.createdTask);
  assert.equal(task.priority,'high');
  assert.equal(task.tag,'Интерфейс');
  assert.equal(task.due,'2026-12-20');
  assert.equal(task.reviewer,'slava');
  assert.equal(task.assignee,'andrey');
  assert.equal(task.risk,'technical');
  assert.equal(task.delegated,true);
  assert.deepEqual(task.links,[{url:'https://example.com/mockup',label:'Макет'}]);
  assert.equal((await h.post('andrey',`/inbox/${item.id}/resolve`,{action:'accept'})).code,409);
});
test('ключ повтора сравнивает вложенные ссылки в предложении агента',async t => {
  const h=await harness(t);
  const key=await h.token('andrey');
  const input={
    requestId:'nested-links',title:'Обновить интерфейс',body:'Есть два макета.',criteria:'Выбран макет.',
    links:[{url:'https://example.com/a',label:'Макет'}]
  };
  const first=h.value(await h.call(key,'suggest_task',input));
  const replay=h.value(await h.call(key,'suggest_task',{...input,links:[{label:'Макет',url:'https://example.com/a'}]}));
  assert.equal(replay.id,first.id);
  const conflict=h.good(await h.call(key,'suggest_task',{...input,links:[{url:'https://example.com/b',label:'Макет'}]}));
  assert.equal(conflict.result.isError,true);
  assert.equal(h.workspace.list('entry').length,1);
});
test('документация публикуется по решению человека, конкурентный черновик устаревает',async t => {
  const h=await harness(t);
  const key=await h.token('andrey');
  const draft={title:'Механика',body:'Версия один.',category:'mechanic',baseRev:0,reason:'Описание правил',requestId:'doc-1'};
  const item=h.value(await h.call(key,'propose_document_change',draft));
  assert.equal(h.value(await h.call(key,'get_project_context')).documents.length,0);
  assert.equal((await h.post('artur',`/inbox/${item.id}/resolve`,{action:'accept'})).code,404);
  h.good(await h.post('andrey',`/inbox/${item.id}/resolve`,{action:'share'}));
  const accepted=h.good(await h.post('artur',`/inbox/${item.id}/resolve`,{action:'accept'}));
  const changed={...draft,documentId:accepted.publishedDoc,baseRev:1,body:'Версия два.',location:'Первый раздел',requestId:'doc-2'};
  const next=h.value(await h.call(key,'propose_document_change',changed));
  assert.equal(next.location,'Первый раздел');
  const concurrent=h.value(await h.call(key,'propose_document_change',{...changed,body:'Несогласованная версия.',requestId:'doc-3'}));
  h.good(await h.post('andrey',`/inbox/${next.id}/resolve`,{action:'share'}));
  h.good(await h.post('andrey',`/inbox/${concurrent.id}/resolve`,{action:'share'}));
  h.good(await h.post('artur',`/inbox/${next.id}/resolve`,{action:'accept'}));
  assert.equal((await h.post('artur',`/inbox/${concurrent.id}/resolve`,{action:'accept'})).code,409);
  assert.equal(h.value(await h.call(key,'get_document',{documentId:accepted.publishedDoc,version:1})).body,'Версия один.');
  assert.equal(h.value(await h.call(key,'get_document',{documentId:accepted.publishedDoc})).body,'Версия два.');
});
test('полный цикл: один ключ разработки, проверки GitHub, слияние и релиз',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  assert.equal(task.pr.checks,'passed');
  const workKey=await h.token('andrey');
  assert.equal(h.value(await h.call(workKey,'get_task_status',{taskId:task.id})).status,'review');
  assert.equal((await h.approve('andrey',task.id)).code,403);
  h.fake.merge(pr,'slava-fixture');
  // No close webhook: scheduled/manual reconciliation must still recover the merge.
  h.good(await h.post('andrey','/github/reconcile'));
  const done=h.fetchTask(task.id);
  assert.equal(done.status,'done');
  assert.equal(done.completed.approval.source,'github');
  assert.equal(done.completed.approval.by,'slava');
  assert.equal(h.value(await h.call(workKey,'get_project_history')).items[0].id,task.id);
  assert.equal(done.completed.merge,pr.merge);
  h.fake.publish('v0.1.1');
  h.good(await h.post('owner','/github/release',{tag:'v0.1.1'}));
  assert.equal(h.fetchTask(task.id).status,'released');
});
test('изменение срока или категории сохраняет одобрение, изменение критериев требует нового ревью',async t => {
  const h=await harness(t);
  const {task}=await h.attached();
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  const approved=h.fetchTask(task.id);
  const form={
    assignee:approved.assignee,reviewer:approved.reviewer,risk:approved.risk,
    title:approved.title,summary:approved.summary,criteria:approved.criteria,
    tag:'Механики',due:'2027-01-10',priority:'high'
  };
  const scheduled=h.good(await h.change('artur',task.id,'edit',form));
  assert.equal(scheduled.status,'approved');
  assert.deepEqual(scheduled.approval,approved.approval);
  assert.deepEqual(scheduled.handoff,approved.handoff);
  const changed=h.good(await h.change('artur',task.id,'edit',{...form,criteria:'Новый результат'}));
  assert.equal(changed.status,'review');
  assert.equal(changed.approval,undefined);
  assert.equal(changed.handoff,undefined);
});
test('последний релиз сохраняется без новых задач, поздняя сверка старого тега его не заменяет',async t => {
  const h=await harness(t);
  const state=async()=>h.good(await h.request('/api/state','GET',null,h.cookies.andrey));
  assert.equal((await state()).latestRelease,null);
  h.fake.publish('v0.1.0');
  h.fake.base.releases['v0.1.0'].published_at='2026-01-01T10:00:00.000Z';
  h.fake.publish('v0.2.0');
  h.fake.base.releases['v0.2.0'].published_at='2026-02-01T10:00:00.000Z';
  const verified=h.good(await h.post('owner','/github/release',{tag:'v0.2.0'}));
  assert.deepEqual(verified.tasks,[]);
  h.good(await h.post('owner','/github/release',{tag:'v0.1.0'}));
  assert.deepEqual((await state()).latestRelease,{tag:verified.tag,commit:verified.commit,at:verified.at});
});
test('сверка восстанавливает пропущенные стабильные релизы и сохраняет первый релиз задачи',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  h.fake.merge(pr,'slava-fixture');
  h.fake.publish('v0.1.0');
  h.fake.publish('v0.2.0');
  h.fake.publish('v0.3.0-beta');
  h.fake.publish('v0.4.0');
  h.fake.publish('v0.5.0');
  Object.assign(h.fake.base.releases['v0.2.0'],{published_at:new Date(Date.parse(pr.at)+1000).toISOString()});
  Object.assign(h.fake.base.releases['v0.3.0-beta'],{prerelease:true,published_at:new Date(Date.parse(pr.at)+2000).toISOString()});
  Object.assign(h.fake.base.releases['v0.4.0'],{draft:true,published_at:new Date(Date.parse(pr.at)+3000).toISOString()});
  Object.assign(h.fake.base.releases['v0.5.0'],{sha:'a'.repeat(40),published_at:new Date(Date.parse(pr.at)+4000).toISOString()});
  h.fake.base.releasesUnavailable=true;
  const partial=h.good(await h.post('andrey','/github/reconcile'));
  assert.equal(partial.errors,1);
  assert.equal(h.fetchTask(task.id).status,'done');
  const state=h.good(await h.request('/api/state','GET',null,h.cookies.andrey));
  assert.equal(state.latestRelease,null);

  h.fake.base.releasesUnavailable=false;
  const recovered=h.good(await h.post('andrey','/github/reconcile'));
  assert.equal(recovered.errors,1);
  assert.equal(h.fetchTask(task.id).status,'released');
  assert.equal(h.fetchTask(task.id).completed.release.tag,'v0.1.0');
  assert.equal(h.workspace.settings('latestVerifiedRelease').tag,'v0.2.0');
  const history=h.fetchTask(task.id).history;
  h.good(await h.post('andrey','/github/reconcile'));
  assert.deepEqual(h.fetchTask(task.id).history,history);
});
test('сверка связывает уже известный релиз со слиянием, полученным позже',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  h.fake.merge(pr,'slava-fixture');
  h.fake.publish('v0.2.0');
  const early=h.good(await h.post('owner','/github/release',{tag:'v0.2.0'}));
  assert.deepEqual(early.tasks,[]);
  assert.equal(h.fetchTask(task.id).status,'approved');
  h.good(await h.post('andrey','/github/reconcile'));
  assert.equal(h.fetchTask(task.id).completed.release.tag,'v0.2.0');
});
test('слияние обычного PR до первого уведомления находится сверкой',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey'});
  const pr=h.fake.newPR(task,'andrey-fixture',{check:'passed',files:[{filename:'ui/clock.svg',changes:800}]});
  h.fake.merge(pr,'slava-fixture');
  h.good(await h.post('andrey','/github/reconcile'));
  assert.equal(h.fetchTask(task.id).status,'done');
  assert.equal(h.fetchTask(task.id).completed.approval.source,'github');
});
test('сверка подхватывает обычный PR, если его описание исправили прямо перед слиянием',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey'});
  const pr=h.fake.newPR(task,'andrey-fixture',{check:'passed',body:''});
  await h.sync.refresh(pr.number);
  assert.equal(h.workspace.orphans().some(item=>item.number===pr.number),true);
  pr.body='Workspace-Task: '+task.number;
  h.fake.merge(pr,'slava-fixture');
  h.good(await h.post('andrey','/github/reconcile'));
  assert.equal(h.fetchTask(task.id).status,'done');
  assert.equal(h.workspace.orphans().some(item=>item.number===pr.number),false);
});
test('зелёный обычный PR с незакрытым запросом доработки остаётся инцидентом после слияния',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  h.good(await h.change('slava',task.id,'changes',{head:pr.head,base:task.pr.baseHead,note:'Проверить контраст.'}));
  assert.equal(h.fetchTask(task.id).status,'changes');
  h.fake.merge(pr,'andrey-fixture');
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'incident');
});
test('технический маршрут распознаёт защищённый файл после переименования',async t => {
  const h=await harness(t);
  const {task}=await h.attached({}, {files:[{filename:'previous-guide.md',previous_filename:'AGENTS.md'}]});
  assert.equal(task.route,'technical');
  assert.equal(task.status,'review');
  assert.equal((await h.approve('andrey',task.id)).code,403);
  assert.equal((await h.approve('artur',task.id)).code,403);
  h.good(await h.approve('slava',task.id));
  assert.equal(h.fetchTask(task.id).status,'approved');
});

function leadDecision(task) {
  return {
    rev:task.rev, head:task.pr.head, base:task.pr.baseHead, reviewRef:task.reviewRef,
    confirmed:true, note:'Проверил миграцию сохранений и возможность отката.',
  };
}

test('руководитель отдельно принимает свой технический PR до слияния и оставляет одно решение',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached({assignee:'artur'},{author:'artur-fixture',files:[{filename:'src/server/save.ts'}]});
  const input=leadDecision(task);
  assert.equal(task.route,'technical');
  assert.equal(task.leadApprovalAvailable,true);
  assert.equal((await h.approve('artur',task.id)).code,403);
  const accepted=h.good(await h.change('artur',task.id,'lead-approve',input));
  assert.equal(accepted.status,'approved');
  assert.equal(accepted.leadApprovalAvailable,false);
  assert.equal(accepted.approval.source,'lead');
  assert.equal(accepted.approval.by,'artur');
  assert.equal(accepted.approval.github,'artur-fixture');
  assert.equal(accepted.approval.assignee,task.assignee);
  assert.equal(accepted.approval.note,input.note);
  assert.equal(accepted.approval.route,'technical');
  assert.equal(accepted.approval.head,pr.head);
  assert.equal(accepted.approval.base,pr.basedOn);
  assert.equal(accepted.approval.pr,pr.number);
  assert.equal(accepted.approval.attempt,task.attempt);
  assert.equal(accepted.approval.branch,task.branch);
  const event=accepted.history.at(-1);
  assert.equal(event.by,'artur');
  for (const detail of ['#'+pr.number,pr.head,pr.basedOn,input.note]) assert.ok(event.text.includes(detail),detail);
  assert.equal((await h.change('artur',task.id,'lead-approve',input)).code,409);
  assert.deepEqual(h.fetchTask(task.id).history,accepted.history);
  h.fake.merge(pr,'artur-fixture');
  const done=await h.sync.refresh(pr.number);
  assert.equal(done.status,'done');
  assert.equal(done.completed.by,'artur');
  assert.deepEqual(done.completed.approval,accepted.approval);
  assert.deepEqual((await h.sync.refresh(pr.number)).completed,done.completed);
});

test('личное решение требует роли руководителя, привязанного GitHub, причины и подтверждения человека',async t => {
  const h=await harness(t);
  const {task}=await h.attached({risk:'technical'});
  const input=leadDecision(task);
  for (const who of ['owner','andrey','slava']) {
    assert.equal((await h.change(who,task.id,'lead-approve',input)).code,403,who);
  }
  for (const invalid of [{confirmed:false},{confirmed:'true'},{note:'  '},{note:undefined}]) {
    assert.equal((await h.change('artur',task.id,'lead-approve',{...input,...invalid})).code,400);
  }
  const actor={id:'artur',role:'lead',github:'artur-fixture',scope:'human'};
  const decide=who=>h.workspace.changeTask(who,task.id,'lead-approve',input);
  assert.throws(()=>decide({...actor,scope:'agent'}),{status:403});
  h.good(await h.post('owner','/members/artur',{github:''}));
  h.cookies.artur=await h.login('artur');
  assert.equal((await h.change('artur',task.id,'lead-approve',input)).code,403);
  h.good(await h.post('owner','/members/artur',{github:actor.github,role:'member'}));
  assert.throws(()=>decide(actor),{status:403});
  h.good(await h.post('owner','/members/artur',{role:'lead',active:false}));
  assert.throws(()=>decide(actor),{status:403});
  assert.equal(h.fetchTask(task.id).approval,undefined);
});

test('при отключённом Checks API руководитель отдельно подтверждает CI чужого технического PR',async t => {
  const h=await harness(t,':memory:',githubFixture(),{required:[]});
  const {task,pr}=await h.attached({risk:'technical'});
  assert.equal(task.pr.checks,'disabled');
  const input=leadDecision(task);
  for (const ciConfirmed of [undefined,false,'true']) {
    assert.equal((await h.change('artur',task.id,'lead-approve',{...input,ciConfirmed})).code,400);
  }
  const accepted=h.good(await h.change('artur',task.id,'lead-approve',{...input,ciConfirmed:true}));
  assert.equal(accepted.approval.ciConfirmed,true);
  h.fake.merge(pr,'artur-fixture');
  const done=await h.sync.refresh(pr.number);
  assert.equal(done.status,'done');
  assert.deepEqual(done.completed.approval,accepted.approval);
});

test('руководитель не может обойти проверки PR, неполные данные или запрос доработки',async t => {
  const fake=githubFixture();
  const h=await harness(t,':memory:',fake,{required,request:async (url,options)=>{
    const response=await fake.request(url,options);
    if (!url.includes('/files?')) return response;
    return Response.json((await response.json()).slice(0,1));
  }});
  const blocked=async (task,reason)=>{
    assert.equal(task.leadApprovalAvailable,false,reason);
    const result=await h.change('artur',task.id,'lead-approve',{...leadDecision(task),ciConfirmed:true});
    assert.equal(result.code,409,reason);
    assert.equal(h.fetchTask(task.id).approval,undefined,reason);
  };
  await blocked((await h.attached()).task,'Обычный PR');
  for (const [reason,override] of [
    ['Черновик',{draft:true}],['Конфликт',{mergeable:false}],['Неизвестны конфликты',{mergeable:null}],
    ['Отставание',{basedOn:'a'.repeat(40)}],['Проверки идут',{check:'pending'}],['Сбой CI',{check:'failed'}],
    ['Пустой список файлов',{files:[]}],['Неполный список файлов',{files:[{filename:'AGENTS.md'},{filename:'server.ts'}]}],
  ]) {
    const {task}=await h.attached({risk:'technical'},override);
    await blocked(task,reason);
  }
  const {task,pr}=await h.attached({risk:'technical'});
  const changes=h.good(await h.change('slava',task.id,'changes',{head:pr.head,base:task.pr.baseHead,note:'Исправить миграцию.'}));
  await blocked(changes,'Запрос доработки');
  const repeated=h.good(await h.handoff(task.id));
  assert.equal(repeated.status,'changes');
  assert.equal(repeated.changes.note,changes.changes.note);
  await blocked(repeated,'Повторная передача того же SHA');
  const edited=h.good(await h.change('artur',task.id,'edit',{
    title:task.title,assignee:task.assignee,reviewer:task.reviewer,criteria:'Проверить старые сохранения.',
  }));
  assert.equal(edited.status,'changes');
  await blocked(edited,'Изменение критериев при том же SHA');
  h.fake.commit(pr,'passed');
  assert.equal((await h.sync.refresh(pr.number)).leadApprovalAvailable,true);
});

test('решение руководителя требует сверки, актуальной версии, привязки и попытки даже при одинаковом SHA',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached({risk:'technical'});
  const decide=(item,overrides={})=>h.change('artur',task.id,'lead-approve',{...leadDecision(item),...overrides});
  h.fake.base.unavailable=true;
  assert.equal((await decide(task)).code,502);
  assert.equal(h.fetchTask(task.id).leadApprovalAvailable,false);
  h.fake.base.unavailable=false;
  const current=await h.sync.refresh(pr.number);
  for (const wrong of [{head:'a'.repeat(40)},{base:'b'.repeat(40)},{reviewRef:undefined}]) {
    assert.equal((await decide(current,wrong)).code,409);
  }
  h.good(await decide(current));
  h.fake.commit(pr,'passed');
  const changed=await h.sync.refresh(pr.number);
  assert.equal(changed.approval,undefined);
  h.good(await decide(changed));
  h.fake.base.develop='f'.repeat(40);
  const behind=await h.sync.refresh(pr.number);
  assert.equal(behind.approval,undefined);
  pr.state='closed';
  await h.sync.refresh(pr.number);
  const next=h.good(await h.change('andrey',task.id,'replace'));
  const updated=h.fake.newPR(next,'andrey-fixture',{head:pr.head,check:'passed'});
  const replacement=await h.sync.refresh(updated.number);
  assert.notEqual(replacement.attempt,task.attempt);
  assert.notEqual(replacement.branch,task.branch);
  assert.equal((await decide(replacement,{reviewRef:behind.reviewRef})).code,409);
  assert.equal(h.fetchTask(task.id).approval,undefined);
});

test('слияние руководителем без предварительного решения остаётся инцидентом при повторной сверке',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached({risk:'technical',assignee:'artur'},{author:'artur-fixture'});
  h.fake.merge(pr,'artur-fixture');
  assert.equal((await h.change('artur',task.id,'lead-approve',leadDecision(task))).code,409);
  const incident=h.fetchTask(task.id);
  assert.equal(incident.status,'incident');
  assert.equal(incident.leadApprovalAvailable,false);
  assert.equal((await h.change('artur',task.id,'lead-approve',leadDecision(incident))).code,409);
  const refreshed=await h.sync.refresh(pr.number);
  assert.equal(refreshed.status,'incident');
  assert.equal(refreshed.approval,undefined);
  assert.equal(refreshed.completed,undefined);
});

test('снятие роли отзывает личное решение, возврат роли его не восстанавливает',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached({assignee:'artur',risk:'technical'},{author:'artur-fixture'});
  const accepted=h.good(await h.change('artur',task.id,'lead-approve',leadDecision(task)));
  h.good(await h.post('owner','/members/artur',{role:'member'}));
  const revoked=h.fetchTask(task.id);
  assert.equal(revoked.status,'review');
  assert.equal(revoked.approval,undefined);
  assert.ok(revoked.rev>accepted.rev);
  h.good(await h.post('owner','/members/artur',{role:'lead'}));
  h.fake.merge(pr,'artur-fixture');
  assert.equal((await h.sync.refresh(pr.number)).status,'incident');
});

test('слияние по решению руководителя сверяет человека, HEAD, первого родителя, файлы и CI',async t => {
  const h=await harness(t);
  h.good(await h.post('owner','/members/andrey',{role:'lead'}));
  for (const [reason,change,merger='artur-fixture'] of [
    ['Другой руководитель',()=>{},'andrey-fixture'],
    ['Смена HEAD',pr=>h.fake.commit(pr,'passed')],
    ['Смена базы',()=>{h.fake.base.develop='d'.repeat(40);}],
    ['Повторная проверка не прошла',pr=>{pr.check='failed';}],
    ['Пропал список файлов',pr=>{pr.files=[];}],
  ]) {
    const {task,pr}=await h.attached({assignee:'artur',risk:'technical'},{author:'artur-fixture'});
    h.good(await h.change('artur',task.id,'lead-approve',leadDecision(task)));
    change(pr);
    h.fake.merge(pr,merger);
    const updated=await h.sync.refresh(pr.number);
    assert.equal(updated.status,'incident',reason);
    assert.equal(updated.completed,undefined,reason);
  }
});

test('старая ветка и новый SHA обнуляют решение, текущие проверки обязательны',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  const prior=h.fetchTask(task.id);
  h.fake.base.develop='a'.repeat(40);
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'behind');
  assert.equal(h.fetchTask(task.id).approval,undefined);
  h.fake.commit(pr);
  await h.sync.refresh(pr.number);
  const current=h.fetchTask(task.id);
  assert.equal(current.status,'checks');
  assert.equal(current.handoff,undefined);
  assert.equal((await h.change('andrey',task.id,'handoff',{head:prior.pr.head,confirmed:true})).code,409);
  pr.check='passed'; pr.wrongCheck=true;
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'checks');
  pr.wrongCheck=false; pr.check='failed';
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'changes');
});
test('закрытый PR не завершает задачу, её можно вернуть или получить новую ветку',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  assert.equal((await h.change('andrey',task.id,'release')).code,409);
  pr.state='closed';
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'closed');
  h.good(await h.change('andrey',task.id,'replace'));
  const replacement=h.fetchTask(task.id);
  assert.notEqual(replacement.branch,task.branch);
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).pr,undefined);
  h.good(await h.change('andrey',task.id,'release'));
  assert.equal(h.fetchTask(task.id).status,'backlog');
});
test('ошибка привязки, ручное решение и блокировка чужого репозитория',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey'});
  const foreign=h.fake.newPR(task,'andrey-fixture',{foreign:true});
  assert.equal((await h.post('owner','/github/link',{taskId:task.id,number:foreign.number,reason:'Ручная проверка'})).code,409);
  const pr=h.fake.newPR(task,'andrey-fixture',{body:'Workspace-Task: T-042',target:'main'});
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).pr,undefined);
  assert.equal((await h.post('owner','/github/link',{taskId:task.id,number:pr.number,reason:'Проверка'})).code,409);
  pr.target='develop';
  h.good(await h.post('andrey','/github/link',{taskId:task.id,number:pr.number,reason:'Исправляю строку в описании.'}));
  assert.equal(h.fetchTask(task.id).pr.manual.by,'andrey');
  h.good(await h.post('slava','/github/link',{taskId:task.id,number:pr.number,reason:'Проверил задачу и содержимое PR.'}));
  assert.equal(h.fetchTask(task.id).pr.manual.by,'slava');
  const other=await h.makeTask({assignee:'andrey'});
  assert.equal((await h.post('andrey','/github/link',{
    taskId:other.id,number:pr.number,reason:'Чужая задача',
  })).code,409);
  assert.equal(h.fetchTask(task.id).pr.manual.by,'slava');
  assert.equal(h.workspace.orphans().some(o=>o.number===pr.number),false);
});
test('неодобренное или выполненное чужим слияние отображается как инцидент',async t => {
  const h=await harness(t);
  const first=await h.attached({risk:'technical'});
  h.fake.merge(first.pr,'andrey-fixture');
  await h.sync.refresh(first.pr.number);
  assert.equal(h.fetchTask(first.task.id).status,'incident');
  const {task,pr}=await h.attached();
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  h.fake.merge(pr,'stranger');
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'incident');
  assert.equal(h.fetchTask(task.id).completed,undefined);
});
test('HMAC, двойная доставка, доставка не по порядку и временное падение API',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey'});
  const pr=h.fake.newPR(task,'andrey-fixture');
  const n=h.fake.notification(pr);
  const rejected=await h.request('/webhooks/github','POST',Buffer.concat([n.raw,Buffer.from(' ')]),null,n.headers);
  assert.equal(rejected.code,401);
  const delivery=randomUUID();
  assert.equal(h.good(await h.webhook(pr,'pull_request',delivery),202).queued,true);
  assert.equal(h.good(await h.webhook(pr,'pull_request',delivery),202).queued,false);
  h.fake.base.unavailable=true;
  await h.sync.work();
  assert.equal(h.store.get('SELECT attempts FROM deliveries WHERE id=?',delivery).attempts,1);
  h.fake.base.unavailable=false;
  h.store.run('UPDATE deliveries SET due=0 WHERE id=?',delivery);
  await h.sync.work();
  assert.equal(h.fetchTask(task.id).pr.number,pr.number);
  pr.state='closed';
  await h.webhook(pr,'pull_request',randomUUID(),{action:'closed'});
  await h.webhook(pr,'pull_request',randomUUID(),{action:'opened'});
  await h.sync.work();
  assert.equal(h.fetchTask(task.id).status,'closed');
  assert.equal(h.fetchTask(task.id).history.filter(event=>event.text.includes('Привязан')).length,1);
});
test('состояние и очередь SQLite доступны после повторного открытия базы',async t => {
  const folder=await mkdtemp(join(tmpdir(),'mognum-restart-'));
  const file=join(folder,'workspace.sqlite');
  const first=await harness(t,file);
  const task=await first.makeTask({assignee:'andrey'});
  const pr=first.fake.newPR(task,'andrey-fixture');
  await first.webhook(pr);
  await first.close();
  const second=await harness(t,file,first.fake);
  t.after(() => rm(folder,{recursive:true,force:true,maxRetries:3}));
  await second.sync.work();
  assert.equal(second.fetchTask(task.id).pr.number,pr.number);
  assert.equal(second.sync.state().deliveries.find(row=>row.status==='done').count,1);
});
test('даже пропущенное движение develop перед merge не засчитывается за старое решение',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached({risk:'technical'});
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  h.fake.base.develop='f'.repeat(40);
  h.fake.merge(pr,'andrey-fixture');
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'incident');
});

test('неудачная повторная CI-проверка перед merge блокирует статус «Готово»',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  pr.check='failed';
  h.fake.merge(pr,'andrey-fixture');
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'incident');
});

test('заметки об интеграции нельзя публиковать до подтверждённого слияния задачи',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  const key=await h.token('andrey');
  const item=h.value(await h.call(key,'propose_document_change',{taskId:task.id,requestId:'linked-doc',baseRev:0,
    category:'architecture',title:'Отдельный модуль',body:'Поведение реализовано в коде.',reason:'По завершению задачи'}));
  const route=`/inbox/${item.id}/resolve`;
  h.good(await h.post('andrey',route,{action:'share'}));
  assert.equal((await h.post('artur',route,{action:'accept'})).code,404);
  assert.equal((await h.post('slava',route,{action:'accept'})).code,409);
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  h.fake.merge(pr,'andrey-fixture');
  await h.sync.refresh(pr.number);
  const approved=h.good(await h.post('slava',route,{action:'accept'}));
  assert.equal(h.value(await h.call(key,'get_document',{documentId:approved.publishedDoc})).merge,pr.merge);
});

test('отзыв доступа убирает ключи и сессии и учитывает незавершённые задачи',async t => {
  const h=await harness(t);
  const key=await h.token('andrey');
  const task=await h.makeTask({assignee:'andrey'});
  assert.equal((await h.post('artur','/members/andrey',{active:false})).code,409);
  h.good(await h.change('andrey',task.id,'release'));
  h.good(await h.post('artur','/members/andrey',{active:false}));
  assert.equal((await h.rpc(key,'ping')).code,401);
  assert.equal((await h.request('/api/state','GET',null,h.cookies.andrey)).code,401);
  assert.equal((await h.post('artur','/members/slava',{active:false})).code,403);
  h.good(await h.post('artur','/members/andrey',{active:true}));
  await h.login('andrey');
  assert.equal((await h.rpc(key,'ping')).code,401);
});

test('сбой GitHub блокирует решение, и оно снова доступно после успешной сверки',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  h.good(await h.handoff(task.id));
  h.fake.base.unavailable=true;
  assert.equal((await h.approve('slava',task.id)).code,502);
  assert.equal(h.fetchTask(task.id).status,'stale');
  h.fake.base.unavailable=false;
  await h.sync.refresh(pr.number);
  h.good(await h.approve('slava',task.id));
  assert.equal(h.fetchTask(task.id).status,'approved');
});

test('сверка помечает неизвестное техническое слияние без одобрения как инцидент',async t => {
  const h=await harness(t);
  const task=await h.makeTask({assignee:'andrey',risk:'technical'});
  const pr=h.fake.newPR(task,'andrey-fixture',{check:'passed'});
  h.fake.merge(pr,'andrey-fixture');
  h.good(await h.post('owner','/github/reconcile'));
  assert.equal(h.fetchTask(task.id).status,'incident');
  assert.equal(h.fetchTask(task.id).pr.number,pr.number);
  assert.equal(h.fetchTask(task.id).completed,undefined);
});

test('смена маршрута после неполного снимка отменяет самостоятельное одобрение',async t => {
  const h=await harness(t);
  const {task,pr}=await h.attached();
  h.good(await h.handoff(task.id));
  h.good(await h.approve('slava',task.id));
  pr.files=[];
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'review');
  h.fake.merge(pr,'slava-fixture');
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'incident');
});

test('библиотека хранит вложенные папки, публикации MCP и перемещение без потери версии',async t => {
  const h=await harness(t);
  const action='/documents/manage';
  assert.equal((await h.post('andrey',action,{action:'create-folder',category:'mechanic',name:'Игровой цикл'})).code,403);
  const parent=h.good(await h.post('artur',action,{action:'create-folder',category:'mechanic',name:'Игровой цикл'}));
  const child=h.good(await h.post('artur',action,{action:'create-folder',category:'mechanic',name:'Пилот',parentId:parent.id}));
  assert.equal((await h.post('artur',action,{action:'edit-folder',folderId:parent.id,name:parent.name,parentId:child.id})).code,409);
  const token=await h.token('andrey');
  const draft=h.value(await h.call(token,'propose_document_change',{
    requestId:'folder-doc',title:'Сценарий пилота',body:'## Первый шаг\n\nОткрыть меню.',reason:'Памятка',
    baseRev:0,category:'mechanic',folderId:child.id
  }));
  assert.equal((await h.post('artur',action,{action:'remove-folder',folderId:child.id})).code,409);
  h.good(await h.post('andrey','/inbox/'+draft.id+'/resolve',{action:'share'}));
  const published=h.good(await h.post('artur','/inbox/'+draft.id+'/resolve',{action:'accept'}));
  const docId=published.publishedDoc;
  assert.equal(h.value(await h.call(token,'get_document',{documentId:docId})).folderId,child.id);
  assert.equal(h.value(await h.call(token,'get_project_context')).folders.length,2);
  const renamed=h.good(await h.post('artur',action,{action:'edit-folder',folderId:child.id,name:'Памятки',parentId:parent.id}));
  assert.equal(renamed.id,child.id);
  const forbidden=h.good(await h.post('artur',action,{action:'create-folder',category:'guide',name:'Правила'}));
  assert.equal((await h.post('artur',action,{action:'move-document',documentId:docId,parentId:forbidden.id})).code,409);
  const moved=h.good(await h.post('artur',action,{action:'move-document',documentId:docId,parentId:parent.id}));
  assert.equal(moved.folderId,parent.id);
  assert.equal(moved.versions.length,1);
  assert.equal(moved.versions[0].body,'## Первый шаг\n\nОткрыть меню.');
  h.good(await h.post('artur',action,{action:'remove-folder',folderId:child.id}));
});
test('выгрузка Markdown выдаёт точную утверждённую версию только участнику',async t => {
  const h=await harness(t);
  const docs=await h.token('andrey');
  const source='## Инструкция\n\n1. Откройте задачу.\n2. Проверьте результат.\n';
  const proposed=h.value(await h.call(docs,'propose_document_change',{
    category:'mechanic',baseRev:0,title:'Тест документа',body:source,reason:'Пример',requestId:'export-v1'}));
  h.good(await h.post('andrey',`/inbox/${proposed.id}/resolve`,{action:'share'}));
  const published=h.good(await h.post('owner',`/inbox/${proposed.id}/resolve`,{action:'accept'}));
  const base='/api/documents/'+published.publishedDoc;
  assert.equal((await h.request(base+'/1/markdown')).code,401);
  const oldDoc=h.good(await h.request(base+'/1/markdown','GET',null,h.cookies.andrey));
  assert.equal(oldDoc,null);
  const response=await h.request(base+'/1/markdown','GET',null,h.cookies.andrey);
  assert.equal(response.raw.toString(),source.trim());
  assert.match(response.headers.get('content-disposition'),/attachment; filename="document-1-v1\.md"/);
  assert.equal((await h.request(base+'/2/markdown','GET',null,h.cookies.andrey)).code,404);
});

test('во входящих виден дубль, а автор получает решение через MCP',async t => {
  const h=await harness(t);
  const task=await h.makeTask({title:'Проверить управление'});
  const key=await h.token('andrey');
  const entry=h.value(await h.call(key,'suggest_task',{title:'Проверить управление',body:'Пройти паузу ещё раз.',criteria:'Открыть паузу.',requestId:'duplicate'}));
  assert.equal(entry.possibleDuplicate.taskId,task.id);
  const resolved=h.good(await h.post('andrey',`/inbox/${entry.id}/resolve`,{
    action:'accept',title:'Управление во время паузы',criteria:'Открыть и закрыть паузу клавиатурой.',tag:'Управление'}));
  assert.equal(h.fetchTask(resolved.createdTask).criteria,'Открыть и закрыть паузу клавиатурой.');
  assert.equal(h.value(await h.call(key,'get_my_proposals'))[0].state,'accepted');
  const another=await h.token('slava');
  assert.deepEqual(h.value(await h.call(another,'get_my_proposals')),[]);
});

test('руководитель управляет учёткой участника, сброс пароля отзывает сессии и MCP', async t => {
  const h = await harness(t);
  const key = await h.token('andrey');
  assert.equal((await h.post('slava','/members/andrey',{password:'replacement-password'})).code,403);
  assert.equal((await h.post('artur','/members/andrey',{role:'tech'})).code,400);
  h.good(await h.post('artur','/members/andrey',{name:'Андрей Н.',password:'replacement-password'}));
  assert.equal((await h.request('/api/state','GET',null,h.cookies.andrey)).code,401);
  assert.equal((await h.rpc(key,'tools/list')).code,401);
  const fresh = h.good(await h.request('/api/login','POST',{id:'andrey',password:'replacement-password'}));
  assert.equal(fresh.ok,true);
  h.good(await h.post('artur','/members/andrey',{active:false}));
  assert.equal((await h.request('/api/login','POST',{id:'andrey',password:'replacement-password'})).code,401);
  assert.equal(h.workspace.people().find(person=>person.id==='andrey').active,0);
});

test('черновик MCP видит только автор, а принятую задачу видит команда', async t => {
  const h = await harness(t);
  const dev = await h.token('andrey');
  const review = await h.token('slava');
  const proposal = h.value(await h.call(dev,'suggest_task',{
    requestId:'workspace-inbox-format', title:'Проверить настройки', summary:'Открыть панель аккаунта',
    criteria:'Участник видит свою роль', priority:'high', assignee:'andrey', due:'2026-12-01', tag:'Интерфейс',
  }));
  assert.deepEqual(h.value(await h.call(review,'list_workspace',{collection:'inbox'})).items,[]);
  assert.equal(h.value(await h.call(dev,'list_workspace',{collection:'inbox'})).items[0].id,proposal.id);
  assert.equal(h.workspace.tasks().length,0);
  assert.equal((await h.post('artur',`/inbox/${proposal.id}/resolve`,{action:'accept'})).code,404);
  const accepted = h.good(await h.post('andrey',`/inbox/${proposal.id}/resolve`,{action:'accept'}));
  const task = h.fetchTask(accepted.createdTask);
  assert.equal(task.assignee,'andrey');
  assert.equal(task.priority,'high');
  assert.equal(task.summary,'Открыть панель аккаунта');
  assert.equal(task.due,'2026-12-01');
  assert.equal(h.value(await h.call(review,'list_workspace',{collection:'tasks'})).items[0].id,task.id);
  assert.equal((await h.post('andrey',`/inbox/${proposal.id}/resolve`,{action:'accept'})).code,409);
});

test('ручная замена PR оставляет одну активную связь и снимает прежнее решение', async t => {
  const h = await harness(t);
  const { task, pr } = await h.attached();
  h.good(await h.approve('slava',task.id));
  const replacement = h.fake.newPR(task,'andrey-fixture',{body:''});
  h.good(await h.post('artur','/github/link',{
    taskId:task.id,number:replacement.number,reason:'Выбрали другой PR из той же ветки.',
  }));
  assert.equal(h.fetchTask(task.id).pr.number,replacement.number);
  assert.equal(h.fetchTask(task.id).approval,undefined);
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).pr.number,replacement.number);
});

test('автор может отклонить предложение без причины, повтор MCP его не восстанавливает', async t => {
  const h = await harness(t);
  const key = await h.token('andrey');
  const draft = {title:'Будущая задача',summary:'Черновик',criteria:'Проверка',requestId:'discard-test'};
  const proposal = h.value(await h.call(key,'suggest_task',draft));
  const url = `/inbox/${proposal.id}/resolve`;
  assert.equal((await h.post('artur',url,{action:'reject'})).code,404);
  assert.equal(h.good(await h.post('andrey',url,{action:'reject'})).deleted,true);
  assert.equal(h.workspace.list('entry').some(item=>item.id===proposal.id),false);
  assert.equal(h.good(await h.call(key,'suggest_task',draft)).result.isError,true);
  assert.equal(h.workspace.tasks().length,0);
});

test('техническое слияние администратором в GitHub записывает человеческое ревью', async t => {
  const h = await harness(t);
  const { task, pr } = await h.attached({risk:'technical'});
  assert.equal(h.fetchTask(task.id).approval,undefined);
  h.fake.merge(pr,'slava-fixture');
  await h.sync.refresh(pr.number);
  const complete = h.fetchTask(task.id).completed;
  assert.equal(complete.approval.source,'github');
  assert.equal(complete.approval.by,'slava');
  assert.equal(complete.approval.head,pr.head);
});

test('личные вложения остаются скрыты до принятия предложения', async t => {
  const h = await harness(t);
  const agent = await h.token('andrey');
  const files = [{name:'check.md',data:Buffer.from('# Проверка').toString('base64')}];
  const proposal = h.value(await h.call(agent,'suggest_task',{
    title:'Предложение с файлом',criteria:'Есть сценарий проверки',requestId:'attached-proposal',files,
  }));
  const id = proposal.attachments[0].id;
  assert.equal((await h.request('/api/files/'+id,'GET',null,h.cookies.slava)).code,404);
  assert.equal((await h.request('/api/files/'+id,'GET',null,h.cookies.andrey)).raw.toString(),'# Проверка');
  const accepted = h.good(await h.post('andrey',`/inbox/${proposal.id}/resolve`,{action:'accept'}));
  assert.equal(h.fetchTask(accepted.createdTask).attachments[0].id,id);
  const file = h.value(await h.call(agent,'get_task_attachment',{taskId:accepted.createdTask,fileId:id}));
  assert.equal(file.data,files[0].data);
  assert.equal((await h.request('/api/files/'+id+'?preview=1','GET',null,h.cookies.andrey)).code,415);
});

test('отчёт агента требует человеческого ревью текущего коммита и не меняет статус', async t => {
  const h = await harness(t);
  const {task,pr} = await h.attached();
  const agent = await h.token('andrey');
  const other = await h.token('slava');
  const input = {taskId:task.id,head:pr.head,requestId:'approved-result',body:'Откройте настройки.',
    mentions:['slava','artur'],files:[{name:'notes.md',data:'dGVzdA=='}]};
  const submit = (key,input) => h.call(key,'submit_approved_work_result',input);
  assert.equal(h.good(await submit(agent,input)).result.isError,true);
  assert.equal((await h.change('slava',task.id,'result',{body:'Чужой отчёт'})).code,403);
  h.good(await h.approve('slava',task.id));
  assert.equal(h.good(await submit(other,input)).result.isError,true);
  const report = h.value(await submit(agent,input));
  assert.equal(report.type,'result');
  assert.equal(report.source,'agent');
  assert.equal(h.fetchTask(task.id).comments.length,0);
  assert.equal((await h.post('slava',`/inbox/${report.id}/resolve`,{action:'accept'})).code,404);
  assert.deepEqual(report.mentions,['slava','artur']);
  assert.equal(h.value(await submit(agent,input)).id,report.id);
  assert.equal(h.fetchTask(task.id).status,'approved');
  h.good(await h.post('andrey',`/inbox/${report.id}/resolve`,{action:'accept'}));
  assert.equal(h.fetchTask(task.id).comments[0].role,'agent');
  h.fake.commit(pr,'passed');
  assert.equal(h.good(await submit(agent,{...input,requestId:'stale-report'})).result.isError,true);
  assert.equal(h.fetchTask(task.id).comments.length,1);
});

test('MCP выдаёт промпт конкретного PR и учитывает текущую версию и назначение', async t => {
  const h = await harness(t);
  const {task,pr} = await h.attached();
  const reviewer = await h.token('slava');
  const participant = await h.token('andrey');
  const getPrompt = (key,args) => h.call(key,'get_task_prompt',{taskId:task.number,...args});
  const first = h.value(await getPrompt(reviewer));
  assert.equal(first.kind,'review');
  assert.equal(first.head,task.pr.head);
  assert.equal(first.base,task.pr.baseHead);
  assert.match(first.pullRequestUrl,new RegExp('/pull/'+pr.number+'$'));
  assert.ok(first.prompt.startsWith(`Проведи ревью задачи ${task.number}`));
  assert.ok(!first.prompt.includes(first.head));
  assert.equal(h.fetchTask(task.id).rev,task.rev);
  const noPr = await h.makeTask();
  assert.equal(h.value(await getPrompt(reviewer,{taskId:noPr.id})).kind,'guidance');
  h.good(await h.change('andrey',noPr.id,'claim'));
  const development = h.value(await getPrompt(participant,{taskId:noPr.id}));
  assert.equal(development.kind,'development');
  assert.ok(development.prompt.startsWith(`Выполни задачу ${noPr.number}.`));
  assert.ok(!development.prompt.includes(h.fetchTask(noPr.id).branch));
  assert.equal(h.value(await getPrompt(reviewer,{taskId:noPr.id})).kind,'guidance');
  h.good(await h.change('slava',task.id,'changes',{head:pr.head,base:task.pr.baseHead}));
  const changes = h.value(await getPrompt(participant));
  assert.equal(changes.kind,'development');
  assert.match(changes.prompt,/замечания ревью/);

  h.fake.commit(pr,'passed');
  await h.sync.refresh(pr.number);
  const latest = h.value(await getPrompt(reviewer));
  assert.equal(latest.head,pr.head);
  assert.notEqual(latest.head,first.head);
  const record = h.workspace.read('task',task.id);
  record.pr.checkedAt = new Date(Date.now() - 6 * 60_000).toISOString();
  h.store.run('UPDATE tasks SET data=? WHERE id=?', JSON.stringify(record), task.id);
  assert.equal(h.value(await getPrompt(reviewer)).kind,'guidance');
  pr.body = 'Нет строки привязки';
  await h.sync.refresh(pr.number);
  assert.equal(h.value(await getPrompt(reviewer)).kind,'guidance');
});

test('входящие агента отделены от счётчика ревью и человеческих комментариев', async t => {
  const h = await harness(t);
  const state = async who => h.good(await h.request('/api/state','GET',null,h.cookies[who]));
  const seen = async (who, ...items) => h.good(await h.post(who,'/inbox/seen',{items})).unseen;
  const agent = await h.token('andrey');
  const proposal = h.value(await h.call(agent,'suggest_task',{
    title:'Личная карточка', criteria:'Проверить результат', requestId:'unread-task', priority:'low',
  }));
  assert.equal(proposal.taskFields.priority,'low');
  const personal = { kind:'task', ref:String(proposal.id) };
  assert.equal((await state('andrey')).unseen.all,1);
  assert.equal((await seen('slava',personal)).all,0);
  assert.equal((await seen('andrey',personal)).all,0);
  assert.equal((await state('andrey')).unseen.task,0);
  assert.equal((await state('andrey')).inbox[0].state,'pending');

  const {task,pr} = await h.attached();
  const review = (await state('slava')).unseenReviews[0];
  assert.ok(review);
  assert.equal((await seen('slava',review)).review,0);
  assert.equal((await state('slava')).unseenReviews.length,0);
  assert.equal((await state('andrey')).unseenReviews.length,1);
  h.fake.commit(pr,'passed');
  await h.sync.refresh(pr.number);
  await seen('slava',review);
  assert.equal((await state('slava')).unseenReviews.length,1);
  pr.body = 'Без строки привязки';
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).reviewRef,null);
  assert.equal((await state('slava')).unseenReviews.length,0);

  const changed = h.good(await h.change('andrey',task.id,'comment',{body:'Есть уточнение',mentions:['andrey','slava']}));
  assert.deepEqual(changed.comments.at(-1).mentions,['slava']);
  assert.equal((await state('andrey')).unseen.mention,0);
  assert.equal((await state('slava')).unseen.all,0);
  const manualDoc = h.good(await h.post('andrey','/inbox',{type:'document',title:'Ручная правка',
    body:'Описали порядок работы.',category:'guide',baseRev:0,requestId:'manual-doc'}),201);
  assert.equal((await state('slava')).inbox.some(item=>item.id===manualDoc.id),false);
  assert.ok((await state('slava')).manualEntries.some(item=>item.id===manualDoc.id));
  assert.equal((await state('slava')).unseen.all,0);
  const agentDoc=h.value(await h.call(agent,'propose_document_change',{
    title:'Правка агента',body:'Описан сценарий теста.',category:'guide',baseRev:0,requestId:'agent-doc',
  }));
  await h.post('andrey',`/inbox/${agentDoc.id}/resolve`,{action:'share'});
  assert.ok((await state('slava')).inbox.some(item=>item.id===agentDoc.id));
  assert.equal((await state('slava')).unseen.all,1);
});

test('в задаче можно накопить десять вложений, лишняя загрузка не меняет карточку', async t => {
  const h = await harness(t);
  const task = await h.makeTask();
  const files = Array.from({length:10}, (_, i) => ({name:'file-' + i + '.txt',data:'YQ=='}));
  h.good(await h.change('artur',task.id,'attachments',{files:files.slice(0,9)}));
  assert.equal((await h.change('artur',task.id,'attachments',{files:files.slice(8)})).code,400);
  assert.equal(h.fetchTask(task.id).attachments.length,9);
  h.good(await h.change('artur',task.id,'attachments',{files:files.slice(9)}));
  assert.equal(h.fetchTask(task.id).attachments.length,10);
});

test('отчёт создаёт и редактирует исполнитель, а появление PR меняет версию черновика', async t => {
  const h = await harness(t);
  const task = await h.makeTask({assignee:'andrey'});
  assert.equal((await h.change('owner',task.id,'result',{body:'Чужой отчёт'})).code,403);
  h.good(await h.change('andrey',task.id,'result',{body:'Черновик до привязки PR'}));
  const [draft] = h.workspace.submissions({id:'andrey',role:'member'}).manualEntries;
  assert.equal((await h.change('artur',task.id,'result',{draftId:draft.id,body:'Чужая правка'})).code,403);
  const pr = h.fake.newPR(h.fetchTask(task.id),'andrey-fixture',{check:'passed'});
  await h.webhook(pr);
  await h.sync.work();
  assert.equal(h.fetchTask(task.id).pr.number,pr.number);
  assert.equal((await h.post('andrey',`/inbox/${draft.id}/resolve`,{action:'accept'})).code,409);
  assert.equal(h.fetchTask(task.id).comments.length,0);
});

test('комментарии к решениям необязательны, отчёт можно опубликовать с одним вложением', async t => {
  const h = await harness(t);
  const {task,pr} = await h.attached();
  const version = { head:pr.head, base:task.pr.baseHead };
  const rejected = h.good(await h.change('slava',task.id,'changes',version));
  assert.equal(rejected.changes.note,'');
  h.fake.commit(pr,'passed');
  await h.sync.refresh(pr.number);
  const approved = h.good(await h.change('slava',task.id,'approve',{...version,head:pr.head}));
  assert.equal(approved.approval.note,'');
  assert.equal((await h.change('andrey',task.id,'result',{body:'  '})).code,400);
  h.good(await h.change('andrey',task.id,'result',{files:[{name:'result.txt',data:'YQ=='}]}));
  const draft = h.workspace.submissions({id:'andrey',role:'member'}).manualEntries.find(item=>item.type==='result');
  h.good(await h.post('andrey',`/inbox/${draft.id}/resolve`,{action:'accept'}));
  assert.equal(h.fetchTask(task.id).comments.at(-1).files[0].name,'result.txt');

  const agent = await h.token('artur');
  const document = h.value(await h.call(agent,'propose_document_change',{
    title:'Черновик статьи',body:'Новая статья.',baseRev:0,category:'mechanic',requestId:'optional-reason',
  }));
  const decision = h.good(await h.post('artur',`/inbox/${document.id}/resolve`,{action:'reject'}));
  assert.equal(decision.decision,'');
});

test('защищённые файлы уведомляют технических проверяющих ещё до готовности PR', async t => {
  const h = await harness(t);
  const task = await h.makeTask({assignee:'andrey'});
  const pr = h.fake.newPR(task,'andrey-fixture',{draft:true,check:'pending',files:[{filename:'AGENTS.md'}]});
  const state = async who => h.good(await h.request('/api/state','GET',null,h.cookies[who]));
  const refs = async who => (await state(who)).unseenReviews;
  await h.sync.refresh(pr.number);
  assert.equal(h.fetchTask(task.id).status,'draft');
  assert.deepEqual(h.fetchTask(task.id).protectedChanges,['AGENTS.md']);
  assert.equal((await refs('andrey')).length,0);
  assert.equal((await refs('artur')).length,0);
  assert.equal((await refs('owner')).length,1);
  const [alert] = await refs('slava');
  assert.equal(alert.id,String(task.id));
  h.good(await h.post('slava','/inbox/seen',{items:[alert]}));
  pr.draft = false;
  pr.check = 'passed';
  await h.sync.refresh(pr.number);
  assert.equal((await refs('slava')).length,0);
  h.fake.commit(pr,'pending');
  await h.sync.refresh(pr.number);
  assert.notEqual((await refs('slava'))[0]?.ref,alert.ref);
});
