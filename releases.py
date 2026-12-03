"""Render the released Boost versions once into data/<major>.<minor>.js.

Finds the final release tags of boostorg/boost that have no up-to-date data
file yet and renders them, newest first, one checkout at a time.  The
checkout directory is owned by this script and reused across tags.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from collections import Counter

import main

BOOST_URL = 'https://github.com/boostorg/boost.git'
FIRST_VERSION = '1.77'

TAG_RE = re.compile(r'^boost-(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$')
LABEL_RE = re.compile(r'^(\d+)\.(\d+)$')
VERSIONS_FILE = 'versions.js'
MARKER_NAME = 'boostdep-graph-release-checkout'

verbose = 0


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def label_key(label):
    """Numeric sort key of a label such as "1.92"."""
    m = LABEL_RE.match(label)
    if not m:
        raise ValueError(f'not a version label: {label!r}')
    return int(m.group(1)), int(m.group(2))


def select_tags(tag_names, first_version):
    """Final release tags to render as [(label, tag)], newest first.

    Per <major>.<minor> label the highest patch wins, then the highest -N
    suffix.  Betas, other tags and labels below first_version are ignored.
    """
    floor = label_key(first_version)
    best = {}
    for name in tag_names:
        m = TAG_RE.match(name)
        if not m:
            continue
        major, minor, patch = int(m.group(1)), int(m.group(2)), int(m.group(3))
        suffix = int(m.group(4)) if m.group(4) is not None else -1
        if (major, minor) < floor:
            continue
        rank = (patch, suffix)
        if (major, minor) not in best or rank > best[(major, minor)][0]:
            best[(major, minor)] = (rank, name)
    return [(f'{k[0]}.{k[1]}', best[k][1]) for k in sorted(best, reverse=True)]


def parse_ls_remote(text):
    """Tag names from `git ls-remote --tags` output (peeled ^{} lines ignored)."""
    names = []
    for line in text.splitlines():
        _, _, ref = line.partition('\t')
        if not ref.startswith('refs/tags/') or ref.endswith('^{}'):
            continue
        names.append(ref[len('refs/tags/'):].strip())
    return names


def render_versions_js(labels):
    ordered = sorted(labels, key=label_key, reverse=True)
    return f'window.BOOSTDEP_VERSIONS = {json.dumps(ordered)};\n'


def read_data_file(path):
    """Parsed data of a data file, or None when missing or unparsable."""
    try:
        with open(path, encoding='utf-8') as f:
            data = main.parse_data_js(f.read())
    except (OSError, UnicodeDecodeError):
        return None
    return data if isinstance(data, dict) else None


def stamp_of(data):
    stamp = data.get('stamp') if data else None
    return stamp if isinstance(stamp, dict) else {}


def needs_render(data_dir, label, tag):
    """Reason the label must be rendered, or None when its file is current."""
    path = os.path.join(data_dir, f'{label}.js')
    if not os.path.isfile(path):
        return 'missing'
    data = read_data_file(path)
    if data is None:
        return 'unparsable'
    stamp = stamp_of(data)
    version = stamp.get('dataVersion')
    if not isinstance(version, int) or version < main.DATA_VERSION:
        return 'outdated data version'
    if stamp.get('ref') != tag:
        return f'different ref ({stamp.get("ref")})'
    return None


def present_labels(data_dir):
    """Labels of the data/<label>.js files present, newest first."""
    labels = []
    if os.path.isdir(data_dir):
        for name in os.listdir(data_dir):
            stem, ext = os.path.splitext(name)
            if ext == '.js' and name != VERSIONS_FILE and LABEL_RE.match(stem):
                labels.append(stem)
    return sorted(labels, key=label_key, reverse=True)


def write_versions_js(data_dir):
    path = os.path.join(data_dir, VERSIONS_FILE)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(render_versions_js(present_labels(data_dir)))


def check_data_dir(data_dir, first_version):
    """Problems found in data_dir, one string each (empty when fine)."""
    problems = []
    floor = label_key(first_version)
    names = sorted(os.listdir(data_dir)) if os.path.isdir(data_dir) else []
    labels = []
    for name in names:
        stem, ext = os.path.splitext(name)
        if ext != '.js' or name == VERSIONS_FILE:
            continue
        data = read_data_file(os.path.join(data_dir, name))
        if data is None:
            problems.append(f'{name}: unparsable')
            continue
        if LABEL_RE.match(stem):
            labels.append(stem)
            if label_key(stem) < floor:
                problems.append(f'{name}: below the first version {first_version}')
        else:
            problems.append(f'{name}: file name is not a version label')
        stamp = stamp_of(data)
        if stamp.get('dataVersion') != main.DATA_VERSION:
            problems.append(f'{name}: dataVersion {stamp.get("dataVersion")!r}, '
                            f'expected {main.DATA_VERSION}')
        if stamp.get('version') != stem:
            problems.append(f'{name}: stamp version {stamp.get("version")!r} '
                            f'does not match the file name')
    expected = render_versions_js(labels)
    path = os.path.join(data_dir, VERSIONS_FILE)
    try:
        with open(path, encoding='utf-8') as f:
            actual = f.read()
    except OSError:
        actual = None
    if actual != expected:
        problems.append(f'{VERSIONS_FILE}: does not match the data files present')
    return problems


OUTDATED_RE = re.compile(r'^(\S+): dataVersion (.+), expected (\d+)$')


def check_hint(problems):
    """What to do about the problems check_data_dir() found, for the CI log."""
    outdated = [m for m in map(OUTDATED_RE.match, problems) if m]
    lines = []
    if outdated:
        expected = outdated[0].group(3)
        found = ', '.join(sorted({m.group(2) for m in outdated}))
        lines += [
            f'{len(outdated)} release file(s) in data/ were rendered with dataVersion {found}, '
            f'but main.py now has DATA_VERSION = {expected}.',
            'CI only checks these files and never re-renders them. Re-render them on your machine and commit the result:',
            '  1. Build boostdep once, if boost/dist/bin/boostdep is missing (README.md, "Generating the data locally").',
            '  2. python3 releases.py --boost-dir boost-release --boostdep boost/dist/bin/boostdep',
            '     (re-renders every outdated release into data/ and rewrites data/versions.js; it needs network access)',
            '  3. python3 releases.py --check',
            '  4. git add data/ && git commit, in the same pull request as the DATA_VERSION change.',
        ]
    if len(outdated) < len(problems):
        if lines:
            lines.append('')
        lines += [
            'data/<version>.js and data/versions.js are written only by releases.py, never by hand.',
            'Undo the manual change (git checkout origin/main -- data/), or render the files with releases.py as in README.md, "Boost releases".',
        ]
    return '\n'.join(lines)


# ---------------------------------------------------------------------------
# Git and checkout
# ---------------------------------------------------------------------------

def run_git(*args, cwd=None):
    env = dict(os.environ, GIT_TERMINAL_PROMPT='0')
    cmd = ['git', *args]
    main.vprint('+', ' '.join(cmd))
    try:
        out = subprocess.run(cmd, cwd=cwd, env=env, check=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE)
    except (OSError, subprocess.CalledProcessError) as e:
        detail = ''
        if isinstance(e, subprocess.CalledProcessError):
            detail = ': ' + e.stderr.decode('utf-8', 'replace').strip()[-500:]
        raise main.GeneratorError(f'"{" ".join(cmd)}" failed ({e}){detail}')
    return out.stdout.decode('utf-8', 'replace')


def list_remote_tags(url=BOOST_URL):
    return parse_ls_remote(run_git('ls-remote', '--tags', url))


def normalize_url(url):
    url = url.strip().lower().rstrip('/')
    if url.endswith('.git'):
        url = url[:-4]
    return url


def verify_checkout_dir(boost_dir, url=BOOST_URL):
    """Return 'absent', 'empty' or 'clone'; raise when the dir is not ours.

    A non-empty dir is ours only with the marker file in its .git (written by
    clone_fresh) and an origin that is boostorg/boost.  No git command runs
    before the marker is found.
    """
    if not os.path.lexists(boost_dir):
        return 'absent'
    if not os.path.isdir(boost_dir):
        raise main.GeneratorError(f'{boost_dir} exists and is not a directory')
    if not os.listdir(boost_dir):
        return 'empty'
    if not os.path.isfile(os.path.join(boost_dir, '.git', MARKER_NAME)):
        raise main.GeneratorError(f'{boost_dir} is not a checkout made by releases.py (no {MARKER_NAME} '
                                  f'marker in its .git); remove it or use another --boost-dir')
    try:
        origin = run_git('-C', boost_dir, 'remote', 'get-url', 'origin').strip()
    except main.GeneratorError:
        origin = ''
    if normalize_url(origin) != normalize_url(url):
        raise main.GeneratorError(f'{boost_dir} has origin "{origin}", not {url}; '
                                  f'remove it or use another --boost-dir')
    return 'clone'


def symlink_tools(boost_dir):
    """libs/<tool> -> ../tools/<tool>, like the "Symlink tools" CI step."""
    tools = os.path.join(boost_dir, 'tools')
    libs = os.path.join(boost_dir, 'libs')
    if not os.path.isdir(tools):
        return
    os.makedirs(libs, exist_ok=True)
    for name in sorted(os.listdir(tools)):
        if not os.path.isdir(os.path.join(tools, name)):
            continue
        link = os.path.join(libs, name)
        if os.path.islink(link):
            os.unlink(link)
        elif os.path.lexists(link):
            continue
        os.symlink(os.path.join('..', 'tools', name), link)


def clone_fresh(boost_dir, tag, url):
    run_git('clone', '--depth', '1', '-b', tag, url, boost_dir)
    with open(os.path.join(boost_dir, '.git', MARKER_NAME), 'w', encoding='utf-8') as f:
        f.write('owned by releases.py\n')


def reuse_checkout(boost_dir, tag):
    run_git('-C', boost_dir, 'fetch', '--depth', '1', 'origin', 'tag', tag)
    run_git('-C', boost_dir, 'checkout', '-f', tag)


def prepare_checkout(boost_dir, tag, url=BOOST_URL):
    """Leave boost_dir as a clean checkout of tag with submodules and tool links."""
    state = verify_checkout_dir(boost_dir, url)
    if state == 'clone':
        try:
            reuse_checkout(boost_dir, tag)
        except main.GeneratorError as e:
            main.vprint(f'reusing the checkout failed, cloning again: {e}')
            shutil.rmtree(boost_dir)
            clone_fresh(boost_dir, tag, url)
    else:
        clone_fresh(boost_dir, tag, url)
    run_git('-C', boost_dir, 'clean', '-ffdxq')
    run_git('-C', boost_dir, 'submodule', 'sync', '--recursive')
    run_git('-C', boost_dir, 'submodule', 'update', '--init', '--recursive',
            '--force', '--depth', '1', '--jobs', '8')
    symlink_tools(boost_dir)


# ---------------------------------------------------------------------------
# Rendering
# ---------------------------------------------------------------------------

def render_release(label, tag, *, boost_dir, boostdep, data_dir):
    """Render one release into data/<label>.js; returns the data."""
    prepare_checkout(boost_dir, tag)
    data = main.collect_data(os.path.abspath(boost_dir), boostdep, ref=tag, version=label)
    main.check_shape(data)
    os.makedirs(data_dir, exist_ok=True)
    path = os.path.join(data_dir, f'{label}.js')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(main.render_data_js(data))
    return data


def summary(label, tag, data):
    kinds = Counter(e['kind'] for e in data['edges'])
    return (f'{label} ({tag}): {len(data["modules"])} modules, edges: lib {kinds["lib"]}, '
            f'test {kinds["test"]}, example {kinds["example"]}; written')


def run(args):
    first = args.down_to or FIRST_VERSION
    if args.check:
        problems = check_data_dir(args.data_dir, first)
        for p in problems:
            print(p)
        if problems:
            print()
            print(check_hint(problems))
            return 1
        print(f'{len(present_labels(args.data_dir))} data files ok')
        return 0

    try:
        wanted = select_tags(list_remote_tags(), first)
        todo = []
        for label, tag in wanted:
            reason = needs_render(args.data_dir, label, tag)
            if reason:
                main.vprint(f'{label} ({tag}): {reason}')
                todo.append((label, tag))
        if args.limit is not None:
            todo = todo[:args.limit]
        if not todo:
            print('0 to render')
            return 0
        for label, tag in todo:
            try:
                data = render_release(label, tag, boost_dir=args.boost_dir,
                                      boostdep=args.boostdep, data_dir=args.data_dir)
                write_versions_js(args.data_dir)
            except Exception as e:
                detail = str(e) if isinstance(e, main.GeneratorError) else f'{type(e).__name__}: {e}'
                print(f'error: {tag}: {detail}', file=sys.stderr)
                return 1
            if verbose >= 0:
                print(summary(label, tag, data))
    except main.GeneratorError as e:
        print(f'error: {e}', file=sys.stderr)
        return 1
    return 0


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description='Render the released Boost versions that have no data file yet.')
    parser.add_argument('--boost-dir', default='boost-release',
                        help='checkout directory owned by this script (default: boost-release)')
    parser.add_argument('--boostdep', default='boost/dist/bin/boostdep',
                        help='path to the boostdep executable')
    parser.add_argument('--data-dir', default='data', help='directory of the data/<version>.js files')
    parser.add_argument('--limit', type=int, default=None, help='render at most N releases in this run')
    parser.add_argument('--down-to', default=None, metavar='X.Y',
                        help=f'oldest version to render (default: {FIRST_VERSION})')
    parser.add_argument('--check', action='store_true',
                        help='check the data files and versions.js without network or checkout')
    parser.add_argument('-v', '--verbose', action='count', default=0, help='more output')
    parser.add_argument('-q', '--quiet', action='count', default=0, help='less output (opposite of -v)')
    args = parser.parse_args(argv)
    if args.down_to is not None and not LABEL_RE.match(args.down_to):
        parser.error('--down-to must look like 1.92')
    if args.limit is not None and args.limit < 0:
        parser.error('--limit must not be negative')
    return args


def cli(argv=None):
    global verbose
    args = parse_args(argv)
    verbose = args.verbose - args.quiet
    main.verbose = verbose
    return run(args)


if __name__ == '__main__':
    sys.exit(cli())
