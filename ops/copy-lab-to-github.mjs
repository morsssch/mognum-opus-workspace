import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

// The platform inserts only JSON data here when an owner downloads a snapshot.
const embedded = null; /* MOGNUM_SNAPSHOT */
const help = 'Снимок: node mognum-lab.mjs OWNER/REPO\n' +
  'Локальная сборка: node copy-lab-to-github.mjs OWNER/REPO --from КАТАЛОГ --lab ИМЯ\n' +
  'Нужны Node.js 24+, Git и право записи в выбранный GitHub-репозиторий.';
const maxBytes = 20 * 1024 * 1024;
const maxFiles = 256;

export async function collectBuild(folder) {
  const root = resolve(folder);
  if (!(await lstat(root)).isDirectory()) throw new Error('Нужен каталог готовой сборки.');
  const canonical = await realpath(root);
  const files = [];
  let total = 0;
  async function walk(prefix) {
    for (const entry of await readdir(join(root,prefix),{withFileTypes:true})) {
      const path = prefix + entry.name;
      if (entry.name.startsWith('.') || path.length > 240 || /[\\:\x00-\x1f]/.test(entry.name)) {
        throw new Error('В сборке есть скрытый файл или неподдерживаемый путь.');
      }
      const absolute = join(canonical,path);
      if (await realpath(absolute) !== absolute) throw new Error('В сборке обнаружена ссылка.');
      if (entry.isDirectory()) { await walk(path+'/'); continue; }
      if (!entry.isFile()) throw new Error('Поддерживаются только обычные файлы.');
      const size = (await lstat(absolute)).size;
      if (files.length >= maxFiles || (total += size) > maxBytes) throw new Error('Сборка превышает лимит платформы.');
      const bytes = await readFile(absolute);
      if (bytes.length !== size) throw new Error('Сборка изменилась во время чтения.');
      files.push({path, data:bytes.toString('base64')});
    }
  }
  await walk('');
  files.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (!files.some(f => f.path === 'index.html' && f.data)) throw new Error('В сборке нужен index.html.');
  const hash = createHash('sha256');
  for (const {path,data} of files) {
    const bytes = Buffer.from(data,'base64');
    hash.update(path+'\0'+bytes.length+'\0').update(bytes);
  }
  return {files, revision:hash.digest('hex')};
}

export function githubRemote(repository) {
  const match = /^(?:https:\/\/github\.com\/)?([a-z\d][a-z\d-]*\/[a-z\d._-]+?)\/?$/i.exec(repository);
  const slug = match?.[1].replace(/\.git$/i,'');
  if (!slug || /\/(?:\.|\.\.|)$/.test(slug)) throw new Error('Укажите репозиторий в формате OWNER/REPO.');
  return 'https://github.com/'+slug+'.git';
}

export async function pushSnapshot({lab,files,revision},remote) {
  if (!/^[a-z][a-z0-9-]*$/.test(lab)) throw new Error('Неверное имя лаборатории.');
  const ref = 'refs/heads/lab/'+lab;
  const marker = 'Mognum-Lab: '+lab;
  const dir = await mkdtemp(join(tmpdir(),'mognum-lab-git-'));
  const env = {...process.env};
  // A caller can start the utility in a hook or IDE with its own index and object database.
  for (const key of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_QUARANTINE_PATH','GIT_NAMESPACE','GIT_SHALLOW_FILE']) delete env[key];
  const git = (args,input) => execFileSync('git',args,{cwd:dir,input,windowsHide:true,
    env,stdio:['pipe','pipe','inherit'],maxBuffer:maxBytes+1024}).toString().trim();
  try {
    git(['init','--bare','--quiet']);
    const remoteHead = git(['ls-remote','--heads',remote,ref]);
    let parent;
    if (remoteHead) {
      git(['fetch','--quiet','--depth=1',remote,ref]);
      parent = git(['rev-parse','FETCH_HEAD']);
      if (!git(['log','-1','--format=%B',parent]).split('\n').includes(marker)) {
        throw new Error('Ветка lab/'+lab+' уже занята сторонним коммитом. Выберите другой репозиторий.');
      }
    }
    const index = [];
    for (const {path,data} of files) {
      const oid = git(['hash-object','-w','--stdin'],Buffer.from(data,'base64'));
      index.push('100644 '+oid+'\t'+path+'\0');
    }
    git(['update-index','-z','--index-info'],index.join(''));
    const tree = git(['write-tree']);
    if (parent && tree === git(['rev-parse',parent+'^{tree}'])) return false;
    const commit = git(['-c','user.name=MOGNUM OPUS','-c','user.email=lab@users.noreply.github.com',
      'commit-tree',tree,...(parent ? ['-p',parent] : []),'-m','Лаборатория '+lab+' · '+revision.slice(0,12),'-m',marker]);
    git(['push',remote,commit+':'+ref]);
    return true;
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:3}); }
}

async function main() {
  const {values,positionals} = parseArgs({options:{
    from:{type:'string'},lab:{type:'string'},help:{type:'boolean'},
  },allowPositionals:true});
  if (values.help || !positionals.length) return console.log(help);
  if (positionals.length !== 1) throw new Error(help);
  const remote = githubRemote(positionals[0]);
  let snapshot = embedded;
  if (!snapshot) {
    if (!values.from || !values.lab) throw new Error(help);
    snapshot = {lab:values.lab,...await collectBuild(values.from)};
  } else if (values.from || values.lab) throw new Error('В скачанном снимке уже указана лаборатория.');
  const changed = await pushSnapshot(snapshot,remote);
  console.log((changed ? 'Копия сохранена' : 'Копия уже актуальна')+' · '+remote.slice(0,-4)+'/tree/lab/'+snapshot.lab);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
