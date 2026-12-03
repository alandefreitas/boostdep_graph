# Boost Dependency Graph

![](banner.png)

An interactive single page that shows how the Boost libraries depend on each other: https://alandefreitas.github.io/boostdep_graph/

Click a library (or search for it) to see what it needs and what needs it. The legend on the page doubles as the control panel: every color, border, marker and edge style is explained there, and each row has a switch to show or hide it. Test and example dependencies are off by default and can be included with two switches.

Using the page:

- Click a library to select it; click it again (or the empty background, or press Escape) to unselect.
- The details panel has a hide button (it folds to a slim rail with the library's name; click the rail to reopen it and the selection stays) and a close button (closes and unselects).
- The view buttons under the zoom controls frame the selection: around it (direct dependencies and dependants), its dependencies, its dependents (both with the indirect ones), or fit to see the whole graph.
- In the legend, Layout switches between the horizontal and the vertical layout.
- The theme button (top right) opens a menu with Dark, Light and Christmas.
- The version picker (top bar; at the top of the legend on phones) chooses the Boost version. It starts on `develop`, and it lists the releases in `data/versions.js` (every committed release file). Switching versions changes the graph in place (no reload; your view and selection are kept): libraries glide to their places in that version, and for about three seconds the selected library's new dependencies show in green and the ones it lost as red ghosts, then fade out over six seconds, so you can use the picker to compare versions. With nothing selected, only added and removed libraries are marked.

## Links and URL hash

The page state lives in the URL hash, so views can be shared:

- `#url`: open focused on the `url` library
- `#asio&v=1.92`: the `asio` library as of Boost 1.92. Without `v=` the page shows `develop`. An unknown version falls back to `develop` with a notice, and a library missing from the release shows "Library not found in Boost 1.92"
- `#url&tests=1&examples=1`: also show test and example dependencies
- `#url&labels=0`: only options that differ from the default are stored (`key=0` or `key=1`)
- `#&cat=IO,Math&std=11,14`: filter by category and C++ standard
- `#url&layout=vertical`: vertical layout (foundations at the bottom); `layout=horizontal` forces the sideways one. Without it the layout is automatic: vertical on portrait screens, horizontal otherwise
- `#url&theme=christmas`: the Christmas version (people say the graph looks like a Christmas tree, so here it is: vertical layout with a star, baubles, tinsel and gifts). `theme=dark` and `theme=light` also work. The theme menu (top right) remembers your choice; a `theme=` in the link overrides it for that visit, and the page writes `theme=` into the link for fun modes (Christmas) and keeps it when the link already had one. The theme is per visit, so Back in the browser history never switches it

Option keys (`=0` or `=1`): `background`, `deps`, `tdeps`, `rdeps`, `trdeps`, `category`, `paths`, `colorStd`, `sizeImportance`, `stdAltMarker`, `buildableMarker`, `toolMarker`, `deprecatedMarker`, `proposedMarker`, `labels` (all on by default), `tests` and `examples` (off by default). `cat=` lists the categories that stay lit, `cat=-` means none, and `cat=` with no name means only libraries without a category. `std=` lists the standards that stay lit (`03` also covers 98).

Old per-library links such as `libs/url.html` redirect to `#url`.

## Generating the data locally

Clone the Boost super-project and build `boostdep`:

```bash
git clone https://github.com/boostorg/boost.git -b develop boost
cd boost
git submodule update --init --recursive
./bootstrap.sh
./b2 tools/boostdep/build
cd ..
```

boostdep only lists Boost tools (`tools/*`) as modules when they are linked into `libs/`. CI creates those symlinks; to get them locally too, run this once. It modifies your Boost checkout (adds symlinks under `boost/libs/`):

```bash
cd boost
for tool in tools/*/; do tool_name=$(basename "${tool}"); ln -sfn "../tools/${tool_name}" "libs/${tool_name}"; done
cd ..
```

Generate `data.js` (and the `libs/*.html` redirect stubs), then serve the page. Add `-v` for more output or `-q` for less:

```bash
python3 main.py --boost-root boost --boostdep boost/dist/bin/boostdep --output-dir .
python3 -m http.server 8000
```

Open http://localhost:8000/. `main.py` uses only the Python standard library; the page has no runtime dependencies and no build step. The generator leaves `data.js` untouched when only the date stamp would change.

## Boost releases

Release data lives in `data/<major.minor>.js` (for example `data/1.92.js`), and `data/versions.js` lists them for the picker. `develop` stays in `data.js`. Releases are upstream Boost only (no proposed libraries) and final releases only; a `-N` re-tag such as `boost-1.92.0-1` supersedes its base tag.

To render the missing releases locally, you need the `develop` checkout with `boostdep` built (see the previous section):

```bash
python3 releases.py --boost-dir boost-release --boostdep boost/dist/bin/boostdep
```

It reuses one checkout in `boost-release/` that it owns (a marker file in its `.git` says so), renders the newest release first and stops at the first failure.

- `--down-to X.Y`: lower the floor from `FIRST_VERSION` to X.Y for that run (and for `--check`). Files rendered below `FIRST_VERSION` are only committed together with lowering `FIRST_VERSION` in `releases.py` to the oldest rendered version; otherwise CI's plain `--check` fails
- `--limit N`: render at most N releases in this run
- `--check`: validate `data/` and `data/versions.js` offline (no network, no checkout)

### Data version

`DATA_VERSION` and `DATA_VERSION_HASH` in `main.py` tie the data format to the generator. Changing the data structure changes the hash, and the generator then fails with:

```text
data structure changed: bump DATA_VERSION and set DATA_VERSION_HASH = "<new>"
```

Update both together. Bump `DATA_VERSION` alone when a value-only generator fix should reach the old releases. In both cases, re-render all releases locally with `releases.py` and commit them together with the bump. CI never re-renders outdated files, and its `--check` fails (which also blocks the nightly `develop` update) while any release file comes from an older `DATA_VERSION`.

## Updating the site

A nightly GitHub Actions job (`.github/workflows/ci.yml`) clones Boost `develop` plus the proposed libraries (capy, corosio, http, websocket, beast2), runs the tests, regenerates `data.js` and `libs/`, and commits them only if something changed. It also renders every final release tag from `FIRST_VERSION` on that has no data file yet or whose file came from an older tag (a `-N` re-tag) and commits them as `Update Pages: Boost <versions>`. A push to any other branch runs the same job (tests, data generation, release rendering) but commits nothing. GitHub Pages serves the repository as static files.

## Tests

```bash
python3 -m unittest discover -s tests
node --test tests/*.test.mjs
python3 releases.py --check
```

The information about libraries comes from each library's `meta/libraries.json`. When no minimum C++ standard is given, the highest standard among its direct dependencies is used.
