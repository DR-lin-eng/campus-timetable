"""Verify the daily expired-session recovery and retain the same four artifact roles."""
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
BASE_ARCHIVE = OUT / 'revisions/pre-autosync-20261025-source.tar.gz'
ROLES = [OUT / n for n in ['MODIFIED_FILE.tar.gz', 'DIFF_FILE.patch', 'VERIFICATION.txt', 'ROLLBACK.sh']]
PROBE = ROOT / 'scripts/probe-auto-sync.mjs'
HASH = lambda b: hashlib.sha256(b).hexdigest()
log = ['\n\n=== 2026-10-25 DAILY EXPIRED-SESSION RECOVERY TRANSACTION ===\n', f'TARGET: {ROOT}\nBASELINE: {BASE_ARCHIVE}\nGOAL: daily TimetableService.tick renews expired Cookie/TGT with one normal OCR login; valid sessions remain reused; preserve once per day synchronization.\n']

def run(label, args, cwd=ROOT):
    p = subprocess.run([str(a) for a in args], cwd=cwd, text=True, capture_output=True)
    log.append(f'\n[{label}]\ncommand: {json.dumps([str(a) for a in args], ensure_ascii=False)}\ncwd: {cwd}\ninput: two daily ticks 25h apart; expired Cookie; TGT endpoint HTTP500; configured password + OCR; synthetic responses only\nstdout:\n{p.stdout}\nstderr:\n{p.stderr}\nexit: {p.returncode}\n')
    if p.returncode: raise RuntimeError(f'{label} failed with {p.returncode}')
    return p

def files_at(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file() and p.name != 'node_modules' and 'node_modules' not in p.relative_to(root).parts}

def tree_hash(files):
    return HASH(''.join(f'{HASH(b)}  {n}\n' for n,b in sorted(files.items())).encode())

with tempfile.TemporaryDirectory(prefix='kejian-autosync-transaction-') as tmp:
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
    observed_before = (OUT/'autosync-baseline.stdout').read_text()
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
printf '%s\\n' 'Pristine pre-autosync-fix source restored; data and .env preserved.'
'''
    ROLES[3].write_text(rollback); ROLES[3].chmod(0o755)
    for name in ['modified','rollback']:
        with tarfile.open(ROLES[0]) as tar: tar.extractall(dirs[name],filter='data')
        os.symlink(ROOT/'node_modules',dirs[name]/'node_modules')
    after = run('MODIFIED',['node',PROBE,dirs['modified']])
    assert after.stdout != before.stdout
    observed=json.loads(after.stdout)
    assert observed['firstDay']['success'] and observed['secondDay']['success'] and observed['unchangedWithinDay'] and observed['sessionPersisted']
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
    log.append('Changed symbols: SchoolClient.exchangeTicket (expired-TGT HTTP500 classification), SchoolClient.request (typed HTTP status). Covered runtime branches: ensurePortal, academic, TimetableService.tick. No scheduler interval or UI change.\n')
    for name in ['autosync-check.log','autosync-ocr.log','autosync-server-baseline.log','autosync-local-docker.log','autosync-deployment.log','autosync-deployment.json']:
        p=OUT/name
        if p.exists(): log.append(f'\n[SUPPLEMENTAL {name}]\n{p.read_text()}\n')
    log.append('LIMITS: Two-day clock simulation exercises actual scheduler with mocked school/OCR and no external traffic. Real cloud baseline and scheduled recovery are recorded separately. No extra real Bark test notification.\n')
    log.append('TEST CORRECTION: Initial added tests exited 1 because the Fetch Response fixture cannot construct status 901 (RangeError became a simulated transport failure), and one expected error regexp was too narrow. Corrected fixture to HTTP401 and matched the actual scan-login message; final regression checks exited 0.\n')
    original_har=Path('/path/to/captures/portal.gzist.edu.cn3.har')
    observed=HASH(original_har.read_bytes()); assert observed=='c66ec36a7e3e85518bdb6d3a70a224be2aa58ec0b1885036f4799f1980f36165'
    log.append(f'attachment_unchanged: {original_har}\nsha256: {observed}\n')
    for p in [ROLES[0],ROLES[1],ROLES[3]]:
        log.append(f'role_path: {p}\nsha256: {HASH(p.read_bytes())}\nbytes: {p.stat().st_size}\n')
    old=ROLES[2].read_text() if ROLES[2].exists() else ''
    marker='\n\n=== 2026-10-25 DAILY EXPIRED-SESSION RECOVERY TRANSACTION ===\n'
    old=old.split(marker)[0]
    ROLES[2].write_text(old+''.join(log))
    for p in ROLES:
        b=p.read_bytes();print(json.dumps({'path':str(p),'sha256':HASH(b),'bytes':len(b)},ensure_ascii=False))
    print(json.dumps({'BASELINE':before.stdout.strip(),'MODIFIED':after.stdout.strip(),'ROLLBACK':restored.stdout.strip(),'restoredHashEqualsOriginal':True,'patchEqualsModifiedArchive':True}))
