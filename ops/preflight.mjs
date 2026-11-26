import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export function preflight({ cwd = process.cwd(), base, expected }) {
  const git = (...args) => {
    const result = spawnSync('git',args,{cwd,encoding:'utf8',timeout:30000,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
    if (result.error || result.status !== 0) throw new Error(result.stderr?.trim() || result.error?.message || 'Git завершился с ошибкой.');
    return result.stdout.trim();
  };
  if (!/^[a-z][a-z0-9-]{1,35}$/.test(base || '') || base === 'main') throw new Error('Укажите отдельную ветку интеграции.');
  if (expected && !/^[a-z0-9][a-z0-9-]*\/T-\d+-[a-z0-9-]+$/.test(expected)) throw new Error('Укажите ветку из карточки задачи.');
  const branch = git('branch','--show-current');
  const uncommitted = Boolean(git('status','--porcelain'));
  const remote = git('remote','get-url','origin');
  git('fetch','--prune','origin');
  const baseHead = git('rev-parse','--verify','refs/remotes/origin/'+base+'^{commit}');
  const warnings = [];
  if (uncommitted) warnings.push('Есть локальные изменения. Сохраните их перед переключением или обновлением ветки.');
  if (!branch) warnings.push('Вы открыли отдельный коммит. Перейдите на рабочую ветку задачи.');
  if (expected && branch !== expected) warnings.push('Открыта другая ветка. Сохраните работу и выберите ветку из карточки.');
  if (expected && branch === expected) {
    const [behind] = git('rev-list','--left-right','--count',`${baseHead}...HEAD`).split(/\s+/).map(Number);
    if (behind > 0) warnings.push(`В общей ветке ${behind} новых коммитов. Обновите ветку задачи и повторите проверки.`);
    const tracked = git('for-each-ref','--format=%(refname)','refs/remotes/origin/'+expected);
    if (tracked) {
      const [remoteAhead] = git('rev-list','--left-right','--count',`${tracked}...HEAD`).split(/\s+/).map(Number);
      if (remoteAhead > 0) warnings.push('На GitHub есть изменения в рабочей ветке. Сначала получите их и разберитесь с расхождением.');
    }
  }
  return { remote,branch,base,baseHead,uncommitted,warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [base,expected] = process.argv.slice(2);
  try {
    const result = preflight({base,expected});
    console.log(`Текущая ветка: ${result.branch || 'нет'}. Свежая основа: origin/${base} ${result.baseHead.slice(0,8)}.`);
    for (const message of result.warnings) console.log(message);
    process.exitCode = result.warnings.length ? 2 : 0;
  } catch (error) {
    console.error('Не удалось проверить свежесть ветки. Сохраните работу и сообщите об этом оператору.');
    console.error(error.message.replace(/https?:\/\/[^\s/@]+@/g,'https://[скрыто]@'));
    process.exitCode = 1;
  }
}
