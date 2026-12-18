// Interactive desktop launcher. No daemon, listening socket or GitHub token on Workspace.
import {spawnSync} from 'node:child_process';
import {generateKeyPairSync, createPrivateKey, createPublicKey, randomBytes, sign} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import {githubDelivery} from './personal-github.mjs';

const origin='https://platform.mognum.pro';
const repo='MOGNUM-OPUS/mognum-opus-fishing';
const gh='https://github.com/'+repo;
const apiRoot='https://api.github.com/repos/'+repo;
const stamp = x=>/^[0-9a-f]{40}$/.test(x);
function check(ok,message) { if(!ok) throw new Error(message); }
function shell(command,input='') {
  const cmd = join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const r=spawnSync(cmd,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; "+command],
    {input,encoding:'utf8',timeout:12000,windowsHide:true});
  check(r.status===0,'Windows не подтвердил операцию. Проверьте профиль и доступ.');
  return r.stdout.trim();
}
function identity(init) {
  check(process.platform==='win32' && process.env.LOCALAPPDATA,'Нужен профиль Windows владельца выпуска.');
  const folder=join(process.env.LOCALAPPDATA,'MognumRelease');
  const file=join(folder,'runner.dpapi');
  if (init && !existsSync(file)) {
    mkdirSync(folder,{recursive:true});
    const key=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'});
    const sealed=shell('Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String([Console]::In.ReadToEnd()),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))',key.toString('base64'));
    check(sealed.length>60,'Не удалось защитить ключ помощника в Windows.');
    writeFileSync(file,sealed,{flag:'wx'});
    key.fill(0);
  }
  check(existsSync(file),'На этом ПК не установлен ключ помощника.');
  const raw=shell('Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String([Console]::In.ReadToEnd()),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))',readFileSync(file,'utf8'));
  return createPrivateKey({type:'pkcs8',format:'der',key:Buffer.from(raw,'base64')});
}

