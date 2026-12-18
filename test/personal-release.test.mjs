import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { openStore } from '../lib/core.mjs';
import { createWorkspace, taskNumber } from '../lib/workspace.mjs';
import { personalReleases } from '../lib/personal-release.mjs';

const repo = 'MOGNUM-OPUS/mognum-opus-fishing';
const repoId = '1464627655';
const leader = {id:'artur',github:'archberg',role:'lead',scope:'human'};
const owner = {id:'mors',role:'owner',scope:'human'};
const main = 'a'.repeat(40), develop = 'd'.repeat(40);
const head = 'c'.repeat(40), merge = 'b'.repeat(40), live = 'e'.repeat(40), tree = 'f'.repeat(40);
const runUrl = 'https://github.com/'+repo+'/actions/runs/181';
const note = 'Проверяю конкретные изменения и принимаю обе выкладки.';

function harness(t) {
  const store = openStore(':memory:');
  t.after(()=>store.db.close());
  const workspace = createWorkspace(store,{repo,repoId,base:'develop'});
  store.run('INSERT INTO members(id,name,role,github,password) VALUES(?,?,?,?,?)','artur','Артур','lead','archberg','');
  const {publicKey,privateKey} = generateKeyPairSync('ed25519');
  const input = {
    branch:'artur/cabin',head,taskId:null,attempt:null,pr:null,title:'Обновить каюту',
    files:['src/server/cabin.ts'],protectedFiles:['src/server/cabin.ts'],technical:true,
  };
  const plan = {main,develop,items:[input],releaseFiles:[],releasePr:null};
  const pulls = new Map();
  const ref = (ref,sha) => ({ref,sha,repo:{id:Number(repoId),full_name:repo}});
  const release = {
    number:85,user:{login:'archberg'},state:'closed',merged:true,merged_by:{login:'archberg'},
    head:ref('develop',merge),base:ref('main',main),merge_commit_sha:live,
  };
  const response = {
    '/branches/main':{commit:{sha:live,commit:{tree:{sha:tree}}}},
    '/branches/develop':{commit:{sha:merge,commit:{tree:{sha:tree}}}},
    '/pulls/85':release,
  };
  const github = {read:async path=>{
    assert.ok(Object.hasOwn(response,path),'Неожиданный запрос '+path);
    return structuredClone(response[path]);
  }};
  const sync = {refresh:async number=>{
    assert.ok(pulls.has(number));
    return workspace.applySnapshot(structuredClone(pulls.get(number)));
  }};
  const service = personalReleases({
    store,workspace,github,sync,publicKey:publicKey.export({format:'der',type:'spki'}).toString('base64'),
    preview:async ({branches})=>{
      assert.deepEqual(branches,plan.items.map(x=>x.branch));
      return structuredClone(plan);
    },
  });
  function pc() {
    const id = randomBytes(32).toString('hex');
    let seq = 0;
    function signed(action,data={},stamp=Date.now()) {
      const payload = {id,action,seq:++seq,stamp,data};
      return {payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64')};
    }
    const send = (action,data)=>service.runner(signed(action,data));
    const human = (action,fields={},actor=leader)=>service.human(actor,action,{id,...fields});
    const preview = ()=>human('preview',{branches:plan.items.map(x=>x.branch)});
    const approve = (fingerprint,fields={},actor)=>human('approve',{fingerprint,note,confirmed:true,...fields},actor);
    async function start() {
      await send('hello');
      const {fingerprint}=await preview();
      await approve(fingerprint);
      return (await send('poll')).plan;
    }
    return {id,signed,send,human,preview,approve,start};
  }
  function attach(step,number=30,base=develop) {
    const snap = {
      number,head:step.head,headRef:step.target,author:'archberg',headRepo:repoId,baseRepo:repoId,
      body:'Workspace-Task: '+taskNumber(step.taskId),state:'open',base:'develop',baseHead:base,
      draft:false,merged:false,files:plan.items.find(x=>x.head===step.head).files,filesComplete:true,
      mergeable:true,checks:'disabled',behind:base===develop?0:1,checkedAt:new Date().toISOString(),
    };
    pulls.set(number,snap);
    const decision={taskId:step.taskId,number,base,runUrl,tree};
    const merged = (sha=merge) => {
      Object.assign(snap,{merged:true,state:'closed',mergedBy:'archberg',merge:sha,mergeBase:base,mergedAt:new Date().toISOString()});
      return {sha,tree,number};
    };
    return {snap,decision,merged};
  }
  const complete = {number:release.number,sha:live,tree,develop:merge,runUrl};
  return {store,workspace,service,plan,input,pc,attach,complete,response,release};
}

test('выпуск требует подписи подключённого ПК и личного решения artur / archberg',async t=>{
  const h = harness(t), p = h.pc();
  await assert.rejects(p.preview(),{status:409});
  const hello = p.signed('hello');
  await assert.rejects(h.service.runner({...hello,signature:'wrong'}),{status:403});
  await h.service.runner(hello);
  await assert.rejects(h.service.runner(hello),{status:409});
  await assert.rejects(h.service.runner(p.signed('poll',{},Date.now()-120_000)),{status:403});
  const packet = p.signed('poll');
  const tampered = {...packet,payload:{...packet.payload,action:'close'}};
  await assert.rejects(h.service.runner(tampered),{status:403});
  assert.deepEqual(await h.service.runner(packet),{waiting:true});
  await assert.rejects(h.service.runner(packet),{status:409});
  const preview=await p.preview();
  for (const change of [{scope:'agent'},{id:'other'},{role:'owner'},{role:'member'},{github:'other'}]) {
    const actor={...leader,...change};
    assert.equal(h.service.allowed(actor),false);
    await assert.rejects(p.approve(preview.fingerprint,{},actor),{status:403});
  }
  for (const bad of [{confirmed:false},{confirmed:'true'},{note:'  '}]) {
    await assert.rejects(p.approve(preview.fingerprint,bad),{status:400});
  }
  assert.equal(h.workspace.tasks().length,0);
  await p.approve(preview.fingerprint);
  await assert.rejects(p.approve(preview.fingerprint),{status:409});
  await assert.rejects(p.send('guard'),{status:409});
  const {plan}=await p.send('poll');
  assert.equal(plan.id,p.id);
  assert.equal(plan.items.length,1);
  await assert.rejects(p.send('poll'),{status:409});
  await assert.rejects(p.send('progress',{message:'Этап',runUrl:'https://example.com/'}),{status:400});
  assert.equal(h.workspace.tasks().length,1);
});

test('перед подтверждением заново проверяется состав, привязка к ПК и срок предпросмотра',async t=>{
  const h = harness(t), p = h.pc(), other = h.pc();
  await p.send('hello');
  await other.send('hello');
  const {fingerprint}=await p.preview();
  await other.preview();
  await assert.rejects(other.approve(fingerprint),{status:409});
  h.plan.develop='3'.repeat(40);
  await assert.rejects(p.approve(fingerprint),{status:409});
  h.plan.develop=develop;
  h.input.head='4'.repeat(40);
  await assert.rejects(p.approve(fingerprint),{status:409});
  const latest = await p.preview();
  const future = Date.now()+11*60_000;
  t.mock.method(Date,'now',()=>future);
  await p.send('poll');
  await assert.rejects(p.approve(latest.fingerprint),{status:409});
  assert.equal(h.workspace.tasks().length,0);
});

test('закрытие помощника во время повторной сверки исключает осиротевшее подтверждение',async t=>{
  const h=harness(t), p=h.pc();
  await p.send('hello');
  const {fingerprint}=await p.preview();
  const approval=p.approve(fingerprint);
  await p.send('close');
  await assert.rejects(approval,{status:409});
  assert.equal((await p.human('status')).run,null);
  assert.equal(h.workspace.tasks().length,0);
});

test('после отмены нельзя продолжить выпуск, его решение снято, карточка сохранена без дубликатов',async t=>{
  const h = harness(t), p=h.pc(), next=h.pc();
  const [step]=(await p.start()).items;
  assert.equal(step.createBranch,true);
  const {decision}=h.attach(step);
  await p.send('authorize',decision);
  await next.send('hello');
  await assert.rejects(next.preview(),{status:409});
  assert.equal(h.workspace.task(step.taskId).approval.run,p.id);
  const {run}=await p.human('cancel');
  assert.equal(run.state,'cancelled');
  await assert.rejects(p.send('guard'),{status:409});
  await assert.rejects(p.human('cancel'),{status:409});
  const current=h.workspace.task(step.taskId);
  assert.equal(current.approval,undefined);
  assert.equal(current.status,'review');
  assert.ok(current.history.some(row=>row.by==='artur' && row.text.includes('отозвано')));
  const {fingerprint}=await next.preview();
  await assert.rejects(next.approve(fingerprint),{status:409});
  assert.equal(h.workspace.tasks().length,1);
});

test('истечение срока связи с ПК останавливает выпуск и позволяет создать новый',async t=>{
  const h=harness(t), p=h.pc();
  const [step]=(await p.start()).items;
  await p.send('authorize',h.attach(step).decision);
  const future=Date.now()+4*60_000;
  t.mock.method(Date,'now',()=>future);
  assert.equal((await p.human('status')).run.state,'failed');
  assert.equal(h.workspace.task(step.taskId).approval,undefined);
  await assert.rejects(p.send('guard'),{status:409});
  const other=h.pc();
  await other.send('hello');
  assert.ok((await other.preview()).fingerprint);
});

test('снятие роли запрещает действия пользователя и помощника, снимает ещё не применённое решение',async t=>{
  const h=harness(t), p=h.pc();
  const [step]=(await p.start()).items;
  const {decision}=h.attach(step);
  await p.send('authorize',decision);
  h.workspace.updateMember(owner,'artur',{role:'member'});
  await assert.rejects(p.human('status'),{status:403});
  await assert.rejects(p.send('guard'),{status:403});
  assert.equal(h.workspace.task(step.taskId).approval,undefined);
  h.workspace.updateMember(owner,'artur',{role:'lead'});
  assert.equal((await p.human('status')).run.state,'cancelled');
  await assert.rejects(p.send('guard'),{status:409});
});

test('публикация одного dev подтверждает номер PR, автора, репозиторий и ссылку CI',async t=>{
  const h=harness(t), p=h.pc();
  h.plan.items=[];
  h.plan.releaseFiles=['src/profile.ts'];
  h.plan.releasePr=85;
  h.release.head.sha=develop;
  h.response['/branches/develop'].commit.sha=develop;
  const plan=await p.start();
  assert.deepEqual(plan.items,[]);
  assert.equal(plan.releasePr,85);
  const done={...h.complete,develop};
  for (const [object,key,value] of [
    [h.release,'number',86],[h.release.user,'login','other'],[h.release.head.repo,'id',999],
    [h.release.base.repo,'id',999],[done,'runUrl','https://github.com/'+repo+'/pull/85'],
  ]) {
    const original=object[key];
    object[key]=value;
    await assert.rejects(p.send('complete',done),{status:409});
    object[key]=original;
  }
  await p.send('complete',done);
  assert.equal((await p.human('status')).run.state,'done');
  assert.equal(h.workspace.tasks().length,0);
});

test('проверка отклоняет расхождения PR и состава, сбой помощника сохраняет причину',async t=>{
  for (const bad of [
    {head:main},{checks:'failed'},{filesComplete:false},{files:['src/server/other.ts']},{baseHead:main},
    {mergeable:false},{behind:1},{draft:true},{author:'another'},
  ]) {
    const h=harness(t), p=h.pc();
    const [step]=(await p.start()).items;
    const {decision,snap}=h.attach(step);
    Object.assign(snap,bad);
    await assert.rejects(p.send('authorize',decision),{status:409});
    assert.equal(h.workspace.task(step.taskId).approval,undefined);
    const message='Состав изменился';
    await p.send('fail',{message});
    const {run}=await p.human('status');
    assert.equal(run.state,'failed');
    assert.equal(run.message,message);
    await assert.rejects(p.send('guard'),{status:409});
  }
});

test('одно решение связывает существующую и новую задачи с последовательными PR, dev и main',async t=>{
  const h=harness(t), p=h.pc();
  const task=h.workspace.newTask(leader,{title:'Новый экран',criteria:'Открывается рубка',assignee:'artur'});
  const firstHead='1'.repeat(40),firstMerge='2'.repeat(40);
  h.plan.items.unshift({
    branch:task.branch,head:firstHead,title:task.title,taskId:task.id,attempt:task.attempt,pr:null,
    files:['src/cabin.ts'],protectedFiles:[],technical:false,
  });
  const [first,second]=(await p.start()).items;
  assert.equal(first.createBranch,false);
  assert.equal(second.createBranch,true);
  assert.equal(first.target,task.branch);
  assert.deepEqual(h.workspace.task(second.taskId).releaseSource,{branch:h.input.branch,head});
  const a=h.attach(first),b=h.attach(second,31,firstMerge);
  await assert.rejects(p.send('authorize',b.decision),{status:409});
  await assert.rejects(p.send('complete',h.complete),{status:409});
  await p.send('authorize',a.decision);
  await assert.rejects(p.send('authorize',a.decision),{status:409});
  const receipt=a.merged(firstMerge);
  await p.send('merged',receipt);
  await assert.rejects(p.send('merged',receipt),{status:409});
  await p.send('authorize',b.decision);
  const last=b.merged();
  // The webhook may reach Workspace before the helper reports the merge.
  h.workspace.applySnapshot(b.snap);
  await p.send('guard');
  await p.send('merged',last);
  for (const [step,base] of [[first,develop],[second,firstMerge]]) {
    const current=h.workspace.task(step.taskId);
    assert.equal(current.status,'done');
    assert.equal(current.completed.by,'artur');
    const proof=current.completed.approval;
    assert.equal(proof.source,'release');
    assert.equal(proof.run,p.id);
    assert.equal(proof.base,base);
    assert.equal(proof.head,step.head);
    assert.equal(proof.ciRun,runUrl);
    assert.equal(proof.note,note);
    assert.ok(current.history.some(row=>row.by==='artur' && row.text.includes(step.head) && row.text.includes(note)));
  }
  await assert.rejects(p.send('complete',{...h.complete,tree:main}),{status:409});
  h.release.merged_by.login='other';
  await assert.rejects(p.send('complete',h.complete),{status:409});
  h.release.merged_by.login='archberg';
  await p.send('complete',h.complete);
  const {run}=await p.human('status');
  assert.equal(run.state,'done');
  assert.equal(run.progress.at(-1).url,runUrl);
  assert.equal(h.workspace.settings('personalRun.'+p.id).live.sha,live);
  await assert.rejects(p.send('complete',h.complete),{status:409});
});
