// GitHub side of the desktop release. Authentication and the Workspace mandate
// belong to the caller. Never follow URLs supplied by a PR or by a workflow.
const repo = 'MOGNUM-OPUS/mognum-opus-fishing';
const repoId = 1464627655;
const workflow = '.github/workflows/ci.yml';
const verifyJob = 'Typecheck, Lint, Architecture, Tests & Build';
const login = 'archberg';
const encode = encodeURIComponent;
const positive = n => Number.isSafeInteger(n) && n > 0;
const isSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const sameRepo = value => value?.id === repoId && typeof value.full_name === 'string' &&
  value.full_name.toLowerCase() === repo.toLowerCase();
const taskNumber = id => 'T-' + String(id).padStart(3,'0');
const marker = id => 'Workspace-Task: ' + taskNumber(id);
const markers = body => typeof body === 'string' ? body.split(/\r?\n/).filter(s => /^\s*Workspace-Task\s*:/i.test(s)) : [];
function check(ok, message) {
  if (!ok) throw new Error(message);
}
function validate({branch,head,base,baseSha,taskId,createBranch,number}, existing = true) {
  const task = base === 'develop' && positive(taskId) && typeof branch === 'string' &&
    /^artur\/T-\d{3,}-[a-z0-9-]+$/.test(branch) && branch.startsWith('artur/'+taskNumber(taskId)+'-');
  const release = base === 'main' && branch === 'develop' && taskId === null && !createBranch;
  check(task || release,'Недопустимый маршрут выпуска.');
  check(isSha(head) && isSha(baseSha) && head !== baseSha,'Проверьте версии рабочей и целевой веток.');
  check(positive(number) || (!existing && number == null),'Неверный номер PR.');
}
function checkPR(pr, spec) {
  const {number,branch,head,base,baseSha,taskId} = spec;
  check(pr?.number === number && pr.user?.login === login && sameRepo(pr.head?.repo) && sameRepo(pr.base?.repo) &&
    pr.head.ref === branch && pr.head.sha === head && pr.base.ref === base && pr.base.sha === baseSha,
    'Автор, репозиторий или версия PR не совпадают с выпуском.');
  const lines = markers(pr.body);
  check(taskId ? lines.length === 1 && lines[0].trim() === marker(taskId) : !lines.length,
    'Изменилась привязка PR к задаче.');
}
function checkMergeCommit(commit, spec, sha) {
  const tree = commit?.commit?.tree?.sha;
  check(commit?.sha === sha && isSha(tree) && commit.parents?.length === 2 &&
    commit.parents[0]?.sha === spec.baseSha && commit.parents[1]?.sha === spec.head,
    'Родители коммита слияния не совпадают с проверенными ветками.');
  return tree;
}

