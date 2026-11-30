const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
let count = 0;
for (const folder of ['src','config','migrations','seeders','scripts','test']) {
  for (const file of fs.readdirSync(path.join(root, folder))) if (file.endsWith('.js')) { execFileSync(process.execPath, ['--check', path.join(root, folder, file)], { stdio: 'inherit' }); count++; }
}
const spec = JSON.parse(fs.readFileSync(path.join(root, 'openapi.json'), 'utf8'));
const docs = fs.readFileSync(path.join(root, 'ROUTES.md'), 'utf8');
let routes = 0;
for (const [p, methods] of Object.entries(spec.paths)) for (const [method, operation] of Object.entries(methods)) {
  const expressPath = p.replace(/\{(\w+)\}/g, ':$1');
  if (!docs.includes(`## ${method.toUpperCase()} /api/v1${expressPath}`)) throw new Error(`Missing route docs: ${method} ${p}`);
  if (!operation.responses || !operation.operationId) throw new Error('Invalid operation'); routes++;
}
if (routes !== 39) throw new Error(`Expected 39 routes, found ${routes}`);
console.log(`Syntax checked ${count} JavaScript files; ${routes} OpenAPI/ROUTES entries aligned`);
