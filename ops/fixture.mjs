import { createHash, randomUUID } from 'node:crypto';
import { signature } from '../lib/github.mjs';

const digest = seed => createHash('sha1').update(seed).digest('hex');
export const fixtureRepo = 'local-fixture/mognum-opus';
export const fixtureId = '777001';
export const fixtureSecret = 'mognum-local-fixture-webhook-secret';
export const required = ['Workspace / verify'];

export function githubFixture(initial) {
  const base = initial ?? { develop:digest('develop'), main:digest('main'), next:30, prs:{}, commits:{}, releases:{}, unavailable:false };
  const repo = { id:Number(fixtureId) };
  const branch = name => ({ name, commit:{sha:base[name]} });
  function newPR(task, github, override={}) {
    const number = ++base.next;
    const head = digest(`task:${task.id}:${number}:1`);
    const pr = {
      number, branch:task.branch, body:`Workspace-Task: ${task.number}`, target:'develop', head,
      author:github, files:[{filename:'game/menu.mjs'}], merged:false, state:'open',
      draft:false, check:'pending', mergeable:true, basedOn:base.develop, revision:1, ...override
    };
    base.prs[number] = pr;
    return pr;
  }
  function commit(pr, check='pending') {
    pr.revision++;
    pr.head = digest(`pr:${pr.number}:${pr.revision}`);
    pr.basedOn = base.develop;
    pr.check = check;
    return pr.head;
  }
  function merge(pr, github) {
    pr.state = 'closed';
    pr.merged = true;
    pr.mergedBy = github;
    pr.at = new Date().toISOString();
    pr.merge = digest('merge:' + pr.number + ':' + pr.head);
    base.commits[pr.merge] = base.develop;
    base.develop = pr.merge;
  }
  function publish(tag) {
    base.main = base.develop;
    base.releases[tag] = { tag_name:tag, published_at:new Date().toISOString(), sha:base.main };
  }
  function isAncestor(older,newer) {
    for (let i=0;newer && i<10000;i++,newer=base.commits[newer]) if (older === newer) return true;
    return false;
  }
  function payload(pr) {
    return {
      number:pr.number, body:pr.body, base:{ref:pr.target,repo}, head:{ref:pr.branch,sha:pr.head,repo:pr.foreign ? {id:999} : repo},
      user:{login:pr.author}, merged_by:pr.mergedBy ? {login:pr.mergedBy} : null, state:pr.state, draft:pr.draft, merged:pr.merged,
      merged_at:pr.at ?? null, merge_commit_sha:pr.merge ?? null, mergeable:pr.mergeable, changed_files:pr.files.length,
      updated_at:pr.at ?? `revision-${pr.revision}`
    };
  }
  async function request(url,options) {
    const u = new URL(url);
    if (u.origin !== 'https://api.github.com' || options.method && options.method !== 'GET') throw new Error('Fixture got unexpected request.');
    if (base.unavailable) return new Response(null,{status:503});
    const path = u.pathname.replace('/repos/'+fixtureRepo,'');
    const respond = value => value == null ? new Response(null,{status:404}) : Response.json(value);
    const pr = base.prs[Number(/^\/pulls\/(\d+)/.exec(path)?.[1])];
    if (path === '/pulls') return respond(Object.values(base.prs).filter(p => p.state === (u.searchParams.get('state') || 'open')).map(payload));
    if (pr) return respond(path.endsWith('/files') ? pr.files : payload(pr));
    if (path.startsWith('/branches/')) return respond(branch(path.split('/').at(-1)));
    if (path.endsWith('/check-runs')) {
      const head = path.split('/')[2];
      const item = Object.values(base.prs).find(p => p.head === head);
      return respond({check_runs:item?.check && item.check !== 'missing' ? [
        {id:1,name:required[0],head_sha:head,app:{slug:item.wrongCheck ? 'unrelated-app' : 'github-actions'},
          status:item.check === 'pending' ? 'in_progress' : 'completed',conclusion:item.check === 'passed' ? 'success' : 'failure'}
      ] : []});
    }
    if (path.startsWith('/compare/')) {
      const [older,newer] = path.split('/').at(-1).split('...');
      const candidate = Object.values(base.prs).find(p => p.head === newer);
      return respond({behind_by: isAncestor(older,newer) || candidate?.basedOn === older ? 0 : 1});
    }
    if (path.startsWith('/commits/')) {
      const ref = decodeURIComponent(path.split('/').at(-1));
      return respond(base.releases[ref] ? {sha:base.releases[ref].sha} : base.commits[ref] ? {sha:ref,parents:[{sha:base.commits[ref]}]} : null);
    }
    if (path === '/releases') {
      if (base.releasesUnavailable) return new Response(null,{status:503});
      const start = (Number(u.searchParams.get('page')) - 1) * 100;
      return respond(Object.values(base.releases).slice(start,start + 100));
    }
    if (path.startsWith('/releases/tags/')) return respond(base.releases[decodeURIComponent(path.split('/').at(-1))]);
    return respond(null);
  }
  function notification(pr, event='pull_request', delivery=randomUUID(), extra={}) {
    const raw = Buffer.from(JSON.stringify({repository:repo,pull_request:{number:pr?.number},...extra}));
    const headers = {'x-github-event':event,'x-github-delivery':delivery,'x-hub-signature-256':signature(fixtureSecret,raw)};
    return {raw,headers};
  }
  return { base,newPR,commit,merge,publish,request,notification };
}
