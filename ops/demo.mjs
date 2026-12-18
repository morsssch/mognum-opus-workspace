import { createWorkspace } from '../lib/workspace.mjs';
import { githubApi } from '../lib/github.mjs';
import { fail, openStore } from '../lib/core.mjs';
import { assemble } from '../server.mjs';
import { githubFixture, fixtureRepo, fixtureId, fixtureSecret, required } from './fixture.mjs';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.PORT || 4781);
const origin = `http://127.0.0.1:${port}`;
const path = resolve(process.env.DEMO_DB || '.local/demo-v2.sqlite');
process.umask(0o077);
mkdirSync(dirname(path),{recursive:true});
const seedStore = openStore(path);
const old = createWorkspace(seedStore,{repo:fixtureRepo,repoId:fixtureId,base:'develop'});
const fake = githubFixture(old.settings('fixture'));
seedStore.db.close();
const github = githubApi({repo:fixtureRepo,token:'fixture-only',request:fake.request,base:'develop',required,checksApp:'github-actions'});
function storeReview(actor,t,workspace) {
  return workspace.report({...actor,scope:'agent',label:'Локальный симулятор ревью'},{
    taskId:t.id, head:t.pr.head, base:t.pr.baseHead, requestId:randomUUID(),
    verdict:'pass',body:'Пробный отчёт. В настоящей задаче его присылает агент из отдельного чата MCP.'
  });
}
const fixtureAction = async (actor,input,{workspace,sync}) => {
  const t = workspace.task(input.taskId);
  if (t.archivedAt) fail(409, 'Сначала восстановите задачу из архива.');
  if (t.assignee !== actor.id && actor.role !== 'owner' && actor.role !== 'tech') fail(403,'Действие доступно исполнителю или техответственному.');
  let pr = t.pr ? fake.base.prs[t.pr.number] : null;
  if (input.action === 'pr') {
    if (pr?.state === 'open' || pr?.merged || !t.assignee) fail(409,'Для этой задачи уже есть PR.');
    if (pr?.state === 'closed') fail(409,'Переоткройте PR через GitHub или нажмите «Начать с новым PR».');
    const member = workspace.people().find(p => p.id === t.assignee);
    pr = fake.newPR(t,member.github || null,{ files:[{filename:t.risk === 'technical' ? 'AGENTS.md' : 'game/menu.mjs'}] });
  } else {
    if (!pr || pr.state !== 'open') fail(409,'Сначала откройте пробный PR.');
    switch(input.action) {
      case 'check': pr.check = 'passed'; break;
      case 'commit': fake.commit(pr); break;
      case 'close': pr.state = 'closed'; break;
      case 'merge': fake.merge(pr,actor.github); break;
      case 'review': return storeReview(actor,t,workspace);
      default: fail(400,'Неизвестное действие.');
    }
  }
  workspace.putSetting('fixture',fake.base);
  const event = fake.notification(pr);
  sync.accept(event.headers,event.raw);
  await sync.work();
  return await sync.refresh(pr.number);
};
const labSitesRoot = path+'.labs';
const labMembers = {artur:'artur',mors:'nikita',ivan:'ivan',slava:'slava',andrey:'andrey',dima:'dima'};
for (const lab of Object.values(labMembers)) mkdirSync(resolve(labSitesRoot,lab),{recursive:true});
const app = assemble({origin,host:'127.0.0.1:'+port,port,bind:'127.0.0.1',repo:fixtureRepo,repoId:fixtureId,base:'develop',labSitesRoot,labMembers,
  releaseAt:process.env.GAME_RELEASE_AT,
  github,webhookSecret:fixtureSecret,dbPath:path,ownerPassword:'demo-mors-2026',ownerGitHub:'mors-fixture',demo:true});
