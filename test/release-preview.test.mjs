import test from 'node:test';
import assert from 'node:assert/strict';
import { previewRelease } from '../lib/release-preview.mjs';

const repo = {id:1464627655,full_name:'MOGNUM-OPUS/mognum-opus-fishing'};
const dev = 'd'.repeat(40), live = 'e'.repeat(40), previous = 'a'.repeat(40);
const work = 'artur/T-036-review', topic = 'artur/hub-special';
const tip = (sha,tree,parents=[]) => ({
  sha,commit:{tree:{sha:tree},message:'Обновить каюту\n\nПодробности'},parents:parents.map(sha => ({sha})),
});
const compare = (sha,filename) => ({behind_by:0,ahead_by:1,merge_base_commit:{sha},files:[{filename}]});

function fixture() {
  const refs = {
    main:tip(live,'1'.repeat(40),['b'.repeat(40),previous]),
    develop:tip(dev,'1'.repeat(40)),
    [work]:tip('c'.repeat(40),'2'.repeat(40),[dev]),
    [topic]:tip('f'.repeat(40),'3'.repeat(40),[dev]),
  };
  const compares = {
    [live+'...'+dev]:{behind_by:1,ahead_by:3,merge_base_commit:{sha:'4'.repeat(40)},files:[{filename:'unrelated'}]},
    [previous+'...'+dev]:compare(previous,'src/core.ts'),
    [dev+'...'+refs[work].sha]:compare(dev,'src/server/profile.ts'),
    [dev+'...'+refs[topic].sha]:compare(dev,'src/cabin.ts'),
  };
  const released = tip(previous,refs.main.commit.tree.sha);
  const task = {id:36,rev:7,title:'Исправить профиль',branch:work,status:'active',attempt:2,assignee:'artur',risk:'routine'};
  const tasks = [task];
  const pulls = [];
  function addPR(branch=work,base='develop') {
    const ref = name => ({ref:name,sha:refs[name].sha,repo:{...repo}});
    const pr = {
      number:39+pulls.length,user:{login:'archberg'},state:'open',draft:false,merged:false,mergeable:true,
      head:ref(branch),base:ref(base),body:base==='main' ? 'Выпуск' : 'Workspace-Task: T-036',
    };
    pulls.push(pr);
    if (branch===work) {
      task.pr = {head:refs[work].sha,number:pr.number,author:'archberg',headRef:branch,baseHead:dev,
        filesComplete:true,files:['src/server/profile.ts'],behind:0,mergeable:true,state:'open',checks:'passed'};
      task.status = 'review';
      task.reviewRef = 'linked';
    }
    return pr;
  }
  const requests = [];
  async function read(path) {
    requests.push(path);
    const url = new URL(path,'https://fixture.invalid');
    const [,type,key] = url.pathname.split('/');
    const branch = key && decodeURIComponent(key);
    if (type==='branches' && refs[branch]) return {name:branch,commit:structuredClone(refs[branch])};
    if (type==='compare' && compares[key]) return structuredClone(compares[key]);
    if (type==='commits' && key===previous) return structuredClone(released);
    if (type==='pulls' && key) return structuredClone(pulls.find(p => p.number===Number(key)));
    if (type==='pulls') {
      assert.equal(url.searchParams.get('state'),'open');
      assert.equal(url.searchParams.get('per_page'),'2');
      return pulls.filter(p => url.searchParams.get('head')==='MOGNUM-OPUS:'+p.head.ref).map(p=>({number:p.number}));
    }
    assert.fail('Unexpected GitHub request '+path);
  }
  const workspace = {tasks:()=>structuredClone(tasks),repo:repo.full_name,base:'develop'};
  const plan = (branches=[work],overrides={}) => previewRelease({branches,read,workspace,repoId:String(repo.id),...overrides});
  const release = () => { refs.develop.commit.tree.sha='7'.repeat(40); };
  return {refs,released,task,tasks,addPR,read,plan,requests,release,compares,
    workDiff:compares[dev+'...'+refs[work].sha],topicDiff:compares[dev+'...'+refs[topic].sha]};
}

test('предпросмотр оставляет данные без изменений, разделяет карточки и учитывает старое имя файла',async () => {
  const f = fixture();
  f.addPR();
  f.topicDiff.files[0] = {status:'renamed',filename:'src/cabin.ts',previous_filename:'src/auth/cabin.ts'};
  const before = structuredClone(f.tasks);
  const plan = await f.plan([topic,work]);
  assert.deepEqual(plan,{
    develop:dev,main:live,releaseFiles:[],releasePr:null,
    items:[
      {branch:topic,head:f.refs[topic].sha,taskId:null,attempt:null,pr:null,title:'Обновить каюту',
        files:['src/auth/cabin.ts','src/cabin.ts'],protectedFiles:['src/auth/cabin.ts'],technical:true},
      {branch:work,head:f.refs[work].sha,taskId:36,attempt:2,pr:39,title:f.task.title,
        files:['src/server/profile.ts'],protectedFiles:['src/server/profile.ts'],technical:true},
    ],
  });
  assert.deepEqual(f.tasks,before);
  assert.equal(f.requests.includes('/compare/'+live+'...'+dev),false);
});

