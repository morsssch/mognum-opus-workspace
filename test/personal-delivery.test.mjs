import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { openStore } from '../lib/core.mjs';
import { githubApi } from '../lib/github.mjs';
import { personalReleases } from '../lib/personal-release.mjs';
import { createWorkspace } from '../lib/workspace.mjs';
import { executePlan, inspectSite, makeSender } from '../ops/personal-release.mjs';

const repo = {id:1464627655,full_name:'MOGNUM-OPUS/mognum-opus-fishing'};
const leader = {id:'artur',github:'archberg',role:'lead',scope:'human'};
const actor = {login:leader.github};
const sha = n => n.toString(16).padStart(40,'0');
const main = sha(1), develop = sha(2);
const branches = ['artur/cabin','artur/saves'];
const paths = new Map([[sha(3),'src/ui/cabin.ts'],[sha(4),'src/server/saves.ts']]);
const verifyJob = 'Typecheck, Lint, Architecture, Tests & Build';

// Only the network boundaries are replaced. Both the desktop client and
// Workspace read the same in-memory repository, including GitHub merge parents.
function repository() {
  const refs = new Map([['main',main],['develop',develop],[branches[0],sha(3)],[branches[1],sha(4)]]);
  const commits = new Map(), pulls = new Map(), runs = new Map();
  const state = {refs,pulls,merges:[],published:[],sites:[]};
  function commit(id,tree,parents,message) {
    commits.set(id,{sha:id,commit:{tree:{sha:tree},message},parents:parents.map(sha=>({sha}))});
  }
  commit(main,sha(5),[],'Предыдущий релиз');
  commit(develop,sha(5),[],'Предыдущий dev');
  commit(sha(3),sha(6),[develop],'Настроить рубку');
  commit(sha(4),sha(7),[develop],'Сохранить настройки');
  const ref = name => ({repo,ref:name,sha:refs.get(name)});
  function run(event,name,number) {
    const id = runs.size+1;
    runs.set(id,{
      id,event,run_attempt:1,path:'.github/workflows/ci.yml',head_sha:refs.get(name),head_branch:name,
      repository:repo,head_repository:repo,pull_requests:number?[{number}]:[],
      status:'completed',conclusion:'success',
    });
  }
  async function request(path,method='GET',body) {
    const {pathname,searchParams} = new URL(path,'https://fixture.invalid');
    const parts = pathname.split('/');
    const pr = pulls.get(Number(parts[2]));
    if (method==='POST' && path==='/git/refs') {
      const name = body.ref.slice('refs/heads/'.length);
      assert.match(name,/^artur\/T-00[12]-release-/);
      assert.equal(refs.has(name),false);
      refs.set(name,body.sha);
      return {ref:body.ref,object:{type:'commit',sha:body.sha}};
    }
    if (method==='POST' && path==='/pulls') {
      const number = pulls.size+1;
      const base = ref(body.base), head = ref(body.head);
      const tree = base.ref==='main' ? commits.get(head.sha).commit.tree.sha : sha(100+number);
      const preview = sha(200+number);
      commit(preview,tree,[base.sha,head.sha],body.title);
      pulls.set(number,{
        number,base,head,user:actor,body:body.body,state:'open',merged:false,draft:false,
        mergeable:true,mergeable_state:'clean',merge_commit_sha:preview,changed_files:1,
      });
      run('pull_request',head.ref,number);
      return {number};
    }
    if (method==='PUT' && parts[1]==='pulls' && parts[3]==='merge') {
      assert.deepEqual(body,{sha:pr.head.sha,merge_method:'merge'});
      assert.equal(refs.get(pr.base.ref),pr.base.sha);
      assert.equal(refs.get(pr.head.ref),pr.head.sha);
      const merged = sha(300+pr.number);
      commits.set(merged,{...commits.get(pr.merge_commit_sha),sha:merged});
      refs.set(pr.base.ref,merged);
      Object.assign(pr,{state:'closed',merged:true,merged_by:actor,merged_at:new Date().toISOString(),merge_commit_sha:merged});
      state.merges.push(pr.number);
      run('push',pr.base.ref);
      return {merged:true,sha:merged};
    }
    assert.equal(method,'GET');
    if (parts[1]==='branches') {
      const name=decodeURIComponent(parts[2]);
      return {name,commit:commits.get(refs.get(name))};
    }
    if (parts[1]==='commits') return commits.get(parts[2]);
    if (parts[1]==='compare') {
      const [base,head]=parts[2].split('...');
      return {ahead_by:1,behind_by:Number(base!==develop),merge_base_commit:{sha:develop},files:[{filename:paths.get(head)}]};
    }
    if (pathname==='/pulls') return [];
    if (pr && parts[3]==='reviews') return [];
    if (pr && parts[3]==='files') return [{filename:paths.get(pr.head.sha),changes:1}];
    if (pr && pathname==='/pulls/'+pr.number) return structuredClone(pr);
    if (pathname==='/actions/workflows/ci.yml/runs') {
      const list=[...runs.values()].filter(r=>r.head_sha===searchParams.get('head_sha') && r.event===searchParams.get('event'));
      return {total_count:list.length,workflow_runs:list};
    }
    if (parts[1]==='actions' && parts[4]==='jobs') {
      const r=runs.get(Number(parts[3]));
      const job=(name,step,conclusion='success')=>({
        name,run_id:r.id,run_attempt:1,head_sha:r.head_sha,status:'completed',conclusion,steps:[{name:step,conclusion}],
      });
      const publication=r.event==='push';
      const outcome=publication ? (state.failPublish===r.head_sha?'failure':'success') : 'skipped';
      if (outcome==='success') state.published.push(r.head_sha);
      return {total_count:2,jobs:[
        job(verifyJob,'Run profile smoke test'),
        job('publish','Publish accepted develop or promote verified dev to main',outcome),
      ]};
    }
    assert.fail('Неожиданный запрос '+path);
  }
  return {state,request};
}

