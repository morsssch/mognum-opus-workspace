import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { limits, readPublication, writePublication } from '../lib/lab-files.mjs';
import { activeUpload } from '../lib/lab-upload.mjs';
import { createLabs } from '../lib/labs.mjs';
import { createMcp } from '../lib/mcp.mjs';

const MiB = 1024*1024;
const file = (path,bytes) => ({path,data:Buffer.from(bytes).toString('base64')});
const index = file('index.html','x');
const start = () => ({expectedRevision:'empty', uploadId:randomUUID(), part:0, final:false, files:[index]});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'mognum-lab-parts-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const root = join(dir,'artur');
  mkdirSync(root);
  const spool = join(root,'.mognum-publisher','upload.bin');
  const write = args => writePublication(root,args);
  const current = () => readPublication(root);
  return {dir,root,spool,write,current};
}

test('MCP принимает большой файл частями, сохраняет старую сборку до проверки хеша и повторяет ответы', async t => {
  const {dir,root,spool,write,current} = fixture(t);
  const {revision:base} = write({expectedRevision:'empty',files:[file('index.html','before')]});
  const actor = {id:'artur',access:'agent'};
  const client = () => {
    const labs = createLabs(dir,{artur:'artur'});
    t.after(() => labs.dispose());
    const rpc = createMcp({},'http://localhost',null,[],labs);
    return async (args,failed=false) => {
      const {result} = await rpc(actor,{jsonrpc:'2.0',id:1,method:'tools/call',
        params:{name:args?'publish_my_lab':'get_my_lab',arguments:args ?? {}}});
      assert.equal(!!result.isError,failed,result.content[0].text);
      if (!failed) return JSON.parse(result.content[0].text);
    };
  };
  const call = client();
  assert.deepEqual(await call(),{url:'https://artur.mognum.pro/',revision:base,
    maxBytes:1024*MiB,maxFiles:4096,maxChunkBytes:12*MiB,maxSingleBytes:20*MiB});
  const path = 'assets/data.bin', first = Buffer.alloc(12*MiB,84), last = Buffer.alloc(9*MiB,77);
  const size = first.length+last.length;
  const revision = createHash('sha256').update(path+'\0'+size+'\0').update(first).update(last)
    .update('index.html\0'+'1\0x').digest('hex');
  const uploadId = randomUUID();
  const chunk = {uploadId,expectedRevision:base,part:0,final:false,files:[{...file(path,first),offset:0,size}]};
  const next = await call(chunk);
  assert.equal(next.nextPart,1);
  assert.deepEqual(await call(chunk),next);
  assert.equal(current(),base);
  assert.equal((await call()).activeUpload.uploadId,uploadId);
  assert.equal(statSync(spool).size,first.length);
  appendFileSync(spool,'partial write from an interrupted worker');
  const finish = {uploadId,expectedRevision:base,part:1,final:true,buildRevision:revision,
    files:[{...file(path,last),offset:first.length,size},index]};
  await call({...finish,buildRevision:'a'.repeat(64)},true);
  assert.equal(current(),base);
  const resume = client();
  const published = await resume(finish);
  assert.equal(published.revision,revision);
  assert.equal(current(),revision);
  assert.equal(statSync(join(root,'mognum-builds',revision,path)).size,size);
  assert.equal(readFileSync(join(root,'mognum-builds',base,'index.html'),'utf8'),'before');
  assert.equal(existsSync(spool),false);
  assert.equal((await resume()).activeUpload,undefined);
  assert.deepEqual(await resume(finish),published);
  await resume({...finish,files:[index]},true);
  await resume({...chunk,files:[index],uploadId:randomUUID()},true);
  assert.equal(current(),revision);
});

