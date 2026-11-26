import { backup, DatabaseSync } from 'node:sqlite';
import { closeSync, existsSync, openSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const [src,dst] = process.argv.slice(2).map(path => resolve(path));
if (!src || !dst || src === dst || !existsSync(src)) {
  console.error('Укажите существующую базу и путь к новой копии.');
  process.exitCode = 1;
} else {
  let reserved = false;
  let db;
  let copy;
  try {
    closeSync(openSync(dst,'wx',0o600));
    reserved = true;
    db = new DatabaseSync(src,{readOnly:true});
    await backup(db,dst);
    copy = new DatabaseSync(dst,{readOnly:true});
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('SQLite не подтвердил целостность копии.');
    console.log('Копия создана и проверена.');
  } catch (error) {
    if (reserved) unlinkSync(dst);
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    copy?.close();
    db?.close();
  }
}