async function prepare(t) {
  t.mock.method(console,'log',()=>{});
  const {state,request}=repository();
  const store=openStore(':memory:');
  t.after(()=>store.db.close());
  const workspace=createWorkspace(store,{repo:repo.full_name,repoId:String(repo.id),base:'develop'});
  store.run('INSERT INTO members(id,name,role,github,password) VALUES(?,?,?,?,?)','artur','Артур','lead','archberg','');
  const github=githubApi({repo:repo.full_name,base:'develop',required:[],token:'fixture',request:async url=>{
    const prefix='https://api.github.com/repos/'+repo.full_name;
    assert.ok(url.startsWith(prefix+'/'));
    return Response.json(await request(url.slice(prefix.length)));
  }});
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const id=randomBytes(32).toString('hex');
  const service=personalReleases({
    store,workspace,github,publicKey:publicKey.export({format:'der',type:'spki'}).toString('base64'),
    sync:{refresh:async number=>workspace.applySnapshot(await github.snapshot(number))},
  });
  const signals=[];
  const signal=makeSender(privateKey,id,async (url,options)=>{
    assert.equal(url,'https://platform.mognum.pro/api/personal-release/runner');
    assert.equal(options.redirect,'error');
    assert.equal(options.method,'POST');
    const message=JSON.parse(options.body), {payload}=message;
    assert.equal(payload.seq,signals.length+1);
    signals.push(payload);
    if (payload.action===state.corrupt) return new Response('<html>Ошибка шлюза</html>');
    try {return Response.json(await service.runner(message));}
    catch(error) {return Response.json({error:error.message},{status:error.status??500});}
  });
  async function page(url,options) {
    assert.equal(options.redirect,'error');
    const {origin,pathname}=new URL(url);
    assert.ok(['https://dev.mognum.pro','https://mognum.pro'].includes(origin));
    if (pathname==='/api/v1/session') {
      state.sites.push(origin);
      return Response.json({owner:null,chosen:false,mini:true},{status:state.failGuest?503:200});
    }
    const entry=state.stale && origin==='https://mognum.pro' ? '/assets/old.js' : '/assets/game.js';
    if (pathname==='/') return new Response(
      '<meta name="cryo-game" content="'+origin+'"><script type="module" src=".'+entry+'"></script>',
      {headers:{'content-type':'text/html'}},
    );
    assert.equal(pathname,entry);
    return new Response('/* fixture */',{headers:{'content-type':'application/javascript'}});
  }
  await signal('hello');
  const {fingerprint}=await service.human(leader,'preview',{id,branches});
  await service.human(leader,'approve',{id,fingerprint,confirmed:true,note:'Проверил рубку и сохранения.'});
  const {plan}=await signal('poll');
  const execute=()=>executePlan({
    plan,id,signal,request,inspect:name=>inspectSite(name,page),
    wait:async()=>assert.fail('CI в фикстуре должен сразу вернуть результат'),
  });
  return {state,workspace,signals,signal,execute,id,status:async()=> (await service.human(leader,'status')).run};
}

