import { readFileSync, writeFileSync, mkdirSync, readdirSync, mkdtempSync, chmodSync, statSync, existsSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'artifacts/transaction'); mkdirSync(output, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'kejian-transaction-'));
const paths = ['MODIFIED_FILE.tar.gz', 'DIFF_FILE.patch', 'VERIFICATION.txt', 'ROLLBACK.sh'].map((file) => join(output, file));
const log = [];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sourceRoots = ['server', 'src', 'public', 'fixtures', 'scripts', 'tests', 'ocr'];
const topFiles = ['package.json', 'package-lock.json', 'index.html', 'vite.config.mjs', 'playwright.config.mjs', 'Dockerfile', 'compose.yaml', '.env.example', '.gitignore', '.dockerignore', 'README.md'];
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.name !== '__pycache__' && !entry.name.endsWith('.pyc')).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
}
const files = [...topFiles, ...sourceRoots.flatMap((dir) => walk(join(root, dir)).map((file) => relative(root, file)))].sort();
const manifest = files.map((file) => `${hash(readFileSync(join(root, file)))}  ${file}`).join('\n') + '\n';
const treeHash = (dir) => {
  const rows = walk(dir).map((path) => `${hash(readFileSync(path))}  ${relative(dir, path)}`).sort().join('\n');
  return hash(rows);
};
const run = (label, command, args, cwd = root) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, env: { ...process.env, COPYFILE_DISABLE: '1' } });
  log.push(`\n[${label}]\ncwd: ${cwd}\ncommand: ${JSON.stringify([command, ...args])}\ninput: fixtures/week-6.json + fixtures/academic.json; semesterStart=2026-08-31\nstdout:\n${result.stdout || ''}\nstderr:\n${result.stderr || ''}\nexit: ${result.status}\n`);
  if (result.error) throw result.error;
  return result;
};

log.push('VERIFIED TRANSACTION — new application from an observed empty workspace\n');
log.push(`TARGET: ${root}\nAttachment originals remain immutable. Initial inspection: directory had no files.\nGOAL: queryAWeekSchedule parsing, public timetable, administrator configuration, portal-to-JW SSO, kbList[].kcmc [自修] display and Bark exclusion.\n`);
const baselineDir = join(scratch, 'baseline'); const modifiedDir = join(scratch, 'modified'); const rollbackDir = join(scratch, 'rollback'); const patchDir = join(scratch, 'patched');
for (const dir of [baselineDir, modifiedDir, rollbackDir, patchDir]) mkdirSync(dir);
const probe = join(root, 'scripts/probe-schedule.mjs'); const fixtureDir = join(root, 'fixtures');
const baselineHash = treeHash(baselineDir);
const baseline = run('BASELINE', process.execPath, [probe, baselineDir, fixtureDir]);
if (baseline.status !== 1) throw new Error('Baseline must be the original empty workspace');

