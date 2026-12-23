"""Build the four transaction roles and verify the QR/calendar change without live credentials."""
import difflib
import hashlib
import gzip
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'artifacts/transaction'
BASE_ARCHIVE = OUT / 'revisions/pre-qr-calendar-source.tar.gz'
ROLES = [OUT / n for n in ['MODIFIED_FILE.tar.gz', 'DIFF_FILE.patch', 'VERIFICATION.txt', 'ROLLBACK.sh']]
PROBE = OUT / 'qr-calendar-probe.mjs'
HASH = lambda b: hashlib.sha256(b).hexdigest()
log = ['\n\n=== QR LOGIN + PERSISTED SESSION + SEMESTER CALENDAR TRANSACTION ===\n', f'TARGET: {ROOT}\nBASELINE: {BASE_ARCHIVE}\nGOAL: administrator WeChat scan; encrypted session reuse; all-week cache; anchored current week for public view and reminders.\n']

def run(label, args, cwd=ROOT):
    p = subprocess.run([str(a) for a in args], cwd=cwd, text=True, capture_output=True)
    log.append(f'\n[{label}]\ncommand: {json.dumps([str(a) for a in args], ensure_ascii=False)}\ncwd: {cwd}\ninput: 2026-10-12 00:00 Asia/Shanghai; anchor=2026-08-31; cached=6,7\nstdout:\n{p.stdout}\nstderr:\n{p.stderr}\nexit: {p.returncode}\n')
    if p.returncode: raise RuntimeError(f'{label} failed with {p.returncode}')
    return p

def files_at(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file() and p.name != 'node_modules' and 'node_modules' not in p.relative_to(root).parts}

def tree_hash(files):
    return HASH(''.join(f'{HASH(b)}  {n}\n' for n,b in sorted(files.items())).encode())

