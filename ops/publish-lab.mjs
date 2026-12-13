import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { abortUpload, publishBuild } from './lab-upload.mjs';

const help = 'node ops/publish-lab.mjs <каталог готовой сборки>\n'+
  'node ops/publish-lab.mjs --abort <ID незавершённой загрузки из get_my_lab>\n'+
  'Нужны MOGNUM_MCP_URL и MOGNUM_MCP_TOKEN. Собирайте со ссылками относительно index.html (Vite: --base ./).\n'+
  'Для превью добавьте lab-preview.jpg (16:9, до 1 МиБ) в корень сборки. Автоснимок Playwright доступен для малых сборок.';
export async function publishLab(argv,env) {
  const [folder,uploadId] = argv;
  const cancel = folder === '--abort';
  if (!folder || argv.length !== (cancel ? 2 : 1) || !env.MOGNUM_MCP_URL || !env.MOGNUM_MCP_TOKEN)
    throw new Error(help);
  const endpoint = new URL(env.MOGNUM_MCP_URL);
  if (endpoint.username || endpoint.password || (endpoint.protocol !== 'https:' &&
      !(endpoint.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)))) {
    throw new Error('Для сетевого подключения нужен HTTPS.');
  }
  const headers = {authorization:'Bearer '+env.MOGNUM_MCP_TOKEN,'content-type':'application/json',
    accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25'};
  let serial = 0;
  async function rpc(method,params,notify=false) {
    // The last part can be replayed after a lost response. Keep its RPC id and bytes unchanged.
    const body = JSON.stringify({jsonrpc:'2.0',method,params,...(notify ? {} : {id:++serial})});
    const repeatable = params.name === 'publish_my_lab' && !params.arguments.abort;
    for (let attempt=0;;attempt++) {
      try {
        const response = await fetch(endpoint,{method:'POST',headers,body,redirect:'error',
          signal:AbortSignal.timeout(params.arguments?.final ? 300_000 : 120_000)});
        if (!response.ok) {
          const error = new Error('Платформа ответила HTTP '+response.status+'.');
          error.transient = [408,500,502,503,504].includes(response.status);
          throw error;
        }
        if (notify) return;
        const reply = await response.json();
        if (reply.error) throw new Error(reply.error.message);
        return reply.result;
      } catch (error) {
        if (!repeatable || attempt >= 2 ||
            !(error.transient || error.name === 'TimeoutError' || error instanceof TypeError)) throw error;
        await wait(500 * (attempt+1));
      }
    }
  }
  async function call(name,args) {
    const result = await rpc('tools/call',{name,arguments:args});
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'mognum-lab-publisher',version:'2'}});
  headers['mcp-protocol-version']=init.protocolVersion;
  await rpc('notifications/initialized',{},true);
  const lab=await call('get_my_lab',{});
  const publish = args => call('publish_my_lab',args);
  if (cancel) return abortUpload(lab,uploadId,publish);
  return publishBuild(folder,lab,publish,{
    async capture(files) {
      const { captureLab } = await import('./lab-screenshot.mjs');
      return captureLab(files);
    },
    onProgress({bytes,count,sent,part}) {
      if (!part) console.error('Исходная сборка содержит '+count+' файлов, '+bytes+' байт.');
      else console.error('Подтверждено частей '+part+', передано '+sent+' из '+bytes+' байт.');
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--help') console.log(help);
  else publishLab(argv,process.env).then(result => {
    console.log(argv[0] === '--abort' ? 'Загрузка отменена.' : result.url+' '+result.revision);
  }).catch(error=>{console.error(error.message);process.exitCode=1;});
}
