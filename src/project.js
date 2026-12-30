import {appendFile, readdir, readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {envName, extensions, scanSource} from './scan.js';

const examples = ['.env.example', '.env.sample', '.env.template'];
const ignoredDirs = new Set([
  'node_modules', '.git', 'vendor', 'dist', 'build', '.venv', 'venv', '__pycache__', 'coverage',
]);
const runtime = new Set(['NODE_ENV', 'PATH', 'HOME', 'PWD', 'USER', 'SHELL', 'TZ', 'LANG', 'CI']);
const runtimePrefix = /^(GITHUB_|RUNNER_|VERCEL_)/;
const byExtension = new Map(Object.entries(extensions).flatMap(([lang, suffixes]) => suffixes.map(suffix => [suffix, lang])));

/** @typedef {{file: string, line: number}} Location */
/** @typedef {{key: string, locations: Location[]}} Entry */
/** @typedef {{example: string, exampleExists: boolean, missing: Entry[], unused: Entry[], dynamic: Location[], fixed: Entry[]}} Report */
/** @typedef {{example?: string, ignore?: string[], allow?: string[], languages?: string[]}} Config */

/** @param {string} contents */
export function parseExample(contents) {
  const keys = new Map();
  const lines = contents.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(lines[i]);
    if (!match) continue;
    const [, key, value] = match;
    const line = i + 1;
    let comment = '';
    if (['"', "'", '\x60'].includes(value[0])) {
      let piece = value;
      let j = 1;
      while (i < lines.length) {
        if (j >= piece.length) {
          piece = lines[++i] ?? '';
          j = 0;
        } else if (piece[j] === '\\' && value[0] === '"') {
          j += 2;
        } else if (piece[j] === value[0]) {
          comment = /^\s*(#.*)$/.exec(piece.slice(j + 1))?.[1] ?? '';
          break;
        } else {
          j++;
        }
      }
    } else {
      const hash = value.indexOf('#');
      if (hash !== -1) comment = value.slice(hash);
    }
    const allowed = /\benv-drift-ignore\b/.test(comment);
    const existing = keys.get(key);
    if (existing) existing.allowed ||= allowed;
    else keys.set(key, {line, allowed});
  }
  return keys;
}

async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

/** @param {string} root @returns {Promise<Config>} */
async function loadConfig(root) {
  const raw = await readOptional(path.join(root, '.env-drift.json'));
  if (raw === null) return {};
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error('.env-drift.json must contain valid JSON');
  }
  if (!config || Array.isArray(config) || typeof config !== 'object') throw new Error('.env-drift.json must be an object');
  if ('example' in config && (typeof config.example !== 'string' || !config.example.trim())) {
    throw new Error('.env-drift.json: example must be a nonempty string');
  }
  const validators = {
    ignore: value => value.length > 0,
    allow: value => envName.test(value),
    languages: value => Object.hasOwn(extensions, value),
  };
  for (const [key, validate] of Object.entries(validators)) {
    if (key in config && (!Array.isArray(config[key]) || !config[key].every(value => typeof value === 'string' && validate(value)))) {
      throw new Error('.env-drift.json: invalid ' + key + ' array');
    }
  }
  return config;
}

/** @param {string} glob */
function globPattern(glob) {
  const clean = glob.replace(/^(?:\.\/|\/)/, '').replace(/\/+$/, '');
  let source = !clean.includes('/') && !/^(?:\.\/|\/)/.test(glob) ? '(?:^|/)' : '^';
  for (let i = 0; i < clean.length; i++) {
    if (clean.startsWith('**/', i)) { source += '(?:.*/)?'; i += 2; }
    else if (clean.startsWith('**', i)) { source += '.*'; i++; }
    else if (clean[i] === '*') source += '[^/]*';
    else if (clean[i] === '?') source += '[^/]';
    else source += clean[i].replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  }
  return new RegExp(source + '$');
}

