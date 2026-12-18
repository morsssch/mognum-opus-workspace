import { fail, sha } from './core.mjs';
import { protectedFiles, taskNumber } from './workspace.mjs';

const repo = 'MOGNUM-OPUS/mognum-opus-fishing';
const markers = pr => (pr?.body ?? '').split(/\r?\n/).filter(line => /^\s*Workspace-Task\s*:/i.test(line));
const validId = id => Number.isSafeInteger(id) && id > 0;
const conflict = message => fail(409,message);
const incomplete = () => fail(502,'GitHub вернул неполные данные. Повторите проверку состава.');

function validateBranches(branches) {
  if (!Array.isArray(branches) || branches.length > 8) fail(400,'За один раз можно выбрать до восьми веток.');
  const seen = new Set();
  for (const name of branches) {
    if (typeof name !== 'string' || !/^artur\/[a-z\d][a-z\d._-]{0,99}$/i.test(name) ||
        !name.startsWith('artur/') || name.includes('..') || /(?:\.|\.lock)$/i.test(name)) {
      fail(400,'Укажите личную ветку artur/имя без пробелов и вложенных путей.');
    }
    if (seen.has(name.toLowerCase())) fail(400,'Ветка указана дважды.');
    seen.add(name.toLowerCase());
  }
}

function taskFor(tasks,branch) {
  const matches = tasks.filter(task => task.branch === branch);
  if (!matches.length && !/^artur\/T-\d/i.test(branch)) return null;
  const [task] = matches;
  if (matches.length !== 1 || task.assignee !== 'artur' || !validId(task.id) ||
      !branch.startsWith('artur/'+taskNumber(task.id)+'-') || !validId(task.attempt) ||
      task.archivedAt || task.completed || task.syncError || task.changes ||
      (task.pr ? !['review','checks','approved'].includes(task.status) : task.status !== 'active')) {
    conflict(`Для ${branch} нужна актуальная активная карточка Артура без замечаний. Проверьте назначение и статус.`);
  }
  return task;
}

async function branchTip(read,name) {
  const ref = await read('/branches/'+encodeURIComponent(name));
  const tip = ref?.commit;
  if (ref?.name !== name || !sha(tip?.sha) || !sha(tip.commit?.tree?.sha)) incomplete();
  return tip;
}

// Сравнение GitHub показывает максимум 300 файлов. На границе лимита
// нельзя отличить полный ответ от усечённого. Учитываем обе стороны переименования.
function paths(changes) {
  if (!Array.isArray(changes)) incomplete();
  if (changes.length >= 300) conflict('В сравнении 300 файлов или больше. Разделите выпуск для полной проверки.');
  const files = new Set();
  for (const change of changes) {
    if (change?.status === 'renamed' && !change.previous_filename) incomplete();
    const names = [change?.filename];
    if (change?.previous_filename != null) names.push(change.previous_filename);
    for (const file of names) {
      if (typeof file !== 'string' || !file || /[\x00-\x1f\\]/.test(file) || file.split('/').some(s => !s || s === '.' || s === '..')) incomplete();
      if (/^\.github\/workflows(?:\/|$)/i.test(file) ||
          (/^tools\/telegram-deploy(?:\/|$)/i.test(file) && !file.endsWith('.md'))) {
        conflict('Правила выкладки и служебные скрипты требуют отдельного выпуска. Проверьте '+file+'.');
      }
      files.add(file);
    }
  }
  return [...files].sort();
}

async function compare(read,base,head) {
  const result = await read('/compare/'+base+'...'+head);
  if (!Number.isSafeInteger(result?.behind_by) || !validId(result.ahead_by) || result.behind_by !== 0 ||
      result.merge_base_commit?.sha !== base) {
    conflict('Ветка не содержит актуальную базу или уже целиком вошла в неё. Сверьте историю веток.');
  }
  const files = paths(result.files);
  if (!files.length) conflict('В сравнении нет изменённых файлов.');
  return {files, count:result.ahead_by};
}

async function pendingFiles(read,main,develop) {
  const tree = main.commit.tree.sha;
  if (tree === develop.commit.tree.sha) return [];
  // Релизный merge-коммит main может не входить в develop. В этом случае
  // сравниваем от фактически опубликованного родителя, если его дерево совпадает.
  const relation = await read('/compare/'+main.sha+'...'+develop.sha);
  if (relation?.behind_by === 0 && relation.merge_base_commit?.sha === main.sha) {
    const files = paths(relation.files);
    if (!files.length) incomplete();
    return files;
  }
  const parent = main.parents?.length === 2 && main.parents[1]?.sha;
  if (!sha(parent)) conflict('В main есть отдельные изменения. Сначала синхронизируйте историю веток.');
  const previous = await read('/commits/'+parent);
  if (previous?.sha !== parent || previous.commit?.tree?.sha !== tree) {
    conflict('Дерево main отличается от прошлого выпуска develop. Сначала синхронизируйте ветки.');
  }
  return (await compare(read,parent,develop.sha)).files;
}

