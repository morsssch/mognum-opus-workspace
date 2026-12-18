import assert from 'node:assert/strict';
import test from 'node:test';
import { githubDelivery } from '../ops/personal-github.mjs';

const repo = {id:1464627655,full_name:'MOGNUM-OPUS/mognum-opus-fishing'};
const head = 'a'.repeat(40), baseSha = 'b'.repeat(40), tree = 'c'.repeat(40);
const preview = 'd'.repeat(40), merged = 'e'.repeat(40), other = 'f'.repeat(40);
const task = {branch:'artur/T-036-sync-release-history',head,base:'develop',baseSha,taskId:36,number:39,tree};
const release = {branch:'develop',head,base:'main',baseSha,taskId:null,number:38,tree};
const verifyJob = 'Typecheck, Lint, Architecture, Tests & Build';
const LOGIN = 'archberg';

// An isolated repository in memory. All calls, including reads, must hit a
// fixture route. No credentials, subprocesses or external network access.
function fixture(spec = task) {
  const {number,branch,base,taskId} = spec;
  const heads = new Map([[branch,head],[base,baseSha]]);
  const pr = {
    number, user:{login:LOGIN}, state:'open', merged:false, draft:false,
    head:{ref:branch,sha:head,repo:{...repo}}, base:{ref:base,sha:baseSha,repo:{...repo}},
    body:taskId ? 'Workspace-Task: T-036\n\nТестовая задача' : 'Выпуск в main',
    mergeable:true, mergeable_state:'clean', merge_commit_sha:preview,
  };
  const commit = sha => ({sha,commit:{tree:{sha:tree}},parents:[{sha:baseSha},{sha:head}]});
  const commits = {[preview]:commit(preview),[merged]:commit(merged)};
  const run = {
    id:100,run_attempt:1,event:'pull_request',status:'completed',conclusion:'success',
    head_sha:head,head_branch:branch,path:'.github/workflows/ci.yml',pull_requests:[{number}],
    repository:{...repo},head_repository:{...repo},
  };
  const job = (name,step) => ({
    name,run_id:run.id,run_attempt:1,head_sha:head,status:'completed',conclusion:'success',
    steps:[{name:step,conclusion:'success'}],
  });
  const verify = job(verifyJob,'Run profile smoke test');
  const publish = job('publish','Publish accepted develop or promote verified dev to main');
  publish.conclusion = 'skipped';
  const state = {
    pr,heads,commits,run,verify,publish,open:[pr],runs:[run],jobs:[verify,publish],
    guardCalls:0,waiting:[],reviews:[],writes:[],events:[],
  };
  function push() {
    Object.assign(run,{event:'push',head_branch:base,head_sha:merged,pull_requests:[]});
    verify.head_sha = publish.head_sha = merged;
    publish.conclusion = 'success';
    heads.set(base,merged);
  }
  async function request(path,method,body) {
    state.events.push(method+' '+path);
    if (method !== 'GET') state.writes.push({path,method,body});
    const url = new URL(path,'https://fixture.invalid');
    if (method === 'GET') {
      if (path.startsWith('/branches/')) {
        const name = decodeURIComponent(path.slice('/branches/'.length));
        return {name,commit:commit(heads.get(name))};
      }
      if (url.pathname === '/pulls') return state.open;
      if (path === '/pulls/'+number) return structuredClone(pr);
      if (path.startsWith('/pulls/'+number+'/reviews?')) {
        const offset = (Number(url.searchParams.get('page'))-1)*100;
        return state.reviews.slice(offset,offset+100);
      }
      if (path.startsWith('/commits/')) return commits[path.slice('/commits/'.length)];
      if (url.pathname === '/actions/workflows/ci.yml/runs') {
        return {workflow_runs:state.runs,total_count:state.runs.length};
      }
      if (url.pathname === '/actions/runs/100/jobs') return {jobs:state.jobs,total_count:state.jobs.length};
    }
    if (method === 'POST' && path === '/git/refs') {
      if (heads.has(branch)) throw Object.assign(new Error('Ветка существует'),{status:422});
      heads.set(branch,body.sha);
      return {ref:body.ref,object:{type:'commit',sha:body.sha}};
    }
    if (method === 'POST' && path === '/pulls') {
      state.open.push(pr);
      pr.body = body.body;
      return pr;
    }
    if (method === 'PUT' && path === '/pulls/'+number+'/merge') {
      Object.assign(pr,{merged:true,state:'closed',merge_commit_sha:merged,merged_by:{login:LOGIN}});
      heads.set(base,merged);
      state.afterMerge?.();
      return {merged:true,sha:merged};
    }
    throw new Error('Вызов вне фикстуры.');
  }
  const client = githubDelivery({
    request,
    async guard() {
      state.events.push('guard');
      state.guardCalls++;
      state.before?.();
    },
    async wait(ms) {
      state.waiting.push(ms);
      if (!state.onWait) throw new Error('Неожиданное ожидание');
      state.onWait();
    },
  });
  return {state,client,push};
}

