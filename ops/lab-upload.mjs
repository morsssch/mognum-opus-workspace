import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const MiB = 1024 * 1024;
const preview = 'lab-preview.jpg';
const byPath = (a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

function limit(value, ceiling) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Проверьте лимиты в get_my_lab.');
  return Math.min(value,ceiling);
}

// Keep only metadata in memory before sending. Never follow a link out of a build.
async function manifest(folder,lab) {
  const maxBytes = limit(lab.maxBytes,1024 * MiB);
  const maxFiles = limit(lab.maxFiles,4096);
  const root = resolve(folder);
  if (!(await lstat(root)).isDirectory()) throw new Error('Нужен каталог готовой сборки.');
  const base = await realpath(root);
  const entries = [];
  let bytes = 0;
  async function walk(prefix) {
    for (const item of await readdir(join(base,prefix),{withFileTypes:true})) {
      const path = prefix + item.name;
      if (item.name.startsWith('.') || item.isSymbolicLink() || path.length > 240 || /[\\:\x00-\x1f]/.test(item.name))
        throw new Error('В сборке есть скрытый файл, ссылка или неподдерживаемый путь.');
      if (item.isDirectory()) { await walk(path+'/'); continue; }
      if (!item.isFile()) throw new Error('Сборка должна состоять из обычных файлов.');
      const absolute = join(base,path);
      const info = await lstat(absolute);
      if (!info.isFile()) throw new Error('Сборка изменилась во время чтения.');
      if (path === preview && info.size > MiB) throw new Error('Размер lab-preview.jpg превышает 1 МиБ.');
      bytes += info.size;
      if (entries.length >= maxFiles || bytes > maxBytes) throw new Error('Сборка превышает лимит лаборатории.');
      entries.push({path,absolute,info});
    }
  }
  await walk('');
  if (!entries.some(entry => entry.path === 'index.html' && entry.info.size))
    throw new Error('В корне сборки нужен непустой index.html.');
  return {entries:entries.sort(byPath),bytes,maxFiles,maxBytes};
}

async function checkFile(handle,info) {
  const now = await handle.stat();
  if (now.dev !== info.dev || now.ino !== info.ino || now.size !== info.size ||
      now.mtimeMs !== info.mtimeMs || now.ctimeMs !== info.ctimeMs)
    throw new Error('Сборка изменилась во время чтения.');
}

async function readBytes(handle,offset,length) {
  const data = Buffer.allocUnsafe(length);
  let read = 0;
  while (read < length) {
    const {bytesRead} = await handle.read(data,read,length-read,offset+read);
    if (!bytesRead) throw new Error('Файл сборки обрезан во время чтения.');
    read += bytesRead;
  }
  return data;
}

// Decoded byte offsets. Each frame has at most one fragment of each file.
async function* frames(entries,budget,digest) {
  let files = [], room = budget;
  for (const {path,absolute,info} of entries) {
    if (await realpath(absolute) !== absolute) throw new Error('В сборке обнаружена ссылка.');
    const handle = await open(absolute,'r');
    try {
      await checkFile(handle,info);
      const size = info.size;
      digest?.update(path+'\0'+size+'\0');
      let offset = 0;
      do {
        if (!room && size) {
          yield {files,final:false};
          files = [];
          room = budget;
        }
        const length = Math.min(room,size-offset);
        const bytes = await readBytes(handle,offset,length);
        digest?.update(bytes);
        const data = bytes.toString('base64');
        files.push(length === size ? {path,data} : {path,data,offset,size});
        offset += length;
        room -= length;
      } while (offset < size);
      await checkFile(handle,info);
    } finally { await handle.close(); }
  }
  yield {files,final:true};
}

async function addPreview(files,bytes,capacity,capture,warn) {
  try {
    const shot = await capture(files);
    if (shot.length <= MiB && bytes + shot.length <= capacity) {
      files.push({path:preview,data:shot.toString('base64')});
      files.sort(byPath);
    } else warn('Снимок не поместился в лимит сборки или превысил 1 МиБ.');
  } catch {
    warn('Автоснимок недоступен. Для превью добавьте lab-preview.jpg в корень сборки.');
  }
}

async function cancel(expectedRevision,uploadId,publish) {
  const result = await publish({expectedRevision,uploadId,abort:true,files:[]});
  if (!result?.aborted || result.uploadId !== uploadId) throw new Error('Платформа не подтвердила отмену.');
  return result;
}

export async function abortUpload(lab,uploadId,publish) {
  const active = lab.activeUpload;
  if (!uploadId || active?.uploadId !== uploadId) throw new Error('Активная загрузка с таким ID не найдена.');
  return cancel(active.expectedRevision,uploadId,publish);
}

// publish receives the arguments of publish_my_lab. The caller owns the MCP transport.
export async function publishBuild(folder,lab,publish,{capture,warn=console.warn,onProgress}={}) {
  if (lab.activeUpload) throw new Error('Уже есть незавершённая загрузка '+lab.activeUpload.uploadId+
    '. Проверьте её перед отменой или дождитесь истечения срока.');
  const {entries,bytes,maxFiles,maxBytes} = await manifest(folder,lab);
  const single = Math.min(maxBytes,limit(lab.maxSingleBytes ?? lab.maxBytes,20 * MiB));
  const multipart = bytes > single;
  const budget = multipart ? limit(lab.maxChunkBytes,12 * MiB) : single;
  const expectedRevision = lab.revision;
  const uploadId = multipart ? randomUUID() : undefined;
  const hash = createHash('sha256');
  const missingPreview = !entries.some(entry => entry.path === preview);
  if (missingPreview && multipart)
    warn('Большая сборка без автоснимка. Для превью добавьте lab-preview.jpg до 1 МиБ в корень сборки.');
  let part = 0, sent = 0, started = false;
  onProgress?.({bytes,count:entries.length,sent,part});
  try {
    for await (const {files,final} of frames(entries,budget,multipart ? hash : undefined)) {
      // Only a single-call build can receive a generated preview, changing its sorted file list.
      if (!multipart) {
        if (missingPreview && capture && files.length < maxFiles)
          await addPreview(files,bytes,single,capture,warn);
        for (const file of files) {
          const data = Buffer.from(file.data,'base64');
          hash.update(file.path+'\0'+data.length+'\0').update(data);
        }
      }
      const revision = final ? hash.digest('hex') : undefined;
      const args = {expectedRevision,files};
      if (multipart) Object.assign(args,{uploadId,part,final});
      if (final && lab.maxChunkBytes) args.buildRevision = revision;
      started = true;
      const result = await publish(args);
      if (final) {
        if (result?.revision !== revision || result.url !== lab.url)
          throw new Error('Проверьте результат публикации. Адрес или ревизия не совпали с ожидаемыми.');
        return result;
      }
      if (result?.uploadId !== uploadId || result.nextPart !== part+1 || result.url !== lab.url)
        throw new Error('Платформа не подтвердила часть '+part+'.');
      part++;
      sent += budget; // A non-final frame is always full.
      onProgress?.({bytes,count:entries.length,sent,part});
    }
  } catch (error) {
    if (multipart && started) {
      try { await cancel(expectedRevision,uploadId,publish); }
      catch { warn('Не удалось подтвердить отмену загрузки '+uploadId+'. Проверьте get_my_lab.'); }
    }
    throw error;
  }
}
