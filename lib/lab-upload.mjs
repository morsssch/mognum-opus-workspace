import { createHash, randomUUID } from 'node:crypto';
import { closeSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';

const MiB = 1024 * 1024;
export const limits = Object.freeze({maxFiles:4096, maxBytes:1024*MiB, maxChunkBytes:12*MiB, maxSingleBytes:20*MiB});
const ttl = 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = /^[a-f0-9]{64}$/;
const stateFile = 'upload.json', receiptFile = 'receipt.json', spoolFile = 'upload.bin';

export function problem(status,message) { throw Object.assign(new Error(message), {status}); }
function fileInfo(file) {
  const stat = lstatSync(file,{throwIfNoEntry:false});
  if (stat && (!stat.isFile() || stat.nlink !== 1)) problem(409,'Некорректный файл загрузки.');
  return stat;
}
function read(dir,name) {
  const file = join(dir,name);
  const stat = fileInfo(file);
  if (!stat) return;
  if (stat.size > 6*MiB) problem(409,'Некорректное описание загрузки.');
  try { return JSON.parse(readFileSync(file,'utf8')); }
  catch (error) {
    // get_my_lab can race a completed publication without taking the writer lock.
    if (error.code === 'ENOENT') return;
    problem(409,'Не удалось прочитать описание загрузки.');
  }
}
function save(dir,name,value) {
  const temp = join(dir,'entry-'+randomUUID());
  try {
    writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600});
    renameSync(temp,join(dir,name));
  } finally { rmSync(temp,{force:true}); }
}
function discard(dir) {
  rmSync(join(dir,stateFile),{force:true});
  rmSync(join(dir,spoolFile),{force:true});
}
function pending(state,receipt,current) {
  return state && state.expiresAt > Date.now() &&
    !(receipt?.uploadId === state.uploadId && receipt.revision === current);
}
export function activeUpload(root,current) {
  const dir = join(root,'.mognum-publisher');
  if (!lstatSync(dir,{throwIfNoEntry:false})?.isDirectory() ||
      !lstatSync(join(dir,'managed'),{throwIfNoEntry:false})?.isFile()) return;
  const state = read(dir,stateFile);
  if (!state || !pending(state,read(dir,receiptFile),current)) return;
  const {uploadId,expectedRevision,nextPart,expiresAt} = state;
  return {uploadId,expectedRevision,nextPart,expiresAt};
}

