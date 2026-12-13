import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { limits, readPublication, writePublication } from '../lib/lab-files.mjs';
import { abortUpload, publishBuild } from '../ops/lab-upload.mjs';
import { publishLab } from '../ops/publish-lab.mjs';

const url = 'https://demo.invalid/', revision = 'empty';
const lab = {url,revision,...limits};
const tiny = {...lab,maxSingleBytes:9,maxChunkBytes:6};
const quiet = {warn:() => {}};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'mognum-lab-client-'));
  t.after(() => rm(root,{force:true,recursive:true,maxRetries:3}));
  const folder = join(root,'dist'), site = join(root,'sandbox');
  await mkdir(folder);
  await mkdir(site);
  await writeFile(join(folder,'index.html'),'ДВ');
  const accept = args => ({url,...writePublication(site,args)});
  return {folder,site,accept};
}

test('малую сборку получает и прежний сервер, размер и порядок учитывают снимок', async t => {
  const {folder,site,accept} = await fixture(t);
  const old = {url,revision,maxFiles:256,maxBytes:20*1024*1024};
  const jpeg = Buffer.from([255,216,255,217]);
  const published = await publishBuild(folder,old,args => {
    assert.deepEqual(args,{expectedRevision:revision,files:[
      {path:'index.html',data:Buffer.from('ДВ').toString('base64')},
      {path:'lab-preview.jpg',data:jpeg.toString('base64')},
    ]});
    return accept(args);
  },{capture:async () => jpeg});
  assert.equal(published.revision,readPublication(site));
  const again = await publishBuild(folder,{...lab,revision:published.revision},args => {
    assert.deepEqual(Object.keys(args).sort(),['buildRevision','expectedRevision','files']);
    assert.equal(args.buildRevision,published.revision);
    return accept(args);
  },{capture:async () => jpeg});
  assert.deepEqual(again,published);
});

test('границы частей в байтах, пустой файл, двоичные данные и ровно три части',async t => {
  const {folder,site,accept} = await fixture(t);
  const bytes = Buffer.from([0,255,2,3,4,5,6,7,8,9,10,11,12,13]);
  await mkdir(join(folder,'assets'));
  await writeFile(join(folder,'assets','empty.bin'),'');
  await writeFile(join(folder,'assets','модель.glb'),bytes);
  const parts = [], progress = [], warnings = [];
  const capture = t.mock.fn();
  const result = await publishBuild(folder,tiny,args => {
    assert.equal(readPublication(site),'empty');
    assert.equal(args.expectedRevision,'empty');
    assert.equal(args.part,parts.length);
    assert.equal(args.final,args.part === 2);
    assert.equal(args.files.reduce((sum,f) => sum + Buffer.from(f.data,'base64').length,0),6);
    const model = args.files.find(f => f.path === 'assets/модель.glb');
    assert.equal(model.size,bytes.length);
    assert.equal(model.offset,args.part*6);
    assert.equal('buildRevision' in args,args.final);
    parts.push(args);
    const reply = accept(args);
    assert.deepEqual(accept(args),reply);
    return reply;
  },{capture,onProgress:p=>progress.push(p),warn:msg=>warnings.push(msg)});
  assert.equal(capture.mock.callCount(),0);
  assert.match(warnings[0],/lab-preview.jpg/);
  assert.equal(parts.length,3);
  assert.equal(new Set(parts.map(p=>p.uploadId)).size,1);
  assert.match(parts[0].uploadId,/^[a-f0-9-]{36}$/);
  assert.deepEqual(parts[0].files[0],{path:'assets/empty.bin',data:''});
  assert.deepEqual(progress[0],{bytes:18,count:3,sent:0,part:0});
  assert.deepEqual(progress.map(p=>p.sent),[0,6,12]);
  assert.equal(result.revision,readPublication(site));
  const release = join(site,'mognum-builds',result.revision);
  assert.deepEqual(await readFile(join(release,'assets','модель.glb')),bytes);
  assert.equal(await readFile(join(release,'index.html'),'utf8'),'ДВ');
});

