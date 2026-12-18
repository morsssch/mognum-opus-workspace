import { createHmac, timingSafeEqual } from 'node:crypto';
import { fail, need, now, sha, str } from './core.mjs';

const encode = encodeURIComponent;
const isPublishedRelease = item =>
  typeof item.tag_name === 'string' && !!item.tag_name && !item.draft && !item.prerelease &&
  Number.isFinite(Date.parse(item.published_at));
const supported = new Set(['pull_request','check_run','check_suite','status','push','release','ping']);

export function githubApi({ repo, token, request = fetch, base, required, checksApp }) {
  const root = `https://api.github.com/repos/${repo}`;
  async function gh(path) {
    const response = await request(root + path, {
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000), redirect: 'error'
    });
    if (!response.ok) {
      const error = new Error(`GitHub API вернул ${response.status}.`);
      error.status = 502;
      throw error;
    }
    return response.json();
  }
  async function pages(path, select = value => value, limit = 40) {
    const result = [];
    const join = path.includes('?') ? '&' : '?';
    for (let page = 1; page <= limit; page++) {
      const items = select(await gh(`${path}${join}per_page=100&page=${page}`));
      result.push(...items);
      if (items.length < 100) return result;
    }
    fail(502, 'GitHub вернул больше данных, чем позволяет безопасно проверить один проход.');
  }
  async function checks(head) {
    const runs = await pages(`/commits/${head}/check-runs?filter=latest`, value => value.check_runs);
    const latest = new Map();
    for (const run of runs) {
      if (run.head_sha !== head || run.app?.slug !== checksApp) continue;
      const previous = latest.get(run.name);
      if (!previous || run.id > previous.id) latest.set(run.name,run);
    }
    let pending = false;
    for (const name of required) {
      const check = latest.get(name);
      if (check?.status !== 'completed') pending = true;
      else if (check.conclusion !== 'success') return 'failed';
    }
    return pending ? 'pending' : 'passed';
  }
  async function snapshot(number) {
    const pr = await gh('/pulls/' + number);
    if (pr.number !== number || !sha(pr.head?.sha)) fail(502, 'GitHub вернул неполные данные PR.');
    const filePromise = pages(`/pulls/${number}/files`, value => value, 31);
    const checkPromise = required.length ? checks(pr.head.sha) : 'disabled';
    const basePromise = pr.merged && sha(pr.merge_commit_sha)
      ? gh('/commits/' + pr.merge_commit_sha).then(value => ({ mergeBase: value.parents?.[0]?.sha }))
      : gh('/branches/' + encode(base)).then(async value => ({
        baseHead: value.commit.sha,
        ...(await gh(`/compare/${value.commit.sha}...${pr.head.sha}`))
      }));
    const [files, check, info] = await Promise.all([filePromise, checkPromise, basePromise]);
    if (!pr.merged) {
      const [latest, branch] = await Promise.all([gh('/pulls/' + number), gh('/branches/' + encode(base))]);
      if (latest.head.sha !== pr.head.sha || latest.updated_at !== pr.updated_at || latest.state !== pr.state
        || latest.head.ref !== pr.head.ref || latest.head.repo?.id !== pr.head.repo?.id
        || latest.base.ref !== pr.base.ref || latest.base.repo?.id !== pr.base.repo?.id || latest.draft !== pr.draft || latest.body !== pr.body
        || latest.merged || branch.commit.sha !== info.baseHead) fail(502, 'PR изменился во время сверки. Повторите сверку.');
    }
    return {
      number, body: pr.body || '', head: pr.head.sha, headRef: pr.head.ref,
      headRepo: String(pr.head.repo?.id || ''), baseRepo: String(pr.base.repo?.id || ''), base: pr.base.ref,
      draft: !!pr.draft, state: pr.state, author: pr.user.login.toLowerCase(), merged: !!pr.merged,
      mergedBy: pr.merged_by?.login?.toLowerCase() || null, merge: pr.merged ? pr.merge_commit_sha : null, mergedAt: pr.merged_at || null,
      baseHead: info.baseHead ?? info.mergeBase ?? null, mergeBase: info.mergeBase ?? null,
      checks: check, behind: Number.isInteger(info.behind_by) ? info.behind_by : null, mergeable: pr.mergeable,
      files: [...new Set(files.flatMap(file => [file.filename, file.previous_filename].filter(Boolean)))],
      lineChanges: files.reduce((sum,file) => sum + (file.changes ?? 0),0),
      filesComplete: files.length === pr.changed_files && files.length <= 3000, checkedAt: now()
    };
  }
  async function release(tag) {
    const item = await gh('/releases/tags/' + encode(tag));
    if (item.tag_name !== tag || !isPublishedRelease(item)) fail(409, 'GitHub ещё не подтвердил публикацию релиза.');
    const commit = await gh('/commits/' + encode(tag));
    const main = await gh('/branches/main');
    const relation = await gh(`/compare/${commit.sha}...${main.commit.sha}`);
    if (relation.behind_by !== 0) fail(409, 'Версия релиза отсутствует в истории main.');
    return { tag, commit: commit.sha, at: item.published_at };
  }
  async function includes(commit, head) {
    const relation = await gh(`/compare/${commit}...${head}`);
    return relation.behind_by === 0;
  }
  async function recentClosed(since) {
    const recent = [];
    for (let page = 1; page <= 10; page++) {
      const items = await gh(`/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
      recent.push(...items.filter(item => Date.parse(item.updated_at) >= since));
      if (items.length < 100 || Date.parse(items.at(-1).updated_at) < since) return recent;
    }
    fail(502, 'За время простоя накопилось слишком много закрытых PR для одного прохода.');
  }
  async function publishedReleases() {
    return (await pages('/releases'))
      .filter(isPublishedRelease)
      .map(item => ({ tag:item.tag_name, at:item.published_at }))
      .sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
  }
  return { read:gh, snapshot, release, includes, recentClosed, publishedReleases, latest: () => pages('/pulls?state=open&sort=updated&direction=desc') };
}

export function signature(secret, body) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

export function createSync(store, workspace, api, webhookSecret) {
  const { run, get, all, tx } = store;
  let sequence = Promise.resolve();
  let draining = false;
  const exclusive = fn => {
    const next = sequence.then(fn);
    sequence = next.catch(() => {});
    return next;
  };
  const validNumber = value => need(Number(value), /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0, 'Неверный номер PR.');
  function accept(headers, raw) {
    if (!api || !webhookSecret) fail(503, 'Интеграция GitHub не настроена.');
    const provided = headers['x-hub-signature-256'];
    const expected = signature(webhookSecret, raw);
    if (typeof provided !== 'string' || !/^sha256=[a-f\d]{64}$/.test(provided) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(provided))) fail(401, 'Подпись уведомления не совпала.');
    const id = headers['x-github-delivery'];
    const event = headers['x-github-event'];
    need(id, typeof id === 'string' && /^[a-z\d-]{8,100}$/i.test(id), 'Нет идентификатора доставки.');
    if (!supported.has(event)) return { ignored: true };
    let payload;
    try { payload = JSON.parse(raw); } catch { fail(400, 'Некорректное уведомление.'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail(400,'Некорректное уведомление.');
    if (String(payload.repository?.id ?? '') !== workspace.repoId) fail(403, 'Уведомление из другого репозитория.');
    if (event === 'ping') return { ping: true };
    const related = payload.check_run?.pull_requests ?? payload.check_suite?.pull_requests;
    const thin = {
      pr: payload.pull_request?.number || null,
      prs: Array.isArray(related) ? related.slice(0,100).map(item => item?.number) : [],
      head: payload.check_run?.head_sha ?? payload.check_suite?.head_sha ?? payload.sha ?? null,
      ref: payload.ref ?? null,
      tag: event === 'release' && ['published','released'].includes(payload.action) ? payload.release?.tag_name : null
    };
    const inserted = run("INSERT OR IGNORE INTO deliveries(id,event,payload,status) VALUES(?,?,?,'pending')", id, event, JSON.stringify(thin));
    return { queued: inserted.changes === 1 };
  }

  async function current(number, manual) {
    try {
      return workspace.applySnapshot(await api.snapshot(number), manual);
    } catch (error) {
      if (!manual) workspace.flagSync(number, 'Статус GitHub не обновился. Повторите сверку.');
      throw error;
    }
  }
  function refresh(rawNumber, manual) {
    if (!api) fail(503, 'Интеграция GitHub ещё не настроена.');
    return exclusive(() => current(validNumber(rawNumber), manual));
  }
  async function scan() {
    if (!api) return { mode: 'offline', checked: 0 };
    try {
      const links = all(`SELECT l.pr FROM links l JOIN tasks t ON t.id=l.task
        WHERE l.repo=? AND l.active=1 AND json_extract(t.data,'$.completed') IS NULL`,workspace.repoId);
      const tracked = new Set(links.map(item => item.pr));
      const linked = all('SELECT pr FROM links WHERE repo=?',workspace.repoId);
      const resolvedOrphans = workspace.orphans().filter(item => item.merged).map(item => ({pr:item.number}));
      const existing = new Set([...linked, ...resolvedOrphans].map(item => item.pr));
      const started = Date.now();
      const lastScan = workspace.settings('lastSuccessfulScan');
      const since = Math.min(started - 30 * 60_000, lastScan?.at ?? started - 24 * 60 * 60_000);
      const [open,closed] = await Promise.all([api.latest(),api.recentClosed(since)]);
      const numbers = [...new Set([...tracked,
        ...open.filter(p => p.base?.ref === workspace.base).map(p => p.number),
        ...closed.filter(p => p.merged_at && p.base?.ref === workspace.base && !existing.has(p.number)).map(p => p.number)])];
      let checked = 0;
      let errors = 0;
      for (const number of numbers) {
        try { await current(number); checked++; } catch { errors++; }
      }
      if (!errors) workspace.putSetting('lastSuccessfulScan',{at:started});
      try { errors += await recoverReleases(); } catch { errors++; }
      const result = { mode: 'github', checked, errors, at: now() };
      workspace.putSetting('sync', result);
      return result;
    } catch (error) {
      workspace.putSetting('sync', { mode: 'github', checked: 0, errors: 1, at: now() });
      throw error;
    }
  }
  const reconcile = () => exclusive(scan);

  async function recoverReleases() {
    const last = workspace.settings('latestVerifiedRelease');
    const releases = await api.publishedReleases();
    let errors = 0;
    for (const item of releases) {
      if (last && Date.parse(item.at) < Date.parse(last.at)) continue;
      if (last?.tag === item.tag && Date.parse(last.at) === Date.parse(item.at)) {
        const publication = Date.parse(last.at) + 999;
        const missingLinks = workspace.list('task').some(task => task.completed && !task.completed.release &&
          Date.parse(task.completed.at) <= publication);
        if (!missingLinks) continue;
      }
      try { await verifyRelease(item.tag); } catch (error) {
        if (error.status !== 409) throw error;
        errors++;
      }
    }
    return errors;
  }

  async function verifyRelease(rawTag) {
    const release = await api.release(str(rawTag, 'Тег релиза', 100));
    const included = [];
    for (const task of workspace.list('task')) {
      if (task.completed && !task.completed.release && await api.includes(task.completed.merge, release.commit)) included.push(task.id);
    }
    workspace.applyRelease(release, included);
    return { ...release, tasks: included };
  }
  function release(tag) {
    if (!api) fail(503, 'Интеграция GitHub ещё не настроена.');
    return exclusive(() => verifyRelease(tag));
  }
  async function work() {
    if (!api || draining) return;
    draining = true;
    try {
      await exclusive(async () => {
        for (const item of all("SELECT * FROM deliveries WHERE status='pending' AND due<=? ORDER BY rowid LIMIT 40", Date.now())) {
          try {
            const payload = JSON.parse(item.payload);
            if (payload.tag) await verifyRelease(payload.tag);
            const targets = new Set([payload.pr, ...payload.prs].filter(n => Number.isSafeInteger(n) && n > 0));
            const changedBase = item.event === 'push' && payload.ref === 'refs/heads/' + workspace.base;
            if (payload.head || changedBase) {
              for (const task of workspace.list('task')) {
                if (!task.completed && task.pr && (changedBase || task.pr.head === payload.head)) targets.add(task.pr.number);
              }
            }
            for (const number of targets) await current(number);
            tx(() => run("UPDATE deliveries SET status='done',payload='{}' WHERE id=?", item.id));
          } catch {
            const failures = item.attempts + 1;
            run("UPDATE deliveries SET attempts=?,due=?,status=? WHERE id=?", failures,
              Date.now() + Math.min(2 ** failures, 300) * 1000, failures >= 8 ? 'failed' : 'pending', item.id);
          }
        }
      });
    } finally { draining = false; }
  }
  function state() {
    return {
      configured: !!api, last: workspace.settings('sync'),
      deliveries: all('SELECT status,count(*) AS count FROM deliveries GROUP BY status')
    };
  }
  return { accept, refresh, reconcile, release, work, state, drain: () => sequence };
}
