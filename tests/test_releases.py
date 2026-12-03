import contextlib
import io
import os
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import main  # noqa: E402
import releases  # noqa: E402


def data_text(version, ref=None, data_version=None):
    data = {'stamp': {'dataVersion': main.DATA_VERSION if data_version is None else data_version,
                      'ref': ref or f'boost-{version}.0', 'version': version},
            'modules': [{'id': 'core'}], 'edges': []}
    return main.render_data_js(data)


def write(path, text):
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)


class SelectTagsTest(unittest.TestCase):
    def test_highest_patch_then_retag(self):
        tags = ['boost-1.91.0', 'boost-1.91.0-1', 'boost-1.91.1', 'boost-1.90.0', 'boost-1.90.0-2',
                'boost-1.90.0-10']
        self.assertEqual(releases.select_tags(tags, '1.90'),
                         [('1.91', 'boost-1.91.1'), ('1.90', 'boost-1.90.0-10')])

    def test_retag_beats_plain(self):
        self.assertEqual(releases.select_tags(['boost-1.91.0', 'boost-1.91.0-1'], '1.91'),
                         [('1.91', 'boost-1.91.0-1')])

    def test_betas_and_others_ignored(self):
        tags = ['boost-1.92.0.beta1', 'boost-1.92.0.rc1', 'boost-1.92.0', 'foo', 'develop',
                'boost-1.93.0.beta2', 'boost-1.93', 'boost-1.93.0.beta1-1']
        self.assertEqual(releases.select_tags(tags, '1.92'), [('1.92', 'boost-1.92.0')])

    def test_floor(self):
        tags = ['boost-1.91.0', 'boost-1.92.0']
        self.assertEqual(releases.select_tags(tags, '1.92'), [('1.92', 'boost-1.92.0')])
        self.assertEqual(releases.select_tags(tags, '1.93'), [])

    def test_numeric_order(self):
        tags = ['boost-1.9.0', 'boost-1.100.0', 'boost-1.92.0']
        self.assertEqual([l for l, _ in releases.select_tags(tags, '1.9')], ['1.100', '1.92', '1.9'])

    def test_parse_ls_remote_ignores_peeled(self):
        text = ('aaa\trefs/tags/boost-1.92.0\nbbb\trefs/tags/boost-1.92.0^{}\n'
                'ccc\trefs/heads/develop\nddd\trefs/tags/boost-1.91.0\n')
        self.assertEqual(releases.parse_ls_remote(text), ['boost-1.92.0', 'boost-1.91.0'])
        self.assertEqual(releases.select_tags(releases.parse_ls_remote(text), '1.91'),
                         [('1.92', 'boost-1.92.0'), ('1.91', 'boost-1.91.0')])


class NeedsRenderTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def path(self, name):
        return os.path.join(self.dir.name, name)

    def test_missing(self):
        self.assertEqual(releases.needs_render(self.dir.name, '1.92', 'boost-1.92.0'), 'missing')

    def test_current(self):
        write(self.path('1.92.js'), data_text('1.92'))
        self.assertIsNone(releases.needs_render(self.dir.name, '1.92', 'boost-1.92.0'))

    def test_outdated_data_version(self):
        write(self.path('1.92.js'), data_text('1.92', data_version=main.DATA_VERSION - 1))
        self.assertIn('outdated', releases.needs_render(self.dir.name, '1.92', 'boost-1.92.0'))

    def test_newer_data_version_is_current(self):
        write(self.path('1.92.js'), data_text('1.92', data_version=main.DATA_VERSION + 1))
        self.assertIsNone(releases.needs_render(self.dir.name, '1.92', 'boost-1.92.0'))

    def test_different_ref(self):
        write(self.path('1.92.js'), data_text('1.92'))
        self.assertIn('ref', releases.needs_render(self.dir.name, '1.92', 'boost-1.92.0-1'))

    def test_unparsable(self):
        write(self.path('1.92.js'), 'garbage')
        self.assertEqual(releases.needs_render(self.dir.name, '1.92', 'boost-1.92.0'), 'unparsable')

    def test_no_stamp(self):
        write(self.path('1.92.js'), 'window.BOOSTDEP_DATA = {"modules":[]};\n')
        self.assertIn('outdated', releases.needs_render(self.dir.name, '1.92', 'boost-1.92.0'))


class VersionsJsTest(unittest.TestCase):
    def test_render(self):
        self.assertEqual(releases.render_versions_js(['1.9', '1.92', '1.100']),
                         'window.BOOSTDEP_VERSIONS = ["1.100", "1.92", "1.9"];\n')
        self.assertEqual(releases.render_versions_js([]), 'window.BOOSTDEP_VERSIONS = [];\n')


class CheckTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.d = self.dir.name

    def good(self):
        write(os.path.join(self.d, '1.92.js'), data_text('1.92'))
        write(os.path.join(self.d, 'versions.js'), releases.render_versions_js(['1.92']))

    def problems(self):
        return releases.check_data_dir(self.d, '1.92')

    def test_pass(self):
        self.good()
        self.assertEqual(self.problems(), [])

    def test_unparsable(self):
        self.good()
        write(os.path.join(self.d, '1.93.js'), 'nope')
        self.assertTrue(any('1.93.js: unparsable' in p for p in self.problems()))

    def test_data_version(self):
        self.good()
        write(os.path.join(self.d, '1.92.js'), data_text('1.92', data_version=main.DATA_VERSION + 1))
        self.assertTrue(any('dataVersion' in p for p in self.problems()))

    def test_version_label_mismatch(self):
        self.good()
        write(os.path.join(self.d, '1.92.js'), data_text('1.93'))
        self.assertTrue(any('does not match the file name' in p for p in self.problems()))

    def test_below_first_version(self):
        self.good()
        write(os.path.join(self.d, '1.91.js'), data_text('1.91'))
        write(os.path.join(self.d, 'versions.js'), releases.render_versions_js(['1.92', '1.91']))
        self.assertTrue(any('1.91.js: below' in p for p in self.problems()))

    def test_versions_js_differs(self):
        self.good()
        write(os.path.join(self.d, 'versions.js'), releases.render_versions_js(['1.92', '1.93']))
        self.assertTrue(any('versions.js' in p for p in self.problems()))

    def test_versions_js_missing(self):
        write(os.path.join(self.d, '1.92.js'), data_text('1.92'))
        self.assertTrue(any('versions.js' in p for p in self.problems()))

    def test_cli_check_exit_codes(self):
        self.good()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(releases.cli(['--check', '--data-dir', self.d]), 0)
            os.remove(os.path.join(self.d, 'versions.js'))
            self.assertEqual(releases.cli(['--check', '--data-dir', self.d]), 1)
        self.assertIn('written only by releases.py', out.getvalue())

    def test_hint_for_outdated_files_says_how_to_rerender(self):
        self.good()
        write(os.path.join(self.d, '1.92.js'), data_text('1.92', data_version=main.DATA_VERSION - 1))
        hint = releases.check_hint(self.problems())
        self.assertIn(f'1 release file(s) in data/ were rendered with dataVersion {main.DATA_VERSION - 1}', hint)
        self.assertIn(f'DATA_VERSION = {main.DATA_VERSION}', hint)
        self.assertIn('python3 releases.py --boost-dir boost-release --boostdep boost/dist/bin/boostdep', hint)
        self.assertNotIn('by hand', hint)

    def test_hint_for_hand_edits_only(self):
        self.good()
        write(os.path.join(self.d, 'versions.js'), releases.render_versions_js(['1.92', '1.93']))
        hint = releases.check_hint(self.problems())
        self.assertIn('written only by releases.py', hint)
        self.assertNotIn('DATA_VERSION', hint)


TAGS = ['boost-1.94.0', 'boost-1.93.0', 'boost-1.92.0', 'boost-1.92.0-1', 'boost-1.91.0',
        'boost-1.94.0.beta1']


class OrchestrationTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.d = os.path.join(self.dir.name, 'data')
        self.calls = []
        self.fail_on = None

        def prepare(boost_dir, tag, url=releases.BOOST_URL):
            self.calls.append(tag)

        def collect(boost_root, boostdep, today=None, ref='develop', version='develop'):
            if ref == self.fail_on:
                raise main.GeneratorError('boom')
            return {'stamp': {'dataVersion': main.DATA_VERSION, 'ref': ref, 'version': version},
                    'modules': [{'id': 'core'}], 'edges': [{'from': 'a', 'to': 'b', 'kind': 'lib'}]}

        for target, fake in (('releases.list_remote_tags', lambda url=None: TAGS),
                             ('releases.prepare_checkout', prepare),
                             ('main.collect_data', collect),
                             ('main.check_shape', lambda data: None)):
            p = mock.patch(target, fake)
            p.start()
            self.addCleanup(p.stop)

    def cli(self, *extra):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = releases.cli(['--data-dir', self.d, '--down-to', '1.91', *extra])
        return code, out.getvalue(), err.getvalue()

    def test_newest_first_and_versions_js(self):
        code, out, _ = self.cli()
        self.assertEqual(code, 0)
        self.assertEqual(self.calls, ['boost-1.94.0', 'boost-1.93.0', 'boost-1.92.0-1', 'boost-1.91.0'])
        with open(os.path.join(self.d, 'versions.js'), encoding='utf-8') as f:
            self.assertEqual(f.read(), 'window.BOOSTDEP_VERSIONS = ["1.94", "1.93", "1.92", "1.91"];\n')
        self.assertIn('1.92 (boost-1.92.0-1): 1 modules', out)
        code, out, _ = self.cli()
        self.assertEqual((code, out.strip()), (0, '0 to render'))
        self.assertEqual(len(self.calls), 4)

    def test_limit(self):
        code, _, _ = self.cli('--limit', '2')
        self.assertEqual(code, 0)
        self.assertEqual(self.calls, ['boost-1.94.0', 'boost-1.93.0'])
        self.assertEqual(releases.present_labels(self.d), ['1.94', '1.93'])

    def test_stop_at_first_failure_keeps_earlier_files(self):
        self.fail_on = 'boost-1.92.0-1'
        code, _, err = self.cli()
        self.assertEqual(code, 1)
        self.assertIn('error: boost-1.92.0-1: boom', err)
        self.assertEqual(self.calls, ['boost-1.94.0', 'boost-1.93.0', 'boost-1.92.0-1'])
        self.assertEqual(releases.present_labels(self.d), ['1.94', '1.93'])
        with open(os.path.join(self.d, 'versions.js'), encoding='utf-8') as f:
            self.assertEqual(f.read(), 'window.BOOSTDEP_VERSIONS = ["1.94", "1.93"];\n')

    def test_rerenders_only_stale(self):
        self.cli()
        self.calls.clear()
        write(os.path.join(self.d, '1.93.js'), data_text('1.93', data_version=0))
        code, _, _ = self.cli()
        self.assertEqual((code, self.calls), (0, ['boost-1.93.0']))

    def test_default_floor_renders_nothing_below_first_version(self):
        out = io.StringIO()
        with mock.patch.object(releases, 'FIRST_VERSION', '1.92'), contextlib.redirect_stdout(out):
            code = releases.cli(['--data-dir', self.d])
        self.assertEqual(code, 0)
        self.assertEqual(self.calls, ['boost-1.94.0', 'boost-1.93.0', 'boost-1.92.0-1'])
        self.assertEqual(releases.present_labels(self.d), ['1.94', '1.93', '1.92'])

    def test_unexpected_exception_is_reported(self):
        def collect(boost_root, boostdep, today=None, ref='develop', version='develop'):
            if ref == 'boost-1.93.0':
                raise ValueError('bad value')
            return {'stamp': {'dataVersion': main.DATA_VERSION, 'ref': ref, 'version': version},
                    'modules': [], 'edges': []}
        with mock.patch('main.collect_data', collect):
            code, _, err = self.cli()
        self.assertEqual(code, 1)
        self.assertIn('error: boost-1.93.0: ValueError: bad value', err)
        self.assertEqual(releases.present_labels(self.d), ['1.94'])


class CheckoutDirTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def test_absent_and_empty(self):
        d = os.path.join(self.dir.name, 'x')
        self.assertEqual(releases.verify_checkout_dir(d), 'absent')
        os.mkdir(d)
        self.assertEqual(releases.verify_checkout_dir(d), 'empty')

    def test_not_a_clone(self):
        write(os.path.join(self.dir.name, 'file'), 'x')
        with self.assertRaises(main.GeneratorError):
            releases.verify_checkout_dir(self.dir.name)

    def mark(self):
        os.mkdir(os.path.join(self.dir.name, '.git'))
        write(os.path.join(self.dir.name, '.git', releases.MARKER_NAME), 'x')

    def test_wrong_origin(self):
        self.mark()
        with mock.patch('releases.run_git', return_value='https://github.com/other/repo.git\n'):
            with self.assertRaises(main.GeneratorError):
                releases.verify_checkout_dir(self.dir.name)

    def test_unmarked_clone_refused_without_git(self):
        os.mkdir(os.path.join(self.dir.name, '.git'))
        with mock.patch('releases.run_git') as run_git:
            with self.assertRaises(main.GeneratorError) as cm:
                releases.verify_checkout_dir(self.dir.name)
        run_git.assert_not_called()
        self.assertIn(self.dir.name, str(cm.exception))

    def test_clone_writes_marker(self):
        d = os.path.join(self.dir.name, 'rel')

        def fake_git(*args, **kw):
            os.makedirs(os.path.join(d, '.git'))
            return ''
        with mock.patch('releases.run_git', fake_git):
            releases.clone_fresh(d, 'boost-1.92.0', releases.BOOST_URL)
        self.assertTrue(os.path.isfile(os.path.join(d, '.git', releases.MARKER_NAME)))

    def test_marked_dir_is_reused_not_recloned(self):
        self.mark()
        cmds = []

        def fake_git(*args, **kw):
            cmds.append(args)
            return 'https://github.com/boostorg/boost.git\n' if 'get-url' in args else ''
        with mock.patch('releases.run_git', fake_git), mock.patch('releases.clone_fresh') as clone:
            releases.prepare_checkout(self.dir.name, 'boost-1.92.0')
        clone.assert_not_called()
        self.assertTrue(any('checkout' in c for c in cmds))

    def test_right_origin(self):
        self.mark()
        with mock.patch('releases.run_git', return_value='https://github.com/boostorg/boost\n'):
            self.assertEqual(releases.verify_checkout_dir(self.dir.name), 'clone')

    def test_symlink_tools(self):
        os.makedirs(os.path.join(self.dir.name, 'tools', 'boostdep'))
        os.makedirs(os.path.join(self.dir.name, 'libs', 'core'))
        releases.symlink_tools(self.dir.name)
        releases.symlink_tools(self.dir.name)
        link = os.path.join(self.dir.name, 'libs', 'boostdep')
        self.assertEqual(os.readlink(link), os.path.join('..', 'tools', 'boostdep'))
        self.assertFalse(os.path.islink(os.path.join(self.dir.name, 'libs', 'core')))


if __name__ == '__main__':
    unittest.main()
