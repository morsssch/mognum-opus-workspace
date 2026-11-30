import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hashPattern = /^[a-f0-9]{64}$/;
const publicDir = 'mognum-builds';
export const limits = Object.freeze({maxFiles:256, maxBytes:20*1024*1024});
function problem(status,message) { throw Object.assign(new Error(message), {status}); }
function entry(revision) {
  const href = './'+publicDir+'/'+revision+'/index.html';
  return '<!doctype html>\n<!-- mognum-lab '+revision+' -->\n<html lang="ru"><meta charset="utf-8">'+
    '<title>Лаборатория MOGNUM OPUS</title><meta http-equiv="refresh" content="0;url='+href+'">'+
    '<a href="'+href+'">Открыть сборку</a></html>\n';
}
export function readPublication(root) {
  const path = join(root,'index.html');
  const info = lstatSync(path,{throwIfNoEntry:false});
  if (!info) return 'empty';
  if (info.isFile() && info.size < 1024) {
    const body = readFileSync(path,'utf8');
    const revision = body.match(/<!-- mognum-lab ([a-f0-9]{64}) -->/)?.[1];
    if (revision && body === entry(revision)) return revision;
  }
  problem(409,'В корне уже есть ручная публикация. Её должен перенести администратор.');
}

function decode(files) {
  if (!Array.isArray(files) || !files.length || files.length > limits.maxFiles) problem(400,'Передайте 1–256 файлов сборки.');
  const paths = new Map(), contents = new Map();
  let total = 0;
  for (const {path,data} of files) {
    const components = path.split('/');
    if (path.length > 240 || components.some(part => !part || part.startsWith('.') || /[. ]$/.test(part) ||
      /[<>:"|?*\\\x00-\x1f\x7f]/.test(part) || /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])([.]|$)/i.test(part) ||
      part !== part.normalize('NFC'))) problem(400,'Нужны относительные пути к обычным файлам сборки.');
    let prefix = '';
    for (const component of components) {
      prefix += (prefix ? '/' : '') + component;
      const key = prefix.toLowerCase(), file = prefix === path;
      const seen = paths.get(key);
      if (seen && (seen.path !== prefix || seen.file || file)) problem(400,'В сборке повторяются или конфликтуют пути.');
      paths.set(key,{path:prefix,file});
    }
    if (data.length > Math.ceil(limits.maxBytes/3)*4) problem(413,'Сборка превышает 20 МиБ.');
    const bytes = Buffer.from(data,'base64');
    total += bytes.length;
    if (total > limits.maxBytes) problem(413,'Сборка превышает 20 МиБ.');
    if (bytes.toString('base64') !== data) problem(400,'Содержимое файла должно быть в формате base64.');
    contents.set(path,bytes);
  }
  if (!contents.get('index.html')?.length) problem(400,'В корне сборки нужен непустой index.html.');
  const hash = createHash('sha256');
  for (const path of [...contents.keys()].sort()) {
    const bytes = contents.get(path);
    hash.update(path+'\0'+bytes.length+'\0').update(bytes);
  }
  return {contents,revision:hash.digest('hex')};
}

function ensureDir(path,mode) {
  try { mkdirSync(path,{mode}); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!lstatSync(path).isDirectory()) problem(409,'Путь публикации занят.');
  }
}

// All paths below root are server-owned except the validated names inside a fresh staging directory.
export function writePublication(root,{expectedRevision,files}) {
  const {contents,revision} = decode(files);
  if (expectedRevision !== 'empty' && !hashPattern.test(expectedRevision)) problem(400,'Укажите ревизию из get_my_lab.');
  const privateDir = join(root,'.mognum-publisher');
  const builds = join(root,publicDir);
  ensureDir(privateDir,0o700);
  // SQLite supplies a crash-released cross-process lock on both Linux and Windows.
  const lockFile = join(privateDir,'lock.sqlite');
  for (const suffix of ['', '-journal', '-shm', '-wal']) {
    const stat=lstatSync(lockFile+suffix,{throwIfNoEntry:false});
    if (stat && !stat.isFile()) problem(409,'Некорректный файл блокировки лаборатории.');
  }
  const lock = new DatabaseSync(lockFile);
  let stage, temporaryIndex;
  try {
    try { lock.exec('BEGIN IMMEDIATE'); } catch (error) {
      if (error.errcode === 5) problem(409,'Уже идёт публикация в эту лабораторию.');
      throw error;
    }
    const current = readPublication(root);
    if (current !== revision && current !== expectedRevision) {
      problem(409,'Появилась другая сборка. Сначала прочитайте актуальную ревизию.');
    }
    const marker = join(privateDir,'managed');
    const markInfo = lstatSync(marker,{throwIfNoEntry:false});
    if (!markInfo) {
      if (readdirSync(privateDir).some(name=>!['lock.sqlite','lock.sqlite-journal'].includes(name))) {
        problem(409,'Служебное имя лаборатории уже используется.');
      }
      if (lstatSync(builds,{throwIfNoEntry:false})) problem(409,'Каталог mognum-builds уже занят. Обратитесь к администратору.');
      writeFileSync(marker,'1',{flag:'wx',mode:0o600});
    } else if (!markInfo.isFile() || markInfo.size !== 1 || readFileSync(marker,'utf8') !== '1') {
      problem(409,'Неизвестный формат каталога лаборатории.');
    }
    ensureDir(builds,0o755);
    // Inside this reserved directory only our content-addressed, immutable versions are collected.
    for (const item of readdirSync(privateDir,{withFileTypes:true})) {
      if (item.isDirectory() && /^stage-[a-zA-Z0-9]+$/.test(item.name)) rmSync(join(privateDir,item.name),{recursive:true});
      if (item.isFile() && /^entry-[0-9a-f-]{36}$/.test(item.name)) rmSync(join(privateDir,item.name));
    }
    const release = join(builds,revision);
    const existing = lstatSync(release,{throwIfNoEntry:false});
    if (existing && !existing.isDirectory()) problem(409,'Путь версии занят.');
    if (existing && current === revision) return {revision};
    if (!existing) {
      stage = mkdtempSync(join(privateDir,'stage-'));
      for (const [path,bytes] of contents) {
        const dest = join(stage,path);
        mkdirSync(dirname(dest),{recursive:true,mode:0o755});
        writeFileSync(dest,bytes,{flag:'wx',mode:0o644});
      }
      // mkdtemp creates a private directory; Caddy needs search permission after promotion.
      chmodSync(stage,0o755);
      renameSync(stage,release);
      stage = undefined;
    }
    temporaryIndex = join(privateDir,'entry-'+randomUUID());
    writeFileSync(temporaryIndex,entry(revision),{flag:'wx',mode:0o644});
    renameSync(temporaryIndex,join(root,'index.html'));
    temporaryIndex = undefined;
    for (const item of readdirSync(builds,{withFileTypes:true})) {
      if (item.isDirectory() && hashPattern.test(item.name) && item.name !== current && item.name !== revision) {
        rmSync(join(builds,item.name),{recursive:true});
      }
    }
    return {revision};
  } finally {
    try {
      if (stage) rmSync(stage,{recursive:true,force:true});
      if (temporaryIndex) rmSync(temporaryIndex,{force:true});
    } finally { lock.close(); }
  }
}