// Preserve case on all platforms but forbid aliases, files used as directories and hidden paths.
function register(paths,path) {
  if (typeof path !== 'string' || path.length > 240 || !path.isWellFormed())
    problem(400,'Недопустимый путь файла.');
  let prefix = '';
  for (const component of path.split('/')) {
    if (!component || component.startsWith('.') || /[. ]$/.test(component) ||
      /[<>:"|?*\\\x00-\x1f\x7f]/.test(component) || /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])([.]|$)/i.test(component) ||
      component !== component.normalize('NFC')) problem(400,'Нужны относительные пути к обычным файлам сборки.');
    prefix += (prefix ? '/' : '') + component;
    const key = prefix.toLowerCase(), file = prefix === path;
    const seen = paths.get(key);
    if (seen && (seen.path !== prefix || seen.file || file)) problem(400,'В сборке повторяются или конфликтуют пути.');
    paths.set(key,{path:prefix,file});
  }
}

// A manifest records byte ranges in one private, append-only spool. Interrupted writes
// past the last committed range are truncated before accepting the next part.
function collect(state,files,chunked) {
  if (!Array.isArray(files) || !files.length || files.length > limits.maxFiles)
    problem(400,'Передайте 1–4096 файлов сборки.');
  const max = chunked ? limits.maxChunkBytes : limits.maxSingleBytes;
  const paths = new Map(), chunks = [];
  for (const file of state.files) register(paths,file.path);
  let length = 0;
  for (const {path,data,offset,size} of files) {
    if (typeof data !== 'string') problem(400,'Нужны данные файла.');
    if (data.length > Math.ceil((max-length)/3)*4)
      problem(413,chunked ? 'Часть превышает 12 МиБ.' : 'Сборку больше 20 МиБ передайте частями.');
    const bytes = Buffer.from(data,'base64');
    length += bytes.length;
    if (length > max) problem(413,chunked ? 'Часть превышает 12 МиБ.' : 'Сборку больше 20 МиБ передайте частями.');
    if (bytes.toString('base64') !== data) problem(400,'Содержимое файла должно быть в формате base64.');
    const split = offset !== undefined || size !== undefined;
    if (split && (!chunked || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size < 0))
      problem(400,'Укажите целые смещение и полный размер файла.');
    let file = state.files.at(-1);
    if (!file || state.bytes === file.start + file.size) {
      if (state.files.length >= limits.maxFiles) problem(413,'В сборке больше 4096 файлов.');
      register(paths,path);
      file = {path,start:state.bytes,size:size ?? bytes.length};
      if (file.size > limits.maxBytes - state.bytes) problem(413,'Сборка превышает 1 ГиБ.');
      if (path === 'lab-preview.jpg' && file.size > MiB) problem(413,'Превью превышает 1 МиБ.');
      if (path === 'index.html' && !file.size) problem(400,'Нужен непустой index.html.');
      state.files.push(file);
    }
    if (file.path !== path || (size ?? bytes.length) !== file.size || (offset ?? 0) !== state.bytes - file.start ||
      (file.size > 0 && !bytes.length) || bytes.length > file.start + file.size - state.bytes)
      problem(409,'Продолжите текущий файл с правильного смещения.');
    state.bytes += bytes.length;
    chunks.push(bytes);
  }
  return chunks;
}

function append(dir,offset,chunks) {
  const file = join(dir,spoolFile);
  const previous = fileInfo(file);
  if ((previous?.size ?? 0) < offset) problem(409,'Данные загрузки неполны. Отмените загрузку.');
  const fd = openSync(file,previous ? 'r+' : 'wx',0o600);
  try {
    if (previous?.size > offset) ftruncateSync(fd,offset);
    for (const bytes of chunks) {
      let written = 0;
      while (written < bytes.length) {
        const n = writeSync(fd,bytes,written,bytes.length-written,offset+written);
        if (!n) problem(503,'Не удалось сохранить часть сборки.');
        written += n;
      }
      offset += written;
    }
  } finally { closeSync(fd); }
}

// Stream the validated ranges straight into a fresh private tree. Retain the
// original publication hash, including JavaScript's UTF-16 path ordering.
function materialize(dir,files,stage) {
  const spool = openSync(join(dir,spoolFile),'r');
  const digest = createHash('sha256');
  const scratch = Buffer.allocUnsafe(MiB);
  try {
    for (const {path,start,size} of files.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
      digest.update(path+'\0'+size+'\0');
      const dest = join(stage,path);
      mkdirSync(dirname(dest),{recursive:true,mode:0o755});
      const fd = openSync(dest,'wx',0o644);
      try {
        let consumed = 0;
        while (consumed < size) {
          const n = readSync(spool,scratch,0,Math.min(size-consumed,scratch.length),start+consumed);
          if (!n) problem(409,'Не удалось прочитать все данные загрузки.');
          const chunk = scratch.subarray(0,n);
          digest.update(chunk);
          writeFileSync(fd,chunk);
          consumed += n;
        }
      } finally { closeSync(fd); }
    }
  } finally { closeSync(spool); }
  return digest.digest('hex');
}

function fingerprint({expectedRevision,part,final,files,buildRevision}) {
  const digest = createHash('sha256').update(JSON.stringify([expectedRevision,part,final,buildRevision]));
  for (const {path,data,size,offset} of files) {
    digest.update(JSON.stringify([path,size,offset])).update(data).update('\0');
  }
  return digest.digest('hex');
}

// Called only under the laboratory's SQLite write lock. The old manifest is
// authoritative until atomically replaced, even after worker termination.
export function receiveUpload(dir,current,request,publish) {
  let state = read(dir,stateFile);
  const receipt = read(dir,receiptFile);
  if (!pending(state,receipt,current)) {
    discard(dir);
    state = undefined;
  }
  if (!request) return {}; // housekeeping only
  const {expectedRevision,uploadId,part,final,abort,files,buildRevision} = request;
  const chunked = uploadId !== undefined;
  if (expectedRevision !== 'empty' && !hash.test(expectedRevision)) problem(400,'Укажите ревизию из get_my_lab.');
  if (chunked && !uuid.test(uploadId)) problem(400,'Для uploadId нужен UUID.');
  if (!Array.isArray(files)) problem(400,'Нужен массив файлов.');
  if (abort === true) {
    if (!chunked || files.length || part !== undefined || final !== undefined || buildRevision !== undefined)
      problem(400,'При отмене укажите только uploadId, expectedRevision и пустой files.');
    if (state && (state.uploadId !== uploadId || state.expectedRevision !== expectedRevision))
      problem(409,'Другая загрузка. Сначала проверьте get_my_lab.');
    discard(dir);
    return {aborted:true,uploadId};
  }
  if (chunked ? !Number.isSafeInteger(part) || part < 0 || typeof final !== 'boolean'
    : part !== undefined || final !== undefined || abort !== undefined)
    problem(400,'Для загрузки частями нужны uploadId, номер part от нуля и флаг final.');
  if (buildRevision !== undefined && (!hash.test(buildRevision) || (chunked && !final)))
    problem(400,'Контрольная сумма допустима только при завершении загрузки.');
  const signature = chunked ? fingerprint(request) : undefined;
  if (chunked && uploadId === receipt?.uploadId && current === receipt.revision) {
    if (receipt.signature !== signature) problem(409,'Эта загрузка уже завершена.');
    return {revision:current};
  }
  if (state && (state.uploadId !== uploadId || state.expectedRevision !== expectedRevision))
    problem(409,'В этой лаборатории уже идёт другая загрузка. Проверьте get_my_lab.');
  if (chunked && expectedRevision !== current)
    problem(409,'Появилась другая сборка. Сначала прочитайте актуальную ревизию.');
  if (state && state.signature === signature) return {uploadId,nextPart:state.nextPart};
  if (chunked && part !== (state?.nextPart ?? 0)) problem(409,'Нарушена очередь частей. Проверьте get_my_lab.');

  const next = state ?? {uploadId,expectedRevision,files:[],bytes:0};
  const offset = next.bytes;
  const chunks = collect(next,files,chunked);
  if (chunked && !final) {
    append(dir,offset,chunks);
    const nextPart = part+1;
    save(dir,stateFile,{...next,signature,nextPart,expiresAt:Date.now()+ttl});
    return {uploadId,nextPart};
  }
  const last = next.files.at(-1);
  if (last.start + last.size !== next.bytes) problem(400,'Передайте последнюю часть файла.');
  if (!next.files.some(file => file.path === 'index.html')) problem(400,'В корне сборки нужен непустой index.html.');
  try {
    append(dir,offset,chunks);
    const result = publish(stage => {
      const revision = materialize(dir,next.files,stage);
      if (buildRevision !== undefined && revision !== buildRevision)
        problem(409,'Контрольная сумма сборки не совпала. Отмените загрузку и сверяйте исходные файлы.');
      if (current !== revision && current !== expectedRevision)
        problem(409,'Появилась другая сборка. Сначала прочитайте актуальную ревизию.');
      // Recording intent first covers interruption after the atomic switch but before the reply.
      if (chunked) save(dir,receiptFile,{uploadId,signature,revision});
      return revision;
    });
    if (state) discard(dir);
    return result;
  } finally { if (!state) discard(dir); }
}