function githubRequest() {
  const env = {...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'};
  const r=spawnSync('git.exe',['credential','fill'],{
    input:'protocol=https\nhost=github.com\npath='+repo+'.git\n\n',encoding:'utf8',timeout:30000,windowsHide:true,env
  });
  const token=r.stdout?.match(/^password=(.+)$/m)?.[1]?.trim();
  check(r.status===0 && token,'Требуется вход в GitHub через Git Credential Manager на этом ПК.');
  return async (path,method='GET',body)=>{
    check(typeof path==='string' && !path.includes('..') && !path.includes('\\'),'Некорректный адрес API.');
    const url=path==='@me' ? 'https://api.github.com/user' : apiRoot+path;
    const res=await fetch(url,{method,headers:{
      'User-Agent':'Mognum-Personal-Release','Authorization':'Bearer '+token,'Accept':'application/vnd.github+json',
      'Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},
      redirect:'error',signal:AbortSignal.timeout(25000),body:body===undefined?undefined:JSON.stringify(body)});
    if (!res.ok) throw Object.assign(new Error('GitHub не подтвердил запрос ('+res.status+').'),{status:res.status});
    return res.json();
  };
}
async function account(request) {
  const [user,project]=await Promise.all([request('@me'),request('')]);
  check(user.login==='archberg' && project.id===1464627655 && project.full_name.toLowerCase()===repo.toLowerCase() &&
    project.permissions?.push && project.allow_merge_commit,'Нет разрешения на выпуск для archberg или выбран другой проект.');
}

export function makeSender(key,id,send=fetch) {
  let seq=0;
  return async (action,data={})=>{
    const payload={id,action,seq:++seq,stamp:Date.now(),data};
    const signature=sign(null,Buffer.from(JSON.stringify(payload)),key).toString('base64');
    const res=await send(origin+'/api/personal-release/runner',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({payload,signature}),signal:AbortSignal.timeout(45000)});
    const value=await res.json().catch(()=>null);
    check(res.ok,typeof value?.error==='string' ? value.error.slice(0,320) : 'Workspace остановил выпуск ('+res.status+').');
    check(action==='poll' ? (value?.waiting===true || value?.plan?.id===id) : value?.ok===true,
      'Workspace не подтвердил шаг выпуска.');
    return value;
  };
}

export async function inspectSite(name,send=fetch) {
  const host=name==='main'?'https://mognum.pro':'https://dev.mognum.pro';
  async function get(path,kind) {
    const res=await send(host+path,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Cache-Control':'no-cache'}});
    check(res.status===200 && res.headers.get('content-type')?.includes(kind),'Не пройдена проверка '+host+path);
    return res;
  }
  const guest=await (await get('/api/v1/session','application/json')).json();
  check(guest.owner===null && guest.chosen===false && guest.mini===true,'Не подтверждена гостевая сессия '+host);
  const html=await (await get('/','text/html')).text();
  const entry=html.match(/<script\b[^>]*\bsrc="\.?(\/assets\/[A-Za-z0-9_-]+\.js)"/)?.[1];
  check(entry && html.includes('name="cryo-game" content="'+host+'"'),'Не подтверждена конфигурация '+host);
  const script=await get(entry,'javascript');
  check((await script.arrayBuffer()).byteLength>0,'Пустой клиент игры.');
  return entry;
}

export async function executePlan({plan,id,signal,request,wait=pause,inspect=inspectSite,client=githubDelivery}) {
  check(plan?.id===id && stamp(plan?.develop) && stamp(plan?.main) && Array.isArray(plan.items) &&
    plan.items.length<=8 && Date.parse(plan.expiresAt)>Date.now(),'Подтверждение выпуска недействительно.');
  const guard=async ()=>{
    check(Date.parse(plan.expiresAt)>Date.now(),'Истекло время подтверждения.');
    check((await signal('guard')).ok===true,'Выпуск остановлен владельцем.');
  };
  const git=client({request,wait,guard});
  const progress=async(message,runUrl)=>{await signal('progress',{message,runUrl});console.log(message);};
  async function same(name,sha) {
    const b=await git.branch(name);
    check(b.sha===sha,'Изменилась версия ветки '+name+'.');
    return b.tree;
  }
  let dev=plan.develop;
  const labels=[];
  // Only personal branches listed in a single human-approved plan.
  for (const [index,step] of plan.items.entries()) {
    check(/^artur\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(step.branch) && stamp(step.head) &&
      Number.isSafeInteger(step.taskId) && step.taskId>0 &&
      (step.createBranch || step.target===step.branch),'Проверьте исходные данные карточки.');
    const label='T-'+String(step.taskId).padStart(3,'0');
    await guard();
    await same('main',plan.main);
    await same('develop',dev);
    for(const pending of plan.items.slice(index)) await same(pending.branch,pending.head);
    const spec={branch:step.target,head:step.head,base:'develop',baseSha:dev,number:step.pr,taskId:step.taskId,
      title:label+' · '+step.title,createBranch:step.createBranch,body:
        '## Личный выпуск\n\n[Карточка '+label+']('+origin+'/#task/'+step.taskId+') · рабочая версия '+step.head+
        '.\n\nПорядок выпуска подтверждён Артуром в Workspace. Слияние выполняется после проверок GitHub.'};
    spec.number=await git.ensurePR(spec);
    await progress(label+' · проверяем PR №'+spec.number,gh+'/pull/'+spec.number);
    const ready=await git.ready(spec);
    await same('main',plan.main);
    if(step.createBranch) await same(step.branch,step.head);
    await signal('authorize',{taskId:step.taskId,number:spec.number,base:dev,tree:ready.tree,runUrl:ready.runUrl});
    const result=await git.merge({...spec,tree:ready.tree});
    dev=result.sha;
    await signal('merged',{number:spec.number,sha:dev,tree:result.tree});
    labels.push(label+' (#'+spec.number+')');
    await progress(label+' · ждём публикации на dev.');
    const pushed=await git.published('develop',dev);
    await progress(label+' · автопубликация dev прошла.',pushed.runUrl);
  }
  await guard();
  const proof=await git.published('develop',dev);
  const devTree=await same('develop',dev);
  const oldTree=await same('main',plan.main);
  check(devTree!==oldTree,'В main уже тот же набор файлов.');
  const entry=await inspect('develop');
  await progress('Проверены версия dev, клиент и гостевая сессия.',proof.runUrl);
  const release={base:'main',branch:'develop',baseSha:plan.main,head:dev,taskId:null,number:plan.releasePr,
    title:'release: '+(labels.length?labels.join(', '):'проверенная версия dev '+dev.slice(0,9)),
    body:'## Выпуск на mognum.pro\n\nПодтверждён Артуром в Workspace. '+labels.join(', ')+
      '\n\nПроверенный develop — '+dev+'. Дерево — '+devTree+'. [Публикация dev]('+proof.runUrl+').'};
  release.number=await git.ensurePR(release);
  await progress('Проверяем релизный PR №'+release.number,gh+'/pull/'+release.number);
  const ready=await git.ready(release);
  check(ready.tree===devTree,'Итоговый состав main не совпадает с проверенным dev.');
  await git.published('develop',dev);
  await guard();
  const live=await git.merge({...release,tree:devTree});
  await progress('Слияние в main выполнено. Ждём mognum.pro.',ready.runUrl);
  const shipped=await git.published('main',live.sha);
  check(await inspect('main')===entry,'Входной скрипт mognum.pro отличается от dev.');
  await signal('complete',{sha:live.sha,develop:dev,tree:live.tree,number:release.number,runUrl:shipped.runUrl});
  console.log('Выпуск подтверждён · https://mognum.pro/ · '+live.sha);
}

async function start(mode) {
  check(['--init','--check','--open',undefined].includes(mode),'Неизвестный режим.');
  const key=identity(mode==='--init');
  if (mode==='--init') {
    console.log(createPublicKey(key).export({format:'der',type:'spki'}).toString('base64'));
    return;
  }
  const id=randomBytes(32).toString('hex');
  const signal=makeSender(key,id);
  const request=githubRequest();
  await account(request);
  console.log('GitHub · archberg · доступ к игре подтверждён.');
  if (mode==='--check') {
    const git=githubDelivery({request,wait:pause,guard:async()=>{}});
    for(const name of ['develop','main']){
      const tip=await git.branch(name);
      const entry=await inspectSite(name);
      console.log(name,tip.sha.slice(0,9),entry);
    }
    await signal('hello');
    await signal('close');
    console.log('Проверено подключение к Workspace. Выпуск не запускался.');
    return;
  }
  await signal('hello');
  const url=origin+'/#release/'+id;
  console.log('Подтвердите выбранный состав на платформе. Оставьте это окно открытым.');
  console.log(origin+'/#release');
  // URL consists entirely of the fixed HTTPS origin and a freshly generated hex id.
  shell("Start-Process -FilePath '"+url+"'");
  const until=Date.now()+19*60000;
  while(Date.now()<until) {
    const poll=await signal('poll');
    if(poll.waiting){await pause(4000);continue;}
    try {await executePlan({plan:poll.plan,id,signal,request});}
    catch(error) {
      await signal('fail',{message:String(error.message||'Ошибка запуска.').slice(0,490)+' Проверьте уже выполненные слияния в GitHub.'}).catch(()=>{});
      throw error;
    }
    return;
  }
  await signal('close');
  console.log('Подтверждения нет. Выпуск не запускался.');
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  start(process.argv[2]).catch(error=>{console.error('Остановка. '+error.message);process.exitCode=1;});
}
