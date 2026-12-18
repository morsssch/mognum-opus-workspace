import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.MOGNUM_PLAYWRIGHT || 'playwright');
const id = 'a'.repeat(64);
const fingerprint = 'b'.repeat(64);
const action = (page, name) => page.getByRole('button', { name, exact:true });
const title = (page, name) => page.getByRole('heading', { name, exact:true }).waitFor();

async function demo(t) {
  const folder = await mkdtemp(join(tmpdir(), 'mognum-release-'));
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['ops/demo.mjs'], {
    env:{ ...process.env, PORT:String(port), DEMO_DB:join(folder,'demo.sqlite') },
    stdio:['ignore','pipe','inherit','ipc'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child,'exit');
      child.kill('SIGTERM');
      await exited;
    }
    await rm(folder,{ recursive:true, force:true, maxRetries:3 });
  });
  await new Promise((resolve,reject) => {
    const timer=setTimeout(() => reject(new Error('Demo did not start')), 12000);
    child.stdout.on('data', data => {
      if (data.includes('127.0.0.1:' + port)) { clearTimeout(timer); resolve(); }
    });
  });
  const browser = await chromium.launch({
    headless:true, ...(process.env.MOGNUM_CHROME ? { executablePath:process.env.MOGNUM_CHROME } : {}),
  });
  t.after(() => browser.close());
  return { origin, browser };
}

async function login(page, origin, user) {
  await page.goto(origin + '/#release/' + id);
  await page.getByLabel('Логин', { exact:true }).fill(user);
  await page.getByLabel('Пароль', { exact:true }).fill('demo-' + user + '-2026');
  await action(page, 'Войти в пространство').click();
}

test('личный выпуск через dev и main с одним подтверждением в демо', async t => {
  const { origin, browser } = await demo(t);
  const member = await browser.newPage();
  await login(member,origin,'andrey');
  await title(member,'Раздел недоступен');
  assert.equal(await member.getByRole('link',{ name:'Выпуск',exact:true }).count(),0);
  await member.close();

  const page = await browser.newPage({ viewport:{ width:1366, height:920 } });
  page.setDefaultTimeout(9500);
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  const branch = 'artur/T-200-test-release';
  const other = 'artur/flight';
  const taskTitle = 'Применить настройки обучения';
  await page.route(origin+'/api/state',async route => {
    const response = await route.fetch({ headers:{ ...route.request().headers(), 'if-none-match':'' } });
    const snapshot = await response.json();
    snapshot.personalRelease = true;
    snapshot.user.github = 'archberg';
    const task = { ...snapshot.tasks[0], id:200, number:'T-200', assignee:'artur', title:taskTitle,
      branch, status:'active', archivedAt:null, pr:null, completed:null, syncError:null, changes:null };
    snapshot.tasks = [task];
    await route.fulfill({ response, json:snapshot });
  });
  let run = null;
  const approvals = [];
  const plans = [];
  const pending = Promise.withResolvers();
  const api = origin + '/api/personal-release/';
  await page.route(api+'*', async route => {
    const path = route.request().url().slice(api.length);
    if (path === 'status') return route.fulfill({ json:{ run, pairingId:id } });
    const body = route.request().postDataJSON();
    if (path === 'preview') {
      plans.push(body);
      return route.fulfill({ json:{
        id, fingerprint, develop:'1'.repeat(40), main:'2'.repeat(40), expiresAt:new Date(Date.now()+300000).toISOString(),
        releasePr:44, releaseFiles:['src/core/profile.ts'],
        items:body.branches.map((name,index) => ({
          branch:name, head:String(index+3).repeat(40), taskId:index ? null : 200,
          title:index ? 'Новые настройки полёта' : taskTitle, pr:index ? null : 41,
          files:index ? ['src/core/flight.ts'] : ['src/server/api.ts'],
          protectedFiles:index ? [] : ['src/server/api.ts'], technical:!index,
        })),
      } });
    }
    if (path !== 'approve') return route.abort();
    approvals.push(body);
    await pending.promise;
    const at = new Date().toISOString();
    run = { id, state:'running', updatedAt:at, expiresAt:new Date(Date.now()+900000).toISOString(),
      message:'Проверяем dev.mognum.pro', progress:[{at,text:'PR #41 принят',url:'https://github.com/example/demo/pull/41'}] };
    return route.fulfill({ json:{run} });
  });
  await login(page,origin,'artur');
  await title(page,'Выпуск');
  assert.equal(page.url(),origin+'/#release/'+id);
  const check = action(page,'Проверить состав');
  const approve = action(page,'Подтвердить выпуск на dev и mognum.pro');
  const devOnly = page.getByRole('checkbox',{ name:'Только текущий dev' });
  const additional = page.getByLabel('Ветки без карточек',{ exact:true });
  assert.equal(await check.isDisabled(),true);
  await page.getByRole('link',{ name:'Выпуск',exact:true }).click();
  const start = page.getByRole('link',{ name:'Подготовить выпуск' });
  await start.waitFor();
  assert.equal(await approve.count(),0);
  assert.equal(await check.count(),0);
  await start.click();
  await check.waitFor();
  assert.equal(page.url(),origin+'/#release/'+id);
  await devOnly.check();
  await check.click();
  await title(page,'Состав выпуска');
  assert.deepEqual(plans[0],{id,branches:[]});
  assert.equal(await additional.count(),0);
  await devOnly.uncheck();
  assert.equal(await approve.count(),0);
  await page.getByRole('checkbox',{name:/T-200/}).check();
  await additional.fill(other);
  await check.click();
  await title(page,'Состав выпуска');
  assert.deepEqual(plans[1],{id,branches:[branch,other]});
  await page.getByText('Защищённые файлы',{exact:true}).waitFor();
  await page.getByRole('link',{name:'PR #41',exact:true}).waitFor();
  await page.getByText('4'.repeat(40),{exact:true}).waitFor();
  await page.getByText(/обновит dev\.mognum\.pro/).waitFor();
  const note = 'Проверил состав. Выпустить после успешного CI.';
  await page.getByRole('textbox',{name:'Причина решения',exact:true}).fill(note);
  const images = process.env.MOGNUM_SCREEN_DIR;
  if (images) {
    await mkdir(images,{ recursive:true });
    await page.evaluate(() => window.scrollTo(0,0));
    await page.screenshot({path:join(images,'Состав выпуска.png'),fullPage:true,animations:'disabled'});
  }
  await page.setViewportSize({width:320,height:740});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  try {
    await Promise.all([page.waitForRequest(api+'approve'), approve.click()]);
    assert.equal(await approve.isDisabled(),true);
  } finally { pending.resolve(); }
  await title(page,'Выпуск выполняется');
  assert.deepEqual(approvals,[{id,fingerprint,confirmed:true,note}]);
  await action(page,'Остановить выпуск').waitFor();
  await page.reload();
  await title(page,'Выпуск выполняется');
  assert.equal(await approve.count(),0);
  run = { ...run, state:'done', message:'Обе среды доступны', updatedAt:new Date().toISOString() };
  await title(page,'Выпуск завершён');
  assert.equal(await page.getByRole('link',{name:'mognum.pro',exact:true}).getAttribute('href'),'https://mognum.pro/');
  assert.equal(await action(page,'Остановить выпуск').count(),0);
  assert.equal(approvals.length,1);
  assert.deepEqual(errors,[]);
});