/** @param {string} root @param {RegExp[]} ignores */
async function* files(root, ignores, dir = '') {
  const items = await readdir(path.join(root, dir), {withFileTypes: true});
  items.sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name));
  for (const item of items) {
    const file = dir ? dir + '/' + item.name : item.name;
    if (ignores.some(re => re.test(file))) continue;
    if (item.isDirectory() && !ignoredDirs.has(item.name)) yield* files(root, ignores, file);
    if (item.isFile() && byExtension.has(path.extname(item.name))) yield file;
  }
}

/** @param {string} root @param {string | undefined} specified */
async function findExample(root, specified) {
  for (const candidate of specified ? [specified] : examples) {
    const absolute = path.resolve(root, candidate);
    const contents = await readOptional(absolute);
    if (contents !== null) return {absolute, contents};
  }
  return {absolute: path.resolve(root, specified ?? examples[0]), contents: null};
}

/** @param {string} root @param {Config & {fix?: boolean}} options @returns {Promise<Report>} */
export async function inspectProject(root, options = {}) {
  root = path.resolve(root);
  if (!(await stat(root)).isDirectory()) throw new Error('scan path is not a directory: ' + root);
  const config = await loadConfig(root);
  const specified = options.example ?? config.example;
  const {absolute, contents} = await findExample(root, specified);
  const example = path.relative(root, absolute).split(path.sep).join('/');
  if (specified && contents === null && !options.fix) throw new Error('example file not found: ' + example);
  const documented = parseExample(contents ?? '');
  const ignores = [...config.ignore ?? [], ...options.ignore ?? []].map(globPattern);
  const allowed = new Set([...config.allow ?? [], ...options.allow ?? []]);
  const languages = new Set(config.languages ?? Object.keys(extensions));
  const ignored = key => runtime.has(key) || runtimePrefix.test(key) || allowed.has(key);
  const readByKey = new Map();
  const dynamicByLine = new Map();
  for await (const file of files(root, ignores)) {
    const language = byExtension.get(path.extname(file));
    if (!languages.has(language) || path.resolve(root, file) === absolute) continue;
    const source = await readFile(path.join(root, file), 'utf8');
    const {reads, dynamic} = scanSource(source, language, file);
    for (const {key, line} of reads) {
      if (ignored(key) || documented.has(key)) continue;
      if (!readByKey.has(key)) readByKey.set(key, []);
      const locations = readByKey.get(key);
      if (locations.at(-1)?.file !== file || locations.at(-1)?.line !== line) locations.push({file, line});
    }
    for (const {line} of dynamic) dynamicByLine.set(file + '\0' + line, {file, line});
    for (const {key} of reads) {
      if (documented.has(key)) documented.get(key).used = true;
    }
  }
  let missing = [...readByKey.keys()].sort().map(key => ({key, locations: readByKey.get(key)}));
  const unused = [...documented.keys()].sort().flatMap(key => {
    const {line, used, allowed} = documented.get(key);
    return used || allowed || ignored(key) ? [] : [{key, locations: [{file: example, line}]}];
  });
  let fixed = [];
  if (options.fix && missing.length) {
    const newline = contents?.includes('\r\n') ? '\r\n' : '\n';
    const separator = contents && !contents.endsWith('\n') ? newline : '';
    const lines = missing.map(({key, locations: [{file, line}]}) => {
      return key + '= # Used in ' + file.replace(/[\r\n]/g, ' ') + ':' + line;
    });
    const addition = separator + lines.join(newline) + newline;
    // An unterminated quoted value would swallow the new assignments.
    const preview = parseExample((contents ?? '') + addition);
    if (!missing.every(({key}) => preview.has(key))) {
      throw new Error('cannot append keys to ' + example + ': check for an unterminated quoted value');
    }
    await appendFile(absolute, addition);
    fixed = missing;
    missing = [];
  }
  return {example, exampleExists: contents !== null || fixed.length > 0, missing, unused, dynamic: [...dynamicByLine.values()], fixed};
}
