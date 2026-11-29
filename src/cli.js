import {readFile} from 'node:fs/promises';
import {inspectProject} from './project.js';
import {failureModes, formats, formatReport, shouldFail, singleLine} from './report.js';
import {envName} from './scan.js';

const help = `Usage: env-drift [dir] [options]

Compare environment variable reads in JS/TS, Python and Go with an example env file.

Options:
  --example FILE     Example file relative to dir (default: .env.example)
  --format FORMAT    text | json | github | markdown (default: text)
  --fail-on MODE     missing | unused | any | none (default: missing)
  --ignore GLOB      Skip matching paths; repeat to add more
  --allow VAR        Exempt an environment variable; repeat to add more
  --fix              Append missing keys with empty values
  -h, --help         Show this help
  -v, --version      Show the version
`;

/** @param {string[]} args */
function parseArgs(args) {
  let dir;
  let positional = false;
  const options = {format: 'text', failOn: 'missing', ignore: [], allow: [], fix: false, example: undefined};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!positional && arg === '--') {
      positional = true;
    } else if (!positional && (arg === '--help' || arg === '-h' || arg === '--version' || arg === '-v')) {
      return {dir, options, info: arg === '--help' || arg === '-h' ? 'help' : 'version'};
    } else if (!positional && arg === '--fix') {
      options.fix = true;
    } else if (!positional && arg.startsWith('-')) {
      const equal = arg.indexOf('=');
      const flag = equal < 0 ? arg : arg.slice(0, equal);
      if (!['--example', '--format', '--fail-on', '--ignore', '--allow'].includes(flag)) throw new Error('unknown option: ' + flag);
      const value = equal < 0 ? args[++i] : arg.slice(equal + 1);
      if (!value?.trim() || (equal < 0 && value.startsWith('-'))) throw new Error('missing value for ' + flag);
      if (flag === '--example') options.example = value;
      if (flag === '--ignore') options.ignore.push(value);
      if (flag === '--allow') {
        if (!envName.test(value)) throw new Error('invalid variable name: ' + value);
        options.allow.push(value);
      }
      if (flag === '--format') {
        if (!formats.includes(value)) throw new Error('invalid format: ' + value);
        options.format = value;
      }
      if (flag === '--fail-on') {
        if (!failureModes.includes(value)) throw new Error('invalid fail-on mode: ' + value);
        options.failOn = value;
      }
    } else {
      if (dir !== undefined) throw new Error('only one directory may be provided');
      dir = arg;
    }
  }
  return {dir, options, info: undefined};
}

/** @param {string[]} args */
export async function main(args) {
  try {
    const {dir, options, info} = parseArgs(args);
    if (info === 'help') process.stdout.write(help);
    else if (info === 'version') {
      const {version} = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
      console.log(version);
    } else {
      const report = await inspectProject(dir ?? '.', options);
      const color = process.stdout.isTTY && !Object.hasOwn(process.env, 'NO_COLOR');
      const output = formatReport(report, options.format, {color});
      if (output) console.log(output);
      return shouldFail(report, options.failOn) ? 1 : 0;
    }
    return 0;
  } catch (error) {
    console.error('env-drift: ' + singleLine(error.message));
    return 2;
  }
}
