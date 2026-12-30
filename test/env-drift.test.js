import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {inspectProject, parseExample} from '../src/project.js';

const bin = fileURLToPath(new URL('../bin/env-drift.js', import.meta.url));
const action = fileURLToPath(new URL('../src/action.js', import.meta.url));
const fixture = fileURLToPath(new URL('fixtures/project', import.meta.url));
const keys = entries => entries.map(entry => entry.key);
const run = (...args) => spawnSync(process.execPath, [bin, ...args], {encoding: 'utf8'});

async function temp(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'env-drift-test-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

test('finds JS/TS, Python and Go reads and dynamic locations without counting comments, strings or writes', async () => {
  const result = await inspectProject(fixture);
  assert.deepEqual(keys(result.missing), [
    'BUN_KEY', 'DENO_KEY', 'GO_LOOKUP', 'GO_RAW', 'JS_AFTER_REGEX', 'JS_ALIAS', 'JS_DEFAULT', 'JS_DESTRUCTURE',
    'JS_DOUBLE', 'JS_NESTED_TEMPLATE', 'JS_SINGLE', 'JS_TEMPLATE', 'MULTIPLE', 'PORT', 'PY_ALIAS', 'PY_GET', 'PY_GETENV', 'PY_IMPORTED', 'PY_MODULE_ALIAS',
    'PY_SETDEFAULT', 'VITE_SVELTE', 'VITE_URL', 'VITE_VUE',
  ]);
  assert.deepEqual(result.dynamic, [
    {file: 'example.go', line: 9},
    {file: 'example.py', line: 15},
    {file: 'example.ts', line: 8},
  ]);
  assert.deepEqual(result.missing.find(entry => entry.key === 'MULTIPLE').locations, [
    {file: 'example.ts', line: 16}, {file: 'example.ts', line: 17},
  ]);
  assert.deepEqual(result.missing.find(entry => entry.key === 'VITE_VUE').locations, [{file: 'example.vue', line: 4}]);
  assert.deepEqual(keys(result.unused), ['UNUSED', 'UNUSED_QUOTED']);
});

test('example parser handles empty input, assignments, duplicate keys, CRLF and quoted values', () => {
  assert.equal(parseExample('').size, 0);
  assert.deepEqual([...parseExample('BAD\n# KEY=ignored\r\nexport KEY = ""\r\nKEY= # env-drift-ignore\r\nLAST=# no')], [
    ['KEY', {line: 3, allowed: true}], ['LAST', {line: 5, allowed: false}],
  ]);
});

test('config, glob ignores, allowlists, and example selection compose', async t => {
  const dir = await temp(t);
  for (const sub of ['src', 'tests', 'node_modules', 'ignored', 'src/mock']) await mkdir(path.join(dir, sub));
  await Promise.all([
    writeFile(path.join(dir, '.env.sample'), 'FALLBACK=\n'),
    writeFile(path.join(dir, '.env.template'), 'SECONDARY=\n'),
    writeFile(path.join(dir, 'custom.env'), 'UNUSED=\n'),
    writeFile(path.join(dir, 'other.env'), 'CUSTOM=\n'),
    writeFile(path.join(dir, 'src/app.mts'), 'process.env.MISSING; process.env.CONFIG_ALLOWED; process.env.CLI_ALLOWED; process.env.CUSTOM;'),
    writeFile(path.join(dir, 'src/mock/a.ts'), 'process.env.MOCK'),
    writeFile(path.join(dir, 'tests/a.ts'), 'process.env.TEST'),
    writeFile(path.join(dir, 'node_modules/a.js'), 'process.env.DEPENDENCY'),
    writeFile(path.join(dir, 'ignored/a.ts'), 'process.env.IGNORED'),
    writeFile(path.join(dir, 'example.py'), 'os.getenv("PY")'),
  ]);
  await symlink('src', path.join(dir, 'link'));
  assert.equal((await inspectProject(dir)).example, '.env.sample');
  await writeFile(path.join(dir, '.env-drift.json'), JSON.stringify({
    example: 'custom.env', languages: ['js'], allow: ['CONFIG_ALLOWED'], ignore: ['ignored', '**/mock/*.ts'],
  }));
  assert.equal((await inspectProject(dir)).example, 'custom.env');
  const result = run(dir, '--example=other.env', '--ignore', 'tests/**', '--ignore', 'does-not-match?.ts',
    '--allow', 'CLI_ALLOWED', '--format', 'json');
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(keys(report.missing), ['MISSING']);
  assert.deepEqual(report.missing[0].locations, [{file: 'src/app.mts', line: 1}]);
  assert.deepEqual(report.unused, []);
});

test('CLI formats findings and applies exit policies', () => {
  const text = run(fixture);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /missing JS_SINGLE .* example\.ts:2/);
  const json = run(fixture, '--fail-on', 'any', '--format', 'json');
  assert.equal(json.status, 1);
  assert.equal(JSON.parse(json.stdout).dynamic.length, 3);
  const github = run(fixture, '--fail-on', 'unused', '--format', 'github');
  assert.equal(github.status, 1);
  assert.match(github.stdout, /::error file=example\.ts,line=2::Missing JS_SINGLE/);
  assert.match(github.stdout, /::warning file=\.env\.example,line=5::Unused environment variable: UNUSED/);
  assert.match(github.stdout, /::warning file=example\.ts,line=8::Dynamic/);
  const md = run(fixture, '--fail-on', 'none', '--format', 'markdown');
  assert.equal(md.status, 0);
  assert.match(md.stdout, /## env-drift[\s\S]*### Missing[\s\S]*### Unused[\s\S]*### Dynamic reads/);
});

test('CLI handles empty results and dynamic-only reads without failing', async t => {
  const dir = await temp(t);
  const empty = run(dir, '--format', 'json', '--fail-on', 'any');
  assert.equal(empty.status, 0);
  assert.deepEqual(JSON.parse(empty.stdout), {
    example: '.env.example', exampleExists: false, missing: [], unused: [], dynamic: [], fixed: [],
  });
  await writeFile(path.join(dir, 'dynamic.js'), 'process.env[key]');
  const dynamic = run(dir, '--fail-on', 'any');
  assert.equal(dynamic.status, 0);
  assert.match(dynamic.stdout, /0 missing, 0 unused, 1 dynamic/);
});

test('CLI prints help and version, and returns 2 for invalid options and files', async t => {
  const dir = await temp(t);
  assert.match(run('--help').stdout, /^Usage: env-drift/);
  assert.match(run('--version').stdout, /^0\.1\.0\n$/);
  for (const args of [
    ['--example'], ['--format', 'bad'], ['--fail-on', 'bad'], ['--allow', 'BAD KEY'], ['--bad'],
    [dir, dir], [dir, '--example', 'absent'], [path.join(dir, 'no-directory')],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /^env-drift:/);
  }
  await writeFile(path.join(dir, '.env-drift.json'), '{"languages":["unknown"]}');
  assert.match(run(dir).stderr, /invalid languages array/);
  await writeFile(path.join(dir, '.env-drift.json'), 'not json');
  assert.match(run(dir).stderr, /must contain valid JSON/);
});

test('--fix appends sorted empty values, preserves existing content, and is idempotent', async t => {
  const dir = await temp(t);
  const example = path.join(dir, '.env.example');
  await writeFile(example, 'UNUSED=keep\r\nDOCUMENTED="keep too"');
  await writeFile(path.join(dir, 'reader.cjs'), 'process.env.Z_LAST;\nprocess.env.A_FIRST;\nprocess.env.DOCUMENTED;');
  const result = run(dir, '--fix', '--format', 'json');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.missing, []);
  assert.deepEqual(keys(report.fixed), ['A_FIRST', 'Z_LAST']);
  const expected = 'UNUSED=keep\r\nDOCUMENTED="keep too"\r\nA_FIRST= # Used in reader.cjs:2\r\nZ_LAST= # Used in reader.cjs:1\r\n';
  assert.equal(await readFile(example, 'utf8'), expected);
  assert.equal(run(dir, '--fix', '--fail-on', 'unused').status, 1);
  assert.equal(await readFile(example, 'utf8'), expected);
  assert.equal(run(dir, '--fix', '--example', 'new.example').status, 0);
  assert.match(await readFile(path.join(dir, 'new.example'), 'utf8'), /^A_FIRST=/);
  const bad = run(dir, '--fix', '--example', 'uncreated/new.example');
  assert.equal(bad.status, 2);
});