export function githubDelivery({request, wait, guard}) {
  // Mutation errors are ambiguous. A dropped response must never cause a
  // second merge, an overwritten branch or an unverified promotion.
  async function api(path,method = 'GET',body) {
    if (method !== 'GET') await guard();
    try { return await request(path,method,body); }
    catch (error) {
      const code = Number.isInteger(error?.status) ? ' (' + error.status + ')' : '';
      throw new Error('Ошибка GitHub' + code + (method === 'GET'
        ? '. Не удалось проверить текущую версию.' : '. Проверьте результат операции в GitHub перед повторным выпуском.'));
    }
  }
  async function branch(name) {
    check(name === 'develop' || name === 'main' ||
      (typeof name === 'string' && /^artur\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(name) &&
        !name.includes('..') && !/(?:\.|\.lock)$/i.test(name)),
      'Недопустимая ветка GitHub.');
    const ref = await api('/branches/'+encode(name));
    const sha = ref?.commit?.sha;
    const tree = ref?.commit?.commit?.tree?.sha;
    check(ref?.name === name && isSha(sha) && isSha(tree),'GitHub не подтвердил версию ветки.');
    return {sha,tree};
  }
  async function current(name,sha) {
    const actual = await branch(name);
    check(actual.sha === sha,'Ветка изменилась после подтверждения выпуска.');
    return actual;
  }
  async function open(spec) {
    const pr = await api('/pulls/'+spec.number);
    checkPR(pr,spec);
    check(pr.state === 'open' && pr.merged === false && pr.draft === false,'PR закрыт, слит или переведён в черновик.');
    check(pr.mergeable === true || pr.mergeable === null,'В PR обнаружен конфликт или не подтверждено слияние.');
    check(['unknown','clean','unstable','blocked','behind'].includes(pr.mergeable_state),
      'GitHub не разрешил безопасное слияние.');
    return pr;
  }
  async function ensurePR(spec) {
    validate(spec,false);
    const {branch:name,head,base,baseSha,createBranch,taskId,title} = spec;
    await guard();
    await current(base,baseSha);
    if (createBranch) {
      check(spec.number == null,'Для нового имени ветки уже указан PR.');
      const ref = 'refs/heads/'+name;
      const created = await api('/git/refs','POST',{ref,sha:head});
      check(created?.ref === ref && created.object?.type === 'commit' && created.object.sha === head,
        'GitHub не подтвердил создание личной ветки.');
    }
    await current(name,head);
    let number = spec.number;
    if (number == null) {
      const list = await api('/pulls?state=open&base='+base+'&head='+encode('MOGNUM-OPUS:'+name));
      check(Array.isArray(list) && list.length <= 1,'Не удалось однозначно определить PR.');
      if (list.length) number = list[0]?.number;
      else {
        let body = (spec.body ?? '').trim();
        if (taskId && !markers(body).length) body = (marker(taskId)+'\n\n'+body).trim();
        const lines = markers(body);
        check(typeof title === 'string' && title.trim() && (taskId
          ? lines.length === 1 && lines[0] === marker(taskId) : !lines.length),'Проверьте заголовок и привязку PR.');
        const result = await api('/pulls','POST',{head:name,base,title,body});
        number = result?.number;
      }
    }
    check(positive(number),'GitHub не подтвердил номер PR.');
    await open({...spec,number});
    return number;
  }
  async function checkReviews(number) {
    const decisions = new Map();
    for (let page = 1; page <= 10; page++) {
      const reviews = await api('/pulls/'+number+'/reviews?per_page=100&page='+page);
      check(Array.isArray(reviews),'Не удалось проверить ревью PR.');
      for (const review of reviews) {
        const author = review?.user?.login;
        check(author && ['APPROVED','CHANGES_REQUESTED','DISMISSED','COMMENTED'].includes(review.state),
          'Ревью не завершено или его статус неизвестен.');
        if (review.state !== 'COMMENTED') decisions.set(author,review.state);
      }
      if (reviews.length < 100) {
        check(![...decisions.values()].includes('CHANGES_REQUESTED'),'В GitHub остался запрос доработки.');
        return;
      }
    }
    throw new Error('Получены не все ревью PR.');
  }

  // A push and one or more pull requests can share the same SHA. Do not
  // substitute a successful run of a different event, branch, PR or workflow.
  async function successful(name,sha,number) {
    const event = number ? 'pull_request' : 'push';
    const slice = await api('/actions/workflows/ci.yml/runs?event='+event+'&head_sha='+sha+'&per_page=100');
    const runs = slice?.workflow_runs;
    check(Array.isArray(runs) && slice.total_count === runs.length,'Неполный список запусков CI.');
    const matching = runs.filter(r => r?.head_branch === name && (!number ||
      (Array.isArray(r.pull_requests) && r.pull_requests.some(p => p?.number === number))));
    if (!matching.length) return null;
    check(number || matching.length === 1,'Найдены разные публикации одного коммита.');
    const run = matching.sort((a,b) => b.id-a.id)[0];
    check(positive(run.id) && positive(run.run_attempt) && run.path === workflow && run.event === event && run.head_sha === sha &&
      sameRepo(run.repository) && sameRepo(run.head_repository),'Не подтверждён источник CI.');
    if (run.status !== 'completed') {
      check(['queued','pending','requested','in_progress','waiting'].includes(run.status) && run.conclusion == null,
        'Неожиданный статус проверки GitHub Actions.');
      return null;
    }
    check(run.conclusion === 'success','GitHub Actions не подтвердил успех проверки или публикации.');
    const result = await api('/actions/runs/'+run.id+'/jobs?filter=latest&per_page=100');
    const jobs = result?.jobs;
    check(Array.isArray(jobs) && result.total_count === jobs.length,'Неполный список заданий CI.');
    function passed(jobName,stepName) {
      const matches = jobs.filter(j => j?.name === jobName);
      const job = matches[0];
      check(matches.length === 1 && job.run_id === run.id && job.run_attempt === run.run_attempt && job.head_sha === sha &&
        job.status === 'completed' && job.conclusion === 'success' &&
        Array.isArray(job.steps) && job.steps.some(step => step?.name === stepName && step.conclusion === 'success'),
        'Не подтверждено выполнение задания '+jobName+'.');
    }
    passed(verifyJob,'Run profile smoke test');
    if (!number) passed('publish','Publish accepted develop or promote verified dev to main');
    return 'https://github.com/'+repo+'/actions/runs/'+run.id;
  }
  async function ready(spec) {
    validate(spec);
    let pending = 0;
    for (let i = 0; i < 240; i++) {
      await guard();
      const pr = await open(spec);
      const runUrl = await successful(spec.branch,spec.head,spec.number);
      if (runUrl && pr.mergeable_state === 'unstable' && ++pending <= 2) {
        // GitHub updates the PR and the run independently. Never accept the
        // unstable snapshot, even if the CI request already reports success.
        await wait(5_000);
        continue;
      }
      if (runUrl && pr.mergeable === true && pr.mergeable_state !== 'unknown') {
        check(pr.mergeable_state === 'clean' && isSha(pr.merge_commit_sha),'GitHub не разрешил безопасное слияние.');
        await checkReviews(spec.number);
        const preview = await api('/commits/'+pr.merge_commit_sha);
        const tree = checkMergeCommit(preview,spec,pr.merge_commit_sha);
        const source = await current(spec.branch,spec.head);
        if (spec.base === 'main') check(tree === source.tree,'Релизное дерево отличается от dev.');
        await current(spec.base,spec.baseSha);
        return {tree,runUrl};
      }
      await wait(15_000);
    }
    throw new Error('Время ожидания готовности PR истекло.');
  }
  async function merge(spec) {
    check(isSha(spec.tree),'Нужно проверенное дерево PR.');
    const verified = await ready(spec);
    check(verified.tree === spec.tree,'Дерево PR изменилось после проверки.');
    // The GitHub merge API only offers an atomic condition on the head SHA.
    // Check the actual first parent after the write before advancing the plan.
    const result = await api('/pulls/'+spec.number+'/merge','PUT',{sha:spec.head,merge_method:'merge'});
    const sha = result?.sha;
    check(result?.merged === true && isSha(sha),'Нет подтверждения слияния. Проверьте PR в GitHub.');
    const pr = await api('/pulls/'+spec.number);
    checkPR(pr,spec);
    check(pr.state === 'closed' && pr.merged === true && pr.merge_commit_sha === sha && pr.merged_by?.login === login,
      'Проверьте автора и версию слияния в GitHub.');
    const tree = checkMergeCommit(await api('/commits/'+sha),spec,sha);
    check(tree === spec.tree && (await current(spec.base,sha)).tree === tree,'Итог слияния отличается от принятой версии.');
    return {sha,tree};
  }
  async function published(name,sha) {
    check(['main','develop'].includes(name) && isSha(sha),'Неверная версия для проверки публикации.');
    for (let i = 0; i < 180; i++) {
      await guard();
      await current(name,sha);
      const runUrl = await successful(name,sha);
      if (runUrl) {
        await current(name,sha);
        return {runUrl};
      }
      await wait(20_000);
    }
    throw new Error('Время ожидания публикации истекло.');
  }
  return {branch,ensurePR,ready,merge,published};
}
