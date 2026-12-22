#!/usr/bin/env python3
"""Build program.js, and optionally the reminder clips, from program.txt.

  tools/build.py                 -> program.js only
  tools/build.py --videos DIR    -> also makes clips/<workout>.mp4 (all its 6-second
                                    clips end to end) and clips/<workout>.jpg (thumbnails)
                                    from your own copies of the videos (needs ffmpeg)
"""
import argparse, glob, json, os, re, subprocess, shutil, tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIP_SECONDS = 6
THUMB_W, THUMB_H, SPRITE_COLS = 144, 82, 8


def parse():
    workouts, w = {}, None
    for line in open(os.path.join(ROOT, 'tools/program.txt'), encoding='utf-8'):
        line = line.strip()
        if line.startswith('## '):
            wid, title, video, gear = [x.strip() for x in line[3:].split('|')]
            w = workouts[wid] = dict(title=title, video=video, gear=gear, moves=[], clips=[])
        elif line and not line.startswith('#'):
            p = [x.strip() for x in line.split('|')] + ['']
            name, start, work, opts = p[0], int(p[1]), p[2], p[3].split()
            m = {'n': name}
            if 'r' in work:
                m['reps'] = int(re.match(r'\d+', work)[0])
                if work.endswith('/s'):
                    m['sides'] = 1
            else:
                m['t'] = [int(x) for x in work.split('+')]
            for o in opts:
                if o in ('w', 'r'):
                    m['log'] = o
                elif o in ('break', 'bonus', 'shared'):
                    m[o] = 1
                elif o.startswith('clip='):
                    m['c'] = len(w['clips'])
                    w['clips'].append(int(o[5:]))
            if 'c' not in m and not m.get('break'):
                m['c'] = next(x['c'] for x in w['moves'] if x['n'] == name)
            w['moves'].append(m)
    return workouts


def add_howto(workouts):
    """Attach the text in howto.txt; every listed move and workout must have some."""
    text, sec, used = {}, None, set()
    for line in open(os.path.join(ROOT, 'tools/howto.txt'), encoding='utf-8'):
        line = line.strip()
        if line.startswith('## '):
            sec = line[3:]
        elif line.startswith('> '):
            text[sec, '>'] = line[2:]
        elif line and not line.startswith('#'):
            name, how = [x.strip() for x in line.split(' | ')]
            if (sec, name) in text:
                raise SystemExit(f'Described twice: {sec} / {name}')
            text[sec, name] = how
    missing = []

    def find(wid, name):
        for k in ((wid, name), ('any', name)):
            if k in text:
                used.add(k)
                return text[k]
        missing.append(f'{wid} / {name}')

    for wid, w in workouts.items():
        w['about'] = find(wid, '>')
        for m in w['moves']:
            if not m.get('shared') and m['n'] != 'Water break':
                m['how'] = find(wid, m['n'].removesuffix(', other side'))
    unused = [' / '.join(k) for k in text if k not in used]
    if missing or unused:
        raise SystemExit(f'howto.txt: missing {missing}, not matching any move {unused}')


def add_targets(workouts):
    """Attach kind / fixed reps / counting from targets.txt to every move with numbers to log."""
    rules, used = {}, set()
    for line in open(os.path.join(ROOT, 'tools/targets.txt'), encoding='utf-8'):
        if line.startswith('#') or '|' not in line:
            continue
        kind, moves = [x.strip() for x in line.split(' | ')]
        for item in moves.split('; '):
            name, _, extra = item.rpartition(', ')
            if not re.fullmatch(r'each \w+|\d+|timed', extra):
                name, extra = item, ''
            t = {'kind': kind}
            if extra.startswith('each'):
                t['each'] = extra
            elif extra:
                t['aim'] = 0 if extra == 'timed' else int(extra)
            rules[name] = t
    logged = {m['n']: m for w in workouts.values() for m in w['moves'] if m.get('log')}
    if set(rules) != set(logged):
        raise SystemExit(f'targets.txt does not match the logged moves: {set(rules) ^ set(logged)}')
    for w in workouts.values():
        for m in w['moves']:
            if m.get('log'):
                m.update(rules[m['n']])


def cut(job):
    src, at, out = job
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-threads', '1', '-ss', str(at), '-t', str(CLIP_SECONDS),
                    '-i', src, '-an', '-vf', 'crop=464:264:8:4,fps=24,tpad=stop=-1:stop_mode=clone',
                    '-frames:v', str(CLIP_SECONDS * 24), '-bf', '0', '-c:v', 'libx264', '-threads', '1',
                    '-preset', 'medium', '-crf', '28', '-pix_fmt', 'yuv420p', out], check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--videos')
    ap.add_argument('--only', help='comma-separated workout ids to re-cut, e.g. yoga,core')
    a = ap.parse_args()
    ws = parse()
    add_howto(ws)
    add_targets(ws)
    todo = {k: w for k, w in ws.items() if not a.only or k in a.only.split(',')}
    if a.videos:
        os.makedirs(os.path.join(ROOT, 'clips'), exist_ok=True)
        tmp = tempfile.mkdtemp()
        jobs = []
        for wid, w in todo.items():
            src = glob.glob(f"{glob.escape(a.videos)}/**/{glob.escape(w['video'])}.mp4", recursive=True)
            if not src:
                raise SystemExit(f"Missing video: {w['video']}.mp4")
            jobs += [(src[0], at, f'{tmp}/{wid}-{i:02d}.mp4') for i, at in enumerate(w['clips'])]
        with ThreadPoolExecutor(os.cpu_count()) as ex:
            list(ex.map(cut, jobs))
        for wid, w in todo.items():  # one thumbnail sheet per workout
            rows = -(-len(w['clips']) // SPRITE_COLS)
            ins, flt = [], ''
            for i in range(len(w['clips'])):
                ins += ['-ss', '2', '-i', f'{tmp}/{wid}-{i:02d}.mp4']
                flt += f'[{i}:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale={THUMB_W}:{THUMB_H}[v{i}];'
            n = len(w['clips'])
            flt += ''.join(f'[v{i}]' for i in range(n)) + f'concat=n={n}:v=1,tile={SPRITE_COLS}x{rows}'
            subprocess.run(['ffmpeg', '-v', 'error', '-y', *ins, '-filter_complex', flt, '-frames:v', '1', '-q:v', '5',
                            f'{ROOT}/clips/{wid}.jpg'], check=True)
            with open(f'{tmp}/{wid}.txt', 'w') as f:
                f.writelines(f"file '{tmp}/{wid}-{i:02d}.mp4'\n" for i in range(n))
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', f'{tmp}/{wid}.txt',
                            '-c', 'copy', '-movflags', '+faststart', f'{ROOT}/clips/{wid}.mp4'], check=True)
        shutil.rmtree(tmp)
    for w in ws.values():
        w['clips'] = len(w['clips'])
        del w['video']
    with open(os.path.join(ROOT, 'program.js'), 'w', encoding='utf-8') as f:
        f.write('// Generated by tools/build.py from tools/program.txt. Do not edit.\nconst WORKOUTS = {\n')
        for wid, w in ws.items():
            moves = ',\n'.join('    ' + json.dumps(m, ensure_ascii=False) for m in w.pop('moves'))
            f.write(f'  {wid}: {{...{json.dumps(w, ensure_ascii=False)}, moves: [\n{moves}\n  ]}},\n')
        f.write('};\n')


if __name__ == '__main__':
    main()
