import { fail, sha, str } from './core.mjs';
import { limits as labLimits } from './lab-upload.mjs';
import { developmentPrompt, mcpGuidePath, reviewPrompt } from '../src/shared/lib/task-prompts.mjs';

const S = { type:'string' };
const N = { type:'integer', minimum:0 };
const id = { oneOf: [{ type:'integer', minimum:1 }, { type:'string', pattern:'^(T-)?[0-9]+$' }] };
const readModes = ['agent','dev','review','docs'];
const taskField = { taskId:id };
const files = { type:'array',maxItems:10,items:{
  type:'object',properties:{name:S,data:S},required:['name','data'],additionalProperties:false,
} };


function matches(value, schema) {
  if (schema.oneOf) return schema.oneOf.some(option => matches(value, option));
  if (schema.enum) return schema.enum.includes(value);
  if (schema.type === 'integer') return Number.isSafeInteger(value) && value >= schema.minimum;
  if (schema.type === 'string') return typeof value === 'string' && (!schema.pattern || RegExp(schema.pattern).test(value));
  if (schema.type === 'boolean') return typeof value === 'boolean';
  if (schema.type === 'array') {
    return Array.isArray(value) && value.length <= (schema.maxItems ?? Infinity) && value.every(item => matches(item,schema.items));
  }
  if (schema.type === 'object') {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      (schema.additionalProperties !== false || Object.keys(value).every(key => Object.hasOwn(schema.properties ?? {},key))) &&
      (schema.required ?? []).every(key => Object.hasOwn(value,key)) &&
      Object.entries(value).every(([key,item]) => matches(item,schema.properties?.[key]));
  }
  return false;
}

