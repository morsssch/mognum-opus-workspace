import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isIP } from 'node:net';
import { checkPassword, fail, hash, imageContentType, need, now, openStore, packPassword, secret, str, tech } from './lib/core.mjs';
import { createWorkspace } from './lib/workspace.mjs';
import { personalReleases } from './lib/personal-release.mjs';
import { createSync, githubApi } from './lib/github.mjs';
import { createMcp } from './lib/mcp.mjs';
import { createLabs } from './lib/labs.mjs';
import launch from './landing/release.json' with {type:'json'};
import { mcpGuidePath } from './src/shared/lib/task-prompts.mjs';

const cookies = value => /(?:^|;\s*)mognum_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(value ?? '')?.[1];
const clientRoot = new URL('./dist/client/', import.meta.url);
const guides = {
  [mcpGuidePath]: './docs/ДЛЯ-АГЕНТА.md',
  '/templates/game/AGENTS.md': './templates/game/AGENTS.md',
};
const mime = { '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml' };
function loadClient() {
  try {
    const assets = readdirSync(new URL('assets/', clientRoot), { withFileTypes:true }).flatMap(file => {
      const type = mime[file.name.slice(file.name.lastIndexOf('.'))];
      if (!file.isFile() || !type || !/^[a-zA-Z0-9_.-]+$/.test(file.name)) return [];
      const path = 'assets/' + file.name;
      return [['/' + path, { type, content:readFileSync(new URL(path,clientRoot)) }]];
    });
    return Object.fromEntries([['/', { type:'text/html', content:readFileSync(new URL('index.html',clientRoot)) }], ...assets]);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('Клиент не собран. Выполните npm ci и npm run build.', { cause:error });
  }
}

async function bytes(req, max) {
  const buffers = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) {
      req.resume();
      fail(413, 'Запрос слишком большой.');
    }
    buffers.push(chunk);
  }
  return Buffer.concat(buffers);
}
async function json(req, max = 180_000) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'Ожидается формат JSON.');
  let result;
  const raw = await bytes(req, max);
  try { result = JSON.parse(raw); } catch { fail(400,'Некорректный JSON.'); }
  if (!result || Array.isArray(result) || typeof result !== 'object') fail(400,'Ожидается JSON-объект.');
  return result;
}

