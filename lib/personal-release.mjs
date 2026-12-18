import { createPublicKey, verify } from 'node:crypto';
import { fail, hash, need, now, sha, str } from './core.mjs';
import { previewRelease } from './release-preview.mjs';
import { taskNumber } from './workspace.mjs';

// Public verification key only. Neither GitHub credentials nor a private key belong on the server.
const pcKey = 'MCowBQYDK2VwAyEAMyTynMGUKImn97GHwg5omfn7LrxvyOYdKPNwqvPVzFI=';
const repo = 'MOGNUM-OPUS/mognum-opus-fishing';
const isLeader = m => m?.id === 'artur' && m.github === 'archberg' && m.role === 'lead';
const minute = 60_000;
const future = delay => new Date(Date.now()+delay).toISOString();
const filesHash = files => hash(JSON.stringify([...files].sort()));
const idOK = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);

export function personalReleases({ store, workspace, github, sync, publicKey = pcKey, preview = previewRelease }) {
  const { get, run, tx } = store;
  const { settings, putSetting } = workspace;
  const enabled = workspace.repo === repo && workspace.repoId === '1464627655' &&
    workspace.base === 'develop' && typeof github?.read === 'function' && !!publicKey;
  const allowed = actor => enabled && actor?.scope === 'human' && isLeader(actor);
  const checkLeader = () => {
    if (!enabled || !isLeader(get("SELECT id,github,role FROM members WHERE id='artur' AND active=1"))) {
      fail(403,'Выпуск доступен только руководителю Артуру с аккаунтом archberg.');
    }
  };
  const requireUser = actor => {
    if (!allowed(actor)) fail(403,'Личный выпуск недоступен.');
    checkLeader();
  };
  const load = id => id && settings('personalRun.' + id);
  const save = item => putSetting('personalRun.' + item.id, item);
  const latest = () => load(settings('personalRunLatest'));
  const pairings = new Map();
  function update(item, message, url, state = 'running') {
    item.state = state;
    item.updatedAt = now();
    item.message = message;
    item.progress.push({at:item.updatedAt,text:message,...(url && {url})});
    save(item);
    if (state !== 'running') {
      pairings.delete(item.id);
      if (state !== 'done') {
        for (const step of item.items) {
          const task = workspace.read('task',step.taskId);
          if (!task.completed && task.approval?.run === item.id) {
            delete task.approval;
            change(task,'Решение по выпуску отозвано. ' + message);
          }
        }
      }
    }
  }
  function change(task, text) {
    task.history.push({at:now(),by:'artur',text});
    task.rev++;
    run('UPDATE tasks SET data=? WHERE id=?', JSON.stringify(task),task.id);
  }
  function expire() {
    const item = latest();
    if (item?.state !== 'running') return;
    if (Date.parse(item.expiresAt) <= Date.now() || Date.now()-Date.parse(item.heartbeat) > 3*minute) {
      tx(()=>update(item,'Истекло время выпуска или прервалась связь с ПК. Проверьте уже выполненные слияния.',null,'failed'));
    }
  }
  function status() {
    expire();
    const item = latest();
    const pairing = [...pairings.values()].filter(p=>p.until>Date.now() && p.last>Date.now()-minute && !load(p.id)).at(-1);
    const pairingId = pairing?.id ?? null;
    if (!item) return {run:null,pairingId};
    const {id,state,message,updatedAt,expiresAt,progress} = item;
    return {run:{id,state,message,updatedAt,expiresAt,progress},pairingId};
  }
  const taskIdentity = t => hash(JSON.stringify([t.attempt,t.branch,t.assignee,t.title,t.criteria,t.summary,t.risk,t.reviewer]));
  const guardTask = (step, t) => {
    if (!t || t.assignee !== 'artur' || t.archivedAt || t.completed || t.changes || t.syncError ||
        t.branch !== step.target || taskIdentity(t) !== step.identity || (t.pr && (t.pr.head !== step.head ||
        t.pr.state !== 'open' || t.pr.draft || t.pr.merged || (step.pr && step.pr !== t.pr.number)))) {
      fail(409,'Карточка, версия PR или условия ревью изменились. Проверьте ' + taskNumber(step.taskId) + '.');
    }
  };
  function bindStep(actor, step, id, note) {
    let t;
    if (step.taskId) {
      t = workspace.task(step.taskId);
      if (t.branch !== step.branch || t.attempt !== step.attempt || step.pr !== (t.pr?.number ?? null)) {
        fail(409,'Ветка или PR изменились.');
      }
    } else {
      if (workspace.tasks().some(t => t.releaseSource?.head === step.head || t.releaseSource?.branch === step.branch)) {
        fail(409,'Для этой ветки уже создана карточка. Используйте её для повтора.');
      }
      t = workspace.newTask(actor,{
        title:step.title,summary:'Выпуск из ' + step.branch + ' · ' + step.head,
        assignee:'artur', risk:step.technical?'technical':'routine', slug:'release-' + step.head.slice(0,10),
        criteria:'Сверить состав коммита с подтверждённым списком, пройти CI, проверку dev и выпуск на mognum.pro.'
      });
      const raw = workspace.read('task',t.id);
      raw.releaseSource = {branch:step.branch,head:step.head};
      run('UPDATE tasks SET data=? WHERE id=?',JSON.stringify(raw),t.id);
    }
    const result = {...step,taskId:t.id,attempt:t.attempt,target:t.branch,createBranch:!step.taskId,identity:taskIdentity(t)};
    guardTask(result,t);
    change(workspace.read('task',t.id),'Подтвердил выпуск через dev на mognum.pro · ' + id.slice(0,10) + ' · ' + step.head + '. ' + note);
    return result;
  }
  function available(p) {
    if (!p || pairings.get(p.id)!==p || p.until<=Date.now() || p.last<Date.now()-minute || load(p.id)) fail(409,'Заново откройте «Выпуск Mognum» на ПК.');
    if (latest()?.state === 'running') fail(409,'Выпуск уже выполняется.');
  }
  async function human(actor, action, input={}) {
    requireUser(actor);
    expire();
    if (action === 'status') return status();
    const id = input.id;
    need(id,idOK(id),'Нужно подключить помощник на ПК.');
    if (action === 'cancel') {
      const current = load(id);
      if (current?.state !== 'running') fail(409,'Выпуск уже остановлен.');
      tx(()=>update(current,'Артур остановил выпуск. Уже отправленные операции могут завершиться.',null,'cancelled'));
      return status();
    }
    const p = pairings.get(id);
    available(p);
    if (action !== 'preview' && action !== 'approve') fail(404,'Действие не найдено.');
    const saved = p.preview;
    if (action === 'approve') {
      if (!saved || saved.fingerprint!==input.fingerprint || Date.parse(saved.expiresAt)<=Date.now()) {
        fail(409,'Состав устарел. Проверьте его ещё раз.');
      }
      need(input.confirmed,input.confirmed === true,'Подтвердите выпуск.');
      str(input.note,'Причина решения',1000);
    }
    const branches = action === 'preview' ? input.branches : saved.items.map(x=>x.branch);
    const plan = await preview({read:github.read,workspace,branches,repoId:workspace.repoId});
    requireUser(actor);
    available(p);
    const identities = plan.items.map(step=>step.taskId ? taskIdentity(workspace.task(step.taskId)) : null);
    const fingerprint = hash(JSON.stringify([id,plan,identities]));
    if (action==='preview') {
      p.preview = {...plan,id,fingerprint,expiresAt:future(10*minute)};
      return p.preview;
    }
    if (p.preview!==saved || fingerprint!==saved.fingerprint || Date.parse(saved.expiresAt)<=Date.now()) {
      fail(409,'Изменения или ветки обновились. Проверьте состав ещё раз.');
    }
    const note = str(input.note,'Причина решения',1000);
    tx(()=>{
      const stamp = now();
      const items = plan.items.map(step=>bindStep(actor,step,id,note));
      const item = {...plan,items,id,note,fingerprint,actor:actor.id,github:actor.github,approvedAt:stamp,
        expiresAt:future(180*minute),heartbeat:stamp,progress:[],index:0,current:plan.develop};
      putSetting('personalRunLatest', id);
      update(item,'Артур подтвердил выпуск через dev на mognum.pro. ' + note);
    });
    p.preview = null;
    return status();
  }

  function current(id) {
    checkLeader();
    expire();
    const item = load(id);
    if (!item || item.state !== 'running' || settings('personalRunLatest') !== id) fail(409,'Выпуск остановлен.');
    return item;
  }
  function ticket(item) {
    return {id:item.id, develop:item.develop,main:item.main,releasePr:item.releasePr,expiresAt:item.expiresAt,
      items:item.items.map(({branch,head,target,createBranch,pr,taskId,title}) =>
        ({branch,head,target,createBranch,pr,taskId,title}))};
  }
  function guardPending(item, allowMerged=false) {
    for (const [index,step] of item.items.entries()) {
      if (index<item.index) continue;
      const task = workspace.task(step.taskId);
      if (allowMerged && index===item.index && step.authorized && task.completed?.approval?.run===item.id) continue;
      guardTask(step,task);
      if (step.authorized && task.approval?.run !== item.id) fail(409,'Решение по задаче изменилось.');
    }
  }
  async function authorize(id,data) {
    const item=current(id);
    const step = item.items[item.index];
    if (!step || data.taskId !== step.taskId || step.authorized || !Number.isSafeInteger(data.number) ||
        data.number<=0 || (step.pr && data.number!==step.pr) || data.base!==item.current || !sha(data.tree)) fail(409,'Изменилась очередь выпуска.');
    const fresh = await sync.refresh(data.number);
    if (fresh?.problem) fail(409,fresh.problem);
    const next = current(id);
    guardPending(next);
    const record = next.items[next.index];
    const t = workspace.task(step.taskId);
    const p=t.pr;
    if (!record || record.taskId!==step.taskId || record.authorized || !t.reviewRef || !p ||
        p.number!==data.number || p.baseHead!==next.current || p.author!=='archberg' ||
        p.head!==step.head || p.mergeable!==true || !p.filesComplete || !p.files?.length ||
        (!next.index && p.behind!==0) || !Number.isInteger(p.behind) || p.behind<0 ||
        !['passed','disabled'].includes(p.checks) || t.route!== (step.technical?'technical':'routine') ||
        filesHash(p.files)!==filesHash(step.files)) fail(409,'PR не совпадает с подтверждённым составом.');
    const proof = {source:'release',run:id,by:next.actor,github:next.github,route:t.route,branch:t.branch,
      attempt:t.attempt,note:next.note,at:next.approvedAt,head:p.head,base:p.baseHead,pr:p.number,
      filesHash:filesHash(p.files),fingerprint:next.fingerprint,tree:data.tree,ciRun:data.runUrl};
    tx(()=>{
      const task = workspace.read('task',t.id);
      task.approval=proof;
      change(task,'Применил подтверждение выпуска к PR #'+p.number+' · '+p.head+' · база '+p.baseHead+'. '+next.note);
      record.authorized=true;
      record.pr=p.number;
      update(next,'CI прошёл. Подтверждена '+t.number+' для слияния в develop.',data.runUrl);
    });
  }
  async function merged(id,data) {
    const item = current(id), step=item.items[item.index];
    if (!step?.authorized || step.pr !== data.number || !sha(data.sha)) fail(409,'Нет решения по этому PR.');
    await sync.refresh(step.pr);
    const next = current(id);
    const t = workspace.task(step.taskId);
    if (next.index!==item.index || t.completed?.merge!==data.sha || t.completed?.approval?.run!==id ||
        t.completed.by!=='artur' || t.completed.approval.tree!==data.tree) fail(409,'Workspace не подтвердил слияние. Проверьте карточку.');
    next.index++;
    next.current=data.sha;
    update(next,t.number+' вошла в develop · '+data.sha.slice(0,10),prUrl(step.pr));
  }
  const prUrl = n=>'https://github.com/'+repo+'/pull/'+n;
  const validUrl = url=> typeof url==='string' && /^https:\/\/github\.com\/MOGNUM-OPUS\/mognum-opus-fishing\/(?:pull|actions\/runs)\/[1-9]\d*$/.test(url);
  async function runner({payload,signature}={}) {
    if (!enabled || typeof signature!=='string' || !payload || !idOK(payload.id) || !Number.isSafeInteger(payload.stamp) ||
        Math.abs(Date.now()-payload.stamp)>90_000 || !Number.isSafeInteger(payload.seq) ||
        !verify(null,Buffer.from(JSON.stringify(payload)),createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'}),Buffer.from(signature,'base64'))) {
      fail(403,'Подпись помощника не подтверждена.');
    }
    const {id,seq,action,data={}} = payload;
    checkLeader();
    expire();
    const ts=Date.now();
    for (const [k,p] of pairings) if (p.until<ts && load(k)?.state!=='running') pairings.delete(k);
    if (action==='hello') {
      if (load(id) || pairings.has(id) || seq!==1) fail(409,'Нужен новый запуск помощника.');
      pairings.set(id,{id,until:ts+20*minute,seq,last:ts});
      return {ok:true};
    }
    const p = pairings.get(id);
    if (!p || seq<=p.seq) fail(409,'Сеанс завершён. Откройте помощник заново.');
    p.seq=seq; p.last=ts;
    if (action==='close' && !load(id)) {pairings.delete(id);return {ok:true};}
    if (action==='poll' && !load(id)) return {waiting:true};
    const item=current(id);
    item.heartbeat=now();
    if (action==='fail') {
      tx(()=>update(item,str(data.message,'Причина остановки',600),null,'failed'));
      return {ok:true};
    }
    guardPending(item,true);
    if (action==='poll') {
      if (item.claimed) fail(409,'Это подтверждение уже использовано.');
      item.claimed=true;
      save(item);
      return {plan:ticket(item)};
    }
    if (!item.claimed) fail(409,'Нет активного запуска.');
    if (data.runUrl && !validUrl(data.runUrl)) fail(400,'Недопустимая ссылка на GitHub.');
    save(item);
    if (action==='progress') update(item,str(data.message,'Шаг',400),data.runUrl);
    else if (action==='authorize') {
      if (!validUrl(data.runUrl) || !data.runUrl.includes('/actions/runs/')) fail(409,'Не указан запуск CI.');
      await authorize(id,data);
    } else if (action==='merged') await merged(id,data);
    else if (action==='complete') {
      if (item.index!==item.items.length || !sha(data.sha) || data.develop!==item.current ||
          !Number.isSafeInteger(data.number) || data.number<=0 || !validUrl(data.runUrl)) fail(409,'Неверный результат выпуска.');
      const [pr,dev,live]=await Promise.all([github.read('/pulls/'+data.number),github.read('/branches/develop'),github.read('/branches/main')]);
      const next = current(id);
      if (pr.number!==data.number || (next.releasePr && data.number!==next.releasePr) || !data.runUrl.includes('/actions/runs/') ||
          String(pr.head?.repo?.id)!==workspace.repoId || String(pr.base?.repo?.id)!==workspace.repoId ||
          !pr.merged || pr.user?.login!=='archberg' || pr.merged_by?.login?.toLowerCase()!=='archberg' || pr.head?.ref!=='develop' || pr.base?.ref!=='main' ||
          pr.head?.sha!==next.current || dev.commit?.sha!==next.current || pr.merge_commit_sha!==data.sha ||
          live.commit?.sha!==data.sha || !sha(data.tree) || live.commit.commit?.tree?.sha!==data.tree ||
          dev.commit.commit?.tree?.sha!==data.tree) fail(409,'Не удалось подтвердить итоговый выпуск в GitHub.');
      next.live={...data};
      update(next,'Опубликовано на mognum.pro · '+data.sha.slice(0,10),data.runUrl,'done');
    } else if (action!=='guard') fail(404,'Шаг не найден.');
    return {ok:true};
  }
  return {allowed,human,runner};
}
