import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { assemble } from '../server.mjs';

const base = process.env.MOGNUM_MCP_SDK;
const require = createRequire(base ? resolve(base,'package.json') : import.meta.url);
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

test('официальный клиентский SDK подключается по HTTP и проверяет инструменты единого ключа',async t => {
  const probe=createServer().listen(0,'127.0.0.1');
  await new Promise((ok,fail)=>probe.once('listening',ok).once('error',fail));
  const port=probe.address().port;
  await new Promise(ok=>probe.close(ok));
  const origin='http://127.0.0.1:'+port;
  const app=assemble({origin,host:'127.0.0.1:'+port,dbPath:':memory:',repo:'local/sdk-probe',repoId:'1',base:'develop',
    ownerPassword:'sdk-test-password',intervals:false});
  await new Promise((ok,fail)=>app.server.listen(port,'127.0.0.1',ok).once('error',fail));
  t.after(()=>app.close());
  const auth=await fetch(origin+'/api/login',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({id:'mors',password:'sdk-test-password'})});
  assert.equal(auth.status,200);
  const cookie=auth.headers.get('set-cookie').split(';')[0];
  const description='Макет: https://example.com/mockup';
  await fetch(origin+'/api/tasks',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},
    body:JSON.stringify({title:'Проверка клиента SDK',summary:description,criteria:'Рабочий отчёт',assignee:'mors'})}).then(r=>assert.equal(r.status,201));
  const owner={id:'mors',role:'owner'};
  const draft=app.workspace.propose(owner,'document',{
    requestId:'sdk-doc-1',title:'Паспорт механики',body:'Утверждённое правило.',category:'mechanic',baseRev:0,reason:'Проверка каталога'
  });
  const approved=app.workspace.resolve(owner,draft.id,{action:'accept'});
  app.workspace.propose(owner,'document',{
    requestId:'sdk-doc-2',title:'Паспорт механики',body:'Черновик.',category:'mechanic',documentId:approved.publishedDoc,baseRev:1,reason:'Проверка публикации'
  });
  {
    const response=await fetch(origin+'/api/tokens',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},
      body:JSON.stringify({label:'Официальный SDK'})});
    assert.equal(response.status,201);
    const { token, mode }=await response.json();
    assert.equal(mode,'agent');
    const client=new Client({name:'mognum-test-sdk',version:'1.0.0'});
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(origin+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
      const {tools}=await client.listTools();
      assert.equal(tools.some(x=>x.name==='submit_work_report'),false);
      assert.equal(tools.some(x=>x.name==='submit_review_report'),false);
      assert.equal(tools.some(x=>x.name==='propose_document_change'),true);
      assert.equal(tools.find(x=>x.name==='get_task_prompt').annotations.readOnlyHint,true);
      const result=await client.callTool({name:'get_task',arguments:{taskId:'T-001'}});
      const task=JSON.parse(result.content[0].text);
      assert.equal(task.title,'Проверка клиента SDK');
      assert.equal(task.summary,description);
      const prompt=await client.callTool({name:'get_task_prompt',arguments:{taskId:'T-001'}});
      const {prompt: kickoff} = JSON.parse(prompt.content[0].text);
      assert.match(kickoff,/^Выполни задачу T-001\./);
      assert.ok(kickoff.includes('AGENTS.md'));
      assert.ok(!kickoff.includes(description));
      const guideUrl=kickoff.match(/https?:\/\/\S+/)[0];
      const guide=await fetch(guideUrl);
      assert.equal(guide.status,200);
      const guideText=await guide.text();
      assert.match(guideText,/get_task_status/);
      const templatePath=guideText.match(/\(([^)]+AGENTS\.md)\)/)[1];
      const template=await fetch(new URL(templatePath,guideUrl));
      assert.equal(template.status,200);
      assert.match(await template.text(),/Workspace-Task: T-NNN/);
      assert.ok(tools.some(x=>x.name==='suggest_task'));
      assert.ok(tools.some(x=>x.name==='submit_approved_work_result'));
      {
        const context=await client.callTool({name:'get_project_context'});
        const {documents}=JSON.parse(context.content[0].text);
        assert.equal(documents.length,1);
        const [document]=documents;
        assert.equal(document.title,'Паспорт механики');
        assert.equal(document.rev,1);
        const material=await client.callTool({name:'get_document',arguments:{documentId:document.id}});
        assert.equal(JSON.parse(material.content[0].text).body,'Утверждённое правило.');
        const report=await client.callTool({name:'submit_work_report',arguments:{taskId:'T-001',attempt:1,requestId:'sdk-001',body:'Проверка независимым MCP-клиентом'}});
        assert.equal(report.isError,true);
      }
    } finally { await client.close(); }
  }
  assert.equal(app.workspace.task(1).reports.length,0);
});