with tempfile.TemporaryDirectory(prefix='kejian-qr-transaction-') as tmp:
    temp = Path(tmp)
    dirs = {name: temp / name for name in ['baseline', 'modified', 'rollback', 'patched']}
    for d in dirs.values(): d.mkdir()
    with tarfile.open(BASE_ARCHIVE) as tar:
        tar.extractall(dirs['baseline'], filter='data')
    baseline = files_at(dirs['baseline'])
    top = ['package.json','package-lock.json','index.html','vite.config.mjs','playwright.config.mjs','Dockerfile','compose.yaml','.env.example','.gitignore','.dockerignore','README.md']
    names = top + [str(p.relative_to(ROOT)) for folder in ['server','src','public','fixtures','scripts','tests','ocr'] for p in (ROOT/folder).rglob('*') if p.is_file() and '__pycache__' not in p.parts and not p.name.endswith('.pyc')]
    modified = {n:(ROOT/n).read_bytes() for n in sorted(names)}
    os.symlink(ROOT / 'node_modules', dirs['baseline'] / 'node_modules')
    before = run('BASELINE', ['node', PROBE, dirs['baseline']])
    observed_before = (OUT/'qr-calendar-baseline.stdout').read_text()
    assert before.stdout == observed_before
    with ROLES[0].open('wb') as raw, gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0) as packed:
        with tarfile.open(fileobj=packed, mode='w') as tar:
            for name in sorted(modified):
                info=tar.gettarinfo(str(ROOT/name),arcname=name)
                info.uid=info.gid=0; info.uname=info.gname=''; info.mtime=0; info.pax_headers={}
                with (ROOT/name).open('rb') as source: tar.addfile(info,source)
    patch = []
    changed = []
    for name in sorted(set(baseline)|set(modified)):
        a,b=baseline.get(name,b''),modified.get(name,b'')
        if a==b: continue
        changed.append(name)
        patch.extend(difflib.unified_diff(a.decode().splitlines(True),b.decode().splitlines(True),fromfile='a/'+name if name in baseline else '/dev/null',tofile='b/'+name if name in modified else '/dev/null'))
    ROLES[1].write_text(''.join(patch))
    # Embedded baseline keeps rollback portable without extra dependencies or state files.
    import base64
    encoded=base64.b64encode(BASE_ARCHIVE.read_bytes()).decode()
    chunks='\n'.join(encoded[i:i+76] for i in range(0,len(encoded),76))
    removed='\n'.join('rm -f "$copy_dir/"'+shlex.quote(n) for n in sorted(set(modified)-set(baseline)))
    rollback='''#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then printf '%s\\n' 'Usage: ROLLBACK.sh TARGET_COPY_DIRECTORY' >&2; exit 2; fi
copy_dir=$(cd "$1" && pwd -P)
case "$copy_dir" in /|'''+shlex.quote(str(ROOT))+''') printf '%s\\n' 'Refusing live workspace or root' >&2; exit 2;; esac
if [ ! -f "$copy_dir/package.json" ]; then printf '%s\\n' 'Expected application copy' >&2; exit 2; fi
case "$(cat "$copy_dir/package.json")" in *'"name": "campus-timetable"'*) ;; *) exit 2;; esac
scratch=$(mktemp -d "${TMPDIR:-/tmp}/kejian-rollback.XXXXXX")
trap 'rm -rf "$scratch"' EXIT HUP INT TERM
cat > "$scratch/baseline.b64" <<'KEJIAN_BASELINE'
'''+chunks+'''
KEJIAN_BASELINE
if base64 -d < "$scratch/baseline.b64" > "$scratch/baseline.tgz" 2>/dev/null; then :; else base64 -D < "$scratch/baseline.b64" > "$scratch/baseline.tgz"; fi
'''+removed+'''
tar -xzf "$scratch/baseline.tgz" -C "$copy_dir"
printf '%s\\n' 'Pristine pre-QR/calendar source restored; data and .env preserved.'
'''
    ROLES[3].write_text(rollback); ROLES[3].chmod(0o755)
    for name in ['modified','rollback']:
        with tarfile.open(ROLES[0]) as tar: tar.extractall(dirs[name],filter='data')
        os.symlink(ROOT/'node_modules',dirs[name]/'node_modules')
    after = run('MODIFIED',['node',PROBE,dirs['modified']])
    assert after.stdout != before.stdout
    run('ROLLBACK execution',[ROLES[3],dirs['rollback']])
    restored=run('ROLLBACK',['node',PROBE,dirs['rollback']])
    assert (restored.stdout,restored.stderr)==(before.stdout,before.stderr)
    assert files_at(dirs['rollback'])==baseline
    shutil.copytree(dirs['baseline'],dirs['patched'],dirs_exist_ok=True,symlinks=True)
    run('Patch reapplication',['patch','-p1','-i',ROLES[1]],dirs['patched'])
    assert files_at(dirs['patched'])==modified
    reapplied=run('REAPPLIED MODIFIED',['node',PROBE,dirs['patched']])
    assert reapplied.stdout==after.stdout
    log.append(f'baseline_archive_sha256: {HASH(BASE_ARCHIVE.read_bytes())}\nbaseline_tree_sha256: {tree_hash(baseline)}\nrollback_tree_sha256: {tree_hash(files_at(dirs["rollback"]))}\nmodified_tree_sha256: {tree_hash(modified)}\npatched_tree_sha256: {tree_hash(files_at(dirs["patched"]))}\nchanged_files: {json.dumps(changed,ensure_ascii=False)}\n')
    log.append('Changed symbols: SchoolClient.createQrLogin/pollQrLogin/ensurePortal/academic; Store.secrets.portalSession; state.calendars[term].semesterStart; TimetableService.publicRange/calendar/tick; AdminPage; PublicPage.MultiWeek\n')
    for name in ['qr-calendar-tests.log','qr-calendar-final-check.log','qr-calendar-ocr.log','qr-calendar-build.log','qr-calendar-ui.log','qr-calendar-ui-regression.log','qr-calendar-deploy-baseline.log','qr-calendar-deployment.log','qr-calendar-deployment.json']:
        p=OUT/name
        if p.exists(): log.append(f'\n[SUPPLEMENTAL {name}]\n{p.read_text()}\n')
    log.append('LIMITS: School scan confirmation uses synthetic fixtures in local tests; no owner phone was scanned by the agent. Production QR generation/poll and existing-cookie sync are recorded separately. No extra real Bark test message sent. Anchor follows the first confirmed school calendar; school calendar adjustments require recalibration.\n')
    log.append('TOOL CORRECTIONS: UI edit helper initially exited 1 (unterminated Python string); corrected quoting exited 0 before source write. Initial browser URL command exited 1 (zsh unmatched ? glob); quoted URL. Browser CLI initial launch exited 1 (EPERM cache mkdir); authorized browser launch succeeded. Ref e20 exited 1 (stale snapshot); used refreshed f1e27. Sandbox SSH attempts exited 255 (/dev/tty Operation not permitted); authorized TTY login succeeded. Initial Docker state backup exited 1 because image USER node could not write the root backup directory; reran only the failed backup with --user 0 and umask 077, observed backup mode 600, exit 0. Initial live verification exited 1 because school returned JSON NOAUTHORIZATION for JW; retained cached self-study data, paused pushes, added explicit error classification and no password retries.\n')
    original_har=Path('/path/to/captures/portal.gzist.edu.cn.har')
    observed=HASH(original_har.read_bytes()); assert observed=='9f82cb102d98762b19683df4960d168d7706401e61e6b2ad68f142f1f26b288b'
    log.append(f'attachment_unchanged: {original_har}\nsha256: {observed}\n')
    for p in [ROLES[0],ROLES[1],ROLES[3]]:
        log.append(f'role_path: {p}\nsha256: {HASH(p.read_bytes())}\nbytes: {p.stat().st_size}\n')
    old=ROLES[2].read_text() if ROLES[2].exists() else ''
    marker='\n\n=== QR LOGIN + PERSISTED SESSION + SEMESTER CALENDAR TRANSACTION ===\n'
    old=old.split(marker)[0]
    ROLES[2].write_text(old+''.join(log))
    for p in ROLES:
        b=p.read_bytes();print(json.dumps({'path':str(p),'sha256':HASH(b),'bytes':len(b)},ensure_ascii=False))
    print(json.dumps({'BASELINE':before.stdout.strip(),'MODIFIED':after.stdout.strip(),'ROLLBACK':restored.stdout.strip(),'restoredHashEqualsOriginal':True,'patchEqualsModifiedArchive':True}))
