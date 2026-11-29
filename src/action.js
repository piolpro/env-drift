import {appendFile} from 'node:fs/promises';
import path from 'node:path';
import {inspectProject} from './project.js';
import {annotation, failureModes, formats, formatReport, shouldFail} from './report.js';

const input = name => process.env['INPUT_' + name.toUpperCase()]?.trim();
const format = input('format') || 'github';
const failOn = input('fail-on') || 'missing';
const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
const root = path.resolve(workspace, input('path') || '.');
const summary = process.env.GITHUB_STEP_SUMMARY;

try {
  if (!formats.includes(format)) throw new Error('invalid format: ' + format);
  if (!failureModes.includes(failOn)) throw new Error('invalid fail-on mode: ' + failOn);
  const report = await inspectProject(root, {example: input('example') || undefined});
  if (summary) await appendFile(summary, formatReport(report, 'markdown') + '\n');
  if (format === 'github' && root !== workspace) {
    const relative = file => path.relative(workspace, path.resolve(root, file)).split(path.sep).join('/');
    for (const location of [...report.missing, ...report.unused].flatMap(entry => entry.locations).concat(report.dynamic)) {
      location.file = relative(location.file);
    }
  }
  const output = formatReport(report, format);
  if (output) console.log(output);
  process.exitCode = shouldFail(report, failOn) ? 1 : 0;
} catch (error) {
  console.log(annotation('error', error.message));
  process.exitCode = 2;
}