async function openPR(read,branch,head,base,baseSha,repoId) {
  const prs = await read('/pulls?state=open&head=MOGNUM-OPUS%3A'+encodeURIComponent(branch)+'&per_page=2');
  if (!Array.isArray(prs)) incomplete();
  if (!prs.length) return null;
  if (prs.length !== 1) conflict('Найдено несколько открытых PR для '+branch+'.');
  if (!validId(prs[0]?.number)) incomplete();
  const pr = await read('/pulls/'+prs[0].number);
  const sameRepo = ref => String(ref?.repo?.id) === String(repoId) && ref.repo.full_name?.toLowerCase() === repo.toLowerCase();
  if (pr?.number !== prs[0].number || pr.state !== 'open' || pr.draft !== false || pr.merged !== false ||
      pr.user?.login?.toLowerCase() !== 'archberg' || !sameRepo(pr.head) || !sameRepo(pr.base) ||
      pr.head.ref !== branch || pr.head.sha !== head || pr.base.ref !== base || pr.base.sha !== baseSha ||
      pr.mergeable !== true || pr.mergeable_state === 'dirty' || (base === 'main' && markers(pr).length)) {
    conflict('Проверьте автора, ветки, готовность и конфликты PR для '+branch+'.');
  }
  return pr;
}

function confirmLink(task,pr,head,develop,files) {
  if (!pr && !task?.pr) return;
  const saved = task?.pr;
  const lines = markers(pr);
  if (!pr || !saved || !task.reviewRef || saved.number !== pr.number || saved.head !== head ||
      saved.headRef !== task.branch || saved.baseHead !== develop || saved.author !== 'archberg' ||
      !saved.filesComplete || saved.merged || saved.draft || saved.state !== 'open' ||
      saved.behind !== 0 || saved.mergeable === false || saved.checks === 'failed' ||
      lines.length !== 1 || lines[0].trim() !== 'Workspace-Task: '+taskNumber(task.id) ||
      !Array.isArray(saved.files) || saved.files.length !== files.length || !files.every(file => saved.files.includes(file))) {
    conflict('Проверьте привязку PR к задаче и обновите статус GitHub в Workspace.');
  }
}

function commitTitle(tip,develop,count) {
  const title = tip.commit.message?.split(/\r?\n/)[0]?.trim();
  if (count !== 1 || tip.parents?.length !== 1 || tip.parents[0].sha !== develop ||
      !title || title.length > 180 || /Workspace-Task\s*:/i.test(title)) {
    conflict('Для создания карточки нужна личная ветка с одним коммитом от develop и заголовком до 180 символов.');
  }
  return title;
}

export async function previewRelease({read, workspace, branches, repoId}) {
  if (String(repoId) !== '1464627655' || (workspace.repo && workspace.repo.toLowerCase() !== repo.toLowerCase()) ||
      (workspace.base && workspace.base !== 'develop')) fail(403,'Личный выпуск недоступен для этого проекта.');
  validateBranches(branches);
  const tasks = workspace.tasks();
  for (const branch of branches) taskFor(tasks,branch);
  const names = ['develop','main',...branches];
  const tips = await Promise.all(names.map(name => branchTip(read,name)));
  const [dev,live] = tips;
  const develop = dev.sha, main = live.sha;
  const [releaseFiles,releasePr,items] = await Promise.all([
    pendingFiles(read,live,dev),
    openPR(read,'develop',develop,'main',main,repoId),
    Promise.all(branches.map(async (branch,index) => {
      const tip = tips[index+2];
      const head = tip.sha;
      const [diff,pr] = await Promise.all([
        compare(read,develop,head), openPR(read,branch,head,'develop',develop,repoId),
      ]);
      const task = taskFor(tasks,branch);
      confirmLink(task,pr,head,develop,diff.files);
      if (!task && tasks.some(t => t.pr?.head === head || t.completed?.head === head)) {
        conflict('Этот коммит уже связан с карточкой. Выберите её ветку.');
      }
      const guarded = protectedFiles({files:diff.files});
      return {
        branch,head,taskId:task?.id ?? null,title:task?.title ?? commitTitle(tip,develop,diff.count),
        pr:pr?.number ?? null,files:diff.files,protectedFiles:guarded,
        technical:task?.risk === 'technical' || guarded.length > 0,attempt:task?.attempt ?? null,
      };
    })),
  ]);
  if (!items.length && !releaseFiles.length) conflict('На основном сайте и в develop одинаковые файлы. Выберите ветки для выпуска.');
  const owners = new Map();
  for (const item of items) {
    for (const path of item.files) {
      const key = path.normalize('NFC').toLowerCase();
      const other = owners.get(key);
      if (other && other !== item.branch) conflict(`Ветки ${other} и ${item.branch} меняют общий путь ${path}. Сначала объедините их вручную.`);
      owners.set(key,item.branch);
    }
  }
  const fresh = await Promise.all(names.map(name => branchTip(read,name)));
  if (fresh.some((tip,index) => tip.sha !== tips[index].sha)) conflict('Во время сверки ветка изменилась. Проверьте состав ещё раз.');
  const current = workspace.tasks();
  for (const name of branches) {
    const before = taskFor(tasks,name), after = taskFor(current,name);
    if (before?.id !== after?.id || before?.rev !== after?.rev) conflict('Карточка изменилась. Проверьте состав ещё раз.');
  }
  return {develop,main,items,releaseFiles,releasePr:releasePr?.number ?? null};
}
