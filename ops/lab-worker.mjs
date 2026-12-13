import { writePublication } from '../lib/lab-files.mjs';

// Only this child changes its umask. The workspace keeps its private database and secrets at 0077.
process.umask(0o022);
try {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    // Match the existing MCP request envelope, even when invoked outside the HTTP server.
    if (bytes > 30_000_000) throw Object.assign(new Error('Передайте сборку частями.'),{status:413});
    chunks.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  process.stdout.write(JSON.stringify(writePublication(process.cwd(),request)));
} catch (error) {
  const status = error.status ?? 503;
  process.stdout.write(JSON.stringify({status,error:error.status ? error.message : 'Не удалось сохранить сборку в каталоге лаборатории.'}));
}
