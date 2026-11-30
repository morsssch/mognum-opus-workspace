import { extname } from 'node:path';
import { chromium } from 'playwright';

const types = {
  '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript',
  '.json':'application/json', '.wasm':'application/wasm', '.svg':'image/svg+xml',
  '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp',
  '.woff2':'font/woff2', '.woff':'font/woff', '.mp3':'audio/mpeg', '.ogg':'audio/ogg',
};

// Render the exact bytes queued for publication on the agent's machine, in a fresh offline browser.
export async function captureLab(files) {
  const origin = 'https://build.invalid';
  const assets = new Map(files.map(file => [file.path,file.data]));
  const env = {...process.env};
  delete env.MOGNUM_MCP_TOKEN;
  const browser = await chromium.launch({
    executablePath:process.env.MOGNUM_CHROME || undefined, chromiumSandbox:true, env,
  });
  try {
    const context = await browser.newContext({
      viewport:{width:960,height:540}, offline:true, serviceWorkers:'block', acceptDownloads:false,
    });
    await context.routeWebSocket('**/*',socket => socket.close());
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET' || url.origin !== origin) return route.abort();
      let path;
      try { path = decodeURIComponent(url.pathname.slice(1)) || 'index.html'; }
      catch { return route.fulfill({status:400,body:''}); }
      if (!assets.has(path)) return route.fulfill({status:404,body:''});
      return route.fulfill({contentType:types[extname(path).toLowerCase()] || 'application/octet-stream',
        body:Buffer.from(assets.get(path),'base64')});
    });
    const page = await context.newPage();
    await page.goto(origin+'/index.html',{waitUntil:'networkidle',timeout:12_000});
    return await page.screenshot({type:'jpeg',quality:78,animations:'disabled',timeout:5000});
  } finally { await browser.close(); }
}