export function assemble(opts) {
  const releaseAt = opts.releaseAt || launch.releaseAt;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(releaseAt) || !Number.isFinite(Date.parse(releaseAt))) {
    throw new Error('Для GAME_RELEASE_AT укажите дату и время ISO 8601 с часовым поясом.');
  }
  const { origin, host, repo, repoId, base, demo, dbPath, webhookSecret, github, intervals = true } = opts;
  const assets = loadClient();
  const publicAssets = new Map([
    ['/', ['index.html','text/html; charset=utf-8']], ['/clock.js',['clock.js','text/javascript; charset=utf-8']],
    ['/launch.css',['launch.css','text/css; charset=utf-8']], ['/favicon.png',['favicon.png','image/png']],
    ['/favicon.ico',['favicon.ico','image/x-icon']],
  ].map(([route,[file,type]]) => [route,{type,body:readFileSync(new URL('./landing/'+file,import.meta.url))}]));
  publicAssets.set('/release.json',{type:'application/json',body:JSON.stringify({releaseAt})});
  const secure = origin.startsWith('https:');
  if (opts.requireExistingDb) {
    const file = statSync(dbPath,{throwIfNoEntry:false});
    if (!file?.isFile() || !file.size) fail(503,'Файл рабочей базы отсутствует или пуст. Восстановите базу перед запуском.');
  }
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive:true, mode:0o700 });
  const store = openStore(dbPath);
  const { run, get, all, tx } = store;
  const workspace = createWorkspace(store, { repo, base, repoId });
  const binding = workspace.settings('projectBinding');
  if (binding && (binding.repoId !== repoId || binding.base !== base)) {
    store.db.close();
    fail(409,'База привязана к другому репозиторию или ветке. Укажите новый файл базы.');
  }
  if (!binding) workspace.putSetting('projectBinding',{repoId,base});
  const sync = createSync(store, workspace, github, webhookSecret);
  const personal = personalReleases({ store, workspace, sync, github });
  const labs = createLabs(opts.labSitesRoot,opts.labMembers);
  const rpc = createMcp(workspace, origin, sync, opts.required, labs);
  const bootstrap = get("SELECT id FROM members WHERE role='owner'");
  if (!bootstrap) {
    run("INSERT INTO members(id,name,role,github,password) VALUES('mors','Морс','owner',?,?)",
      opts.ownerGitHub || null, packPassword(opts.ownerPassword));
  }
  function actor(token, scope) {
    if (!token) fail(401, 'Сначала войдите в пространство.');
    const record = get(`SELECT m.id,m.name,m.role,m.github,t.scope,t.label FROM tokens t JOIN members m ON t.member=m.id
      WHERE t.hash=? AND t.expires>? AND m.active=1`, hash(token), Date.now());
    if (!record || (scope === 'human' ? record.scope !== 'human' : record.scope === 'human')) fail(401, 'Подключение недействительно.');
    return scope === 'human' ? record : { ...record, scope:'agent', access:record.scope };
  }
  function issue(member, scope, label, days) {
    const token = secret();
    run('INSERT INTO tokens VALUES(?,?,?,?,?,?)', hash(token), member, scope, label, now(), Date.now() + days * 86_400_000);
    return token;
  }
  const cookie = (value, age) => `mognum_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}` + (secure ? '; Secure' : '');
  const loginLimits = new Map();
  function login(req, input) {
    const forwardedIp = req.headers['x-real-ip'];
    const ip = opts.trustProxy && typeof forwardedIp === 'string' && isIP(forwardedIp) ? forwardedIp : req.socket.remoteAddress;
    const rate = loginLimits.get(ip);
    if (rate?.until > Date.now() && rate.errors >= 12) fail(429,'Слишком много попыток. Подождите две минуты.');
    const id = str(input.id, 'Логин', 60).toLowerCase();
    const record = get('SELECT * FROM members WHERE id=? AND active=1', id);
    const correct = checkPassword(input.password, record?.password);
    if (!record || !correct) {
      if (loginLimits.size > 2000) for (const [key,value] of loginLimits) if (value.until <= Date.now()) loginLimits.delete(key);
      loginLimits.set(ip, rate?.until > Date.now() ? { ...rate, errors:rate.errors+1 } : { until:Date.now()+120_000, errors:1 });
      fail(401, 'Проверьте логин и пароль.');
    }
    loginLimits.delete(ip);
    return issue(record.id, 'human', 'Браузер', 7);
  }
  const writeHeaders = {
    'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'self'; connect-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  };
  const finish = (res, status, body, headers = {}) => {
    res.writeHead(status, { ...writeHeaders, ...headers });
    res.end(body);
  };
  const send = (res, data, status = 200, headers = {}) => finish(res, status, JSON.stringify(data), { 'Content-Type':'application/json; charset=utf-8', ...headers });

  function taskAction(user, id, action, input) {
    if (!['approve','lead-approve','changes','handoff'].includes(action)) return workspace.changeTask(user,id,action,input);
    const task = workspace.task(id);
    if (!task.pr) fail(409,'К задаче пока не привязан PR.');
    return sync.refresh(task.pr.number).then(result => {
      if (result?.problem) fail(409,result.problem);
      return workspace.changeTask(user,id,action,input);
    });
  }
  async function handle(req,res) {
    const { method, headers } = req;
    if (headers.host === 'mognum.pro' && (origin === 'https://platform.mognum.pro' || demo)) {
      if (method !== 'GET' && method !== 'HEAD') return finish(res,405,'',{Allow:'GET, HEAD'});
      const item = publicAssets.get(new URL(req.url,'https://mognum.pro').pathname);
      if (!item) return finish(res,404,'');
      return finish(res,200,method === 'HEAD' ? undefined : item.body,{'Content-Type':item.type});
    }
    if (headers.host !== host) fail(421,'Используйте адрес, указанный при запуске приложения.');
    const requestUrl = new URL(req.url, origin);
    const path = requestUrl.pathname;
    if (method === 'GET' && path === '/guides/copy-lab-to-github.mjs') {
      return finish(res,200,readFileSync(new URL('./ops/copy-lab-to-github.mjs',import.meta.url)),{
        'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="copy-lab-to-github.mjs"',
      });
    }
    const asset = Object.hasOwn(assets,path) ? assets[path] : null;
    if (method === 'GET' && asset) return finish(res,200,asset.content,{
      'Content-Type':asset.type.startsWith('text/') ? asset.type+'; charset=utf-8' : asset.type,
      'Cache-Control':path === '/' ? 'no-store' : 'public, max-age=31536000, immutable'
    });
    if (method === 'GET' && Object.hasOwn(guides,path)) {
      return finish(res,200,readFileSync(new URL(guides[path],import.meta.url)),{
        'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-cache',
      });
    }
    if (method === 'GET' && path === '/health') return send(res,{ok:true});
    if (method === 'POST' && path === '/api/personal-release/runner') {
      if (headers.origin || headers.cookie) fail(403,'Только подписанные сообщения помощника.');
      return send(res,await personal.runner(await json(req,16_384)));
    }
    if (method === 'POST' && path === '/webhooks/github') {
      const result = sync.accept(headers,await bytes(req,2_000_000));
      return send(res,result,202);
    }
    if (path === '/mcp') {
      if (headers.origin && headers.origin !== origin) fail(403, 'Источник подключения не разрешён.');
      const supplied = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(headers.authorization ?? '')?.[1];
      actor(supplied,'agent');
      res.setHeader('Vary','Origin');
      if (method !== 'POST') return finish(res,405,'',{Allow:'POST'});
      const version = headers['mcp-protocol-version'];
      if (version && !['2025-03-26','2025-06-18','2025-11-25'].includes(version)) fail(400,'Версия MCP не поддерживается.');
      const payload = await json(req,30_000_000);
      const reply = await rpc(actor(supplied,'agent'),payload);
      return reply ? send(res,reply) : finish(res,202,'');
    }
    if (method === 'POST' && headers.origin !== origin) fail(403,'Источник запроса не совпал.');
    if (path === '/api/session' && method === 'GET') {
      const token = cookies(headers.cookie);
      const session = token ? (() => { try { return actor(token,'human'); } catch { return null; } })() : null;
      return send(res,{user:session,demo});
    }
    if (path === '/api/login' && method === 'POST') {
      const token = login(req,await json(req,6000));
      return send(res,{ok:true},200,{'Set-Cookie':cookie(token,604800)});
    }
    const token = cookies(headers.cookie);
    const user = actor(token,'human');
    const releaseAction = /^\/api\/personal-release\/(status|preview|approve|cancel)$/.exec(path)?.[1];
    if (releaseAction && method === (releaseAction==='status' ? 'GET' : 'POST')) {
      return send(res,await personal.human(user,releaseAction,method==='POST'?await json(req,12_000):{}));
    }
    if (method === 'GET' && path === '/api/me/lab/github-snapshot') {
      const snapshot = await labs.snapshot(user.id);
      const script = readFileSync(new URL('./ops/copy-lab-to-github.mjs',import.meta.url),'utf8');
      const body = script.replace('const embedded = null; /* MOGNUM_SNAPSHOT */',() => 'const embedded = '+JSON.stringify(snapshot)+';');
      return finish(res,200,body,{'Content-Type':'application/octet-stream',
        'Content-Disposition':'attachment; filename="mognum-lab.mjs"'});
    }
    const labPreview = /^\/api\/labs\/([a-z]+)\/preview$/.exec(path);
    if (method === 'GET' && labPreview) {
      return finish(res,200,labs.screenshot(labPreview[1],requestUrl.searchParams.get('v')),{
        'Content-Type':'image/jpeg','Cache-Control':'private, max-age=86400',
      });
    }
    if (path === '/api/logout' && method === 'POST') {
      run('DELETE FROM tokens WHERE hash=?',hash(token));
      return send(res,{ok:true},200,{'Set-Cookie':cookie('',0)});
    }
    if (path === '/api/state' && method === 'GET') {
      const tasks = workspace.tasks(), {inbox,manualEntries} = workspace.submissions(user);
      const body = JSON.stringify({
        user,demo,repo,base, origin, personalRelease:personal.allowed(user), people:workspace.people(), tasks, labs:labs.links(user.id), releaseAt,
        docs:workspace.list('doc'), docFolders:workspace.documentFolders(), inbox, manualEntries,
        orphans:tech(user) ? workspace.orphans() : [], sync:sync.state(),
        unseen:workspace.unseenCounts(user,inbox),
        unseenReviews:workspace.unseenReviews(user,tasks),
        latestRelease:workspace.settings('latestVerifiedRelease') ?? null,
        taskCategories:workspace.settings('taskCategories') ?? []
      });
      const etag = '"' + hash(body) + '"';
      if (headers['if-none-match']?.split(',').some(tag => ['*',etag].includes(tag.trim().replace(/^W\//,'')))) {
        return finish(res,304,undefined,{ ETag:etag });
      }
      return finish(res,200,body,{ 'Content-Type':'application/json; charset=utf-8', ETag:etag });
    }
    const documentExport = /^\/api\/documents\/(\d+)\/(\d+)\/markdown$/.exec(path);
    if (documentExport && method === 'GET') {
      const doc = workspace.read('doc',documentExport[1]);
      const version = doc.versions.find(item => item.rev === Number(documentExport[2]));
      if (!version) fail(404,'Утверждённая версия не найдена.');
      return finish(res,200,version.body,{'Content-Type':'text/markdown; charset=utf-8',
        'Content-Disposition':`attachment; filename="document-${doc.id}-v${version.rev}.md"`});
    }
    if (path === '/api/tokens' && method === 'GET') {
      return send(res,all("SELECT substr(hash,1,20) AS id,label,created,expires FROM tokens WHERE member=? AND scope!='human' AND expires>? ORDER BY created DESC",user.id,Date.now()));
    }
    if (path.startsWith('/api/files/') && method === 'GET') {
      const id = path.split('/').at(-1);
      const file = get('SELECT name,data FROM files WHERE id=?',id) ?? workspace.proposalFile(user,id);
      if (!file) fail(404,'Вложение не найдено.');
      if (requestUrl.searchParams.get('preview') === '1') {
        const type = imageContentType(file.data);
        if (!type) fail(415,'Для этого вложения доступно скачивание.');
        return finish(res,200,file.data,{'Content-Type':type,'Content-Disposition':'inline'});
      }
      return finish(res,200,file.data,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/'/g,'%27')});
    }
    if (method !== 'POST') fail(404,'Страница не найдена.');
    const input = await json(req,/^\/api\/tasks(?:$|\/\d+\/(?:attachments|result|comment)$)/.test(path) ? 30_000_000 : undefined);
    if (path === '/api/members') return send(res,workspace.addMember(user,input),201);
    const memberPath = /^\/api\/members\/([a-z0-9-]+)$/.exec(path);
    if (memberPath) return send(res,workspace.updateMember(user,memberPath[1],input));
    if (path === '/api/password') {
      const member = get('SELECT password FROM members WHERE id=?',user.id);
      if (!checkPassword(input.current,member.password)) fail(401,'Проверьте текущий пароль.');
      const password = packPassword(input.password);
      tx(() => {
        run('UPDATE members SET password=? WHERE id=?',password,user.id);
        run("DELETE FROM tokens WHERE member=? AND scope='human' AND hash!=?",user.id,hash(token));
      });
      return send(res,{ok:true});
    }
    if (path === '/api/tokens') {
      const count = get("SELECT count(*) AS n FROM tokens WHERE member=? AND scope!='human' AND expires>?",user.id,Date.now()).n;
      if (count >= 20) fail(409,'Сначала отзовите один из существующих ключей.');
      return send(res,{token:issue(user.id,'agent',str(input.label,'Название подключения',90,false) || 'Личный ключ',30),endpoint:origin+'/mcp',mode:'agent'},201);
    }
    if (path === '/api/tokens/revoke') {
      const id = need(input.id,typeof input.id === 'string' && /^[a-f0-9]{20}$/.test(input.id),'Неверный ключ.');
      run("DELETE FROM tokens WHERE substr(hash,1,20)=? AND member=? AND scope!='human'",id,user.id);
      return send(res,{ok:true});
    }
    if (path === '/api/inbox/unseen' && method === 'GET') {
      return send(res,workspace.unseenCounts(user));
    }
    if (path === '/api/inbox/seen' && method === 'POST') {
      const items = need(input.items,Array.isArray(input.items) && input.items.length <= 200,'Передайте до 200 записей.');
      const clean = items.map(item => {
        const kind = need(item?.kind,['task','result','document','review','mention','decision'].includes(item?.kind),'Неизвестный вид записи.');
        return { kind, ref:str(item?.ref,'Запись',64) };
      });
      return send(res,{ok:true,unseen:workspace.markSeen(user,clean)});
    }
    if (path === '/api/task-categories') return send(res,workspace.saveCategory(input));
    if (path === '/api/tasks') return send(res,workspace.createTask(user,input),201);
    const task = /^\/api\/tasks\/(\d+)\/(claim|release|assign|replace|edit|attachments|result|comment|handoff|approve|lead-approve|changes|archive|restore)$/.exec(path);
    if (task) return send(res,await taskAction(user,task[1],task[2],input));
    if (path === '/api/documents/manage') return send(res,workspace.manageDocuments(user,input));
    if (path === '/api/inbox') {
      need(input.type,input.type === 'document','Поставьте задачу на доске. Предложения задач приходят через MCP.');
      return send(res,workspace.propose(user,'document',input),201);
    }
    const entry = /^\/api\/inbox\/(\d+)\/resolve$/.exec(path);
    if (entry) return send(res,workspace.resolve(user,entry[1],input));
    if (path === '/api/github/reconcile') return send(res,await sync.reconcile());
    if (path === '/api/github/release') {
      if (!tech(user)) fail(403,'Проверку релиза запускает техответственный.');
      return send(res,await sync.release(input.tag));
    }
    if (path === '/api/github/refresh') {
      const result = await sync.refresh(input.number);
      return send(res,result ?? {});
    }
    if (path === '/api/github/link') {
      const { id } = workspace.task(input.taskId);
      const number = Number(input.number);
      const result = await sync.refresh(number,{taskId:id,by:user.id,reason:str(input.reason,'Почему этот PR относится к задаче',3000,false)});
      if (result?.problem) fail(409,result.problem);
      return send(res,result ?? {});
    }
    fail(404,'Действие не найдено.');
  }
  const server = createServer(async (req,res) => {
    try { await handle(req,res); }
    catch (error) {
      if (!error.status) console.error(error);
      if (!res.headersSent) send(res,{error:error.status ? error.message : 'Произошла ошибка. Повторите действие.'},error.status || 500);
    }
  });
  const timers = [];
  if (intervals && github) {
    let scanning = false;
    async function backgroundScan() {
      if (scanning) return;
      scanning = true;
      try {
        await sync.reconcile();
      } catch (error) {
        console.error('Сверка GitHub:',error.message);
      } finally {
        scanning = false;
      }
    }
    timers.push(setInterval(() => sync.work().catch(error => console.error('Очередь GitHub:',error.message)),700));
    timers.push(setInterval(backgroundScan,120_000));
    timers.push(setTimeout(backgroundScan,1200));
    timers.forEach(timer => timer.unref());
  }
  let closing;
  const close = () => closing ??= (async () => {
    labs.dispose();
    timers.forEach(clearTimeout);
    if (server.listening) await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
    await sync.drain();
    store.db.close();
  })();
  return { server,store,workspace,sync,close };
}

export function options(env = process.env) {
  const port = Number(env.PORT || 4780);
  need(port, Number.isInteger(port) && port > 0 && port < 65536, 'Некорректный порт.');
  const bind = env.BIND || '127.0.0.1';
  const origin = env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`;
  const target = new URL(origin);
  const loopback = ['127.0.0.1','localhost','[::1]'].includes(target.hostname);
  need(origin, target.origin === origin && (origin.startsWith('https://') || loopback && bind === '127.0.0.1'), 'Для сетевого запуска нужен публичный HTTPS-адрес.');
  const repo = env.GITHUB_REPO || 'MOGNUM-OPUS/mognum-opus-fishing';
  need(repo, /^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(repo), 'Укажите репозиторий в формате owner/name.');
  const base = env.GITHUB_BASE || 'develop';
  need(base, /^[a-z][a-z\d-]{1,35}$/.test(base) && base !== 'main', 'Укажите отдельную ветку интеграции.');
  const repoId = env.GITHUB_REPO_ID || '1464627655';
  const checksMode = env.GITHUB_CHECKS_MODE || 'ci';
  need(checksMode, ['ci','off'].includes(checksMode), 'GITHUB_CHECKS_MODE должен быть ci или off.');
  const required = checksMode === 'off' ? [] :
    (env.GITHUB_CHECKS || 'Workspace / verify').split(',').map(value => value.trim()).filter(Boolean);
  const webhookSecret = env.GITHUB_WEBHOOK_SECRET;
  if (env.GITHUB_TOKEN) {
    need(repoId, /^\d+$/.test(repoId), 'Укажите числовой ID репозитория.');
    need(webhookSecret, webhookSecret?.length >= 24, 'Укажите секрет GitHub webhook (не менее 24 символов).');
    need(required, checksMode === 'off' || required.length > 0, 'Укажите хотя бы одну обязательную проверку.');
  }
  const ownerGitHub = env.OWNER_GITHUB?.toLowerCase();
  if (ownerGitHub) need(ownerGitHub,/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/.test(ownerGitHub),'Проверьте GitHub-логин владельца.');
  const teamPlatform = origin === 'https://platform.mognum.pro';
  const labMembers = env.LAB_MEMBERS !== undefined ? JSON.parse(env.LAB_MEMBERS || '{}') :
    teamPlatform ? {artur:'artur',mors:'nikita',vanya:'ivan',slava:'slava',andrey:'andrey',dima:'dima'} : {};
  return {
    origin, host:target.host, bind, port, repo, repoId, base, required,
    labSitesRoot:env.LAB_SITES_ROOT ?? (teamPlatform ? '/srv/mognum-dev/sites' : undefined), labMembers,
    releaseAt:env.GAME_RELEASE_AT,
    requireExistingDb:env.REQUIRE_EXISTING_DB === '1', trustProxy:env.TRUST_PROXY === '1',
    webhookSecret, ownerGitHub, ownerPassword:env.OWNER_PASSWORD, dbPath:resolve(env.DB_PATH || '.local/workspace.sqlite'),
    github:env.GITHUB_TOKEN ? githubApi({repo,token:env.GITHUB_TOKEN,base,required,checksApp:env.GITHUB_CHECKS_APP || 'github-actions'}) : null
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.umask(0o077);
  const config = options();
  if (process.argv[2] === '--init-db') {
    if (statSync(config.dbPath,{throwIfNoEntry:false})) fail(409,'Рабочая база уже существует.');
    const app = assemble({ ...config, requireExistingDb:false, intervals:false });
    await app.close();
    console.log('Рабочая база создана.');
  } else {
    const app = assemble(config);
    app.server.listen(config.port,config.bind,() => console.log(`MOGNUM OPUS · ${config.origin}`));
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => app.close().catch(error => { console.error(error); process.exitCode = 1; }));
  }
}