test('Action writes a local summary and annotates workspace-relative paths', async t => {
  const dir = await temp(t);
  const summary = path.join(dir, 'summary.md');
  const env = {...process.env, GITHUB_STEP_SUMMARY: summary, GITHUB_WORKSPACE: path.dirname(fixture), INPUT_PATH: 'project',
    INPUT_FORMAT: '', 'INPUT_FAIL-ON': 'missing', INPUT_EXAMPLE: ''};
  const result = spawnSync(process.execPath, [action], {env, encoding: 'utf8'});
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /::error file=project\/example\.ts,line=2::Missing JS_SINGLE/);
  assert.match(await readFile(summary, 'utf8'), /### Missing[\s\S]*JS\\_SINGLE/);
  const error = spawnSync(process.execPath, [action], {env: {...env, INPUT_FORMAT: 'wrong'}, encoding: 'utf8'});
  assert.equal(error.status, 2);
  assert.match(error.stdout, /::error::invalid format: wrong/);
  const empty = spawnSync(process.execPath, [action], {
    env: {...env, INPUT_PATH: dir, GITHUB_STEP_SUMMARY: path.join(dir, 'empty.md')}, encoding: 'utf8',
  });
  assert.equal(empty.status, 0, empty.stderr);
  assert.equal(empty.stdout, '');
  assert.match(await readFile(path.join(dir, 'empty.md'), 'utf8'), /0 missing, 0 unused, 0 dynamic/);
});

test('--fix preserves a malformed example instead of appending keys inside its value', async t => {
  const dir = await temp(t);
  const original = 'OPEN="not closed';
  const example = path.join(dir, '.env.example');
  await writeFile(example, original);
  await writeFile(path.join(dir, 'index.js'), 'process.env.NEEDED');
  const result = run(dir, '--fix');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unterminated quoted value/);
  assert.equal(await readFile(example, 'utf8'), original);
});