test('Один подписанный выпуск проходит через две задачи, обе публикации dev и перенос в main',async t=>{
  const h=await prepare(t);
  await h.execute();
  const {state:s}=h;
  assert.deepEqual(s.merges,[1,2,3]);
  assert.deepEqual([...new Set(s.published)],[sha(301),sha(302),sha(303)]);
  assert.deepEqual(s.sites,['https://dev.mognum.pro','https://mognum.pro']);
  assert.equal(s.pulls.get(2).base.sha,sha(301));
  assert.equal(s.pulls.get(3).head.sha,sha(302));
  assert.equal(s.pulls.get(3).base.ref,'main');
  assert.equal(s.refs.get('main'),sha(303));
  assert.equal(h.signals.filter(p=>p.action==='poll').length,1);
  for (const n of [1,2]) {
    const task=h.workspace.task(n);
    assert.equal(task.status,'done');
    assert.equal(task.completed.approval.run,h.id);
    assert.equal(task.completed.approval.route,n===1?'routine':'technical');
    assert.equal(task.completed.approval.base,n===1?develop:sha(301));
    assert.equal(task.completed.merge,sha(300+n));
  }
  assert.equal((await h.status()).state,'done');
  assert.deepEqual(h.signals.at(-1).data,{
    number:3,sha:sha(303),develop:sha(302),tree:sha(102),runUrl:'https://github.com/'+repo.full_name+'/actions/runs/6',
  });
});

test('Ошибка publish первой задачи сохраняет её слияние и останавливает очередь до второго PR',async t=>{
  const h=await prepare(t);
  h.state.failPublish=sha(301);
  await assert.rejects(h.execute(),/publish/);
  await h.signal('fail',{message:'Сбой публикации dev'});
  assert.equal((await h.status()).state,'failed');
  assert.equal(h.workspace.task(1).status,'done');
  assert.equal(h.workspace.task(2).status,'active');
  assert.deepEqual(h.state.merges,[1]);
  assert.equal(h.state.pulls.size,1);
  assert.equal(h.state.refs.get('main'),main);
});

test('Смена второй ветки после подтверждения останавливает весь план до первой записи',async t=>{
  const h=await prepare(t);
  h.state.refs.set(branches[1],sha(3));
  await assert.rejects(h.execute(),/ветки/);
  assert.equal(h.state.refs.size,4);
  assert.equal(h.state.pulls.size,0);
  assert.equal(h.state.refs.get('develop'),develop);
  assert.equal(h.state.refs.get('main'),main);
});

test('Повреждённый ответ Workspace с HTTP 200 на запрос разрешения блокирует слияние',async t=>{
  const h=await prepare(t);
  h.state.corrupt='authorize';
  await assert.rejects(h.execute(),/Workspace не подтвердил шаг/);
  assert.equal(h.state.pulls.size,1);
  assert.deepEqual(h.state.merges,[]);
  assert.equal(h.state.refs.get('develop'),develop);
  assert.equal(h.state.refs.get('main'),main);
});

test('При недоступной гостевой сессии dev релизный PR не открывается',async t=>{
  const h=await prepare(t);
  h.state.failGuest=true;
  await assert.rejects(h.execute(),/dev\.mognum\.pro/);
  assert.deepEqual(h.state.merges,[1,2]);
  assert.equal(h.state.pulls.size,2);
  assert.equal(h.state.refs.get('main'),main);
  assert.ok(!h.signals.some(p=>p.action==='complete'));
});

test('Старый клиент на mognum.pro останавливает подтверждение после слияния в main',async t=>{
  const h=await prepare(t);
  h.state.stale=true;
  await assert.rejects(h.execute(),/отличается от dev/);
  assert.deepEqual(h.state.merges,[1,2,3]);
  assert.equal(h.state.refs.get('main'),sha(303));
  assert.ok(!h.signals.some(p=>p.action==='complete'));
});
