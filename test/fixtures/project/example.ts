const a = process.env.USED_JS;
const b = process.env['JS_SINGLE'];
const c = process.env["JS_DOUBLE"];
const {JS_DESTRUCTURE, JS_ALIAS: alias, JS_DEFAULT = fn(1, 2), ...rest} = process.env;
const d = import.meta.env.VITE_URL;
const e = Deno.env.get('DENO_KEY');
const f = Bun.env.BUN_KEY;
const g = process.env[key];
// process.env.JS_COMMENT
/* process.env.JS_BLOCK */
const h = 'process.env.JS_STRING';
const i = process.env.IGNORED_JS; // env-drift-ignore
const j = process.env.PORT;
const k = process.env.CI;
const l = process.env.GITHUB_ACTIONS;
const m = process.env.MULTIPLE; process.env.MULTIPLE;
const n = process.env.MULTIPLE;
process.env.JS_WRITE = 'value';
process.env['JS_BRACKET_WRITE'] = 'value';
delete process.env.JS_DELETE;
const regex = /process\.env\.NOT_A_READ['"]/;
const after = process.env.JS_AFTER_REGEX;
const url = `process.env.TEMPLATE_TEXT ${process.env.JS_TEMPLATE}/${`nested ${process.env.JS_NESTED_TEMPLATE}`}`;
