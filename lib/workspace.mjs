import { randomUUID } from 'node:crypto';
import { fail, hash, imageContentType, lead, need, now, packPassword, parse, safeLink, sha, slug, str, tech } from './core.mjs';

export const taskNumber = id => 'T-' + String(id).padStart(3, '0');
const newId = input => {
  const value = typeof input === 'string' ? input.replace(/^T-/, '') : input;
  return need(Number(value), /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0, 'Неверный номер.');
};
const categories = ['mechanic', 'architecture', 'guide', 'decision'];
const freshFor = 5 * 60_000;
export const maxTaskAttachments = 10;
export const maxUploadFiles = 10;
export const maxUploadBytes = 20_000_000;
const priorityValue = value => (value === 'high' || value === 'low' ? value : 'normal');
const changesRequested = (task, head) =>
  !!task.changes && task.changes.head === head && task.changes.version === task.handoff?.id;

const checksReady = pr => pr?.checks === 'passed' || pr?.checks === 'disabled';
const completeTechnicalPR = task => {
  const p = task.pr;
  return !!(p && !p.draft && p.headRef === task.branch && sha(p.head) && p.filesComplete === true &&
    p.files?.length && reviewRoute(task) === 'technical' && checksReady(p));
};
function leadDecisionMatches(task, base) {
  const a = task.approval;
  return a?.source === 'lead' && a.route === 'technical' && completeTechnicalPR(task) &&
    a.pr === task.pr.number && a.branch === task.branch && a.attempt === task.attempt && a.assignee === task.assignee &&
    a.head === task.pr.head && sha(base) && a.base === base && (task.pr.checks === 'passed' || a.ciConfirmed === true);
}
function releaseMatches(task, base) {
  const a = task.approval, p = task.pr;
  return a?.source === 'release' && a.by === 'artur' && a.github === 'archberg' && task.assignee === 'artur' &&
    a.branch === task.branch && a.attempt === task.attempt && p?.headRef === task.branch &&
    p.number === a.pr && p.head === a.head && sha(base) && a.base === base && a.route === reviewRoute(task) &&
    !p.draft && p.filesComplete && checksReady(p) && p.files.length > 0 &&
    a.filesHash === hash(JSON.stringify([...p.files].sort())) && !changesRequested(task,p.head);
}

export function viewStatus(task, time = Date.now()) {
  const p = task.pr;
  const accepted = p && (task.approval?.source === 'release' ? releaseMatches(task,p.baseHead) :
    task.approval?.source === 'lead' ? leadDecisionMatches(task,p.baseHead) :
    task.approval?.head === p.head && task.approval?.base === p.baseHead &&
    task.approval?.route === reviewRoute(task) && task.approval?.by !== task.assignee);
  if (task.completed) return task.completed.release ? 'released' : 'done';
  if (p?.merged) return 'incident';
  if (!task.assignee) return 'backlog';
  if (!p) return task.handoff ? 'review' : 'active';
  if (p.state === 'closed') return 'closed';
  if (task.syncError || time - Date.parse(p.checkedAt) > freshFor) return 'stale';
  if (p.draft) return 'draft';
  if (p.behind > 0 || p.mergeable === false) return 'behind';
  if (p.checks === 'failed' || changesRequested(task, p.head)) return 'changes';
  if (!checksReady(p) || p.mergeable !== true || p.behind !== 0) return 'checks';
  return accepted ? 'approved' : 'review';
}
const protectedPaths = /(^|\/)(AGENTS\.md|\.github|\.openai|\.env[^/]*|(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|(?:yarn|deno|bun|Cargo|Gemfile|Pipfile|composer|poetry|uv)\.lock|bun\.lockb)|(?:package|deno)\.json|Dockerfile[^/]*|infra|ops|migrations?|server|auth|(?:server|auth|oauth|session|deploy|secrets|permissions)[.-][^/]+)(\/|$)|^docs\/(architecture|technical)\//i;
export const protectedFiles = pr => (pr.files ?? []).filter(file => protectedPaths.test(file));

export function routing(pr) {
  return !pr.files?.length || !pr.filesComplete || protectedFiles(pr).length ? 'technical' : 'routine';
}

const reviewRoute = task => task.risk === 'technical' || routing(task.pr) === 'technical' ? 'technical' : 'routine';