test('порядок, чужой идентификатор, параллельная публикация, отмена и истечение сессии', t => {
  const {root,write,spool,current} = fixture(t);
  const first = start();
  write(first);
  const abort = {expectedRevision:'empty',uploadId:first.uploadId,abort:true,files:[]};
  for (const request of [start(),{...first,part:2},{...first,files:[file('index.html','other')]},
    {...abort,uploadId:randomUUID()},{expectedRevision:'empty',files:[index]}]) {
    assert.throws(() => write(request),{status:409});
  }
  assert.equal(current(),'empty');
  assert.equal(activeUpload(root,current()).nextPart,1);
  assert.deepEqual(write(abort),write(abort));
  assert.equal(existsSync(spool),false);
  write(start());
  const clock = t.mock.method(Date,'now',() => 0);
  const expiry = activeUpload(root,current()).expiresAt;
  clock.mock.mockImplementation(() => expiry+1);
  write(null);
  assert.equal(activeUpload(root,current()),undefined);
  assert.equal(existsSync(spool),false);
  assert.equal(current(),'empty');
});

test('пути, регистр, смещение и полный размер проверяются между запросами', t => {
  const {write,current,spool} = fixture(t);
  const first = {...start(),files:[index,{...file('pkg/main.mjs','a'),offset:0,size:2}]};
  write(first);
  const last = {...first.files[1],offset:1};
  const finish = files => write({...first,part:1,final:true,files});
  for (const files of [[index],[{...last,size:3}],[{...last,offset:2}],[{...last,data:'!!!!'}],
    [last,file('Pkg/file','')],[last,file('pkg','')],[last,file('pkg/main.mjs','')],
    [last,file('../index.html','')],[last,file('.mognum-publisher/x','')],[last,file('x\\y','')],
    [last,file('index.html/sub','')],[last,file('y/\ud800.txt','')],[last,file('cOn.txt','')]]) {
    assert.throws(() => finish(files),e => [400,409].includes(e.status));
  }
  assert.equal(current(),'empty');
  assert.equal(statSync(spool).size,2);
  assert.equal(finish([last,file('empty','')]).revision,current());
});

test('лимиты относятся к декодированным данным сборки, части, превью и прежней форме вызова', t => {
  const {write,current} = fixture(t);
  const first = start();
  for (const request of [
    {...first,files:[index,{...file('x','a'),offset:0,size:limits.maxBytes}]},
    {...first,files:[file('chunk',Buffer.alloc(limits.maxChunkBytes+1))]},
    {...first,files:[file('lab-preview.jpg',Buffer.alloc(MiB+1))]},
    {expectedRevision:'empty',files:[file('index.html',Buffer.alloc(limits.maxSingleBytes+1))]},
  ]) assert.throws(() => write(request),{status:413});
  write(first);
  const tooMany = Array.from({length:4096},(_,i) => file('f'+i,''));
  assert.throws(() => write({...first,part:1,final:true,files:tooMany}),{status:413});
  assert.equal(current(),'empty');
  const {revision} = write({...first,part:1,final:true,files:[file('empty','')]});
  assert.equal(write({expectedRevision:revision,files:[index,file('empty','')]}).revision,revision);
});

// Explicit opt-in for machines with at least 2 GiB free in the temporary directory.
if (process.env.MOGNUM_FULL_LAB_TEST === '1') test('ровно 1 ГиБ и 4096 файлов с проверкой SHA-256', t => {
  const {write,root,current} = fixture(t);
  const first = start();
  const empty = Array.from({length:4094},(_,i) => file('f'+i,''));
  write({...first,files:[index,...empty]});
  const size = limits.maxBytes-1;
  const hash = createHash('sha256').update('data.bin\0'+size+'\0');
  const bytes = Buffer.alloc(limits.maxChunkBytes,71);
  let part = 0;
  for (let offset=0;offset<size;offset+=bytes.length) {
    const chunk = bytes.subarray(0,Math.min(bytes.length,size-offset));
    hash.update(chunk);
    const final = offset+chunk.length===size;
    if (final) {
      for (const path of empty.map(e => e.path).sort()) hash.update(path+'\0'+'0\0');
      hash.update('index.html\0'+'1\0x');
    }
    const buildRevision = final ? hash.digest('hex') : undefined;
    const reply = write({...first,part:++part,final,buildRevision,
      files:[{...file('data.bin',chunk),offset,size}]});
    if (final) assert.equal(reply.revision,buildRevision);
    else assert.equal(current(),'empty');
  }
  assert.equal(statSync(join(root,'mognum-builds',current(),'data.bin')).size,size);
});
