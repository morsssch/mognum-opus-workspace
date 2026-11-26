import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openStore } from '../lib/core.mjs';

test('резервная копия включает WAL, проверяется и не перезаписывается повторно',async t => {
  const dir=await mkdtemp(join(tmpdir(),'mognum-backup-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const from=join(dir,'workspace.db');
  const to=join(dir,'backup.db');
  const first=openStore(from);
  try {
    first.run('INSERT INTO settings VALUES(?,?)','probe',JSON.stringify({version:1}));
    const backup=()=>spawnSync(process.execPath,['ops/backup.mjs',from,to],{encoding:'utf8'});
    const result=backup();
    assert.equal(result.status,0,result.stderr);
    first.run('UPDATE settings SET data=? WHERE id=?',JSON.stringify({version:2}),'probe');
    assert.equal(backup().status,1);
    const restored=openStore(to);
    try { assert.deepEqual(JSON.parse(restored.get('SELECT data FROM settings WHERE id=?','probe').data),{version:1}); }
    finally { restored.db.close(); }
  } finally { first.db.close(); }
});