test('файл больше 20 МиБ читается блоками до 12 МиБ, итоговый SHA соответствует исходным байтам',async t => {
  const {folder} = await fixture(t);
  const bytes = Buffer.alloc(20*1024*1024 + 1,42);
  await writeFile(join(folder,'world.bin'),bytes);
  const expected = createHash('sha256').update('index.html\0'+'4\0ДВ').update('world.bin\0'+bytes.length+'\0')
    .update(bytes).digest('hex');
  const chunks = [];
  await publishBuild(folder,lab,({files,uploadId,part,final,buildRevision}) => {
    const file = files.at(-1);
    const chunk = Buffer.from(file.data,'base64');
    assert.equal(file.size,bytes.length);
    assert.equal(file.offset,part === 0 ? 0 : 12*1024*1024-4);
    assert.ok(chunk.equals(bytes.subarray(file.offset,file.offset+chunk.length)));
    chunks.push(chunk.length);
    if (!final) return {url,uploadId,nextPart:part+1};
    assert.equal(buildRevision,expected);
    return {url,revision:expected};
  },quiet);
  assert.deepEqual(chunks,[12*1024*1024-4,8*1024*1024+5]);
});

test('локальные ошибки и чужая сессия не приводят к загрузке или автоматической отмене',async t => {
  const {folder} = await fixture(t);
  const publish = t.mock.fn(({uploadId}) => ({uploadId,aborted:true}));
  const activeUpload = {uploadId:randomUUID(),expectedRevision:revision};
  const busy = {...lab,activeUpload};
  await assert.rejects(publishBuild(folder,busy,publish),/незавершённая/);
  await assert.rejects(abortUpload(busy,randomUUID(),publish),/не найдена/);
  await assert.rejects(publishBuild(folder,{...tiny,maxBytes:3},publish),/лимит/);
  await writeFile(join(folder,'asset.bin'),'ABC');
  await assert.rejects(publishBuild(folder,{...tiny,maxFiles:1},publish),/лимит/);
  await writeFile(join(folder,'index.html'),'');
  await assert.rejects(publishBuild(folder,tiny,publish),/index.html/);
  await writeFile(join(folder,'.env'),'test');
  await assert.rejects(publishBuild(folder,tiny,publish),/скрытый/);
  assert.equal(publish.mock.callCount(),0);
  await abortUpload(busy,activeUpload.uploadId,publish);
  assert.deepEqual(publish.mock.calls[0].arguments,[{...activeUpload,abort:true,files:[]}]);
});

test('при неверном подтверждении или изменении файла отменяется только начатая сессия',async t => {
  const {folder,site,accept} = await fixture(t);
  for (const change of [false,true]) {
    const path = join(folder,'world.bin');
    await writeFile(path,'0123456789');
    const calls = [];
    await assert.rejects(publishBuild(folder,tiny,async args => {
      calls.push(args);
      if (args.abort) return accept(args);
      const ack = accept(args);
      if (!change) return {...ack,nextPart:3};
      await writeFile(path,'X');
      return ack;
    },quiet),change ? /обрезан|изменилась/ : /не подтвердила/);
    assert.equal(calls.length,2);
    assert.deepEqual(calls[1],{expectedRevision:revision,uploadId:calls[0].uploadId,abort:true,files:[]});
    assert.equal(readPublication(site),'empty');
  }
});

test('CLI повторяет потерянный ответ последней части с тем же JSON-RPC id',async t => {
  const {folder,site,accept} = await fixture(t);
  await writeFile(join(folder,'lab-preview.jpg'),Buffer.alloc(6,1));
  const finalBodies = [];
  t.mock.method(globalThis,'fetch',async (endpoint,options) => {
    assert.equal(endpoint.href,'https://mock.invalid/mcp');
    const {method,params,id} = JSON.parse(options.body);
    const ok = result => Response.json({jsonrpc:'2.0',result,id});
    if (method === 'initialize') return ok({protocolVersion:params.protocolVersion});
    if (method === 'notifications/initialized') return new Response(null,{status:202});
    assert.equal(method,'tools/call');
    const result = params.name === 'get_my_lab' ? tiny : accept(params.arguments);
    if (params.arguments.final) {
      finalBodies.push(options.body);
      if (finalBodies.length === 1) return new Response(null,{status:504});
    }
    return ok({content:[{type:'text',text:JSON.stringify(result)}]});
  });
  const result = await publishLab([folder],{MOGNUM_MCP_URL:'https://mock.invalid/mcp',MOGNUM_MCP_TOKEN:'fixture'});
  assert.equal(result.revision,readPublication(site));
  assert.equal(finalBodies.length,2);
  assert.equal(finalBodies[0],finalBodies[1]);
});
