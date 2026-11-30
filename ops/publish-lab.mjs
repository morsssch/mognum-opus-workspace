import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const help = 'node ops/publish-lab.mjs <каталог готовой сборки>\n'+
  'Нужны MOGNUM_MCP_URL и MOGNUM_MCP_TOKEN. Собирайте со ссылками относительно index.html (Vite: --base ./).';
async function main() {
  const [folder] = process.argv.slice(2);
  if (folder === '--help') return console.log(help);
  if (!folder || !process.env.MOGNUM_MCP_URL || !process.env.MOGNUM_MCP_TOKEN) throw new Error(help);
  const endpoint = new URL(process.env.MOGNUM_MCP_URL);
  if (endpoint.username || endpoint.password || (endpoint.protocol !== 'https:' &&
      !(endpoint.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)))) {
    throw new Error('Для сетевого подключения нужен HTTPS.');
  }
  const headers = {authorization:'Bearer '+process.env.MOGNUM_MCP_TOKEN,'content-type':'application/json',
    accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25'};
  let serial = 0;
  async function rpc(method,params,notify=false) {
    const body = {jsonrpc:'2.0',method,params,...(notify ? {} : {id:++serial})};
    const response = await fetch(endpoint,{method:'POST',headers,body:JSON.stringify(body),redirect:'error'});
    if (!response.ok) throw new Error('Платформа ответила HTTP '+response.status+'.');
    if (notify) return;
    const reply = await response.json();
    if (reply.error) throw new Error(reply.error.message);
    return reply.result;
  }
  async function call(name,args) {
    const result = await rpc('tools/call',{name,arguments:args});
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'mognum-lab-publisher',version:'1'}});
  headers['mcp-protocol-version']=init.protocolVersion;
  await rpc('notifications/initialized',{},true);
  const lab=await call('get_my_lab',{});
  const files=[];
  let size=0;
  async function collect(dir,prefix) {
    for (const item of await readdir(dir,{withFileTypes:true})) {
      if (item.name.startsWith('.') || item.isSymbolicLink()) throw new Error('В сборке есть скрытый файл или ссылка. Укажите только каталог готовой сборки.');
      const path=join(dir,item.name), name=prefix+item.name;
      if (item.isDirectory()) { await collect(path,name+'/'); continue; }
      if (!item.isFile()) throw new Error('Сборка должна состоять из обычных файлов.');
      size+=(await stat(path)).size;
      if (files.length >= lab.maxFiles || size > lab.maxBytes) throw new Error('Сборка превышает лимит лаборатории.');
      files.push({path:name,data:(await readFile(path)).toString('base64')});
    }
  }
  await collect(resolve(folder),'');
  const result=await call('publish_my_lab',{expectedRevision:lab.revision,files});
  console.log(result.url+' '+result.revision);
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
