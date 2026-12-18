import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.MOGNUM_PLAYWRIGHT || 'playwright');
async function waitReady(child,port) {
  await new Promise((resolve,reject) => {
    const timer=setTimeout(()=>reject(new Error('Demo did not start')),12000);
    child.once('exit',code=>{clearTimeout(timer);reject(new Error('Demo exited with '+code));});
    child.stdout.on('data',chunk=>{
      if (chunk.includes('127.0.0.1:'+port)) {clearTimeout(timer);resolve();}
    });
    child.stderr.on('data',chunk=>process.stderr.write(chunk));
  });
}
function button(page,name) { return page.getByRole('button',{name,exact:true}); }
async function heading(page,name) { await page.getByRole('heading',{name,exact:true}).waitFor(); }
async function fill(page,name,value) {
  const field = name === 'Пароль' ? page.getByLabel(name,{exact:true}) : page.getByRole('textbox',{name,exact:true});
  const input = name === 'Найти задачу' ? page.getByRole('searchbox',{name,exact:true}) : field;
  await input.fill(value);
}
async function login(page,origin,id='andrey') {
  await page.goto(origin);
  await fill(page,'Логин',id);
  await fill(page,'Пароль','demo-'+id+'-2026');
  await button(page,'Войти в пространство').click();
  await heading(page,'Главная');
}
async function audit(page,label) {
  if (!process.env.MOGNUM_AXE) return;
  const findings=await page.evaluate(async () => {
    const transitions=document.getAnimations().filter(animation=>Number.isFinite(animation.effect?.getComputedTiming().endTime));
    await Promise.allSettled(transitions.map(animation=>animation.finished));
    const result=await window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
    return result.violations.map(item=>({id:item.id,nodes:item.nodes.map(node=>node.target)}));
  });
  assert.deepEqual(findings,[],label);
}
async function nav(page,name) {
  const navigation=page.getByRole('navigation',{name:'Разделы'});
  const toggle=button(page,'Разделы');
  await navigation.or(toggle).first().waitFor();
  if (!await navigation.isVisible()) await toggle.click();
  await navigation.getByRole('link',{name,exact:!['Входящие','Ревью'].includes(name)}).click();
}
async function choose(page,name,label) {
  const control=page.getByRole('combobox',{name,exact:true});
  await control.click();
  const list=page.getByRole('listbox',{name,exact:true});
  await list.getByRole('option',{name:label,exact:typeof label==='string'}).click();
  assert.equal(await control.getAttribute('aria-expanded'),'false');
}

async function capture(page,path) {
  await page.evaluate(()=>{
    document.querySelector('#status').style.visibility='hidden';
    window.scrollTo(0,0);
  });
  try {
    await page.screenshot({path,fullPage:true,animations:'disabled'});
  } finally {
    await page.evaluate(()=>{document.querySelector('#status').style.removeProperty('visibility');});
  }
}

async function fixtureAction(child, page, action, userId = 'andrey') {
  const taskId = Number(new URL(page.url()).hash.match(/#task\/(\d+)/)?.[1]);
  assert.ok(taskId);
  const requestId = randomUUID();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.off('message', reply); reject(new Error('GitHub fixture timed out')); }, 5000);
    function reply(message) {
      if (message.requestId !== requestId) return;
      clearTimeout(timer);
      child.off('message', reply);
      if (message.error) reject(new Error(message.error));
      else resolve();
    }
    child.on('message', reply);
    child.send({ requestId, taskId, userId, action });
  });
  await page.reload();
}

async function verifyDashboardStates(page) {
  const statePath = '**/api/state';
  let variant='empty';
  const override=async route=>{
    const response=await route.fetch();
    if (!response.ok()) return route.fulfill({response});
    const state=await response.json();
    if (variant==='empty') {
      state.tasks=[];
      state.docs=[];
      state.latestRelease=null;
      state.sync={configured:false,last:null,deliveries:[]};
    } else if (variant==='docs-only') {
      state.tasks=[];
      state.docs=state.docs.slice(0,1);
      state.latestRelease=null;
    } else if (variant==='partial') {
      state.tasks=state.tasks.filter(task=>!task.completed && !!task.assignee).map(task=>({...task,assignee:'slava'}));
      state.docs=state.docs.slice(0,1);
      state.latestRelease=null;
    } else if (variant==='busy') {
      state.releaseAt=new Date(Date.now()+86_400_000).toISOString();
      state.latestRelease=null;
      const source=state.tasks.find(task=>task.status==='active');
      const own=Array.from({length:2},(_,i)=>({
        ...source,id:100+i,number:'T-'+(100+i),assignee:state.user.id,
        title:i?'Активная задача':'Изменения просят исправить',
        status:i?'active':'changes',tag:'Меню',due:'2026-12-12',
      }));
      const reviews=Array.from({length:4},(_,i)=>({
        ...source,id:200+i,number:'T-'+(200+i),title:'Ревью '+(i+1),status:'review',
        assignee:'slava',reviewer:state.user.id,route:'routine',
      }));
      const completed=state.tasks.find(task=>task.completed)?.completed;
      state.tasks=state.tasks.filter(task=>!task.completed);
      state.tasks.push(...own,...reviews,{
        ...source,id:300,number:'T-300',title:'Интеграция для следующей версии',status:'done',
        completed:{...completed,release:null},
      });
    }
    await route.fulfill({response,json:state});
  };
  await page.route(statePath,override);
  try {
    await page.reload();
    await heading(page,'Задач пока нет');
    for (const name of ['Сборка игры','Свежие документы','Задачи по статусам','Моё ревью','Свободные задачи']) {
      assert.equal(await page.getByRole('region',{name,exact:true}).count(),0);
    }
    assert.equal(await page.getByRole('progressbar').count(),0);
    await button(page,'Новая задача').click();
    await page.getByRole('dialog',{name:'Новая задача'}).waitFor();
    await button(page,'Закрыть').click();
    await audit(page,'Доступность пустой главной');
    const screenshots=process.env.MOGNUM_SCREEN_DIR;
    if (screenshots) await capture(page,join(screenshots,'Главная без данных.png'));

    variant='docs-only';
    await page.reload();
    await page.getByRole('region',{name:'Свежие документы'}).waitFor();
    await page.getByRole('region',{name:'Моя задача'}).getByRole('button',{name:'Новая задача',exact:true}).waitFor();

    variant='partial';
    await page.reload();
    await page.getByRole('region',{name:'Свежие документы'}).waitFor();
    assert.equal(await page.getByRole('region',{name:'Моя задача'}).count(),0);
    assert.equal(await page.getByRole('region',{name:'Сборка игры'}).count(),0);
    assert.equal(await page.getByRole('region',{name:'Свежие документы'}).locator('.linked-row').count(),1);

    variant='busy';
    await page.reload();
    await heading(page,'Изменения просят исправить');
    const queue=page.getByRole('region',{name:'Моё ревью'});
    assert.equal(await queue.getByRole('link',{name:/^Ревью [1-4]/}).count(),3);
    await queue.getByRole('link',{name:'Очередь ревью (4)',exact:true}).waitFor();
    await page.getByRole('region',{name:'Последнее слияние'}).getByText('develop',{exact:true}).waitFor();
    assert.equal(await page.getByRole('region',{name:'Свежие документы'}).getByRole('link',{name:/Версия 1/}).count(),0);
    await audit(page,'Доступность заполненной главной');
    await page.setViewportSize({width:320,height:740});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const order=await page.locator('.project-dashboard section').evaluateAll(sections=>sections
      .map(section=>({title:section.querySelector('h2').textContent,top:section.getBoundingClientRect().top}))
      .sort((a,b)=>a.top-b.top).map(section=>section.title));
    assert.deepEqual(order,['Моя задача','Моё ревью','Свободные задачи','Лаборатории','Задачи по статусам','Последнее слияние','Свежие документы']);
    const labs = page.getByRole('region',{name:'Лаборатории'});
    assert.match(await labs.getByRole('link',{name:/Ваша лаборатория/}).getAttribute('href'),/^https:\/\/andrey\.mognum\.pro\/$/);
    assert.equal(await labs.getByRole('listitem').count(),6);
    assert.equal(await labs.getByRole('link').count(),8);
    await labs.getByText('Скопировать свою лабораторию на GitHub',{exact:true}).click();
    assert.equal(await labs.getByRole('link',{name:'скачайте утилиту'}).getAttribute('href'),'/guides/copy-lab-to-github.mjs');
    await labs.getByText('Скопировать свою лабораторию на GitHub',{exact:true}).click();
    assert.equal(await labs.getByRole('link',{name:'Предварительная сборка'}).getAttribute('href'),'https://dev.mognum.pro/');
    assert.equal(await labs.getByRole('link',{name:/^Релиз/}).getAttribute('href'),'https://mognum.pro/');
    for (const host of ['artur','nikita','ivan','slava','andrey','dima','dev']) {
      assert.equal(await labs.locator('a[href="https://'+host+'.mognum.pro/"]').count(),1);
    }
    if (screenshots) await capture(page,join(screenshots,'Главная на телефоне.png'));
    await page.setViewportSize({width:1440,height:1010});
    await page.getByRole('link',{name:'Все мои задачи',exact:true}).click();
    await heading(page,'Задачи');
    assert.equal(await button(page,'Мои').getAttribute('aria-pressed'),'true');
    await page.goto(new URL('/',page.url()).href);
  } finally {
    await page.unroute(statePath,override);
  }
  await page.reload();
  await heading(page,'Главная');
}