const listFile = join(scratch, 'source-files.txt'); writeFileSync(listFile, files.join('\n') + '\n');
if (run('archive source', 'tar', ['-czf', paths[0], '-C', root, '-T', listFile]).status !== 0) throw new Error('Archive failed');
const patch = files.map((file) => {
  const text = readFileSync(join(root, file), 'utf8');
  if (!text.endsWith('\n')) throw new Error(`Source needs a final newline: ${file}`);
  const lines = text.slice(0, -1).split('\n');
  return `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => '+' + line).join('\n')}\n`;
}).join('');
writeFileSync(paths[1], patch);
const quote = (value) => "'" + value.replace(/'/g, "'\\''") + "'";
const directories = [...new Set(files.flatMap((file) => file.includes('/') ? file.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/')) : []))].sort((a, b) => b.length - a.length);
const rollback = `#!/bin/sh\nset -eu\nif [ "$#" -ne 1 ]; then printf '%s\\n' 'Usage: ROLLBACK.sh TARGET_COPY_DIRECTORY' >&2; exit 2; fi\ncopy_dir=$(cd "$1" && pwd -P)\noriginal_dir=${quote(root)}\nif [ "$copy_dir" = "$original_dir" ] || [ "$copy_dir" = / ]; then printf '%s\\n' 'Refusing original workspace or filesystem root' >&2; exit 2; fi\nif [ ! -f "$copy_dir/package.json" ]; then printf '%s\\n' 'Expected an extracted application copy' >&2; exit 2; fi\ncase "$(cat "$copy_dir/package.json")" in *'"name": "campus-timetable"'*) ;; *) printf '%s\\n' 'Unrecognized application copy' >&2; exit 2;; esac\n# The original workspace was empty. Remove only this archive's known source files.\n${files.map((file) => `rm -f "$copy_dir/"${quote(file)}`).join('\n')}\n${directories.map((dir) => `rmdir "$copy_dir/"${quote(dir)} 2>/dev/null || :`).join('\n')}\nprintf '%s\\n' 'Pristine empty source restored; unrelated files, .env and data are preserved.'\n`;
writeFileSync(paths[3], rollback); chmodSync(paths[3], 0o755);
for (const dir of [modifiedDir, rollbackDir]) if (run('extract archive', 'tar', ['-xzf', paths[0], '-C', dir]).status !== 0) throw new Error('Extraction failed');
const modified = run('MODIFIED', process.execPath, [probe, modifiedDir, fixtureDir]); if (modified.status !== 0) throw new Error('Modified probe failed');
const rollbackExecution = run('execute rollback on separate copy', paths[3], [rollbackDir]); if (rollbackExecution.status !== 0) throw new Error('Rollback script failed');
const restored = run('ROLLBACK', process.execPath, [probe, rollbackDir, fixtureDir]);
if (restored.status !== baseline.status || restored.stdout !== baseline.stdout || restored.stderr !== baseline.stderr || treeHash(rollbackDir) !== baselineHash) throw new Error('Rollback is not identical to baseline');
for (const dir of directories) mkdirSync(join(patchDir, dir), { recursive: true });
if (run('patch reconstruction', 'patch', ['-p1', '-i', paths[1]], patchDir).status !== 0) throw new Error('Patch did not reconstruct source');
if (treeHash(patchDir) !== treeHash(modifiedDir)) throw new Error('Patch and archive source differ');
const reapplied = run('reapply GOAL / retained modified artifact', process.execPath, [probe, patchDir, fixtureDir]); if (reapplied.status !== 0 || reapplied.stdout !== modified.stdout) throw new Error('Reapplied goal differs');
log.push(`baseline_tree_sha256: ${baselineHash}\nrollback_tree_sha256: ${treeHash(rollbackDir)}\nmodified_tree_sha256: ${treeHash(modifiedDir)}\npatched_tree_sha256: ${treeHash(patchDir)}\nsource_manifest:\n${manifest}`);

const provenance = JSON.parse(readFileSync(join(fixtureDir, 'provenance.json')));
for (const capture of provenance.captures) {
  const path = join('/path/to/captures', capture.file);
  if (existsSync(path)) {
    const observed = hash(readFileSync(path)); if (observed !== capture.sha256) throw new Error('Original attachment changed');
    log.push(`original_unchanged: ${path}\nsha256: ${observed}\n`);
  }
}
for (const name of ['check.log', 'ui.log', 'live-check.log', 'ocr-check.log', 'ocr-ui.log', 'ocr-transition.log', 'deployment.log']) {
  const path = join(output, name); if (existsSync(path)) log.push(`\n[SUPPLEMENTAL ${name}]\n${readFileSync(path, 'utf8')}\n`);
}
log.push('\nLIMITS: No real school credentials were submitted by these checks. Authenticated school/JW and real-device Bark require owner configuration. Browser end-to-end tests use mocked school/Bark services. Docker and remote OCR runtime results, when available, are recorded in the supplemental deployment ledger.\n');
log.push('TOOL ERROR CORRECTIONS: initial npm install exited 1 with EPERM in /tmp/npm-cache; corrected using --cache /private/tmp/kejian-npm-cache, exit 0. Initial JW extraction command exited 1 with a Python bracket SyntaxError; corrected field-set extraction exited 0. docker version exited 1: Cannot connect to the Docker daemon at unix:///var/run/docker.sock.\n');
for (const index of [0, 1, 3]) {
  const bytes = readFileSync(paths[index]);
  log.push(`role_path: ${paths[index]}\nsha256: ${hash(bytes)}\nbytes: ${bytes.length}\n`);
}
writeFileSync(paths[2], log.join('\n'));
for (const path of paths) {
  const bytes = readFileSync(path);
  console.log(JSON.stringify({ role: path.split('/').at(-1), path, sha256: hash(bytes), bytes: bytes.length, executable: Boolean(statSync(path).mode & 0o111) }));
}
console.log(JSON.stringify({ BASELINE: { stdout: baseline.stdout.trim(), exit: baseline.status }, MODIFIED: { stdout: modified.stdout.trim(), exit: modified.status }, ROLLBACK: { stdout: restored.stdout.trim(), exit: restored.status }, restoredHashEqualsOriginal: true, patchEqualsArchive: true }));