const {workspace:w,store,sync} = app;
const owner = {id:'mors',role:'owner',github:'mors-fixture'};
if (!w.settings('demoSeeded')) {
  for (const [id,name,role] of [['andrey','Андрей','member'],['slava','Слава','tech'],['artur','Артур','lead'],['ivan','Иван','member'],['dima','Дима','member']]) {
    if (!w.people().some(p => p.id === id)) w.addMember(owner,{id,name,role,github:id+'-fixture',password:`demo-${id}-2026`});
  }
  if (!w.list('doc').length) {
    for (const [category,title,filename] of [
      ['mechanic','Паспорт игры','game-passport.md'],
      ['architecture','Модули игрового клиента','game-modules.md'],
      ['guide','Как передать задачу на ревью','team-review.md'],
      ['decision','Ветки для экспериментов','decision-history.md']
    ]) {
      const body = readFileSync(new URL('../examples/'+filename,import.meta.url),'utf8').replace(/\r\n/g,'\n');
      const entry = w.propose(owner,'document',{requestId:randomUUID(),category,title,body,baseRev:0,reason:'Данные для локального прогона'});
      w.resolve(owner,entry.id,{action:'accept'});
    }
  }
  if (!w.tasks().length) {
    const task = (title,summary,criteria,tag,extra={}) => store.tx(() => w.newTask(owner,{title,summary,criteria,tag,...extra}));
    const integrated = task('Первый вылет','Игрок может начать вылет из главного меню.','После возврата в меню можно начать вылет снова.','Игровой цикл',{assignee:'andrey',reviewer:'slava'});
    const integratedPR = fake.newPR(integrated,'andrey-fixture',{check:'passed',files:[{filename:'game/sortie.mjs'},{filename:'game/input.mjs'}]});
    await sync.refresh(integratedPR.number);
    const t = w.task(integrated.id);
    const andrey = {id:'andrey',role:'member',github:'andrey-fixture'};
    w.report({...andrey,scope:'agent',label:'Демо разработки'},{taskId:t.id,attempt:t.attempt,requestId:randomUUID(),head:t.pr.head,
      body:'Из меню можно начать вылет и вернуться обратно.',decisions:'При возврате к меню вылет сбрасывает своё состояние.',checks:'Сценарий первого и повторного вылета.'});
    fake.merge(integratedPR,'slava-fixture');
    await sync.refresh(integratedPR.number);
    fake.publish('v0.1.0');
    await sync.release('v0.1.0');
    const underReview = task('Подсказка захвата','Показать игроку, когда цель в пределах захвата.','Подсказка скрывается за пределами захвата.','Интерфейс',{assignee:'slava',reviewer:'mors',risk:'technical'});
    const reviewPR = fake.newPR(underReview,'slava-fixture',{check:'passed',files:[{filename:'game/capture-hint.mjs'}]});
    await sync.refresh(reviewPR.number);
    task('Звук натяжения щупальца','Звук помогает заметить, когда цель сопротивляется.','Звук прекращается после освобождения цели.','Звук',{assignee:'andrey'});
    task('Анимация главного меню','Добавить плавное появление кнопок при первом открытии.','Управление доступно сразу. При отключённой анимации экран появляется сразу.','Интерфейс',{priority:'high'});
    task('Уточнить правила захвата','Описать дистанцию, захват и промах в паспорте механики.','Есть примеры удачного захвата и промаха.','Механики',{documentIds:[w.list('doc').find(doc=>doc.category==='mechanic').id]});
    task('Проверить управление с клавиатуры','Проверить выход из паузы и повторный вход в игру.','Из меню паузы можно выйти без мыши.','Управление');
  }
  w.putSetting('fixture',fake.base);
  w.putSetting('demoSeeded',true);
}
await sync.reconcile();
// Browser tests drive this fixture via the child-process channel, outside the application API.
if (process.send) process.on('message', async ({ requestId, userId, ...input }) => {
  try {
    const actor = w.people().find(person => person.id === userId);
    if (!actor) throw new Error('Unknown fixture member.');
    await fixtureAction(actor,input,app);
    process.send?.({ requestId });
  } catch (error) {
    process.send?.({ requestId, error:error.message });
  }
});
app.server.listen(port,'127.0.0.1',() => console.log(`MOGNUM OPUS · ${origin} · локальная демонстрация`));
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => {
  if (process.connected) process.disconnect();
  app.close().catch(error => { console.error(error); process.exitCode = 1; });
});