for (const spec of [task,release]) {
  test('Личный выпуск в '+spec.base+' проверяет CI, сохраняет родителей и ждёт публикации',async () => {
    const {state:s,client,push} = fixture(spec);
    assert.equal(await client.ensurePR({...spec,number:null}),spec.number);
    assert.equal(await client.ensurePR(spec),spec.number);
    s.run.status = 'in_progress';
    s.run.conclusion = null;
    s.onWait = () => Object.assign(s.run,{status:'completed',conclusion:'success'});
    const runUrl = 'https://github.com/'+repo.full_name+'/actions/runs/100';
    assert.deepEqual(await client.ready(spec),{tree,runUrl});
    assert.deepEqual(s.waiting,[15_000]);
    assert.deepEqual(await client.merge(spec),{sha:merged,tree});
    assert.deepEqual(s.writes,[{method:'PUT',path:'/pulls/'+spec.number+'/merge',body:{sha:head,merge_method:'merge'}}]);
    assert.equal(s.events[s.events.findIndex(e=>e.startsWith('PUT '))-1],'guard');
    push();
    s.runs = [];
    s.onWait = () => { s.runs = [s.run]; };
    assert.deepEqual(await client.published(spec.base,merged),{runUrl});
    assert.deepEqual(s.waiting,[15_000,20_000]);
    assert.ok(s.events.some(e=>e.includes('event=push&head_sha='+merged)));
  });
}

test('Личная ветка и PR создаются только для задачи с точной привязкой',async () => {
  const {state:s,client} = fixture();
  s.heads.delete(task.branch);
  s.heads.set('artur/work_1.v2',head);
  assert.deepEqual(await client.branch('artur/work_1.v2'),{sha:head,tree});
  s.open = [];
  const input = {...task,number:null,createBranch:true,title:'Обновить инструкцию',body:'Описание'};
  assert.equal(await client.ensurePR(input),39);
  assert.deepEqual(s.writes,[
    {method:'POST',path:'/git/refs',body:{ref:'refs/heads/'+task.branch,sha:head}},
    {method:'POST',path:'/pulls',body:{base:'develop',head:task.branch,title:input.title,body:'Workspace-Task: T-036\n\nОписание'}},
  ]);
  for (const [i,event] of s.events.entries()) if (event.startsWith('POST')) assert.equal(s.events[i-1],'guard');
  await assert.rejects(client.ensurePR(input),/422/);
  assert.equal(s.writes.length,3);
  assert.equal(s.writes[2].method,'POST');
});

test('Личный выпуск в main создаёт PR только из develop без привязки задачи',async () => {
  const {state:s,client} = fixture(release);
  s.open = [];
  const input = {...release,number:null,title:'Выпуск',body:'Сборка проверена.'};
  await assert.rejects(client.ensurePR({...input,body:'Workspace-Task: T-036'}),/привязку/);
  await assert.rejects(client.ensurePR({...input,createBranch:true}),/маршрут/);
  await assert.rejects(client.ensurePR({...input,branch:task.branch}),/маршрут/);
  assert.equal(await client.ensurePR(input),38);
  assert.deepEqual(s.writes,[{method:'POST',path:'/pulls',body:{base:'main',head:'develop',title:input.title,body:input.body}}]);
});

