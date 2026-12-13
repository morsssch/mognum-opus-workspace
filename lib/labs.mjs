import { spawn } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, imageContentType, slug } from './core.mjs';
import { limits, readPublication } from './lab-files.mjs';
import { activeUpload } from './lab-upload.mjs';
import { collectBuild } from '../ops/copy-lab-to-github.mjs';

const roster = new Map(Object.entries({
  artur:'Артур', nikita:'Никита', ivan:'Иван', slava:'Слава', andrey:'Андрей', dima:'Дима',
}));
const worker = fileURLToPath(new URL('../ops/lab-worker.mjs', import.meta.url));
const fileModule = fileURLToPath(new URL('./lab-files.mjs', import.meta.url));
const uploadModule = fileURLToPath(new URL('./lab-upload.mjs', import.meta.url));
const address = lab => 'https://' + lab + '.mognum.pro/';

function runWorker(dir,input) {
  return new Promise((resolve,reject) => {
    // The worker receives a single verified directory, no credentials and no authority over siblings.
    const child = spawn(process.execPath, ['--permission','--allow-fs-read='+worker,'--allow-fs-read='+fileModule,
      '--allow-fs-read='+uploadModule,
      '--allow-fs-read='+dir,'--allow-fs-write='+dir,worker], {
      cwd:dir,env:{},stdio:['pipe','pipe','ignore'],windowsHide:true,timeout:input?.final ? 180_000 : 60_000,
    });
    let output='';
    child.stdout.setEncoding('utf8').on('data',chunk => { output += chunk; });
    child.stdin.on('error',() => {}); // A worker that exits early also closes its input.
    child.on('error',reject);
    child.on('close',code => {
      if (code !== 0) return reject(new Error('Процесс публикации остановился.'));
      try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

export function createLabs(root, bindings = {}) {
  const owners = new Map(Object.entries(bindings));
  if ((root && !isAbsolute(root)) || (owners.size && !root) || new Set(owners.values()).size !== owners.size ||
      [...owners].some(([member, lab]) => !slug(member) || !roster.has(lab))) {
    throw new Error('Проверьте LAB_SITES_ROOT и LAB_MEMBERS: каждому логину соответствует одна отдельная лаборатория.');
  }
  const busy = new Set();
  function directory(lab) {
    if (!lstatSync(root,{throwIfNoEntry:false})?.isDirectory()) fail(503,'Каталог лабораторий не подготовлен.');
    const path = join(realpathSync(root), lab);
    if (!lstatSync(path,{throwIfNoEntry:false})?.isDirectory() || realpathSync(path) !== path) {
      fail(503,'Каталог лаборатории не подготовлен.');
    }
    return path;
  }
  function own(actor) {
    const lab = owners.get(actor.id);
    if (actor.access !== 'agent' || !lab) fail(403,'Для этого ключа нет доступа к публикации.');
    return lab;
  }
  // Sweeps use the same per-lab worker and lock. An abandoned upload must expire
  // even when its owner never sends another request. Retry a busy site next sweep.
  const sweep = owners.size && setInterval(async () => {
    for (const lab of owners.values()) {
      if (busy.has(lab)) continue;
      try {
        const dir = directory(lab);
        const privateDir = join(dir,'.mognum-publisher');
        if (lstatSync(privateDir,{throwIfNoEntry:false})?.isDirectory() &&
          (lstatSync(join(privateDir,'upload.bin'),{throwIfNoEntry:false}) ||
           lstatSync(join(privateDir,'upload.json'),{throwIfNoEntry:false})) &&
          !activeUpload(dir,readPublication(dir))) {
          await runWorker(dir,null);
        }
      } catch { /* Missing/unavailable labs must not stop other owners' cleanup. */ }
    }
  },15*60*1000).unref();
  // Snapshots are supplied by the publishing client. Never render a member's game in the platform process.
  function preview(lab) {
    if (!root || !roster.has(lab)) return {published:null};
    try {
      const dir = directory(lab);
      let release = dir;
      try {
        const revision = readPublication(dir);
        if (revision === 'empty') return {published:false};
        release = join(dir,'mognum-builds',revision);
      } catch (error) {
        if (error.status !== 409) throw error;
        // A manually managed lab may supply the same thumbnail alongside its index.
      }
      const file = join(release,'lab-preview.jpg');
      const stat = lstatSync(file,{throwIfNoEntry:false});
      if (!stat?.isFile() || !stat.size || stat.size > 1024*1024 || realpathSync(file) !== file) return {published:true};
      const version = release === dir ? stat.mtimeMs+'-'+stat.size : release.slice(-64);
      return {published:true,file,version};
    } catch { return {published:null}; }
  }
  return {
    dispose() { if (sweep) clearInterval(sweep); },
    links(member) {
      return [...roster].map(([lab,name]) => {
        const shot = preview(lab);
        return {name,url:address(lab),mine:owners.get(member) === lab,published:shot.published,
          preview:shot.file ? '/api/labs/'+lab+'/preview?v='+shot.version : null};
      });
    },
    async snapshot(member) {
      const lab = owners.get(member);
      if (!lab) fail(403,'К вашему аккаунту не привязана лаборатория.');
      const dir = directory(lab);
      let revision;
      try { revision = readPublication(dir); } catch (error) {
        // A manually managed public root can be exported only as a clean static build.
        if (error.status !== 409 || lstatSync(join(dir,'mognum-builds'),{throwIfNoEntry:false})) throw error;
      }
      if (revision === 'empty') fail(404,'Лаборатория ещё пуста.');
      const folder = revision ? join(dir,'mognum-builds',revision) : dir;
      try {
        if (realpathSync(folder) !== folder) fail(409,'Каталог сборки изменился.');
        const build = await collectBuild(folder);
        if (revision && build.revision !== revision) fail(409,'Сборка изменилась во время чтения.');
        return {lab,...build};
      } catch {
        fail(409,'Не удалось собрать полный снимок. Повторите скачивание или используйте свою локальную сборку.');
      }
    },
    screenshot(lab,version) {
      const shot = preview(lab);
      if (!shot.file || shot.version !== version) fail(404,'Снимок недоступен.');
      const data = readFileSync(shot.file);
      if (imageContentType(data) !== 'image/jpeg') fail(404,'Снимок недоступен.');
      return data;
    },
    enabled:actor => actor.access === 'agent' && owners.has(actor.id),
    inspect(actor) {
      const lab = own(actor);
      const dir = directory(lab);
      const revision = readPublication(dir);
      const upload = activeUpload(dir,revision);
      return {url:address(lab), revision, ...limits, ...(upload ? {activeUpload:upload} : {})};
    },
    async publish(actor, input) {
      const lab = own(actor);
      if (busy.has(lab)) fail(409,'Уже идёт публикация в эту лабораторию.');
      const dir = directory(lab);
      busy.add(lab);
      try {
        const reply = await runWorker(dir,input);
        if (reply.error) fail(reply.status,reply.error);
        return {url:address(lab), ...reply};
      } finally { busy.delete(lab); }
    },
  };
}
