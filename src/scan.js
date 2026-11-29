export const extensions = {
  js: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte'],
  python: ['.py'],
  go: ['.go'],
};

/** @typedef {{kind: string, value: string, line: number}} Token */

const nameStart = /[$_\p{ID_Start}]/u;
const namePart = /[$\u200c\u200d\p{ID_Continue}]/u;
export const envName = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const regexStart = new Set(['=', '(', '[', '{', ',', ':', ';', '!', '?', '&', '|', '~', 'return', 'throw', 'case', 'yield', '=>']);

function lex(source, language) {
  /** @type {Token[]} */
  const tokens = [];
  const ignored = new Set();
  let i = 0;
  let line = 1;
  const advance = () => {
    const char = source[i++];
    if (char === '\n') line++;
    return char;
  };
  const add = (kind, value, start) => tokens.push({kind, value, line: start});
  const templateExpressions = [];

  function template(start, initial) {
    const begin = i;
    let escaped = false;
    while (i < source.length) {
      if (source.startsWith('$' + '{', i)) {
        i += 2;
        add('punct', '$' + '{', line);
        templateExpressions.push(0);
        return;
      }
      const char = advance();
      if (char === '\x60') {
        add(initial && !escaped ? 'string' : 'opaque', source.slice(begin, i - 1), start);
        return;
      }
      if (char === '\\') {
        escaped = true;
        if (i < source.length) advance();
      }
    }
    add('opaque', '', start);
  }

  while (i < source.length) {
    const char = source[i];
    const pair = source.slice(i, i + 2);
    const start = line;
    if (/\s/.test(char)) {
      advance();
    } else if ((i === 0 && pair === '#!') || (language === 'python' ? char === '#' : pair === '//')) {
      const begin = i;
      while (i < source.length && source[i] !== '\n') advance();
      if (/\benv-drift-ignore\b/.test(source.slice(begin, i))) ignored.add(line);
    } else if (language !== 'python' && pair === '/*') {
      advance();
      advance();
      while (i < source.length && !source.startsWith('*/', i)) advance();
      if (i < source.length) { advance(); advance(); }
    } else if (language === 'js' && char === '\x60') {
      advance();
      template(start, true);
    } else if (char === '"' || char === "'" || (char === '\x60' && language === 'go')) {
      const triple = language === 'python' && source.startsWith(char.repeat(3), i);
      const delimiter = triple ? char.repeat(3) : char;
      i += delimiter.length;
      const begin = i;
      let escaped = false;
      while (i < source.length && !source.startsWith(delimiter, i)) {
        if (advance() === '\\' && !(language === 'go' && char === '\x60')) {
          escaped = true;
          if (i < source.length) advance();
        }
      }
      const value = source.slice(begin, i);
      const closed = i < source.length;
      if (closed) i += delimiter.length;
      const literal = closed && !escaped;
      add(literal ? 'string' : 'opaque', value, start);
    } else if (language === 'js' && char === '/' && (!tokens.length || regexStart.has(tokens.at(-1).value) ||
      tokens.at(-1).value === '$' + '{')) {
      // Do not let quotes inside a regular expression consume the rest of the file.
      let end = i + 1;
      let inClass = false;
      while (end < source.length && source[end] !== '\n') {
        if (source[end] === '\\') { end += 2; continue; }
        if (source[end] === '[') inClass = true;
        if (source[end] === ']') inClass = false;
        if (source[end] === '/' && !inClass) break;
        end++;
      }
      if (source[end] === '/') {
        i = end + 1;
        while (i < source.length && /[a-z]/i.test(source[i])) i++;
        add('opaque', '', start);
      } else {
        add('punct', advance(), start);
      }
    } else if (nameStart.test(char)) {
      const begin = i++;
      while (i < source.length && namePart.test(source[i])) i++;
      add('name', source.slice(begin, i), start);
    } else {
      if (templateExpressions.length && char === '}') {
        if (templateExpressions.at(-1) === 0) {
          templateExpressions.pop();
          advance();
          add('punct', '}template', start);
          template(start, false);
          continue;
        }
        templateExpressions[templateExpressions.length - 1]--;
      }
      if (templateExpressions.length && char === '{') templateExpressions[templateExpressions.length - 1]++;
      const op = ['?.', '=>', '==', '...'].find(value => source.startsWith(value, i)) ?? char;
      i += op.length;
      add('punct', op, start);
    }
  }
  return {tokens, ignored};
}

/** @param {Token[]} tokens */
function matches(tokens, index, ...values) {
  return values.every((value, offset) => {
    const token = tokens[index + offset];
    return token && (token.kind === 'name' || token.kind === 'punct') && token.value === value;
  });
}

/** @param {Token[]} tokens */
function pythonImports(tokens) {
  const modules = new Set(['os']);
  const environments = new Set(['environ']);
  const getters = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const from = matches(tokens, i, 'from', 'os', 'import');
    if (!from && (!matches(tokens, i, 'import') || matches(tokens, i - 2, 'from'))) continue;
    let j = i + (from ? 3 : 1);
    const grouped = from && matches(tokens, j, '(');
    if (grouped) j++;
    while (tokens[j]?.kind === 'name') {
      const name = tokens[j++].value;
      let alias = name;
      if (matches(tokens, j, 'as') && tokens[j + 1]?.kind === 'name') {
        alias = tokens[j + 1].value;
        j += 2;
      }
      if (!from && name === 'os') modules.add(alias);
      if (from && name === 'environ') environments.add(alias);
      if (from && name === 'getenv') getters.add(alias);
      if (!matches(tokens, j, ',') || (!grouped && tokens[j + 1]?.line !== tokens[i].line)) break;
      j++;
    }
  }
  return {modules, environments, getters};
}