test('Смена маршрута, чужой PR, черновик, конфликт и замечания блокируют запись',async () => {
  for (const mutate of [
    s=>{s.pr.head.repo.id++;},s=>{s.pr.base.repo.full_name='other/game';},s=>{s.pr.head.sha=other;},
    s=>{s.pr.base.sha=other;},s=>{s.pr.number++;},s=>{s.pr.user.login='other';},
    s=>{s.pr.body+='\nWorkspace-Task: T-036';},s=>{s.pr.draft=true;},s=>{s.pr.state='closed';},
    s=>{s.pr.merged=true;},s=>{s.pr.mergeable=false;},s=>{s.pr.mergeable_state='blocked';},
    s=>{s.heads.set('develop',other);},s=>{s.heads.set(task.branch,other);},
    s=>{s.commits[preview].parents.reverse();},s=>{s.commits[preview].commit.tree.sha=other;},
    s=>{s.reviews=Array(100).fill({state:'COMMENTED',user:{login:'a'}}).concat(
      {state:'CHANGES_REQUESTED',user:{login:'a'}},{state:'COMMENTED',user:{login:'a'}},{state:'APPROVED',user:{login:'b'}});},
  ]) {
    const {state,client} = fixture();
    mutate(state);
    await assert.rejects(client.merge(task),undefined,mutate.toString());
    assert.deepEqual(state.writes,[]);
  }
  const {state,client} = fixture();
  await assert.rejects(client.merge({...task,taskId:37}),/маршрут/);
  state.open.push(state.pr);
  await assert.rejects(client.ensurePR({...task,number:null}),/однозначно/);
  assert.deepEqual(state.writes,[]);
});

test('Только успех настоящего CI для этой версии разрешает следующий этап',async () => {
  for (const mutate of [
    s=>{s.run.event='workflow_dispatch';},s=>{s.run.head_sha=other;},s=>{s.run.repository.id++;},
    s=>{s.run.path='other.yml';},s=>{s.run.conclusion='failure';},s=>{s.run.status='unexpected';},
    s=>{s.verify.head_sha=other;},s=>{s.verify.run_id++;},s=>{s.verify.run_attempt++;},
    s=>{s.verify.steps[0].conclusion='skipped';},s=>{s.verify.conclusion='cancelled';},
    s=>{s.jobs=[s.publish];},s=>{s.runs.push({...s.run,id:101,conclusion:'failure'});},
  ]) {
    const {state,client} = fixture();
    mutate(state);
    await assert.rejects(client.merge(task),/CI|GitHub Actions|задания/,mutate.toString());
    assert.deepEqual(state.writes,[]);
  }
  for (const mutate of [
    s=>{s.publish.conclusion='skipped';},s=>{s.publish.steps=[];},s=>{s.jobs=[s.verify];},
    s=>{s.heads.set('develop',other);},s=>{s.runs.push({...s.run,id:101});},
  ]) {
    const {state,client,push} = fixture();
    push();
    mutate(state);
    await assert.rejects(client.published('develop',merged));
  }
});

test('Отзыв и истечение подтверждения прерывают ожидание и отменяют отправку merge',async () => {
  const {state:s,client} = fixture();
  s.run.pull_requests = [{number:40}];
  s.onWait = () => { s.before = () => { throw new Error('Истёк срок'); }; };
  await assert.rejects(client.ready(task),/Истёк срок/);
  assert.deepEqual(s.waiting,[15_000]);
  s.run.pull_requests = [{number:39}];
  s.before = () => { if (s.events.at(-2)?.startsWith('GET /branches/')) throw new Error('Отзыв'); };
  await assert.rejects(client.merge(task),/Отзыв/);
  assert.deepEqual(s.writes,[]);
});

test('После успешного CI ждём подтверждения GitHub и повторно сверяем PR',async () => {
  const {state:s,client} = fixture();
  s.pr.mergeable_state = 'unstable';
  s.onWait = () => { s.pr.mergeable_state = 'clean'; };
  assert.equal((await client.ready(task)).tree,tree);
  assert.deepEqual(s.waiting,[5_000]);
  s.pr.mergeable_state = 'unstable';
  s.onWait = () => { s.pr.head.sha = other; };
  await assert.rejects(client.merge(task),/версия PR/);
  assert.deepEqual(s.writes,[]);
});

test('После неоднозначной записи, чужого слияния или смены дерева merge не повторяется',async () => {
  for (const mutate of [
    s=>{s.pr.merged_by.login='other';},s=>{s.commits[merged].parents[0].sha=other;},
    s=>{s.commits[merged].commit.tree.sha=other;},s=>{s.heads.set('develop',other);},
    ()=>{throw new Error('secret-response');},
  ]) {
    const {state:s,client} = fixture();
    s.afterMerge = () => mutate(s);
    await assert.rejects(client.merge(task),error=>!error.message.includes('secret-response'));
    assert.equal(s.writes.length,1);
    await assert.rejects(client.merge(task));
    assert.equal(s.writes.length,1);
  }
});