export function createWorkspace(store, { repo, base, repoId }) {
  const { run, get, all, tx } = store;
  // Older document proposals did not record their source. A retry retains the original sharing flag.
  run(`UPDATE inbox SET data=json_set(data,'$.source',CASE
    WHEN json_extract(data,'$.shared')=0 OR EXISTS (
      SELECT 1 FROM retries WHERE method='document' AND member=json_extract(inbox.data,'$.by')
        AND json_extract(result,'$.id')=inbox.id AND json_extract(result,'$.shared')=0
    ) THEN 'agent' ELSE 'human' END)
    WHERE json_extract(data,'$.type')='document' AND json_extract(data,'$.source') IS NULL`);
  const rows = { task: 'tasks', doc: 'documents', entry: 'inbox' };
  const list = kind => all(`SELECT data FROM ${rows[kind]} ORDER BY id DESC`).map(parse);
  const set = (kind, value) => {
    run(`UPDATE ${rows[kind]} SET data=? WHERE id=?`, JSON.stringify(value), value.id);
    return value;
  };
  const insert = (kind, values) => {
    const id = Number(run(`INSERT INTO ${rows[kind]}(data) VALUES('{}')`).lastInsertRowid);
    return set(kind, { ...values, id });
  };
  const read = (kind, rawId) => {
    const value = parse(get(`SELECT data FROM ${rows[kind]} WHERE id=?`, newId(rawId)));
    if (!value) fail(404, 'Запись не найдена.');
    return value;
  };
  const people = () => all('SELECT id,name,role,github,active FROM members ORDER BY name');
  const activeMember = value => {
    if (!value) return null;
    const member = get('SELECT id FROM members WHERE id=? AND active=1', str(value, 'Участник', 30));
    if (!member) fail(400, 'Участник недоступен.');
    return member.id;
  };
  const settings = name => parse(get('SELECT data FROM settings WHERE id=?', name));
  const putSetting = (name, value) => run('INSERT OR REPLACE INTO settings VALUES(?,?)', name, JSON.stringify(value));
  const documentFolders = () => settings('documentFolders') ?? [];
  function folderInCategory(raw, category, folders = documentFolders()) {
    if (!raw) return null;
    const folder = folders.find(item => item.id === raw);
    if (!folder || folder.category !== category) fail(409, 'Папка недоступна в этом разделе.');
    return folder.id;
  }
  function manageDocuments(actor, input) {
    if (!lead(actor) && !tech(actor)) fail(403, 'Папками управляет руководитель или технический ответственный.');
    return tx(() => {
      const folders = documentFolders();
      if (input.action === 'move-document') {
        const doc = read('doc', input.documentId);
        return set('doc', { ...doc, folderId:folderInCategory(input.parentId, doc.category, folders) });
      }
      const folder = folders.find(item => item.id === input.folderId);
      if (input.action !== 'create-folder' && !folder) fail(404, 'Папка не найдена.');
      if (input.action === 'remove-folder') {
        const used = folders.some(item => item.parentId === folder.id) ||
          list('doc').some(doc => doc.folderId === folder.id) ||
          list('entry').some(entry => entry.state === 'pending' && entry.folderId === folder.id);
        if (used) fail(409, 'Сначала переместите содержимое папки и завершите ожидающие публикации.');
        putSetting('documentFolders', folders.filter(item => item.id !== folder.id));
        return { ok:true };
      }
      need(input.action, ['create-folder','edit-folder'].includes(input.action), 'Неизвестное действие.');
      const category = folder?.category ?? need(input.category, categories.includes(input.category), 'Выберите раздел.');
      const parentId = folderInCategory(input.parentId, category, folders);
      const name = str(input.name, 'Название папки', 80);
      if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') fail(400, 'Введите название папки без разделителей пути.');
      for (let cursor = parentId; cursor; cursor = folders.find(item => item.id === cursor)?.parentId) {
        if (cursor === folder?.id) fail(409, 'Папку нельзя переместить внутрь неё самой.');
      }
      if (folders.some(item => item.id !== folder?.id && item.category === category && item.parentId === parentId &&
        item.name.toLocaleLowerCase('ru') === name.toLocaleLowerCase('ru'))) fail(409, 'В этом месте уже есть папка с таким названием.');
      const next = { id:folder?.id ?? randomUUID(), category, parentId, name };
      putSetting('documentFolders', [...folders.filter(item => item.id !== next.id), next]);
      return next;
    });
  }
  const categoryIcons = ['folder','layout','sound','mechanics','controls','cycle'];
  const categoryColors = ['neutral','violet','aqua','amber','rose','mint'];
  function saveCategory(input) {
    const name = str(input.name,'Название категории',40);
    need(input.icon, categoryIcons.includes(input.icon), 'Выберите иконку.');
    need(input.color, categoryColors.includes(input.color), 'Выберите цвет.');
    return tx(() => {
      const items = settings('taskCategories') ?? [];
      const value = { name, icon:input.icon, color:input.color };
      const index = items.findIndex(item => item.name.toLocaleLowerCase('ru') === name.toLocaleLowerCase('ru'));
      if (index < 0) {
        if (items.length >= 100) fail(409, 'Достигнут лимит категорий.');
        items.push(value);
      } else items[index] = value;
      putSetting('taskCategories', items);
      return value;
    });
  }
  const withRev = (record, input) => {
    if (record.rev !== input.rev) fail(409, 'Запись уже изменилась. Откройте её заново и повторите действие.');
  };
  const event = (task, user, text) => task.history.push({ at: now(), by: user, text });
  function expose(task, linkedPr = null) {
    const pr = task.pr;
    const linked = pr && pr.headRef === task.branch && pr.number === linkedPr;
    const protectedChanges = linked ? protectedFiles(pr) : [];
    const status = viewStatus(task);
    return {
      ...task, number:taskNumber(task.id), status, route:pr ? reviewRoute(task) : null,
      leadApprovalAvailable:!!(linked && !task.archivedAt && status === 'review' && pr.state === 'open' &&
        Number.isFinite(Date.parse(pr.checkedAt)) && sha(pr.baseHead) && completeTechnicalPR(task)),
      protectedChanges,
      reviewRef:linked ? hash(JSON.stringify([task.id,task.attempt,pr.number,pr.head,pr.baseHead])) : null,
    };
  }
  const taskView = `SELECT t.data, CASE WHEN o.pr IS NULL THEN l.pr END AS linkedPr
    FROM tasks t
    LEFT JOIN links l ON l.task=t.id AND l.active=1 AND l.repo=?
    LEFT JOIN orphans o ON o.pr=l.pr`;
  function tasks() {
    return all(taskView + ' ORDER BY t.id DESC',repoId).map(row => expose(parse(row),row.linkedPr));
  }
  function taskRow(rawId) {
    const row = get(taskView + ' WHERE t.id=?',repoId,newId(rawId));
    if (!row) fail(404, 'Запись не найдена.');
    return row;
  }
  function readTask(rawId) {
    const row = taskRow(rawId);
    return expose(parse(row),row.linkedPr);
  }
  const cyrillicMap = {
    а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'e', ж:'zh', з:'z', и:'i', й:'y',
    к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f',
    х:'kh', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya',
  };
  const branchSlugSegment = (value, maxLen = 40) => {
    const raw = String(value ?? '').trim().toLowerCase()
      .replace(/[а-яё]/g, ch => cyrillicMap[ch] ?? '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return raw.slice(0, maxLen).replace(/-+$/g, '');
  };
  const checkedBranchSlug = value => {
    if (value === undefined || value === null || value === '') return '';
    const raw = str(value, 'Slug ветки', 40, false);
    if (!raw) return '';
    const cleaned = branchSlugSegment(raw, 40);
    return need(cleaned, Boolean(cleaned), 'Укажите короткий slug ветки из латинских букв, цифр и дефисов.');
  };
  const branchFor = (task, actor, explicitSlug) => {
    const prefix = ['main', base].includes(actor) ? 'work-' + actor : actor;
    const custom = explicitSlug || task.branchSlug || '';
    const tagSlug = !custom ? branchSlugSegment(task.tag ?? '', 30) : '';
    const suffix = custom || (tagSlug ? `${tagSlug}-work` : 'work');
    return `${prefix}/${taskNumber(task.id)}-${suffix}${task.attempt > 1 ? '-' + task.attempt : ''}`;
  };
  const checkOwner = (task, actor) => {
    if (task.assignee !== actor.id) fail(403, 'Задача закреплена за другим участником.');
  };
  const checkedLinks = links => {
    need(links, Array.isArray(links) && links.length <= 20, 'Допустимо до 20 ссылок.');
    return links.map(item => {
      if (typeof item === 'string') return { url: safeLink(item), label: '' };
      if (!item || typeof item !== 'object' || Array.isArray(item)) fail(400, 'Проверьте список ссылок.');
      return { url: safeLink(item.url), label: str(item.label, 'Название ссылки', 100, false) };
    });
  };
  const bump = task => { task.rev++; return set('task', task); };

  function githubLogin(value) {
    const github = str(value, 'Логин GitHub', 39, false).toLowerCase() || null;
    return need(github, !github || /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/.test(github), 'Проверьте логин GitHub.');
  }
  function addMember(actor, input) {
    if (!lead(actor)) fail(403, 'Управлять командой может руководитель.');
    const id = typeof input.id === 'string' ? input.id.trim().replace(/[A-Z]/g, letter => letter.toLowerCase()) : '';
    need(id, slug(id), 'Введите логин из 2–30 латинских букв, цифр или дефисов. Начните с буквы или цифры. Пример: ivan-2.');
    const role = input.role || 'member';
    need(role, ['member', 'tech', 'lead'].includes(role) && (role === 'member' || actor.role === 'owner'), 'Роль недоступна.');
    const github = githubLogin(input.github);
    if (get('SELECT id FROM members WHERE id=? OR github=?', id, github)) fail(409, 'Логин уже используется.');
    run('INSERT INTO members(id,name,role,github,password) VALUES(?,?,?,?,?)', id, str(input.name, 'Имя', 90), role, github, packPassword(input.password));
    return { id, role };
  }
  function updateMember(actor, id, input) {
    if (!lead(actor)) fail(403, 'Управлять командой может руководитель.');
    return tx(() => {
      const member = get('SELECT id,name,role,github,active FROM members WHERE id=?', id);
      if (!member) fail(404, 'Участник не найден.');
      if (member.role === 'owner' || (actor.role !== 'owner' && member.role !== 'member')) fail(403, 'Управление этим доступом недоступно.');
      const active = input.active === undefined ? !!member.active :
        need(input.active, typeof input.active === 'boolean', 'Укажите состояние доступа.');
      const name = input.name === undefined ? member.name : str(input.name, 'Имя', 90);
      const role = input.role === undefined ? member.role :
        need(input.role, ['member', 'lead', 'tech'].includes(input.role) &&
          (input.role === 'member' || actor.role === 'owner'), 'Роль недоступна.');
      const github = input.github === undefined ? member.github : githubLogin(input.github);
      if (github && get('SELECT id FROM members WHERE github=? AND id!=?', github, id)) fail(409, 'GitHub-логин уже используется.');
      const assigned = list('task').filter(task => task.assignee === id && !task.completed && !task.archivedAt);
      if (!active && member.active && assigned.length) fail(409, 'Сначала завершите или переназначьте активные задачи участника.');
      if (github !== member.github && assigned.some(task => task.pr)) fail(409, 'Сначала завершите задачи участника с привязанными PR.');
      const password = input.password === undefined ? null : packPassword(input.password);
      run('UPDATE members SET name=?,role=?,github=?,active=?,password=coalesce(?,password) WHERE id=?',
        name, role, github, Number(active), password, id);
      if (!active || password || role !== member.role || github !== member.github) run('DELETE FROM tokens WHERE member=?',id);
      if (member.role === 'lead' && (!active || role !== 'lead' || github !== member.github)) {
        if (id === 'artur') {
          const key = 'personalRun.' + settings('personalRunLatest');
          const item = settings(key);
          if (item?.state === 'running') {
            item.state = 'cancelled';
            item.updatedAt = now();
            item.message = 'Выпуск отменён из-за изменения прав руководителя.';
            item.progress.push({at:item.updatedAt,text:item.message});
            putSetting(key,item);
          }
        }
        for (const task of list('task')) {
          if (task.completed || task.pr?.merged || !['lead','release'].includes(task.approval?.source) || task.approval.by !== id) continue;
          delete task.approval;
          event(task, actor.id, 'Решение руководителя утратило силу после изменения доступа или логина GitHub.');
          bump(task);
        }
      }
      return { id, active };
    });
  }
  function newTask(actor, input) {
    const assignee = activeMember(input.assignee);
    need(input.delegated, !input.delegated || assignee, 'Чтобы поручить задачу агенту, выберите исполнителя.');
    const branchSlug = checkedBranchSlug(input.slug ?? input.branchSlug);
    const task = insert('task', {
      title: str(input.title, 'Название', 180), summary: str(input.summary, 'Описание', 8000, false),
      criteria: str(input.criteria, 'Критерии готовности'), tag: str(input.tag, 'Категория', 40, false),
      ...(branchSlug && { branchSlug }),
      due: date(input.due), priority: priorityValue(input.priority),
      reviewer: activeMember(input.reviewer), assignee,
      risk: input.risk === 'technical' ? 'technical' : 'routine',
      links: checkedLinks(input.links ?? []), documentIds: [],
      delegated: !!input.delegated, author: actor.id, created: now(), rev: 1, attempt: input.assignee ? 1 : 0,
      history: [], comments: [], reports: []
    });
    if (task.assignee) task.branch = branchFor(task, task.assignee);
    task.attachments = storeFiles(task.id, input.files);
    return expose(set('task',task));
  }
  function date(value) {
    if (!value) return '';
    need(value, typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), 'Проверьте срок.');
    const parsed = new Date(value + 'T00:00:00Z');
    return need(value, !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0,10) === value, 'Проверьте срок.');
  }
  function editTask(task, actor, input) {
    const reviewInputs = () => JSON.stringify([
      task.assignee, task.reviewer, task.risk, task.title, task.summary,
      task.criteria, task.links
    ]);
    const previousReviewInputs = reviewInputs();
    const manages = lead(actor);
    const authoredBeforePR = task.author === actor.id && !task.pr && (!task.assignee || task.assignee === actor.id);
    if (!manages && !authoredBeforePR && task.assignee !== actor.id) fail(403, 'Редактирование недоступно.');
    if (task.completed || task.pr?.merged) fail(409, 'Для нового результата заведите отдельную задачу.');
    if (manages) {
      const nextTag = str(input.tag, 'Категория', 40, false);
      const nextSlug = input.slug !== undefined ? checkedBranchSlug(input.slug) : task.branchSlug;
      const assignee = activeMember(input.assignee);
      if (assignee !== task.assignee) {
        if (task.pr && (task.pr.state !== 'closed' || task.pr.merged || task.syncError || Date.now() - Date.parse(task.pr.checkedAt) > freshFor)) {
          fail(409, 'Сохраните работу, закройте PR в GitHub без слияния и сверьте GitHub перед переназначением.');
        }
        if (task.pr) run('UPDATE links SET active=0 WHERE task=?', task.id);
        task.tag = nextTag;
        if (nextSlug) task.branchSlug = nextSlug;
        else delete task.branchSlug;
        task.assignee = assignee;
        task.branch = null;
        if (assignee) {
          task.attempt++;
          task.branch = branchFor(task, assignee);
        } else {
          task.delegated = false;
        }
        for (const field of ['handoff', 'approval', 'changes', 'pr', 'syncError']) delete task[field];
      }
      if (nextSlug) task.branchSlug = nextSlug;
      else if (input.slug !== undefined) delete task.branchSlug;
      Object.assign(task, {
        tag: nextTag,
        due: date(input.due), priority: priorityValue(input.priority),
        risk: input.risk === undefined ? task.risk : input.risk === 'technical' ? 'technical' : 'routine',
        reviewer: activeMember(input.reviewer)
      });
    }
    if (manages || authoredBeforePR) {
      Object.assign(task, {
        title: str(input.title, 'Название', 180),
        summary: str(input.summary, 'Описание', 8000, false),
        criteria: str(input.criteria, 'Критерии готовности'),
      });
    }
    task.links = checkedLinks(input.links ?? task.links);
    if (manages && previousReviewInputs !== reviewInputs()) {
      const keepChanges = task.pr && reviewRoute(task) === 'technical' && changesRequested(task,task.pr.head);
      delete task.handoff;
      delete task.approval;
      if (keepChanges) delete task.changes.version;
      else delete task.changes;
    }
    if (manages || task.assignee === actor.id) {
      task.delegated = !!task.assignee && (typeof input.delegated === 'boolean' ? input.delegated : task.delegated);
    }
  }
  function handoff(task, actor, input) {
    checkOwner(task, actor);
    if (!task.pr || task.pr.merged || task.pr.state !== 'open' || task.pr.draft || input.head !== task.pr.head) fail(409, 'Сначала привяжите открытый PR и сверьте его текущий коммит.');
    need(input.confirmed, input.confirmed === true, 'Подтвердите, что проверили результат в игре.');
    const keepChanges = reviewRoute(task) === 'technical' && changesRequested(task,task.pr.head);
    task.handoff = { id: randomUUID(), head: task.pr.head, at: now(), by: actor.id };
    delete task.approval;
    if (keepChanges) task.changes.version = task.handoff.id;
    else delete task.changes;
  }
  function acceptResponsibility(task, actor, input, view) {
    const leader = get("SELECT github FROM members WHERE id=? AND active=1 AND role='lead'",actor.id);
    if (actor.scope !== 'human' || actor.role !== 'lead' || !leader?.github || actor.github !== leader.github) {
      fail(403,'Личное решение может принять только руководитель с привязанным аккаунтом GitHub.');
    }
    const p = task.pr;
    if (!view.leadApprovalAvailable || !view.reviewRef || input.reviewRef !== view.reviewRef ||
        input.head !== p.head || input.base !== p.baseHead) {
      fail(409,'Откройте актуальный технический PR и проверьте привязку, файлы, замечания и статус проверок.');
    }
    const note = str(input.note,'Причина решения');
    need(input.confirmed,input.confirmed === true,'Подтвердите принятие PR под личную ответственность.');
    const manualCI = p.checks === 'disabled';
    if (manualCI) need(input.ciConfirmed,input.ciConfirmed === true,'Подтвердите успешный CI для этого коммита в GitHub.');
    task.approval = {
      source:'lead', route:'technical', by:actor.id, github:leader.github, at:now(), note,
      head:p.head, base:p.baseHead, pr:p.number, branch:task.branch, attempt:task.attempt,
      assignee:task.assignee, ciConfirmed:manualCI,
    };
    event(task,actor.id,`Принял под личную ответственность PR #${p.number} (${leader.github}, ${p.head}, база ${p.baseHead}). ${manualCI ? 'CI подтверждён вручную.' : 'Проверки прошли.'} ${note}`);
  }
  function review(task, actor, input, decision) {
    if (actor.scope !== 'human') fail(403, 'Решение ревью принимает участник на платформе.');
    const p = task.pr;
    if (!p || p.state !== 'open' || p.merged || p.draft || input.head !== p.head || input.base !== p.baseHead || task.syncError || Date.now() - Date.parse(p.checkedAt) > freshFor) fail(409, 'Сначала сверьте открытый PR и откройте текущую версию.');
    if (reviewRoute(task) === 'technical') {
      if (!tech(actor) || task.assignee === actor.id) fail(403, 'Нужно решение технического ответственного, который не выполнял задачу.');
    } else if (task.assignee === actor.id || (task.reviewer !== actor.id && !tech(actor) && !lead(actor))) {
      fail(403, 'Решение принимает другой участник: проверяющий, руководитель или технический администратор.');
    }
    if (decision === 'changes') {
      task.changes = { head: p.head, version: task.handoff?.id, by: actor.id, note: str(input.note, 'Комментарий к решению', 8000, false), at: now() };
      delete task.approval;
      return;
    }
    if (!checksReady(p) || p.behind !== 0 || p.mergeable !== true) {
      fail(409, 'Для одобрения нужна актуальная рабочая ветка без конфликтов и результат обязательных проверок, если они настроены.');
    }
    task.approval = { head: p.head, base: p.baseHead, by: actor.id, note: str(input.note, 'Комментарий к решению', 8000, false), route: reviewRoute(task), at: now() };
    delete task.changes;
  }

  function changeTask(actor, id, action, input) {
    const mutate = () => {
      const row = taskRow(id);
      const task = parse(row);
      const currentView = () => expose(task,row.linkedPr);
      withRev(task, input);
      if (action === 'archive' || action === 'restore') {
        const allowed = lead(actor) || task.assignee === actor.id || (!task.assignee && task.author === actor.id);
        if (!allowed) fail(403, 'Архивирование этой задачи недоступно.');
        if (action === 'archive' && !task.completed && task.pr && (task.pr.state !== 'closed' || task.pr.merged || task.syncError || Date.now() - Date.parse(task.pr.checkedAt) > freshFor)) {
          fail(409, 'Сначала закройте и сверьте PR или завершите задачу.');
        }
        if (Boolean(task.archivedAt) === (action === 'archive')) return currentView();
        if (action === 'archive') task.archivedAt = now();
        else delete task.archivedAt;
        event(task, actor.id, action === 'archive' ? 'Убрал задачу в архив' : 'Вернул задачу из архива');
        bump(task);
        return currentView();
      }
      if (task.archivedAt && action !== 'comment') fail(409, 'Сначала восстановите задачу из архива.');
      const notes = {
        claim: 'Взял задачу', release: 'Вернул задачу на доску', assign: 'Изменил назначение',
        replace: 'Разрешил новый PR', edit: 'Обновил карточку', attachments: 'Прикрепил файлы задачи', handoff: 'Передал результат на ревью',
        changes: 'Запросил доработку', approve: 'Записал решение ревью'
      };
      if (task.completed && action !== 'comment' && action !== 'result') fail(409, 'Задача уже интегрирована.');
      if (action === 'comment') {
        if (input.result) fail(400,'Создайте личный черновик отчёта через действие «Добавить отчёт».');
        addComment(task,actor,input,false);
      } else if (action === 'result') {
        checkOwner(task,actor);
        draftResult(task,actor,input);
        bump(task);
        return currentView();
      } else if (action === 'edit') editTask(task, actor, input);
      else if (action === 'attachments') {
        if (!lead(actor) && task.assignee !== actor.id && !(task.author === actor.id && !task.pr && !task.assignee)) {
          fail(403, 'Прикреплять файлы может руководитель, исполнитель или автор свободной задачи.');
        }
        if (task.pr?.merged) fail(409, 'PR задачи уже слит.');
        need(input.files,Array.isArray(input.files) && input.files.length > 0,'Выберите файлы.');
        const attachments = task.attachments ?? [];
        if (attachments.length + input.files.length > maxTaskAttachments) fail(400,`Допустимо до ${maxTaskAttachments} вложений в задаче.`);
        task.attachments = [...attachments,...storeFiles(task.id,input.files)];
      } else if (action === 'claim') {
        if (task.assignee) fail(409, 'Задачу уже взяли.');
        const slug = checkedBranchSlug(input.slug);
        if (slug) task.branchSlug = slug;
        task.assignee = actor.id;
        task.attempt++;
        task.branch = branchFor(task, actor.id, slug);
      } else if (action === 'release' || action === 'assign') {
        if (action === 'release') checkOwner(task, actor);
        else if (!lead(actor)) fail(403, 'Назначение меняет руководитель.');
        const assignee = action === 'release' ? null : activeMember(input.assignee);
        if (assignee === task.assignee) return currentView();
        if (task.pr && (task.pr.state !== 'closed' || task.pr.merged || task.syncError || Date.now() - Date.parse(task.pr.checkedAt) > freshFor)) fail(409, 'Сохраните работу, закройте PR в GitHub без слияния и нажмите «Сверить GitHub».');
        if (task.pr) run('UPDATE links SET active=0 WHERE task=?', task.id);
        const slug = action === 'assign' ? checkedBranchSlug(input.slug) : '';
        if (slug) task.branchSlug = slug;
        task.assignee = assignee;
        task.branch = null;
        if (assignee) {
          task.attempt++;
          task.branch = branchFor(task, assignee, slug);
        }
        for (const field of ['handoff', 'approval', 'changes', 'pr', 'syncError']) delete task[field];
        if (!assignee) task.delegated = false;
      } else if (action === 'replace') {
        checkOwner(task, actor);
        const p = task.pr;
        if (!p || p.state !== 'closed' || p.merged || task.syncError || Date.now() - Date.parse(p.checkedAt) > freshFor) fail(409, 'Сверьте закрытый PR без слияния или переоткройте его в GitHub.');
        run('UPDATE links SET active=0 WHERE task=?', task.id);
        const slug = checkedBranchSlug(input.slug);
        if (slug) task.branchSlug = slug;
        task.attempt++;
        task.branch = branchFor(task, actor.id, slug);
        for (const field of ['handoff', 'approval', 'changes', 'pr', 'syncError']) delete task[field];
      } else if (action === 'handoff') handoff(task, actor, input);
      else if (action === 'lead-approve') acceptResponsibility(task,actor,input,currentView());
      else if (action === 'changes' || action === 'approve') review(task, actor, input, action);
      else fail(404, 'Действие не найдено.');
      if (notes[action]) event(task, actor.id, notes[action]);
      bump(task);
      return currentView();
    };
    if (actor.scope === 'agent') {
      if (!['claim', 'release'].includes(action)) fail(403, 'Это действие выполняет человек.');
      return idempotent(actor,'assignment-'+action,{ ...input, taskId:newId(id) },mutate);
    }
    return tx(mutate);
  }
  function mentionedBy(input, actor) {
    return [...new Set((Array.isArray(input.mentions) ? input.mentions : []).slice(0,10).map(activeMember)
      .filter(id => id && id !== actor.id))];
  }
  function addComment(task, actor, input, result) {
    const item = { id:randomUUID(), by:actor.id, at:now(), role:actor.scope === 'human' ? 'human' : 'agent',
      body:str(input.body,result ? 'Как посмотреть результат' : 'Комментарий',8000,!result), result,
      ...(result && { resultVersion:{attempt:task.attempt,head:task.pr?.head ?? null} }),
      mentions:mentionedBy(input,actor),
      links:checkedLinks(input.links ?? []), files:storeFiles(task.id,input.files),
    };
    task.comments.push(item);
    return item;
  }

  const resultVersion = task => ({attempt:task.attempt,head:task.completed?.head ?? task.pr?.head ?? null});
  const matchesResultVersion = (value, version) =>
    value?.attempt === version.attempt && value.head === version.head;
  const publishedResult = (task, actor, version) => task.comments.findLast(comment =>
    comment.result && comment.by === actor.id && matchesResultVersion(comment.resultVersion,version));

  function draftResult(task,actor,input) {
    const version = resultVersion(task);
    const current = list('entry').find(entry => entry.type === 'result' && entry.state === 'pending' &&
      entry.taskId === task.id && entry.by === actor.id && matchesResultVersion(entry.version,version));
    const human = actor.scope === 'human';
    if ((!human && current) || (human && Object.hasOwn(input,'draftId') && input.draftId !== (current?.id ?? null))) {
      fail(409,'Черновик уже изменился. Откройте отчёт заново.');
    }
    const existing = (current ? current.attachments : human ? publishedResult(task,actor,version)?.files : undefined) ?? [];
    const retained = input.keepFiles ?? existing.map(file => file.id);
    need(retained, Array.isArray(retained) && retained.every(id => existing.some(file => file.id === id)),
      'Проверьте сохранённые вложения.');
    const previous = existing.filter(file => retained.includes(file.id));
    const files = input.files ?? [];
    need(files, Array.isArray(files) && previous.length + files.length <= maxUploadFiles,
      `Допустимо до ${maxUploadFiles} вложений в отчёте.`);
    const body = str(input.body,'Как посмотреть результат',8000,false);
    need(body, body || previous.length || files.length,'Добавьте описание или вложение.');
    const values = {
      type:'result', title:task.title, body, state:'pending', by:actor.id, at:now(), taskId:task.id,
      source:current?.source ?? (human ? 'human' : 'agent'), version, mentions:mentionedBy(input,actor),
    };
    const entry = current ? {...current,...values} : insert('entry',values);
    for (const file of existing) {
      if (!retained.includes(file.id)) run('DELETE FROM proposal_files WHERE entry=? AND id=?',entry.id,file.id);
    }
    entry.attachments = [...previous,...storeFiles(entry.id,files,true)];
    return set('entry',entry);
  }

  function submitResult(actor,input) {
    return idempotent(actor,'approved-result',input,() => {
      const task = read('task',input.taskId);
      checkOwner(task,actor);
      const head = task.completed?.head ?? task.pr?.head;
      if (task.archivedAt || !head || input.head !== head ||
        !(task.completed?.approval || viewStatus(task) === 'approved')) {
        fail(409,'Отчёт агента можно сохранить только после человеческого ревью текущей версии.');
      }
      return draftResult(task,actor,input);
    });
  }

  function attachment(taskId, fileId) {
    const task = read('task', taskId);
    const file = get('SELECT name,data FROM files WHERE id=? AND task=?', fileId, task.id);
    if (!file) fail(404, 'Вложение не найдено.');
    return { id:fileId, name:file.name, data:Buffer.from(file.data).toString('base64'), encoding:'base64' };
  }
  function storeFiles(parent, files = [], proposal = false) {
    need(files, Array.isArray(files) && files.length <= maxUploadFiles, `Прикрепите до ${maxUploadFiles} файлов за один раз.`);
    let total = 0;
    return files.map(file => {
      if (!file || typeof file !== 'object') fail(400,'Проверьте вложение.');
      const name = str(file.name, 'Имя файла', 180).replace(/[\r\n\\/]/g, '_');
      const raw = str(file.data, 'Файл', 28_000_000);
      need(raw, /^[A-Za-z0-9+/]*={0,2}$/.test(raw), 'Не удалось прочитать вложение.');
      const data = Buffer.from(raw, 'base64');
      need(data, data.length <= 5_000_000, 'Размер файла превышает 5 МБ.');
      total += data.length;
      need(total, total <= maxUploadBytes, 'Общий размер вложений превышает 20 МБ.');
      const id = randomUUID();
      run(proposal ? 'INSERT INTO proposal_files VALUES(?,?,?,?)' : 'INSERT INTO files VALUES(?,?,?,?)', id, parent, name, data);
      return { id, name, preview:!!imageContentType(data) };
    });
  }

  function idempotent(actor, method, input, fn) {
    const key = str(input.requestId, 'Ключ запроса', 100);
    const canonical = (_, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key,value[key]]))
      : value;
    const fingerprint = 'v2:' + hash(JSON.stringify(input,canonical));
    return tx(() => {
      const existing = get('SELECT result,fingerprint FROM retries WHERE member=? AND method=? AND key=?', actor.id, method, key);
      if (existing) {
        const expected = existing.fingerprint.startsWith('v2:')
          ? fingerprint
          : hash(JSON.stringify(input,Object.keys(input).sort()));
        if (existing.fingerprint !== expected) fail(409, 'Этот ключ уже использован для другого запроса.');
        if (existing.result === 'null') fail(409, 'Предложение уже удалено.');
        return JSON.parse(existing.result);
      }
      const result = fn();
      run('INSERT INTO retries VALUES(?,?,?,?,?)', actor.id, method, key, fingerprint, JSON.stringify(result));
      return result;
    });
  }
  function createTask(actor, input) {
    const create = () => newTask(actor, input);
    return input.requestId == null ? tx(create) : idempotent(actor, 'create-task', input, create);
  }
  function report(actor, input) {
    return idempotent(actor, 'report', input, () => {
      const task = read('task', input.taskId);
      if (task.archivedAt) fail(409, 'Задача в архиве.');
      const kind = input.verdict ? 'review' : 'work';
      if (kind === 'review') {
        if (![task.assignee,task.reviewer].includes(actor.id) && !tech(actor)) fail(403, 'Нет доступа к ревью этой задачи.');
        if (!task.pr || task.pr.head !== input.head || task.pr.baseHead !== input.base || task.pr.state !== 'open' || task.pr.merged) fail(409, 'Версия PR изменилась.');
        need(input.verdict, ['pass','changes'].includes(input.verdict), 'Укажите результат ревью.');
      } else {
        checkOwner(task, actor);
        if (task.attempt !== input.attempt || task.archivedAt || task.completed || task.pr?.merged) fail(409, 'Назначение уже изменилось.');
      }
      if (input.head && !sha(input.head)) fail(400, 'Укажите полный SHA коммита.');
      const item = { id: randomUUID(), kind,
        by: actor.id, label: actor.label, at: now(), body: str(input.body, 'Отчёт', 16000),
        head: input.head || null, base: kind === 'review' ? input.base : null, verdict: kind === 'review' ? input.verdict : null,
        checks: str(input.checks, 'Проверки', 4000, false), decisions: str(input.decisions, 'Решения', 4000, false), attempt: task.attempt };
      task.reports.push(item);
      bump(task);
      return item;
    });
  }
  function propose(actor, type, input) {
    if (type === 'task' && actor.scope !== 'agent') fail(403, 'Предложения задач приходят через MCP.');
    return idempotent(actor, type, input, () => {
      const taskId = input.taskId == null ? null : read('task', input.taskId).id;
      const title = str(input.title, 'Название', 180);
      const body = str(input.summary ?? input.body, 'Описание', type === 'task' ? 8000 : 32000, type !== 'task');
      const values = { title, body, type, state: 'pending', by: actor.id, taskId, at: now() };
      if (type === 'task') {
        values.source = 'agent';
        values.criteria = str(input.criteria, 'Критерии готовности', 8000, true);
        const assignee = activeMember(input.assignee);
        const reviewer = activeMember(input.reviewer);
        need(input.delegated, !input.delegated || assignee, 'Чтобы поручить задачу агенту, выберите исполнителя.');
        values.taskFields = {
          tag: str(input.tag, 'Категория', 40, false),
          ...(checkedBranchSlug(input.slug) && { slug: checkedBranchSlug(input.slug) }),
          due: date(input.due),
          priority: priorityValue(input.priority),
          reviewer,
          assignee,
          risk: input.risk === 'technical' ? 'technical' : 'routine',
          links: checkedLinks(input.links ?? []),
          documentIds: [],
          delegated: !!input.delegated,
        };
        const normalized = value => value.toLocaleLowerCase('ru').replace(/\s+/g,' ').trim();
        const earlier = list('entry').find(item => item.by === actor.id && item.type === 'task' && item.state === 'pending' &&
          normalized(item.title) === normalized(title) && normalized(item.body) === normalized(body));
        const similar = list('task').find(task => normalized(task.title) === normalized(title));
        if (earlier || similar) values.possibleDuplicate = { proposalId:earlier?.id ?? null, taskId:similar?.id ?? null };
      } else {
        const doc = input.documentId ? read('doc', input.documentId) : null;
        const rev = doc?.versions.at(-1)?.rev ?? 0;
        if (input.baseRev !== rev) fail(409, 'Утверждённая версия документа изменилась.');
        values.documentId = doc?.id ?? null;
        values.baseRev = rev;
        values.category = doc?.category ?? need(input.category, categories.includes(input.category), 'Выберите раздел.');
        values.folderId = doc ? doc.folderId ?? null : folderInCategory(input.folderId, values.category);
        values.source = actor.scope === 'agent' ? 'agent' : 'human';
        values.shared = values.source === 'human';
        values.reason = str(input.reason, 'Почему меняется документ', 4000, false) || (doc ? 'Обновление статьи' : 'Новая статья');
        values.location = str(input.location, 'Раздел документа', 300, false);
      }
      const entry = insert('entry',values);
      if (type === 'task' && input.files != null) {
        entry.attachments = storeFiles(entry.id,input.files,true);
        return set('entry',entry);
      }
      return entry;
    });
  }
  function canPublishDoc(actor,entry) {
    return ['architecture','guide'].includes(entry.category) ? tech(actor) : lead(actor) || tech(actor);
  }

  function canSeeEntry(actor,entry) {
    return actor.id === entry.by || (entry.type === 'document' && entry.shared && canPublishDoc(actor,entry));
  }

  function visibleEntries(actor) {
    return list('entry').filter(entry => canSeeEntry(actor,entry));
  }

  const isAgentEntry = entry => entry.source === 'agent' || (entry.type === 'task' && !entry.source);
  const entriesFor = actor => visibleEntries(actor).filter(isAgentEntry);
  function submissions(actor) {
    const inbox = [], manualEntries = [];
    for (const entry of visibleEntries(actor)) (isAgentEntry(entry) ? inbox : manualEntries).push(entry);
    return {inbox,manualEntries};
  }

  function inboxNotifications(entries) {
    return entries.filter(entry => entry.state === 'pending')
      .map(entry => ({kind:entry.type,id:String(entry.id),ref:String(entry.id)}));
  }
  function reviewNotifications(actor, taskList = tasks()) {
    const items = [];
    for (const task of taskList) {
      const protectedAlert = tech(actor) && task.assignee !== actor.id && task.protectedChanges.length > 0 &&
        (task.pr.state === 'open' || task.pr.merged);
      if (!task.archivedAt && task.reviewRef &&
        (protectedAlert || ['review','approved','changes','incident'].includes(task.status) ||
          (task.status === 'stale' && checksReady(task.pr) && !task.pr.draft))) {
        const ref = protectedAlert ? hash(task.reviewRef + ':protected') : task.reviewRef;
        items.push({ kind:'review', id:String(task.id), ref });
      }
    }
    return items;
  }
  function markSeen(actor, items) {
    const notifications = inboxNotifications(entriesFor(actor));
    const reviews = items.some(item => item.kind === 'review') ? reviewNotifications(actor) : [];
    const allowed = new Set([...notifications,...reviews].map(({kind,ref}) => kind + ':' + ref));
    tx(() => {
      for (const { kind, ref } of items) {
        if (allowed.has(kind + ':' + ref)) {
          run('INSERT OR IGNORE INTO seen VALUES(?,?,?,?)', actor.id, kind, ref, now());
        }
      }
    });
    return countUnread(actor, notifications);
  }
  function unreadRefs(actor, notifications) {
    const seen = new Set(all('SELECT kind,ref FROM seen WHERE member=?', actor.id).map(row => row.kind + ':' + row.ref));
    return notifications.filter(({kind,ref}) => !seen.has(kind + ':' + ref));
  }
  function countUnread(actor, notifications) {
    const refs = unreadRefs(actor,notifications);
    const counts = {all:refs.length,task:0,result:0,document:0,review:0,mention:0,decision:0,refs};
    for (const {kind} of refs) counts[kind]++;
    return counts;
  }
  const unseenCounts = (actor, entries = entriesFor(actor)) => countUnread(actor,inboxNotifications(entries));
  const unseenReviews = (actor, taskList) => unreadRefs(actor,reviewNotifications(actor,taskList));

  function proposalFile(actor,fileId) {
    const file = get('SELECT entry,name,data FROM proposal_files WHERE id=?',fileId);
    return file && canSeeEntry(actor,read('entry',file.entry)) ? file : null;
  }

  function promoteAttachments(entry,taskId) {
    if (!entry.attachments?.length) return [];
    run('INSERT INTO files SELECT id,?,name,data FROM proposal_files WHERE entry=?',taskId,entry.id);
    run('DELETE FROM proposal_files WHERE entry=?',entry.id);
    return entry.attachments;
  }

  function resolve(actor, id, input) {
    return tx(() => {
      const entry = read('entry', id);
      if (!canSeeEntry(actor,entry)) fail(404,'Запись не найдена.');
      if (entry.state !== 'pending') fail(409, 'Решение уже записано.');
      need(input.action, ['accept','reject','share'].includes(input.action), 'Выберите решение.');
      if (input.action === 'share') {
        if (entry.type !== 'document' || entry.by !== actor.id) fail(403,'Передать на утверждение можно свой черновик документа.');
        entry.shared = true;
        return set('entry',entry);
      }
      if (entry.type === 'document' && !canPublishDoc(actor,entry) && !(entry.by === actor.id && input.action === 'reject')) {
        fail(403,'Нет права утвердить это предложение.');
      }
      if (input.action === 'reject' && entry.type !== 'document') {
        run("UPDATE retries SET result='null' WHERE method IN ('task','approved-result') AND json_extract(result,'$.id')=?", entry.id);
        run('DELETE FROM inbox WHERE id=?', entry.id);
        return { id:entry.id, deleted:true };
      }
      if (input.action === 'accept' && entry.type === 'task') {
        const fields = { ...entry.taskFields };
        for (const key of ['priority','tag','assignee','reviewer','due','risk']) {
          if (Object.hasOwn(input,key)) fields[key] = input[key];
        }
        if (!fields.assignee) fields.delegated = false;
        const task = newTask(actor, {
          ...fields,
          title: input.title ?? entry.title,
          summary: input.summary ?? entry.body,
          criteria: input.criteria ?? entry.criteria,
        });
        if (entry.attachments?.length) {
          const record = read('task',task.id);
          record.attachments = promoteAttachments(entry,task.id);
          set('task',record);
        }
        Object.assign(entry, {
          title:task.title, body:task.summary, criteria:task.criteria, createdTask:task.id,
          taskFields:Object.fromEntries(['tag','due','priority','reviewer','assignee','risk','links','documentIds','delegated'].map(key => [key,task[key]])),
        });
      } else if (input.action === 'accept' && entry.type === 'result') {
        const task = read('task',entry.taskId);
        checkOwner(task,actor);
        if (task.archivedAt || !matchesResultVersion(entry.version,resultVersion(task))) {
          fail(409,'Версия задачи изменилась. Подготовьте новый отчёт.');
        }
        const previous = publishedResult(task,actor,entry.version);
        const source = entry.source === 'agent' ? 'agent' : 'human';
        const result = previous ?? addComment(task,{...actor,scope:source},entry,true);
        if (previous) Object.assign(result,{ body:entry.body, mentions:mentionedBy(entry,actor), role:source });
        result.files = promoteAttachments(entry,task.id);
        result.resultVersion = entry.version;
        entry.publishedResult = result.id;
        event(task,actor.id,previous ? 'Обновил отчёт о работе' : 'Опубликовал отчёт о работе');
        bump(task);
      } else if (input.action === 'accept') {
        const task = entry.taskId ? read('task', entry.taskId) : null;
        if (task && !task.completed) fail(409, 'Дождитесь подтверждённого слияния связанной задачи.');
        const doc = entry.documentId ? read('doc', entry.documentId)
          : insert('doc', { category: entry.category, folderId:folderInCategory(entry.folderId, entry.category), versions: [] });
        const current = doc.versions.at(-1)?.rev ?? 0;
        if (current !== entry.baseRev) fail(409, 'Документ изменился. Подготовьте новый черновик на актуальной версии.');
        doc.versions.push({ rev: current + 1, title: entry.title, body: entry.body, reason: entry.reason,
          by: entry.by, approvedBy: actor.id, at: now(), taskId: entry.taskId, merge: task?.completed?.merge });
        set('doc', doc);
        entry.publishedDoc = doc.id;
      }
      Object.assign(entry, { state: input.action === 'accept' ? 'accepted' : 'rejected', resolvedBy: actor.id, resolvedAt: now(),
        decision: str(input.note, 'Причина решения', 4000, false) });
      return set('entry', entry);
    });
  }
  function markProblem(number, reason, snap) {
    const { head, headRef, base: target, state, merged, author } = snap;
    run('INSERT OR REPLACE INTO orphans VALUES(?,?)', number, JSON.stringify({ number, reason, head, headRef, target, state, merged, author, at: now() }));
  }
  function applySnapshot(snap, manual = null) {
    return tx(() => {
      const existing = get('SELECT * FROM links WHERE repo=? AND pr=?', repoId, snap.number);
      if (existing && !existing.active) {
        if (snap.merged) markProblem(snap.number, 'Слит PR из завершённой попытки.', snap);
        if (manual) fail(409, 'Этот PR уже привязывался к завершённой попытке.');
        return null;
      }
      const branchMatch = /^[a-z\d-]+\/T-(\d+)-[a-z\d-]+$/.exec(snap.headRef);
      const markerLines = snap.body.split(/\r?\n/).filter(line => /^\s*Workspace-Task\s*:/i.test(line));
      const marker = markerLines.length === 1 ? /^Workspace-Task: T-(\d+)$/.exec(markerLines[0].trim()) : null;
      const id = existing?.task ?? manual?.taskId ?? Number(marker?.[1]);
      const task = Number.isSafeInteger(id) && id > 0 ? parse(get('SELECT data FROM tasks WHERE id=?', id)) : null;
      const owner = task?.assignee && people().find(person => person.id === task.assignee);
      const replacing = manual && task?.pr && task.pr.number !== snap.number;
      const identity = snap.headRepo === repoId && snap.baseRepo === repoId && owner?.github && owner.active && snap.author === owner.github;
      const markersMatch = branchMatch && marker && Number(branchMatch[1]) === id && Number(marker[1]) === id;
      let problem;
      if (!task || !identity) problem = 'Проверьте задачу, репозиторий и GitHub-логин исполнителя.';
      else if (snap.base !== base) problem = `Целевая ветка должна быть ${base}.`;
      else if (manual && (task.completed || task.archivedAt || snap.merged || !task.assignee)) problem = 'Привязку можно исправить у активной задачи до слияния.';
      else if (manual && snap.headRef !== task.branch) problem = 'Рабочая ветка PR должна совпасть с текущей попыткой задачи.';
      else if (replacing && (task.pr.merged || snap.state !== 'open')) problem = 'Для замены привязки нужен открытый PR, пока прежний PR не слит.';
      else if (!manual && task.pr && task.pr.number !== snap.number) problem = 'К задаче уже привязан другой PR.';
      else if (!existing && (task.completed || task.archivedAt || (!snap.merged && snap.state !== 'open') || (manual && snap.merged))) problem = 'Проверьте, что задача активна и PR открыт или слит.';
      else if (!existing && !manual && (!markersMatch || snap.headRef !== task.branch)) problem = 'Ветка и строка Workspace-Task должны совпасть с карточкой.';
      else if (existing && (snap.headRef !== task.branch || (!manual && !task.pr?.manual && !markersMatch))) problem = 'Данные привязанного PR изменились. Требуется проверка привязки.';
      else if (existing && manual && existing.task !== manual.taskId) problem = 'PR уже связан с другой задачей.';
      if (problem && manual) return { problem };
      if (problem) {
        markProblem(snap.number, problem, snap);
        if (existing && task && !task.completed && task.syncError !== problem) {
          task.syncError = problem;
          bump(task);
        }
        return { problem };
      }
      if (replacing) run('UPDATE links SET active=0 WHERE repo=? AND pr=?', repoId, task.pr.number);
      if (!existing) run('INSERT INTO links VALUES(?,?,?,1)', repoId, snap.number, task.id);
      run('DELETE FROM orphans WHERE pr=?', snap.number);
      if (task.completed) return expose(task,snap.number);
      const before = task.pr;
      const returnedFromArchive = task.archivedAt && (snap.state === 'open' || snap.merged);
      if (returnedFromArchive) {
        delete task.archivedAt;
        event(task, 'github', 'Вернул задачу из архива после изменения PR');
      }
      const { body, headRepo, baseRepo, ...observed } = snap;
      task.pr = { ...observed, manual: manual ? { by: manual.by, reason: manual.reason } : before?.manual ?? null };
      const hadSyncError = !!task.syncError;
      delete task.syncError;
      if ((replacing || before?.head !== snap.head) && !snap.merged) {
        delete task.approval;
        delete task.handoff;
        delete task.changes;
      }
      if (before?.baseHead !== snap.baseHead && !snap.merged) delete task.approval;
      if (!snap.merged && task.approval?.source === 'release' &&
          (snap.state !== 'open' || !releaseMatches(task,snap.baseHead) || snap.mergeable === false)) {
        delete task.approval;
      }
      if (!snap.merged && task.approval?.source === 'lead' && (snap.state !== 'open' ||
          !leadDecisionMatches(task,snap.baseHead) || snap.mergeable === false || snap.behind > 0)) {
        delete task.approval;
        event(task,'github','Условия приёмки изменились. Нужно новое решение руководителя.');
      }
      if (!before) event(task, manual?.by || 'github', `Привязан PR #${snap.number}`);
      else if (replacing) event(task, manual.by, `Заменил привязку PR #${before.number} на #${snap.number}`);
      else if (manual && (before.manual?.by !== manual.by || before.manual?.reason !== manual.reason)) {
        event(task, manual.by, `Уточнил привязку PR #${snap.number}`);
      }
      if (before && before.head !== snap.head) event(task,'github','GitHub подтвердил новый коммит PR. Нужна проверка новой версии.');
      if (before && !snap.merged && before.state !== snap.state) event(task,'github',snap.state === 'closed' ? 'PR закрыт без слияния.' : 'PR снова открыт.');
      if (before && !snap.merged && before.draft !== snap.draft) event(task,'github',snap.draft ? 'PR переведён в черновик.' : 'PR открыт для ревью.');
      if (before?.checks !== snap.checks && (snap.checks === 'passed' || snap.checks === 'failed') && !snap.merged) {
        event(task,'github',snap.checks === 'passed' ? 'Обязательные проверки GitHub прошли.' : 'Обязательные проверки GitHub не прошли.');
      }
      if (snap.merged && !before?.merged) {
        const route = reviewRoute(task);
        const approval = task.approval;
        const accepted = approval?.head === snap.head && approval.base === snap.mergeBase &&
          approval.route === route && Date.parse(approval.at) <= Date.parse(snap.mergedAt) + 999
          ? approval : null;
        const mergedBy = people().find(person => person.active && person.github === snap.mergedBy);
        const independent = mergedBy && mergedBy.id !== task.assignee;
        const githubReviewer = independent && snap.filesComplete && snap.files.length > 0 && (route === 'technical'
          ? tech(mergedBy)
          : tech(mergedBy) || lead(mergedBy) || task.reviewer === mergedBy.id);
        const leadApproval = accepted && leadDecisionMatches(task,snap.mergeBase) && mergedBy?.role === 'lead' &&
          mergedBy.id === accepted.by && mergedBy.github === accepted.github ? accepted : null;
        const personal = accepted?.source === 'release' && settings('personalRun.' + accepted.run);
        const releaseApproval = personal?.state === 'running' && personal.fingerprint === accepted.fingerprint &&
          Date.parse(personal.expiresAt) > Date.parse(snap.mergedAt) && mergedBy?.role === 'lead' &&
          mergedBy.id === accepted.by && mergedBy.github === accepted.github && releaseMatches(task,snap.mergeBase) ? accepted : null;
        const localApproval = accepted && !['lead','release'].includes(accepted.source) && accepted.by !== task.assignee ? accepted : null;
        const allowedMerge = releaseApproval || leadApproval || githubReviewer || (route === 'routine' && localApproval && mergedBy?.id === task.assignee);
        const routeSatisfied = (releaseApproval || leadApproval || githubReviewer || localApproval) && !changesRequested(task, snap.head);
        const approvalEvidence = releaseApproval ?? leadApproval ?? localApproval ?? (githubReviewer ? {
          head:snap.head, base:snap.mergeBase, by:mergedBy.id, at:snap.mergedAt, route,
          note:'Ревью подтверждено слиянием PR в GitHub.', source:'github',
        } : null);
        if (routeSatisfied && allowedMerge && checksReady(snap) && sha(snap.merge) && sha(snap.mergeBase)) {
          task.completed = { at: snap.mergedAt, merge: snap.merge, head: snap.head, pr: snap.number, by: mergedBy.id,
            approval: approvalEvidence, files: snap.files, report: task.reports.filter(r => r.kind === 'work' && r.head === snap.head).at(-1) ?? null };
          event(task, 'github', 'Слияние подтверждено');
        } else {
          event(task, 'github', 'Слияние обнаружено. Приёмку подтвердить не удалось.');
        }
      }
      // A refresh updates evidence without invalidating a form when nothing material changed.
      const stable = value => value && JSON.stringify({ ...value, checkedAt: undefined });
      const saved = stable(before) === stable(task.pr) && !hadSyncError && !returnedFromArchive ? set('task', task) : bump(task);
      return expose(saved,snap.number);
    });
  }
  function applyRelease(confirmed, taskIds) {
    return tx(() => {
      const current = settings('latestVerifiedRelease');
      if (!current || Date.parse(confirmed.at) > Date.parse(current.at) || current.tag === confirmed.tag) {
        putSetting('latestVerifiedRelease', confirmed);
      }
      for (const id of taskIds) {
        const task = read('task', id);
        if (task.completed && !task.completed.release) {
          task.completed.release = confirmed;
          event(task, 'github', `Вошло в релиз ${confirmed.tag}`);
          bump(task);
        }
      }
    });
  }
  function flagSync(number, message) {
    const link = get('SELECT task FROM links WHERE repo=? AND pr=? AND active=1', repoId, number);
    if (!link) return;
    const task = read('task', link.task);
    if (!task.completed && task.syncError !== message) { task.syncError = message; bump(task); }
  }
  return { repo, repoId, base, read, list, documentFolders, manageDocuments, settings, putSetting, saveCategory, people, addMember, updateMember, newTask, createTask, changeTask, report, propose, resolve, entriesFor, submissions, proposalFile, attachment, submitResult, applySnapshot, applyRelease, flagSync, markSeen, unseenCounts, unseenReviews,
    task:readTask, tasks,
    orphans: () => all('SELECT data FROM orphans ORDER BY pr DESC').map(parse) };
}