async function openDemo(t) {
  const folder=await mkdtemp(join(tmpdir(),'mognum-browser-'));
  const reserve = createServer().listen(0,'127.0.0.1');
  await new Promise((resolve,reject)=>reserve.once('listening',resolve).once('error',reject));
  const port=reserve.address().port;
  await new Promise(resolve=>reserve.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const child=spawn(process.execPath,['ops/demo.mjs'],{env:{...process.env,PORT:String(port),DEMO_DB:join(folder,'demo.sqlite')},stdio:['ignore','pipe','pipe','ipc']});
  t.after(async()=>{
    if (child.exitCode === null && child.signalCode === null) await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');});
    await rm(folder,{recursive:true,force:true,maxRetries:3});
  });
  await waitReady(child,port);
  const browser=await chromium.launch({headless:true,...(process.env.MOGNUM_CHROME ? {executablePath:process.env.MOGNUM_CHROME} : {})});
  t.after(()=>browser.close());
  return {folder,origin,child,browser};
}

test('браузер: руководитель лично принимает собственный технический PR',async t=>{
  const {origin,child,browser}=await openDemo(t);
  const page=await browser.newPage({viewport:{width:1440,height:1010}});
  page.setDefaultTimeout(6500);
  if (process.env.MOGNUM_AXE) await page.addInitScript({path:process.env.MOGNUM_AXE});
  await login(page,origin,'artur');
  const title='Проверить обновление инструкции агента';
  const created=await page.request.post(origin+'/api/tasks',{headers:{origin},data:{
    title,criteria:'Изменения AGENTS.md проверены.',risk:'technical',assignee:'artur',
  }});
  assert.equal(created.status(),201);
  const {id,number}=await created.json();
  await page.goto(origin+'/#task/'+id);
  await fixtureAction(child,page,'pr','artur');
  const open='Принять под ответственность';
  await page.locator('.task-title-actions').getByText('Ожидает проверки GitHub',{exact:true}).waitFor();
  assert.equal(await button(page,open).count(),0);
  await fixtureAction(child,page,'check','artur');
  await button(page,open).click();
  const dialog=page.getByRole('dialog',{name:'Решение руководителя · '+number});
  await dialog.getByText('Вы принимаете собственную работу.',{exact:true}).waitFor();
  await dialog.getByText('AGENTS.md',{exact:true}).waitFor();
  assert.equal(await button(dialog,'Отклонить').count(),0);
  assert.equal(await dialog.getByRole('checkbox').count(),1);
  const note='Проверил инструкцию и результаты CI для этого коммита.';
  const reason=dialog.getByRole('textbox',{name:'Причина решения'});
  const confirmed=dialog.getByRole('checkbox',{name:'Принимаю этот PR под личную ответственность'});
  const submit=button(dialog,'Подтвердить решение');
  assert.equal(await reason.evaluate(el=>el.required && el===document.activeElement),true);
  assert.equal(await confirmed.evaluate(el=>el.required && !el.checked),true);
  await reason.fill('  ');
  await confirmed.check();
  await submit.click();
  await dialog.getByRole('alert').filter({hasText:'Укажите причину решения.'}).waitFor();
  await button(dialog,'Отмена').click();

  await nav(page,'Ревью');
  const entry=page.locator('.review-ready .entry-row').filter({hasText:title});
  await button(entry,open).click();
  const state=await (await page.request.get(origin+'/api/state')).json();
  const task=state.tasks.find(item=>item.id===id);
  await dialog.getByText(task.pr.head,{exact:true}).waitFor();
  await dialog.getByText(task.pr.baseHead,{exact:true}).waitFor();
  await reason.fill(' '+note+' ');
  await confirmed.check();
  await audit(page,'Доступность решения руководителя');
  if (process.env.MOGNUM_SCREEN_DIR) {
    await mkdir(process.env.MOGNUM_SCREEN_DIR,{recursive:true});
    await capture(page,join(process.env.MOGNUM_SCREEN_DIR,'Решение руководителя.png'));
  }
  await page.setViewportSize({width:320,height:740});
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await page.setViewportSize({width:1440,height:1010});
  const path=origin+'/api/tasks/'+id+'/lead-approve';
  const pending=Promise.withResolvers();
  const requests=[];
  await page.route(path,async route=>{
    requests.push(route.request().postDataJSON());
    await pending.promise;
    await route.continue();
  });
  try {
    await Promise.all([page.waitForRequest(path),submit.click()]);
    assert.equal(await submit.isDisabled(),true);
    await dialog.locator('form').evaluate(form=>form.requestSubmit());
  } finally {
    pending.resolve();
  }
  await dialog.waitFor({state:'hidden'});
  assert.deepEqual(requests,[{rev:task.rev,head:task.pr.head,base:task.pr.baseHead,reviewRef:task.reviewRef,confirmed:true,note}]);
  const approved=page.locator('.entry-row').filter({hasText:title});
  await approved.getByText(/Принято под личную ответственность/).waitFor();
  await approved.getByRole('link',{name:/Просмотреть задачу/}).click();
  await heading(page,'Выполните Merge в GitHub');
  await page.reload();
  await heading(page,'Принято под личную ответственность');
  await page.locator('.task-git').getByText(note,{exact:true}).waitFor();
  assert.equal(await button(page,open).count(),0);
  await fixtureAction(child,page,'merge','artur');
  await page.locator('.task-title-actions').getByText('Готово',{exact:true}).waitFor();
  await heading(page,'Принято под личную ответственность');
});

test('браузер: доска, возврат задачи, PR от ветки до истории, документы, вложения и мобильная версия',async t=>{
  const {folder,origin,child,browser}=await openDemo(t);
  const context=await browser.newContext({viewport:{width:1440,height:1010},permissions:['clipboard-read','clipboard-write']});
  if (process.env.MOGNUM_AXE) await context.addInitScript({path:process.env.MOGNUM_AXE});
  const page=await context.newPage();
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if (message.type()==='error' && /Content Security Policy|Refused to load/.test(message.text())) errors.push(message.text());
  });
  await login(page,origin);
  const clockPage = await browser.newPage({storageState:await context.storageState()});
  try {
    // Exactly one day before the Moscow release, regardless of the machine's time zone.
    await clockPage.clock.install({time:new Date('2026-12-12T20:59:59Z')});
    await clockPage.clock.pauseAt(new Date('2026-12-12T21:00:00Z'));
    await clockPage.goto(origin);
    const timer = clockPage.locator('.lab-countdown');
    await clockPage.getByRole('link',{name:'Релиз 01d 00h 00m 00s'}).waitFor();
    await clockPage.clock.runFor(1000);
    assert.equal(await timer.textContent(),'00d 23h 59m 59s');
    await clockPage.clock.fastForward(86_397_000);
    assert.equal(await timer.textContent(),'00d 00h 00m 02s');
    await clockPage.clock.runFor(1000);
    assert.equal(await timer.textContent(),'00d 00h 00m 01s');
    assert.equal(await clockPage.getByRole('link',{name:/^Релиз/}).getAttribute('href'),'https://mognum.pro/');
    await clockPage.clock.runFor(1000);
    assert.equal(await timer.textContent(),'00d 00h 00m 00s');
    assert.equal(await clockPage.getByRole('link',{name:'Релиз 00d 00h 00m 00s'}).getAttribute('href'),'https://mognum.pro/');
    // Exercise the public virtual host against the local demo. Never contact the live domain.
    await clockPage.route('https://mognum.pro/**', async route => {
      const path = new URL(route.request().url()).pathname;
      const response = await clockPage.request.get(origin+path,{headers:{Host:'mognum.pro'}});
      await route.fulfill({response});
    });
    await clockPage.clock.setSystemTime(new Date('2026-12-13T20:59:58Z'));
    await clockPage.goto('https://mognum.pro/');
    await clockPage.getByText('00d 00h 00m 02s',{exact:true}).waitFor();
    assert.equal((await clockPage.locator('body').innerText()).trim(),'00d 00h 00m 02s');
    await clockPage.clock.runFor(2000);
    assert.equal(await clockPage.locator('#countdown').textContent(),'00d 00h 00m 00s');
    assert.equal((await clockPage.request.get(origin+'/api/state',{headers:{Host:'mognum.pro'}})).status(),404);
  } finally { await clockPage.close(); }
  const brand=page.locator('.sidebar .brand-mark');
  await brand.waitFor();
  assert.match(await brand.evaluate(mark=>getComputedStyle(mark).maskImage),/mognum-logo/);
  const accentControl=page.getByRole('button',{name:/Сменить акцентный цвет/});
  const activeAccent=() => page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  const initialAccent=await activeAccent();
  const selectionColor=() => page.locator('h1').evaluate(el=>getComputedStyle(el,'::selection').backgroundColor);
  const initialSelection=await selectionColor();
  await accentControl.click();
  const redAccent=await activeAccent();
  assert.notEqual(redAccent,initialAccent);
  assert.notEqual(await selectionColor(),initialSelection);
  assert.equal(await page.evaluate(()=>localStorage.getItem('mognum-opus.accent')),'red');
  await page.reload();
  await heading(page,'Главная');
  assert.equal(await activeAccent(),redAccent);
  await accentControl.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.accent),'blue');
  await accentControl.click();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.accent),'green');
  for (const name of ['pink','orange','yellow','mint','cyan','lavender','violet']) {
    await accentControl.click();
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.accent),name);
  }
  await accentControl.hover();
  assert.equal(await brand.evaluate(mark=>getComputedStyle(mark).backgroundColor),
    await accentControl.evaluate(button=>getComputedStyle(button).color));
  assert.equal(await activeAccent(),initialAccent);
  assert.match(await page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily),/Helvetica Neue/);
  const refresh=button(page,'Обновить данные GitHub');
  assert.equal(await refresh.innerText(),'');
  assert.equal(await refresh.locator('svg.lucide').count(),1);
  assert.equal(await page.locator('.sidebar-brand .nav-meta time').count(),1);
  assert.equal(await page.locator('.workspace-footer').count(),0);
  assert.equal(await page.getByText('Локальная демонстрация',{exact:true}).count(),0);
  const gate=Promise.withResolvers();
  const reconcilePath='**/api/github/reconcile';
  const delayReconcile=async route=>{await gate.promise;await route.continue();};
  await page.route(reconcilePath,delayReconcile);
  const reconcile=page.waitForResponse(response=>response.url().endsWith('/api/github/reconcile') && response.ok());
  try {
    await refresh.click();
    const spinning=refresh.locator('svg.lucide-refresh-cw');
    await spinning.waitFor({state:'visible'});
    assert.equal(await refresh.getAttribute('aria-busy'),'true');
    assert.equal(await spinning.evaluate(icon=>getComputedStyle(icon).animationName),'github-refresh-spin');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await spinning.evaluate(icon=>getComputedStyle(icon).animationName),'none');
    await page.emulateMedia({reducedMotion:'no-preference'});
  } finally {
    gate.resolve();
    await reconcile;
    await page.unroute(reconcilePath,delayReconcile);
  }
  await page.waitForFunction(()=>!document.querySelector('.sidebar .github-refresh')?.hasAttribute('aria-busy'));
  const screenshots=process.env.MOGNUM_SCREEN_DIR;
  if (screenshots) {await mkdir(screenshots,{recursive:true});await capture(page,join(screenshots,'Главная.png'));}
  await audit(page,'Доступность главной');
  await page.getByRole('region',{name:'Сборка игры'}).getByText('v0.1.0',{exact:true}).waitFor();
  assert.equal(await page.getByRole('progressbar').count(),0);
  await page.getByRole('region',{name:'Задачи по статусам'}).getByRole('link',{name:/^\d+ В работе$/}).click();
  await page.locator('.board [data-col="active"]').waitFor();
  assert.equal(await page.locator('.board .column').count(),1);
  await nav(page,'Главная');
  await verifyDashboardStates(page);
  await button(page,'Как начать').click();
  await heading(page,'Как начать работу');
  await page.getByRole('dialog').getByRole('link',{name:'Подключить агента'}).click();
  await heading(page,'Настройки');
  assert.equal(await page.getByRole('dialog').count(),0);
  await nav(page,'Задачи');
  await button(page,'Мои').click();
  assert.equal(await page.locator('.task-card').count(),2);
  await button(page,'Свободные').click();
  assert.equal(await button(page,'Мои').getAttribute('aria-pressed'),'true');
  await page.getByText('В этой подборке задач нет.',{exact:true}).waitFor();
  await button(page,'Сбросить фильтры').click();
  assert.equal(await button(page,'Мои').getAttribute('aria-pressed'),'false');
  assert.equal(await button(page,'Все').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.task-card').count(),6);
  const priority=page.locator('.task-card .status-label', {hasText:'Высокий приоритет'}).first();
  assert.equal(await priority.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  const column=page.locator('.column').first();
  assert.equal(await column.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.equal(await selectionColor(),initialSelection);
  await audit(page,'Доступность доски');
  await capture(page,join(folder,'board.png'));
  await page.route('**/api/state',async route=>{
    const upstream=await route.fetch();
    const state=await upstream.json();
    const timed=state.tasks.find(item=>item.title==='Уточнить правила захвата');
    timed.due='2020-01-02';
    await route.fulfill({response:upstream,json:state});
  },{times:1});
  await page.reload();
  const freeCards=page.locator('.column[data-col=backlog] .task-card');
  await freeCards.first().getByText(/Просрочено/).waitFor();
  assert.deepEqual(await freeCards.locator('h3').allTextContents(),[
    'Уточнить правила захвата','Анимация главного меню','Проверить управление с клавиатуры',
  ]);
  if (screenshots) await capture(page,join(screenshots,'Сроки на доске.png'));
  await page.reload();
  await freeCards.nth(1).getByText('Проверить управление с клавиатуры',{exact:true}).waitFor();
  if (screenshots) await capture(page,join(screenshots,'Доска.png'));
  const boardViews=page.getByRole('group',{name:'Вид задач'});
  const boardResults=page.getByRole('list',{name:'Список задач'});
  const boardSearch=page.getByRole('searchbox',{name:'Найти задачу'});
  await button(page,'Свободные').click();
  await choose(page,'Категория','Интерфейс');
  await boardViews.getByRole('button',{name:'Список'}).click();
  await boardSearch.pressSequentially('Анимация');
  assert.equal(await boardSearch.inputValue(),'Анимация');
  assert.equal(await boardResults.getByRole('link').count(),1);
  const returnURL=page.url();
  await boardResults.getByRole('link',{name:/Анимация главного меню/}).click();
  await heading(page,'Анимация главного меню');
  await page.reload();
  await page.getByRole('link',{name:'К подборке задач',exact:true}).click();
  assert.equal(page.url(),returnURL);
  assert.equal(await boardSearch.inputValue(),'Анимация');
  assert.equal(await button(page,'Свободные').getAttribute('aria-pressed'),'true');
  assert.match(await page.getByRole('combobox',{name:'Категория'}).innerText(),/Интерфейс/);
  assert.equal(await boardViews.getByRole('button',{name:'Список'}).getAttribute('aria-pressed'),'true');
  await boardResults.getByRole('link',{name:/Анимация главного меню/}).click();
  await heading(page,'Анимация главного меню');
  await page.goBack();
  assert.equal(page.url(),returnURL);
  await boardViews.getByRole('button',{name:'Доска'}).click();
  await page.locator('.task-card').getByText('Анимация главного меню',{exact:true}).click();
  await heading(page,'Анимация главного меню');
  await page.getByRole('region',{name:'Следующий шаг'}).getByRole('button',{name:'Взять задачу'}).click();
  await page.getByRole('region',{name:'Следующий шаг'}).getByRole('button',{name:'Скопировать промпт',exact:true}).click();
  await page.getByRole('status').getByText('Скопировано.').waitFor();
  assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/^Выполни задачу T-004\./);
  await button(page,'Найти PR').click();
  await page.getByRole('status').getByText(/PR для этой задачи не найден/).waitFor();
  await button(page,'Вернуть на доску').click();
  await button(page,'Вернуть задачу').click();
  await button(page,'Взять задачу').waitFor();
  await button(page,'Взять задачу').click();
  await page.getByRole('status').getByText('Задача за вами. Можно скопировать промпт.',{exact:true}).waitFor();
  await button(page,'Закрыть уведомление').click();
  await page.getByLabel('Комментарий',{exact:true}).fill('Плавность меню проверю с клавиатуры и мышью.');
  const discussion = page.locator('.task-discussion');
  await discussion.locator('summary').filter({hasText:'Упомянуть участников'}).click();
  assert.equal(await discussion.getByRole('checkbox',{name:'Андрей',exact:true}).count(),0);
  await discussion.getByRole('checkbox',{name:'Слава',exact:true}).check();
  await button(page,'Отправить').click();
  await discussion.getByText('Плавность меню проверю с клавиатуры и мышью.',{exact:true}).waitFor();
  await discussion.getByText('@Слава',{exact:true}).waitFor();
  assert.equal(await page.locator('.toast[data-visible=true]').count(),0);
  if (screenshots) await capture(page,join(screenshots,'Обсуждение.png'));
  await page.getByLabel('Комментарий',{exact:true}).fill('<script>throw new Error("XSS")</script> Обычный комментарий.');
  await button(page,'Отправить').click();
  await discussion.getByText(/Обычный комментарий/).waitFor();
  await button(page,'Добавить отчёт').click();
  await fill(page,'Как посмотреть результат','Демонстрация результата.');
  await page.getByRole('dialog').locator('summary').filter({hasText:'Упомянуть участников'}).click();
  await page.getByRole('checkbox',{name:'Слава',exact:true}).check();
  await page.getByRole('checkbox',{name:'Морс',exact:true}).check();
  await page.locator('input[type=file]').setInputFiles([
    {name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('проверка')},
    {name:'result.png',mimeType:'image/png',buffer:Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cFe0AAAAASUVORK5CYII=','base64')},
  ]);
  const reportTaskURL=page.url();
  await button(page,'Сохранить черновик').click();
  await button(page,'Просмотреть черновик отчёта').waitFor();
  await nav(page,'Входящие');
  await heading(page,'Входящие');
  assert.equal(await page.locator('.inbox-item').filter({hasText:'Анимация главного меню'}).count(),0);
  await page.goto(reportTaskURL);
  await button(page,'Редактировать отчёт').click();
  assert.equal(await page.getByRole('textbox',{name:'Как посмотреть результат'}).inputValue(),'Демонстрация результата.');
  await fill(page,'Как посмотреть результат','Уточнённая демонстрация результата.');
  await button(page,'Сохранить черновик').click();
  await page.getByRole('status').getByText('Черновик отчёта сохранён.').waitFor();
  await button(page,'Просмотреть черновик отчёта').click();
  await page.getByRole('dialog').getByRole('button',{name:'Опубликовать в задаче',exact:true}).click();
  await page.getByRole('status').getByText('Отчёт опубликован.').waitFor();
  await page.goto(reportTaskURL);
  const report=page.getByRole('region',{name:'Отчёт о работе'});
  await report.getByRole('link',{name:'Скачать notes.txt',exact:true}).waitFor();
  const preview=report.getByRole('img',{name:'result.png',exact:true});
  await preview.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('.attachment-preview img')?.naturalWidth > 0);
  assert.equal(await preview.evaluate(img=>img.complete && img.naturalWidth>0),true);
  const thumbnail = report.getByRole('button',{name:'Открыть изображение result.png'});
  const pagesBefore = context.pages().length;
  await thumbnail.click();
  const viewer = page.getByRole('dialog',{name:'result.png'});
  await viewer.getByRole('img',{name:'result.png'}).waitFor();
  assert.equal(context.pages().length,pagesBefore);
  if (screenshots) await capture(page,join(screenshots,'Вложения — просмотр изображения.png'));
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'hidden'});
  assert.equal(await thumbnail.evaluate(el => el === document.activeElement),true);
  await report.getByText(/@(?:Слава, @Морс|Морс, @Слава)/).waitFor();
  await report.getByText('Уточнённая демонстрация результата.',{exact:true}).waitFor();
  await report.getByRole('button',{name:'Редактировать отчёт'}).click();
  await fill(page,'Как посмотреть результат','Обновлённый отчёт после публикации.');
  await button(page,'Сохранить черновик').click();
  await page.getByRole('status').getByText('Черновик отчёта сохранён.').waitFor();
  await button(page,'Просмотреть черновик отчёта').click();
  await page.getByRole('dialog').getByRole('button',{name:'Опубликовать в задаче',exact:true}).click();
  await page.getByRole('status').getByText('Отчёт опубликован.').waitFor();
  await page.goto(reportTaskURL);
  await report.getByText('Обновлённый отчёт после публикации.',{exact:true}).waitFor();
  assert.equal(await report.locator('.work-report-content').count(),1);
  await report.getByRole('link',{name:'Скачать notes.txt',exact:true}).waitFor();

  assert.equal(await page.locator('.prose script').count(),0);
  await button(page,'Прикрепить файлы').click();
  const dropZone = page.getByRole('dialog').locator('.task-file-drop');
  for (const name of ['task-spec.md','steps.txt','more.md','another.md','guide.md']) {
    const files = await page.evaluateHandle((name) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['Содержимое'],name,{type:'text/plain'}));
      return transfer;
    },name);
    await dropZone.dispatchEvent('drop',{dataTransfer:files});
    await files.dispose();
  }
  assert.equal(await page.getByRole('dialog').locator('.pending-attachments li').count(),5);
  await button(page,'Прикрепить').click();
  await page.getByRole('link',{name:'Скачать task-spec.md',exact:true}).waitFor();
  await page.getByRole('link',{name:'Скачать steps.txt',exact:true}).waitFor();
  const attachments = page.locator('.task-brief').getByRole('list',{name:'Вложения',exact:true});
  assert.ok(await attachments.evaluate(el => el.scrollWidth > el.clientWidth));
  if (screenshots) await capture(page,join(screenshots,'Вложения.png'));
  await fixtureAction(child,page,'pr');
  await page.getByText('Ожидает проверки GitHub',{exact:true}).waitFor();
  await heading(page,'Дождитесь проверок GitHub');
  await button(page,'Архивировать').click();
  const blockedArchive=page.getByRole('dialog',{name:'Архивировать задачу'});
  await blockedArchive.getByRole('button',{name:'Архивировать',exact:true}).click();
  await blockedArchive.getByText('Сначала закройте и сверьте PR или завершите задачу.',{exact:true}).waitFor();
  await blockedArchive.getByRole('button',{name:'Отмена',exact:true}).click();
  await nav(page,'Ревью');
  await page.locator('summary').filter({hasText:'Остальные задачи и статусы'}).click();
  const waitingCard=page.locator('.entry-row').filter({hasText:'Анимация главного меню'});
  await waitingCard.getByText('Ожидает проверки GitHub',{exact:true}).waitFor();
  await waitingCard.getByRole('link',{name:/Просмотреть задачу/}).click();
  await fixtureAction(child,page,'check');
  await page.locator('.task-title-actions').getByText('Ожидает ревью',{exact:true}).waitFor();
  assert.equal(await page.locator('.task-steps [aria-current=step]').innerText(),'Проверка и ревью');
  await audit(page,'Доступность карточки');
  await nav(page,'Ревью');
  await page.locator('summary').filter({hasText:'Остальные задачи и статусы'}).click();
  await page.getByRole('link',{name:/Анимация главного меню/}).click();
  if (screenshots) await capture(page,join(screenshots,'Карточка задачи.png'));
  await fixtureAction(child,page,'merge','slava');
  await page.getByText('Готово',{exact:true}).waitFor();
  await nav(page,'История игры');
  await heading(page,'История игры');
  await page.locator('summary').filter({hasText:'Анимация главного меню'}).click();
  await page.getByText('game/menu.mjs',{exact:true}).waitFor();

  await nav(page,'Документация');
  const library=page.getByRole('region',{name:'Библиотека'});
  await page.getByRole('navigation',{name:'Папки документации'}).getByRole('link',{name:'Команда',exact:true}).click();
  await library.getByRole('link',{name:'Новая статья',exact:true}).click();
  await page.getByRole('region',{name:'Редактор статьи'}).getByRole('combobox',{name:'Раздел',exact:true}).getByText('Правила команды',{exact:true}).waitFor();
  await nav(page,'Документация');
  const docViews=page.getByRole('group',{name:'Вид документов'});
  await docViews.getByRole('button',{name:'Плитки'}).click();
  assert.equal(await library.locator('.doc-files').getAttribute('data-view'),'tiles');
  await page.reload();
  await library.locator('.doc-files[data-view=tiles]').waitFor();
  await docViews.getByRole('button',{name:'Список'}).click();
  await page.getByRole('navigation',{name:'Папки документации'}).getByRole('link',{name:'Проект',exact:true}).click();
  await library.getByRole('link',{name:'Игра и механики',exact:true}).click();
  await library.getByRole('link',{name:/Паспорт игры/}).waitFor();
  assert.equal(await library.getByRole('link',{name:/Модули игрового клиента/}).count(),0);
  const docSearch=library.getByRole('searchbox',{name:'Поиск по документации'});
  await docSearch.fill('нет такого документа');
  await library.getByText('По этому запросу ничего нет.',{exact:true}).waitFor();
  await docSearch.clear();
  await library.getByRole('link',{name:/Паспорт игры/}).click();
  await heading(page,'Паспорт игры');
  const docTree=page.getByRole('navigation',{name:'Папки документации'});
  const treeGroup=docTree.getByRole('button',{name:'Проект',exact:true});
  await treeGroup.click();
  assert.equal(await docTree.getByRole('link',{name:'Архитектура',exact:true}).count(),0);
  await treeGroup.click();
  await docTree.getByRole('link',{name:'Архитектура',exact:true}).waitFor();
  await page.getByRole('navigation',{name:'Соседние документы'}).getByRole('link',{name:/Следующий документ Модули/}).click();
  await heading(page,'Модули игрового клиента');
  await page.getByRole('navigation',{name:'Соседние документы'}).getByRole('link',{name:/Предыдущий документ Паспорт/}).click();
  await heading(page,'Паспорт игры');
  await page.getByRole('navigation',{name:'Содержание документа'}).getByRole('link',{name:'Что делает игрок'}).click();
  await page.waitForURL(/section-2$/);
  const downloaded=page.waitForEvent('download');
  await page.getByRole('link',{name:'Скачать .md'}).click();
  assert.match((await downloaded).suggestedFilename(),/^document-1-v1\.md$/);
  const articleLink=page.locator('.doc-body a').first();
  await articleLink.hover();
  assert.equal(await articleLink.evaluate(el=>getComputedStyle(el).textDecorationLine),'none');
  await audit(page,'Доступность документа');
  await page.setViewportSize({width:390,height:844});
  const articles=button(page,'Папки');
  assert.equal(await articles.getAttribute('aria-expanded'),'false');
  await articles.click();
  await page.getByRole('navigation',{name:'Папки документации'}).waitFor();
  await articles.click();
  const mobileToc=page.locator('summary').filter({hasText:'На этой странице'});
  await mobileToc.click();
  await page.getByRole('navigation',{name:'Содержание документа'}).getByRole('link',{name:'Проект'}).click();
  await page.waitForURL(/section-1$/);
  await page.setViewportSize({width:820,height:850});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await page.setViewportSize({width:1440,height:1010});
  if (screenshots) {
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.mouse.move(0,0);
    await capture(page,join(screenshots,'Документация.png'));
  }
  await page.getByRole('link',{name:'Редактировать',exact:true}).click();
  const modesForArticle=page.getByRole('group',{name:'Режим статьи'});
  await button(page,'Редактировать блок 1').focus();
  await button(page,'Редактировать блок 1').press('Enter');
  await page.getByRole('textbox',{name:'Текст блока 1'}).fill('## Проект игры');
  if (screenshots) await capture(page,join(screenshots,'Редактор на странице.png'));
  await modesForArticle.getByRole('button',{name:'Markdown'}).click();
  assert.match(await page.getByRole('textbox',{name:'Текст Markdown'}).inputValue(),/^## Проект игры\n\n/);
  await fill(page,'Текст Markdown','После захвата цель может сопротивляться две секунды.');
  await page.getByText('Дополнительно к публикации',{exact:true}).click();
  await fill(page,'Зачем нужна правка','Уточнение для локальной проверки.');
  await page.getByRole('link',{name:/К документу/}).click();
  await page.getByRole('link',{name:'Редактировать',exact:true}).click();
  await page.reload();
  await page.getByText('Дополнительно к публикации',{exact:true}).click();
  await page.getByRole('textbox',{name:'Зачем нужна правка'}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Зачем нужна правка'}).inputValue(),'Уточнение для локальной проверки.');
  await modesForArticle.getByRole('button',{name:'Чтение'}).click();
  await page.getByRole('region',{name:'Предпросмотр'}).getByText('После захвата цель может сопротивляться две секунды.').waitFor();
  if (screenshots) {
    await modesForArticle.getByRole('button',{name:'Правка на странице'}).click();
    await capture(page,join(screenshots,'Редактор.png'));
  }
  await button(page,'Отправить на рассмотрение').click();
  await heading(page,'Правки документации');
  await page.locator('summary').filter({hasText:'Паспорт игры'}).filter({hasText:'На рассмотрении'}).waitFor();
  await nav(page,'Настройки');
  await heading(page,'Настройки');
  if (screenshots) await capture(page,join(screenshots,'Настройки участника.png'));
  await button(page,'Скопировать промпт подключения').click();
  await page.getByRole('status').getByText('Скопировано.').waitFor();
  assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/Bearer-ключ: [A-Za-z0-9_-]{43}/);
  await page.locator('summary').filter({hasText:'Ключи доступа'}).click();
  await button(page,'Выпустить ключ вручную').click();
  assert.equal(await page.getByRole('combobox',{name:'Режим',exact:true}).count(),0);
  await page.getByRole('dialog').getByRole('button',{name:'Выпустить ключ',exact:true}).click();
  await heading(page,'Скопируйте ключ');
  await audit(page,'Доступность диалога подключения');
  assert.match(await page.getByRole('textbox',{name:'Ключ',exact:true}).inputValue(),/^[A-Za-z0-9_-]{43}$/);
  await button(page,'Закрыть').click();
  await button(page,'Выпустить ключ вручную').focus();
  await button(page,'Выпустить ключ вручную').press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(await button(page,'Выпустить ключ вручную').evaluate(control=>control===document.activeElement),true);
  await button(page,'Посмотреть и отозвать').click();
  await button(page,'Отозвать').first().click();
  await page.waitForFunction(() => document.querySelectorAll('dialog .btn.danger').length === 1);
  await button(page,'Отозвать').click();
  await page.getByText('Активных ключей пока нет.',{exact:true}).waitFor();
  await button(page,'Закрыть').click();
  await button(page,'Выйти').click();
  await login(page,origin,'mors');
  await nav(page,'Настройки');
  await heading(page,'Настройки');
  await heading(page,'Команда');
  if (screenshots) await capture(page,join(screenshots,'Настройки.png'));
  const techTaskURL=origin+'/#task/2';
  const slava=await browser.newPage({viewport:{width:1440,height:1010}});
  slava.setDefaultTimeout(6500);
  await login(slava,origin,'slava');
  await slava.goto(techTaskURL);
  await heading(slava,'Подсказка захвата');
  await fixtureAction(child,slava,'commit','slava');
  await fixtureAction(child,slava,'check','slava');
  await slava.locator('.task-title-actions').getByText('Ожидает ревью',{exact:true}).waitFor();
  await slava.close();
  await page.goto(techTaskURL);
  await page.reload();
  await nav(page,'Ревью');
  const readyReview = page.locator('.review-ready .entry-row').filter({hasText:'Подсказка захвата'});
  await readyReview.getByRole('button',{name:/^Просмотреть ревью/}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Отклонить',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.goto(techTaskURL);
  await page.locator('.task-title-actions').getByText('На доработке',{exact:true}).waitFor();
  await fixtureAction(child,page,'commit','slava');
  await fixtureAction(child,page,'check','slava');
  await page.locator('.task-title-actions').getByText('Ожидает ревью',{exact:true}).waitFor();
  await nav(page,'Ревью');
  await readyReview.getByRole('button',{name:/^Просмотреть ревью/}).click();
  const reviewDialog = page.getByRole('dialog',{name:/^Ревью ·/});
  assert.ok(await reviewDialog.evaluate(el => el.getBoundingClientRect().width <= 512));
  await reviewDialog.getByText('Описание, критерии и файлы',{exact:true}).waitFor();
  await reviewDialog.getByRole('button',{name:'Промпт для проверки',exact:true}).click();
  await page.getByRole('status').getByText('Скопировано.').waitFor();
  const reviewPrompt=await page.evaluate(()=>navigator.clipboard.readText());
  assert.match(reviewPrompt,/^Проведи ревью задачи T-\d+/);
  assert.match(reviewPrompt,/\/guides\/mcp\.md/);
  if (screenshots) await capture(page,join(screenshots,'Ревью — компактный диалог.png'));
  await page.getByRole('dialog').getByRole('button',{name:'Принять',exact:true}).click();
  await page.goto(techTaskURL);
  await page.locator('.task-title-actions').getByText('Одобрено, ожидает слияния',{exact:true}).waitFor();

  await nav(page,'Документация');
  await page.getByRole('link',{name:'Правки документации',exact:true}).click();
  await page.locator('summary').filter({hasText:'Паспорт игры'}).filter({hasText:'На рассмотрении'}).click();
  await button(page,'Утвердить и опубликовать').click();
  await page.getByRole('dialog').getByRole('button',{name:'Утвердить и опубликовать',exact:true}).click();
  await nav(page,'Документация');
  await page.getByRole('region',{name:'Библиотека'}).getByRole('link',{name:/Паспорт игры.*Версия 2/}).click();
  await page.getByText('После захвата цель может сопротивляться две секунды.',{exact:true}).waitFor();
  await page.locator('summary').filter({hasText:'История версий'}).click();
  await page.getByRole('link',{name:'Версия 1',exact:true}).click();
  await page.getByText('Предыдущая версия',{exact:true}).waitFor();
  await page.getByRole('link',{name:'Перейти к текущей версии'}).click();
  await page.getByText('После захвата цель может сопротивляться две секунды.',{exact:true}).waitFor();
  await nav(page,'Главная');
  const recent=page.getByRole('region',{name:'Свежие документы'}).locator('.linked-row').first();
  assert.match(await recent.getAttribute('href'),/#doc\/1\/2$/);
  await recent.click();
  await page.getByText('После захвата цель может сопротивляться две секунды.',{exact:true}).waitFor();

  await nav(page,'Документация');
  await page.getByRole('navigation',{name:'Папки документации'}).getByRole('link',{name:'Игра и механики',exact:true}).click();
  await button(page,'Новая папка').click();
  await fill(page,'Название папки','Показ команде');
  await button(page,'Создать папку').click();
  await heading(page,'Показ команде');
  await page.getByRole('link',{name:'Импорт .md',exact:true}).click();
  await page.locator('input[type=file]').setInputFiles({
    name:'demo-import.md',mimeType:'text/markdown',
    buffer:Buffer.from('# Памятка пилота\n\nТестируем импорт статьи.'),
  });
  const editor=page.getByRole('region',{name:'Редактор статьи'});
  await editor.getByRole('textbox',{name:'Название'}).waitFor();
  await editor.getByRole('heading',{name:'Памятка пилота',exact:true}).waitFor();
  assert.equal(await editor.getByRole('textbox',{name:'Название'}).inputValue(),'Памятка пилота');
  await button(page,'Отправить на рассмотрение').click();
  await heading(page,'Правки документации');
  const imported=page.locator('summary').filter({hasText:'Памятка пилота'}).filter({hasText:'На рассмотрении'});
  await imported.click();
  await button(page,'Утвердить и опубликовать').click();
  await page.getByRole('dialog').getByRole('button',{name:'Утвердить и опубликовать',exact:true}).click();
  await nav(page,'Документация');
  await page.getByRole('navigation',{name:'Папки документации'}).getByRole('link',{name:'Показ команде',exact:true}).click();
  await heading(page,'Показ команде');
  await page.getByRole('region',{name:'Библиотека'}).getByRole('link',{name:/Памятка пилота/}).waitFor();
  await audit(page,'Доступность файлового проводника');
  if (screenshots) await capture(page,join(screenshots,'Библиотека.png'));
  await page.getByRole('region',{name:'Библиотека'}).getByRole('link',{name:/Памятка пилота/}).click();
  await page.getByRole('link',{name:'Показ команде',exact:true}).filter({visible:true}).last().click();
  await heading(page,'Показ команде');

  await nav(page,'Настройки');
  await button(page,'Добавить участника').click();
  await fill(page,'Логин латиницей','rita_2');
  await fill(page,'Имя','Рита');
  await fill(page,'Логин на GitHub','rita-fixture');
  await page.getByLabel('Временный пароль',{exact:true}).fill('demo-rita-2026');
  const addMember=page.getByRole('dialog').getByRole('button',{name:'Добавить участника',exact:true});
  await addMember.click();
  await page.getByRole('dialog').getByRole('alert').filter({hasText:'Введите логин из 2–30'}).waitFor();
  await fill(page,'Логин латиницей','  Rita-2  ');
  const memberCreated=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/members' && res.status()===201);
  await addMember.click();
  assert.equal((await (await memberCreated).json()).id,'rita-2');
  const rita=page.locator('.member-row').filter({hasText:'Рита'});
  await rita.getByText('Управление',{exact:true}).click();
  await rita.getByRole('button',{name:'Закрыть доступ',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Закрыть доступ',exact:true}).click();
  await rita.getByText(/доступ закрыт/).waitFor();

  await page.setViewportSize({width:390,height:844});
  await nav(page,'Задачи');
  await heading(page,'Задачи');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await page.getByRole('link',{name:/Анимация главного меню/}).click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await audit(page,'Доступность на телефоне');
  if (screenshots) await capture(page,join(screenshots,'Карточка на телефоне.png'));
  await page.setViewportSize({width:320,height:740});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  const novice = await browser.newPage({viewport:{width:360,height:780}});
  novice.setDefaultTimeout(6500);
  await login(novice,origin,'artur');
  await novice.getByRole('region',{name:'Свободные задачи'}).waitFor();
  await novice.getByRole('region',{name:'Свободные задачи'}).getByRole('link',{name:/Все свободные/}).click();
  await novice.getByRole('link',{name:/Уточнить правила захвата/}).click();
  await novice.getByRole('region',{name:'Следующий шаг'}).getByRole('button',{name:'Взять задачу'}).click();
  await heading(novice,'Начните работу с агентом');
  await novice.close();
  const creator=await browser.newPage({viewport:{width:1440,height:1010},permissions:['clipboard-read','clipboard-write']});
  if (process.env.MOGNUM_AXE) await creator.addInitScript({path:process.env.MOGNUM_AXE});
  creator.setDefaultTimeout(6500);
  await login(creator,origin,'andrey');
  await nav(creator,'Входящие');
  assert.equal(await button(creator,'Предложить задачу').count(),0);
  await nav(creator,'Задачи');
  await button(creator,'Настроить категории').click();
  await fill(creator,'Название категории','Тестирование');
  await choose(creator,'Иконка','Управление');
  await choose(creator,'Цвет','Мятный');
  await button(creator,'Сохранить категорию').click();
  await button(creator,'Новая задача').click();
  const taskDialog=creator.getByRole('dialog',{name:'Новая задача'});
  assert.equal(await taskDialog.evaluate(dialog=>dialog.classList.contains('dialog-wide')),true);
  assert.equal(await taskDialog.getByText('Техническая проверка',{exact:true}).count(),0);
  assert.equal(await taskDialog.locator('.btn.primary').evaluate(el=>getComputedStyle(el).color),'rgb(255, 255, 255)');
  assert.equal(await taskDialog.locator('[name=documentIds], [name=links], [name=delegated]').count(),0);
  await audit(creator,'Доступность формы создания задачи');
  const taskName='Прямая задача участника';
  const description='Макет: https://example.com/mockup';
  await fill(creator,'Название',taskName);
  await fill(creator,'Описание',description);
  await fill(creator,'Критерии готовности','Карточка появилась на доске.');
  await choose(taskDialog,'Категория','Тестирование');
  await taskDialog.locator('input[name=due]').fill('2020-01-02');
  const tasksPath='**/api/tasks';
  await creator.route(tasksPath,async route=>{
    const response=await route.fetch();
    assert.equal(response.status(),201);
    await route.abort('failed');
  },{times:1});
  await taskDialog.getByRole('button',{name:'Создать задачу',exact:true}).click();
  await taskDialog.getByRole('alert').waitFor();
  await taskDialog.getByRole('button',{name:'Создать задачу',exact:true}).click();
  await heading(creator,taskName);
  await creator.reload();
  await heading(creator,taskName);
  assert.equal(await creator.getByRole('link',{name:'https://example.com/mockup',exact:true}).getAttribute('href'),'https://example.com/mockup');
  await button(creator,'Изменить задачу').click();
  await fill(creator,'Описание',description+' — уточнение');
  await button(creator,'Сохранить').click();
  await creator.getByText('— уточнение',{exact:false}).waitFor();
  await nav(creator,'Задачи');
  await choose(creator,'Категория','Тестирование');
  const taskCard=creator.locator('.task-card').filter({hasText:taskName});
  assert.equal(await creator.locator('.task-card').count(),1);
  assert.equal(await taskCard.locator('.task-category').getAttribute('data-color'),'mint');
  assert.equal(await taskCard.locator('.status-label').count(),0);
  await taskCard.getByText(/Просрочено/).waitFor();
  await audit(creator,'Контраст просрочки на доске');
  const views=creator.getByRole('group',{name:'Вид задач'});
  await views.getByRole('button',{name:'Список'}).click();
  const rows=creator.getByRole('list',{name:'Список задач'});
  await rows.getByRole('link',{name:new RegExp(taskName)}).click();
  await button(creator,'Архивировать').click();
  await creator.getByRole('dialog').getByRole('button',{name:'Архивировать'}).click();
  await creator.locator('.task-title-actions').getByText('В архиве',{exact:true}).waitFor();
  await nav(creator,'Задачи');
  assert.equal(await rows.getByRole('link',{name:new RegExp(taskName)}).count(),0);
  await creator.getByRole('link',{name:'Архив задач',exact:true}).click();
  await creator.getByRole('list',{name:'Архивные задачи'}).getByRole('link',{name:new RegExp(taskName)}).click();
  await button(creator,'Восстановить').click();
  await creator.getByRole('dialog').getByRole('button',{name:'Восстановить'}).click();
  await creator.locator('.task-title-actions').getByText('Доступна',{exact:true}).waitFor();
  await button(creator,'Взять задачу').click();
  await creator.getByRole('region',{name:'Следующий шаг'}).getByRole('button',{name:'Скопировать промпт',exact:true}).click();
  await creator.getByRole('status').getByText('Скопировано.').waitFor();
  const taskPrompt=await creator.evaluate(()=>navigator.clipboard.readText());
  assert.match(taskPrompt,/^Выполни задачу T-\d+\./);
  assert.match(taskPrompt,/AGENTS\.md в корне репозитория/);
  assert.match(taskPrompt,/\/guides\/mcp\.md/);
  assert.ok(!taskPrompt.includes(description));
  assert.ok(!taskPrompt.includes('Workspace-Task:'));

  await nav(creator,'Входящие');
  await heading(creator,'Входящие');
  await creator.bringToFront();
  const poll = () => Promise.all([
    creator.waitForResponse(response => response.url() === origin + '/api/state' && response.request().headers()['if-none-match']),
    creator.evaluate(() => window.dispatchEvent(new Event('online'))),
  ]).then(([response]) => response.status());
  assert.equal(await poll(),304);
  assert.equal(await button(creator,'Предложить задачу').count(),0);
  const proposalTitle='Подсказка перед вылетом';
  const tokenResponse=await creator.request.post(origin+'/api/tokens',{
    headers:{origin},data:{label:'Браузерный тест предложений'},
  });
  assert.equal(tokenResponse.status(),201);
  const {token}=await tokenResponse.json();
  const proposed=await creator.request.post(origin+'/mcp',{
    headers:{authorization:'Bearer '+token,accept:'application/json, text/event-stream'},
    data:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'suggest_task',arguments:{
      requestId:'browser-proposal',title:proposalTitle,summary:'Показать управление при первом запуске.',
      criteria:'Подсказка показывается один раз.',
    }}},
  });
  assert.equal(proposed.status(),200);
  assert.equal((await proposed.json()).result.isError,undefined);
  assert.equal(await poll(),200);
  await creator.locator('.entry-row').filter({hasText:proposalTitle}).waitFor();
  await creator.locator('.inbox-tab[aria-current=page]').getByText('Все',{exact:true}).waitFor();
  if (screenshots) await capture(creator,join(screenshots,'Входящие — все.png'));
  await nav(creator,'Задачи');
  assert.equal(await creator.getByRole('link',{name:new RegExp(proposalTitle)}).count(),0);
  await nav(page,'Входящие');
  await heading(page,'Входящие');
  const otherInbox=page.locator('.inbox-item').filter({hasText:proposalTitle});
  assert.equal(await otherInbox.count(),0);
  await nav(creator,'Входящие');
  await creator.bringToFront();
  await creator.getByRole('button',{name:/^Задачи/}).click();
  const proposal=creator.locator('.inbox-item').filter({hasText:proposalTitle});
  const tasksBadge = creator.locator('.inbox-tab').filter({ hasText:'Задачи' }).locator('.unseen-badge');
  await tasksBadge.waitFor();
  const unseenDot = proposal.locator('.inbox-unread-dot');
  await unseenDot.waitFor();
  const sidebarCount = creator.locator('nav a[href="#inbox"] .nav-unseen > [aria-hidden=true]');
  const beforeOpening = Number(await sidebarCount.innerText());
  await proposal.getByRole('button',{name:/^Открыть ·/}).click();
  await tasksBadge.waitFor({state:'hidden'});
  await unseenDot.waitFor({state:'detached'});
  if (beforeOpening === 1) await sidebarCount.waitFor({state:'detached'});
  else assert.equal(Number(await sidebarCount.innerText()),beforeOpening - 1);
  const proposalDialog = creator.getByRole('dialog',{name:'Предложение задачи'});
  await proposalDialog.getByRole('button',{name:'Отклонить',exact:true}).waitFor();
  await fill(creator,'Описание','Уточнение перед принятием.');
  if (screenshots) await capture(creator,join(screenshots,'Предложение задачи.png'));
  await creator.getByRole('dialog').getByRole('button',{name:'Добавить на доску'}).click();
  await creator.getByRole('status').getByText('Предложение принято.').waitFor();
  await creator.getByRole('button',{name:/^Решения/}).click();
  await proposal.locator('summary').click();
  await proposal.getByRole('link',{name:'Открыть созданную задачу'}).click();
  await heading(creator,proposalTitle);
  await creator.getByText('Уточнение перед принятием.',{exact:true}).waitFor();
  await creator.close();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement !== document.body),true);
  assert.deepEqual(errors,[]);
});