/** @param {Token[]} tokens */
function destructuredKeys(tokens, end) {
  const openings = new Set(['{', '[', '(', '$' + '{']);
  const closings = new Set(['}', ']', ')', '}template']);
  let start = end;
  let depth = 0;
  for (; start >= 0; start--) {
    const token = tokens[start];
    if (token.kind !== 'punct') continue;
    if (closings.has(token.value)) depth++;
    if (openings.has(token.value) && --depth === 0) break;
  }
  if (!matches(tokens, start, '{') || !['const', 'let', 'var', '(', ','].some(value => matches(tokens, start - 1, value))) return [];
  const keys = [];
  let first = true;
  for (let i = start + 1; i < end; i++) {
    const token = tokens[i];
    if (depth === 0 && first) {
      if (token.kind === 'name' || token.kind === 'string') keys.push(token);
      first = false;
    }
    if (token.kind !== 'punct') continue;
    if (depth === 0 && token.value === ',') first = true;
    if (openings.has(token.value)) depth++;
    if (closings.has(token.value)) depth--;
  }
  return keys;
}

/** Find literal reads and unresolved dynamic reads without evaluating source.
 * @param {string} source
 * @param {string} language
 * @param {string} file
 */
export function scanSource(source, language, file) {
  if (/\.(vue|svelte)$/.test(file)) {
    source = source.replace(/<!--[\s\S]*?-->|<script\b[^>]*>([\s\S]*?)<\/script\s*>|[^<]+|</gi,
      (match, script) => script === undefined ? match.replace(/[^\n]/g, ' ') : match);
    source = source.replace(/<script\b[^>]*>|<\/script\s*>/gi, match => match.replace(/[^\n]/g, ' '));
  }
  const {tokens, ignored} = lex(source, language);
  const imports = language === 'python' ? pythonImports(tokens) : null;
  const reads = [];
  const dynamic = [];
  function record(value, line, endLine = line) {
    if (ignored.has(line) || ignored.has(endLine)) return;
    if (value !== null && envName.test(value)) reads.push({key: value, file, line});
    else dynamic.push({file, line});
  }
  function argument(index, open, close, allowMore = false) {
    if (close === ']') {
      let end = open;
      let depth = 0;
      for (; end < tokens.length; end++) {
        if (matches(tokens, end, '[')) depth++;
        if (matches(tokens, end, ']') && --depth === 0) break;
      }
      if (matches(tokens, end + 1, '=')) return;
    }
    const token = tokens[open + 1];
    const single = matches(tokens, open + 2, close) || (allowMore && matches(tokens, open + 2, ','));
    record(single && token.kind === 'string' ? token.value : null, tokens[index].line, tokens[open + 2]?.line);
  }
  function property(index, after, destructure = false) {
    const optionalBracket = matches(tokens, after, '?.', '[') ? 1 : 0;
    if (matches(tokens, after + optionalBracket, '[')) {
      argument(index, after + optionalBracket, ']');
    } else if ((matches(tokens, after, '.') || matches(tokens, after, '?.')) && tokens[after + 1]?.kind === 'name') {
      if (!matches(tokens, after + 2, '=')) record(tokens[after + 1].value, tokens[index].line, tokens[after + 1].line);
    } else if (destructure && matches(tokens, index - 2, '}', '=')) {
      for (const token of destructuredKeys(tokens, index - 2)) record(token.value, token.line, tokens[index].line);
    }
  }
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind !== 'name' || matches(tokens, i - 1, '.') || matches(tokens, i - 1, '?.')) continue;
    if (language === 'js') {
      if (matches(tokens, i - 1, 'delete')) continue;
      if (matches(tokens, i, 'process', '.', 'env') || matches(tokens, i, 'Bun', '.', 'env')) property(i, i + 3, true);
      else if (matches(tokens, i, 'import', '.', 'meta', '.', 'env')) property(i, i + 5, true);
      else if (matches(tokens, i, 'Deno', '.', 'env', '.', 'get', '(')) argument(i, i + 5, ')', true);
    } else if (language === 'python') {
      if (matches(tokens, i - 1, 'del')) continue;
      const name = tokens[i].value;
      const module = imports.modules.has(name);
      const environment = module && matches(tokens, i + 1, '.', 'environ') ? i + 3 :
        imports.environments.has(name) ? i + 1 : null;
      if (environment !== null && matches(tokens, environment, '[')) argument(i, environment, ']');
      else if (environment !== null && ['get', 'setdefault'].some(method => matches(tokens, environment, '.', method, '('))) {
        argument(i, environment + 2, ')', true);
      } else if (module && matches(tokens, i + 1, '.', 'getenv', '(')) argument(i, i + 3, ')', true);
      else if (imports.getters.has(name) && matches(tokens, i + 1, '(')) argument(i, i + 1, ')', true);
    } else if (language === 'go' && ['Getenv', 'LookupEnv'].some(method => matches(tokens, i, 'os', '.', method, '('))) {
      argument(i, i + 3, ')', true);
    }
  }
  return {reads, dynamic};
}
