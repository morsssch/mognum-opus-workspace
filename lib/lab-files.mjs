import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { problem, receiveUpload } from './lab-upload.mjs';
export { limits } from './lab-upload.mjs';

const hashPattern = /^[a-f0-9]{64}$/;
const publicDir = 'mognum-builds';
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

function ensureDir(path,mode) {
  try { mkdirSync(path,{mode}); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!lstatSync(path).isDirectory()) problem(409,'Путь публикации занят.');
  }
}

// All paths below root are server-owned except the validated names inside a fresh staging directory.
export function writePublication(root,request) {
  const privateDir = join(root,'.mognum-publisher');
  const builds = join(root,publicDir);
  if (!request && (!lstatSync(privateDir,{throwIfNoEntry:false})?.isDirectory() ||
    !lstatSync(join(privateDir,'managed'),{throwIfNoEntry:false})?.isFile())) return {};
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
    return receiveUpload(privateDir,current,request,materialize => {
      stage = mkdtempSync(join(privateDir,'stage-'));
      const revision = materialize(stage);
      if (readPublication(root) !== current) problem(409,'Во время загрузки изменилась публикация.');
      const release = join(builds,revision);
      const existing = lstatSync(release,{throwIfNoEntry:false});
      if (existing && !existing.isDirectory()) problem(409,'Путь версии занят.');
      if (existing && current === revision) return {revision};
      if (!existing) {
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
    });
  } finally {
    try {
      if (stage) rmSync(stage,{recursive:true,force:true});
      if (temporaryIndex) rmSync(temporaryIndex,{force:true});
    } finally { lock.close(); }
  }
}
