import { fail, sha, str } from './core.mjs';
import { developmentPrompt, reviewPrompt } from '../src/shared/lib/task-prompts.mjs';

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

export function createMcp(workspace, origin, sync) {
  const methods = {};
  function tool(name, description, modes, properties, required, handler, annotations) {
    methods[name] = { descriptor: { name, description, inputSchema: { type:'object', properties, required, additionalProperties:false }, annotations }, modes, handler };
  }
  tool('list_workspace','Read workspace tasks, documents, inbox entries, members, categories, releases or unresolved GitHub links. Inbox includes tasks proposed by people and agents.',readModes,{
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
    taskActions:'Для взятия или возврата задачи открой карточку и попроси пользователя прочитать её на платформе и выполнить действие лично.',
    gitPolicy:'Commit and push to your own working branches. Merge only into your own personal branches. Open a PR for the shared base and leave the merge to a human.',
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
  tool('get_task_prompt','Get instructions for the current stage of a task. Returns a review prompt for a task at review, a development prompt for your active task, or the next step when the task needs a human action.',readModes,taskField,['taskId'], (actor, {taskId}) => {
    const task = workspace.task(taskId);
    const context = { taskId:task.number, status:task.status, taskUrl:origin+'/#task/'+task.id };
    const guidance = text => ({ ...context, kind:'guidance', prompt:text+' Откройте '+context.taskUrl+'.' });
    if (task.archivedAt) return guidance('Задача в архиве. Перед новой работой попроси человека проверить карточку и при необходимости восстановить её.');
    if (task.completed) return guidance('Задача уже завершена. Для дополнительной работы попроси человека поставить новую задачу.');
    if (task.status === 'incident') return guidance('PR слит без подтверждения рабочего процесса. Передай карточку техническому администратору.');
    if (task.status === 'stale' || task.syncError) return guidance('Данные GitHub устарели. Обнови сведения в карточке перед продолжением.');
    if (task.status === 'backlog') return guidance('Попроси человека открыть карточку, прочитать задачу и лично взять её в работу.');

    const pr = task.pr;
    if (task.status === 'review' || task.status === 'approved') {
      if (!task.reviewRef || pr?.state !== 'open' || !sha(pr.head) || !sha(pr.baseHead)) {
        return guidance('Для ревью нужен открытый PR с подтверждённой привязкой и актуальными коммитами.');
      }
      return { ...context, kind:'review', pullRequestUrl:`https://github.com/${workspace.repo}/pull/${pr.number}`,
        head:pr.head, base:pr.baseHead, prompt:reviewPrompt(task,workspace) };
    }
    if (task.assignee !== actor.id || !task.branch) {
      return guidance('Задача закреплена за другим участником. Предложи посмотреть её состояние в карточке.');
    }
    const nextStep = {
      changes:'Перед новой правкой прочитай замечания ревью и результаты упавших проверок.',
      behind:'Сначала обнови личную ветку относительно общей базы и проверь конфликты и CI.',
      checks:'Сначала посмотри актуальные проверки PR. Если они выполняются, дождись результата перед новыми изменениями.',
      draft:'PR пока в черновиках. Заверши проверку критериев, затем попроси человека передать PR на ревью.',
      closed:'PR закрыт. Уточни у человека, нужно ли переоткрыть его или начать новую попытку.',
    }[task.status];
    const prompt = developmentPrompt(task,workspace);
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
    workspace.list('entry').filter(item => item.by === actor.id).slice(0,30).map(item => {
      const { id,type,title,state,decision,createdTask,publishedDoc,possibleDuplicate } = item;
      return { id,type,title,state,decision,createdTask,publishedDoc,possibleDuplicate };
    }));
  tool('suggest_task','Send a complete proposed task to the human inbox. A person must accept it before it appears on the board.', ['agent','dev'],
    {
      ...taskField, requestId:S,title:S,summary:S,body:S,criteria:S,tag:S,due:S,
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
        capabilities:{tools:{}}, instructions:'Сообщай пользователю о следующем действии до его выполнения и о результате после. Через MCP доступны чтение, отправка предложений и отчёт после человеческого ревью. Чтобы взять или вернуть задачу, попроси пользователя открыть карточку, ознакомиться с ней и выполнить действие в рабочем пространстве. Решение ревью и настройки аккаунта доступны человеку.', serverInfo:{name:'mognum-opus-workspace',version:'1.0.0'} });
    }
    if (payload.method === 'ping') return ok({});
    if (payload.method === 'tools/list') return ok({ tools:Object.values(methods).filter(tool => tool.modes.includes(actor.access ?? actor.scope)).map(tool => tool.descriptor) });
    if (payload.method !== 'tools/call') return err(-32601,'Method not found');
    try {
      const name = str(params.name, 'Операция', 100);
      const tool = Object.hasOwn(methods, name) && methods[name];
      if (!tool || !tool.modes.includes(actor.access ?? actor.scope)) {
        fail(403, 'Через MCP можно читать пространство и отправлять предложения. Взятие и возврат задачи, решение ревью и настройки выполните на платформе.');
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