test('для текущего dev выбирается родитель опубликованного дерева даже при двух общих предках',async () => {
  const f = fixture();
  await assert.rejects(f.plan([]),{status:409});
  f.release();
  f.addPR('develop','main');
  assert.deepEqual(await f.plan([]),{develop:dev,main:live,releaseFiles:['src/core.ts'],items:[],releasePr:39});
  f.released.commit.tree.sha='2'.repeat(40);
  await assert.rejects(f.plan([]),{status:409});
  f.released.commit.tree.sha=f.refs.main.commit.tree.sha;
  f.compares[previous+'...'+dev].behind_by=1;
  await assert.rejects(f.plan([work]),{status:409});
  f.compares[live+'...'+dev]=compare(live,'src/only.ts');
  assert.deepEqual((await f.plan([])).releaseFiles,['src/only.ts']);
});

test('чужие, небезопасные, повторные и незакреплённые номерные ветки отклоняются до обращения к GitHub',async () => {
  const f = fixture();
  for (const branches of [null,'artur/a',['dima/a'],['artur/a?b'],['artur/../x'],['artur/a..b'],
    ['artur/x.lock'],['artur/'],[topic,topic],Array.from({length:9},(_,i)=>'artur/x'+i)]) {
    await assert.rejects(f.plan(branches),{status:400});
  }
  await assert.rejects(f.plan([work],{repoId:999}),{status:403});
  await assert.rejects(f.plan(['artur/T-036-wrong']),{status:409});
  for (const status of ['incident','changes','draft','stale','behind','done','released','closed']) {
    f.task.status=status;
    await assert.rejects(f.plan(),{status:409});
  }
  assert.deepEqual(f.requests,[]);
});

test('автоматическую карточку получают только ветки из одного нового коммита без PR',async () => {
  for (const change of [
    f=>{f.topicDiff.ahead_by=2;}, f=>{f.refs[topic].parents.push({sha:previous});}, f=>{f.refs[topic].parents[0].sha=live;},
    f=>{f.refs[topic].commit.message='  ';}, f=>{f.tasks.push({pr:{head:f.refs[topic].sha}});}, f=>f.addPR(topic),
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(f.plan([topic]),{status:409});
  }
});

test('сверяются автор, номер, ссылка, ветки, SHA, полнота снимка и данные задачи',async () => {
  for (const change of [
    (f,p)=>{p.user.login='other';}, (f,p)=>{p.draft=true;}, (f,p)=>{p.mergeable=false;},
    (f,p)=>{p.base.ref='main';}, (f,p)=>{p.head.repo.id=123;}, (f,p)=>{p.base.sha=previous;},
    (f,p)=>{p.body+='\nWorkspace-Task: T-036';}, (f,p)=>{p.body='Workspace-Task: T-099';},
    f=>f.addPR(), f=>{f.task.assignee='dima';}, f=>{f.task.archivedAt='2026';}, f=>{f.task.completed={};},
    f=>{f.task.reviewRef=null;}, f=>{f.task.pr.head=previous;}, f=>{f.task.pr.number=20;},
    f=>{f.task.pr.filesComplete=false;}, f=>{f.task.pr.files=[];}, f=>{f.task.changes={};},
  ]) {
    const f = fixture();
    change(f,f.addPR());
    await assert.rejects(f.plan(),{status:409},String(change));
  }
  const f = fixture();
  f.release();
  f.addPR('develop','main').user.login='other';
  await assert.rejects(f.plan([]),{status:409});
});

test('неполный diff, пересечение путей, изменения CI и доставки останавливают выпуск',async () => {
  for (const file of ['.github/workflows/ci.yml','tools/telegram-deploy/test_switch.py']) {
    const f = fixture();
    f.topicDiff.files[0].previous_filename=file;
    await assert.rejects(f.plan([topic]),{status:409});
    f.release();
    f.compares[previous+'...'+dev].files[0].filename=file;
    await assert.rejects(f.plan([]),{status:409});
  }
  const f = fixture();
  f.workDiff.files[0].filename='tools/telegram-deploy/AUTOMATION.md';
  assert.equal((await f.plan()).items[0].technical,false);
  f.topicDiff.files[0].previous_filename='tools/telegram-deploy/automation.md';
  await assert.rejects(f.plan([work,topic]),{status:409});
  f.workDiff.files=Array.from({length:300},(_,i)=>({filename:'test/'+i}));
  await assert.rejects(f.plan(),{status:409});
  f.workDiff.files=[];
  await assert.rejects(f.plan(),{status:409});
  f.workDiff.files=[{filename:'src/a.ts',status:'renamed'}];
  await assert.rejects(f.plan(),{status:502});
});

test('изменение ветки или карточки во время запроса и подмена базы между просмотрами выявляются',async () => {
  const f = fixture();
  const approved = await f.plan();
  const race = change => f.plan([work],{read:async path=>{
    const value = await f.read(path);
    if (path.startsWith('/compare/')) change();
    return value;
  }});
  await assert.rejects(race(()=>{f.task.rev++;}),{status:409});
  await assert.rejects(race(()=>{f.refs.main.sha='7'.repeat(40);}),{status:409});
  assert.notDeepEqual(await f.plan(),approved);
  f.workDiff.behind_by=1;
  await assert.rejects(f.plan(),{status:409});
});