export function createMcp(workspace, origin, sync, requiredChecks = [], labs) {
  const methods = {};
  const available = (tool,actor) => tool && tool.modes.includes(actor.access ?? actor.scope) &&
    (!tool.visible || tool.visible(actor));
  function tool(name, description, modes, properties, required, handler, annotations) {
    methods[name] = { descriptor: { name, description, inputSchema: { type:'object', properties, required, additionalProperties:false }, annotations }, modes, handler };
  }
  tool('list_workspace','Read workspace tasks, documents, inbox entries, members, categories, releases or unresolved GitHub links. Inbox entries are filtered by the current member’s access.',readModes,{
    collection:{enum:['tasks','documents','inbox','members','categories','releases','github_links']},
    query:S, offset:N, limit:{type:'integer',minimum:1},
  },['collection'], (actor, { collection, query, offset = 0, limit = 25 }) => {
    const sources = {
      tasks:() => workspace.tasks(),
      documents:() => workspace.list('doc'),
      inbox:() => workspace.entriesFor(actor),
      members:() => workspace.people(),
      categories:() => workspace.settings('taskCategories') ?? [],
      releases:() => workspace.settings('latestVerifiedRelease') ? [workspace.settings('latestVerifiedRelease')] : [],
      github_links:() => workspace.orphans(),
    };
    const needle = (query ?? '').trim().toLocaleLowerCase('ru');
    const items = sources[collection]().filter(item => !needle || JSON.stringify(item).toLocaleLowerCase('ru').includes(needle));
    const page = items.slice(offset, offset + Math.min(limit, 50));
    return { items:page, nextOffset:offset + page.length < items.length ? offset + page.length : null };
  });
  tool('get_project_history','Read integrated tasks and release status, newest merge first.',readModes,{offset:N,limit:{type:'integer',minimum:1}},[], (_, {offset = 0,limit = 20}) => {
    const history = workspace.tasks().filter(task => task.completed).sort((a,b) => b.completed.at.localeCompare(a.completed.at));
    const items = history.slice(offset,offset + Math.min(limit,50)).map(
      ({id,number,title,status,completed}) => ({id,number,title,status,completed}),
    );
    return { items, nextOffset:offset + items.length < history.length ? offset + items.length : null,
      latestRelease:workspace.settings('latestVerifiedRelease') ?? null };
  });
  tool('get_project_context','Read the published project documents and repository settings.',readModes,{},[], () => ({
    repo:workspace.repo, base:workspace.base,
    taskActions:'По явной просьбе пользователя возьми свободную задачу через claim_task или верни свою через release_task. После взятия сообщи сводку в чате до начала правок.',
    gitPolicy:'Коммить и отправляй изменения в личную рабочую ветку. Слияния между личными ветками допускаются в рамках своего аккаунта. Для общей ветки открой PR и передай слияние человеку.',
    folders:workspace.documentFolders(),
    documents:workspace.list('doc').map(doc => {
      const { title, rev, at } = doc.versions.at(-1);
      return { id:doc.id, category:doc.category, folderId:doc.folderId ?? null, title, rev, at };
    })
  }));
  tool('list_assignments','List your current assigned tasks and their status.',readModes,{},[], actor =>
    workspace.tasks().filter(t => t.assignee === actor.id && !t.completed && !t.archivedAt).map(({id, number, title, delegated, status}) => ({id, number, title, delegated, status})));
  tool('get_task','Read a task, its acceptance criteria and discussion.',readModes,taskField,['taskId'], (_, args) => {
    const task = workspace.task(args.taskId);
    return { ...task, url:origin + '/#task/' + task.id };
  });
  const assignmentFields = {
    ...taskField, rev:{type:'integer',minimum:1,description:'Current task revision from get_task.'}, requestId:S,
  };
  const claimFields = {
    ...assignmentFields,
    slug:{type:'string',pattern:'^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$',description:'Short lowercase English kebab-case goal for the branch name (e.g. "hub-suggestion"). Pass this whenever claiming a task so the branch becomes <user>/T-NNN-<slug>; if omitted, falls back to "<category>-work".'},
  };
  const assignmentInputs = ['taskId','rev','requestId'];
  const assignmentModes = ['agent'];
  tool('get_my_lab','Get your own public laboratory URL, current revision and static build limits.',assignmentModes,
    {},[],actor => labs.inspect(actor),{readOnlyHint:true,idempotentHint:true});
  tool('publish_my_lab','Publish a complete static build to your own laboratory. Use relative asset URLs, include index.html and up to 4096 files, 1 GiB decoded total. Include a current lab-preview.jpg (16:9 JPEG, up to 1 MiB). Use get_my_lab revision or "empty". Single call: up to 20 MiB as files [{path,data}] in standard base64. Larger builds: use ops/publish-lab.mjs or send ordered calls up to 12 MiB each, same UUID uploadId and expectedRevision, part starting at 0, final boolean. Finish one file before starting another. For split files provide byte offset and full size with every fragment. Only final:true switches the site. Optional buildRevision verifies the complete SHA-256. To cancel, send expectedRevision, uploadId, abort:true and files:[]. Uploads expire after one hour of inactivity.',assignmentModes,{
    expectedRevision:{type:'string',pattern:'^(empty|[a-f0-9]{64})$'},
    uploadId:S, part:N, final:{type:'boolean'}, abort:{type:'boolean'},
    buildRevision:{type:'string',pattern:'^[a-f0-9]{64}$'},
    files:{type:'array',maxItems:labLimits.maxFiles,items:{type:'object',properties:{path:S,data:S,offset:N,size:N},required:['path','data'],additionalProperties:false}},
  },['expectedRevision','files'],(actor,args) => labs.publish(actor,args),{readOnlyHint:false,destructiveHint:true,idempotentHint:true});
  methods.get_my_lab.visible = methods.publish_my_lab.visible = actor => labs?.enabled(actor);
  const assignmentAnnotations = {readOnlyHint:false,destructiveHint:false,idempotentHint:true};
  tool('claim_task','Take an unassigned task for the current member after an explicit user request. Fetch get_task first. Always pass a short English kebab-case "slug" describing the task goal (e.g. "hub-suggestion") so the branch is named <user>/T-NNN-<slug>; if omitted, falls back to "<category>-work". Show the returned brief in chat before editing code.',assignmentModes,claimFields,assignmentInputs,
    (actor, {taskId,rev,requestId,slug}) => {
      const task = workspace.changeTask(actor,taskId,'claim',{rev,requestId,...(slug ? {slug} : {})});
      const current = workspace.task(task.id);
      if (current.assignee !== actor.id || current.attempt !== task.attempt || current.archivedAt || current.completed || current.pr?.merged) {
        fail(409,'После взятия назначение или статус изменились. Обновите карточку через get_task.');
      }
      const people = workspace.people();
      const member = id => id ? {id,name:people.find(person => person.id === id)?.name ?? id} : null;
      return {
        taskId:current.number, title:current.title, taskUrl:origin+'/#task/'+current.id,
        createdBy:member(current.author), assignedBy:member(actor.id), assignee:member(current.assignee),
        reviewer:member(current.reviewer), due:current.due || null, priority:current.priority, category:current.tag || null,
        status:current.status, attempt:current.attempt, branch:current.branch, baseBranch:workspace.base, repo:workspace.repo,
        description:current.summary, criteria:current.criteria, attachments:current.attachments ?? [], links:current.links ?? [],
        recentComments:current.comments.slice(-5), commentCount:current.comments.length,
        checks:{ required:requiredChecks, status:current.pr?.checks ?? null, head:current.pr?.head ?? null },
        nextStep:'Сначала покажи эту сводку пользователю. Укажи критерии, срок и состояние проверок. Отметь отсутствующие данные. Перед правками прочитай AGENTS.md проекта и сверь статус через get_task_status.',
      };
    },assignmentAnnotations);
  tool('release_task','Return a task assigned to the current member after their explicit request. Preserve local work first. Open or stale linked PRs block the return. Fetch get_task first.',assignmentModes,assignmentFields,assignmentInputs,
    (actor, {taskId,rev,requestId}) => {
      const task = workspace.changeTask(actor,taskId,'release',{rev,requestId});
      const current = workspace.task(task.id);
      return { taskId:current.number, taskUrl:origin+'/#task/'+current.id,
        status:current.status, assignee:current.assignee, returnedAttempt:task.attempt, currentAttempt:current.attempt };
    },assignmentAnnotations);
  tool('get_task_prompt','Get instructions for the current stage of a task. Returns a review prompt for a task at review, a development prompt for your active task, or the next step when the task needs a human action.',readModes,taskField,['taskId'], (actor, {taskId}) => {
    const task = workspace.task(taskId);
    const context = { taskId:task.number, status:task.status, taskUrl:origin+'/#task/'+task.id };
    const guidance = text => ({ ...context, kind:'guidance', prompt:text+' Откройте '+context.taskUrl+'.' });
    if (task.archivedAt) return guidance('Задача в архиве. Перед новой работой попроси человека проверить карточку и при необходимости восстановить её.');
    if (task.completed) return guidance('Задача уже завершена. Для дополнительной работы попроси человека поставить новую задачу.');
    if (task.status === 'incident') return guidance('PR слит без подтверждения рабочего процесса. Передай карточку техническому администратору.');
    if (task.status === 'stale' || task.syncError) return guidance('Данные GitHub устарели. Обнови сведения в карточке перед продолжением.');
    if (task.status === 'backlog') return guidance('Задача свободна. Кратко изложи её смысл. Вызови claim_task только по явной просьбе пользователя.');

    const pr = task.pr;
    if (task.status === 'review' || task.status === 'approved') {
      if (!task.reviewRef || pr?.state !== 'open' || !sha(pr.head) || !sha(pr.baseHead)) {
        return guidance('Для ревью нужен открытый PR с подтверждённой привязкой и актуальными коммитами.');
      }
      return { ...context, kind:'review', pullRequestUrl:`https://github.com/${workspace.repo}/pull/${pr.number}`,
        head:pr.head, base:pr.baseHead, prompt:(task.status === 'approved' ? 'Решение ревью уже записано. Если человек просит перепроверить PR, используй текущую версию.\n\n' : '') + reviewPrompt(task.number,origin) };
    }
    if (task.assignee !== actor.id || !task.branch) {
      return guidance('Задача закреплена за другим участником. Предложи посмотреть её состояние в карточке.');
    }
    const nextStep = {
      changes:'Перед новой правкой прочитай замечания ревью и проверь статус PR.',
      behind:'Сначала обнови личную ветку относительно общей базы и проверь конфликты.',
      checks:pr?.checks === 'disabled' ? 'Дождись, пока GitHub определит возможность слияния PR.' :
        'Сначала посмотри актуальные проверки PR. Если они выполняются, дождись результата перед новыми изменениями.',
      draft:'PR пока в черновиках. Заверши проверку критериев, затем попроси человека передать PR на ревью.',
      closed:'PR закрыт. Уточни у человека, нужно ли переоткрыть его или начать новую попытку.',
    }[task.status];
    const prompt = developmentPrompt(task.number,origin);
    return { ...context, kind:'development', prompt:nextStep ? nextStep+'\n\n'+prompt : prompt };
  },{readOnlyHint:true,idempotentHint:true});
  tool('get_task_attachment','Read an attachment from a task comment. Use the task and file identifiers returned by get_task, including task and report attachments.',readModes,
    { ...taskField,fileId:S },['taskId','fileId'], (_, args) =>
      workspace.attachment(args.taskId,str(args.fileId,'Вложение',50)));
  tool('get_task_status','Read GitHub evidence and its freshness for a task.',readModes,taskField,['taskId'], (_, args) => {
    const { status, pr, branch, approval, syncError, number, route } = workspace.task(args.taskId);
    return { status, pr, branch, approval, syncError, number, route };
  });
  tool('get_related_changes','Read integrated tasks from the same category, newest first.',readModes,taskField,['taskId'], (_, args) => {
    const task = workspace.task(args.taskId);
    return workspace.tasks().filter(t => t.completed && t.id !== task.id && (!task.tag || task.tag === t.tag))
      .sort((a,b) => b.completed.at.localeCompare(a.completed.at)).slice(0,15);
  });
  tool('get_document','Read current or historical published Markdown.',readModes,{ documentId:id, version:N },['documentId'], (_, args) => {
    const doc = workspace.read('doc', args.documentId);
    const version = args.version ? doc.versions.find(x => x.rev === args.version) : doc.versions.at(-1);
    if (!version) fail(404, 'Утверждённая версия не найдена.');
    return { id:doc.id, category:doc.category, folderId:doc.folderId ?? null, ...version };
  });
  tool('get_my_proposals','Read your proposals and human decisions.',readModes,{},[], actor =>
    workspace.entriesFor(actor).filter(item => item.by === actor.id).slice(0,30).map(item => {
      const { id,type,title,state,decision,createdTask,publishedDoc,possibleDuplicate } = item;
      return { id,type,title,state,decision,createdTask,publishedDoc,possibleDuplicate };
    }));
  tool('suggest_task','Send a complete proposed task to the human inbox. A person must accept it before it appears on the board.', ['agent','dev'],
    {
      ...taskField, requestId:S,title:S,summary:S,body:S,criteria:S,tag:S,due:S,
      slug:claimFields.slug,
      priority:{enum:['low','normal','high']}, reviewer:S, assignee:S,
      risk:{enum:['routine','technical']}, delegated:{type:'boolean'},
      links:{type:'array',maxItems:20,items:{type:'object',properties:{url:S,label:S},required:['url'],additionalProperties:false}},
      files,
    }, ['requestId','title','criteria'],
    (actor, args) => workspace.propose(actor, 'task', args));
  tool('propose_document_change','Propose an exact change to a document for human approval. Supply documentId, current baseRev, and full revised Markdown. Include the location and reason when helpful.', ['agent','docs'],
    { ...taskField, documentId:id, baseRev:N, requestId:S, title:S, body:S, reason:S, location:S, folderId:S, category:{enum:['mechanic','architecture','guide','decision']} },
    ['requestId','title','body','baseRev'], (actor, args) => workspace.propose(actor, 'document', args));

  tool('submit_approved_work_result','Save a private report draft with text or attachments after a person approved the exact PR head. The author can publish it from the personal inbox. Tell the user before submitting.', ['agent','dev'],
    { ...taskField,head:S,requestId:S,body:S,files,mentions:{type:'array',items:S,maxItems:10} },
    ['taskId','head','requestId'], async (actor,args) => {
      const task = workspace.task(args.taskId);
      if (task.assignee !== actor.id) fail(403,'Отчёт отправляет исполнитель задачи.');
      if (!task.completed && task.status === 'approved' && task.pr.head === args.head) await sync.refresh(task.pr.number);
      return workspace.submitResult(actor,args);
    });

  async function rpc(actor, payload) {
    const valid = payload && typeof payload === 'object' && !Array.isArray(payload) && payload.jsonrpc === '2.0' && typeof payload.method === 'string';
    const id = valid && (typeof payload.id === 'string' || typeof payload.id === 'number') ? payload.id : null;
    const ok = result => ({ jsonrpc:'2.0', id, result });
    const err = (code, message) => ({ jsonrpc:'2.0', id, error:{code,message} });
    if (!valid) return err(-32600,'Invalid request');
    if (id === null) return null;
    const params = payload.params ?? {};
    if (payload.method === 'initialize') {
      const supported = ['2025-03-26','2025-06-18','2025-11-25'];
      return ok({ protocolVersion:supported.includes(params.protocolVersion) ? params.protocolVersion : '2025-06-18',
        capabilities:{tools:{}},
        instructions:`Перед действием сообщи человеку, что сделаешь, и после сообщи результат. Возьми свободную задачу или верни свою через MCP только по явной просьбе пользователя. После взятия покажи сводку карточки до правок. Итоговое решение ревью, слияние в общую ветку, публикация отчёта или документа и настройки аккаунта остаются за человеком. Гайд по MCP: ${origin}${mcpGuidePath}`,
        serverInfo:{name:'mognum-opus-workspace',version:'1.0.0'} });
    }
    if (payload.method === 'ping') return ok({});
    if (payload.method === 'tools/list') return ok({ tools:Object.values(methods).filter(tool => available(tool,actor)).map(tool => tool.descriptor) });
    if (payload.method !== 'tools/call') return err(-32601,'Method not found');
    try {
      const name = str(params.name, 'Операция', 100);
      const tool = Object.hasOwn(methods, name) && methods[name];
      if (!available(tool,actor)) {
        fail(403, 'Этот инструмент недоступен для ключа. Сверьте его возможности через tools/list.');
      }
      const args = params.arguments ?? {};
      const schema = tool.descriptor.inputSchema;
      if (typeof args !== 'object' || Array.isArray(args) || Object.entries(args).some(([key,value]) => !Object.hasOwn(schema.properties,key) || !matches(value,schema.properties[key]))
        || schema.required.some(key => !Object.hasOwn(args,key))) fail(400,'Проверьте поля операции.');
      const value = await tool.handler(actor, args);
      return ok({content:[{type:'text',text:JSON.stringify(value)}]});
    } catch (error) {
      if (!error.status) throw error;
      return ok({isError:true,content:[{type:'text',text:error.message}]});
    }
  }
  return rpc;
}
