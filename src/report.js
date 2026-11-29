export const formats = ['text', 'json', 'github', 'markdown'];
export const failureModes = ['missing', 'unused', 'any', 'none'];

/** @param {import('./project.js').Report} report @param {string} mode */
export function shouldFail(report, mode) {
  return ((mode === 'missing' || mode === 'any') && report.missing.length > 0) ||
    ((mode === 'unused' || mode === 'any') && report.unused.length > 0);
}

export const singleLine = value => value.replace(/[\x00-\x1f\x7f-\x9f]/g, char => JSON.stringify(char).slice(1, -1));
const place = ({file, line}) => singleLine(file) + ':' + line;
const githubData = value => value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const githubProperty = value => githubData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
const markdown = value => singleLine(value).replace(/[&<>"']/g, char => (
  {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]
)).replace(/[\\\x60*_[\]~]/g, '\\$&');

export function annotation(level, message, location) {
  const properties = location ? ' file=' + githubProperty(location.file) + ',line=' + location.line : '';
  return '::' + level + properties + '::' + githubData(message);
}

/** @param {import('./project.js').Report} report @param {string} format @param {{color?: boolean}} options */
export function formatReport(report, format, {color = false} = {}) {
  const {missing, unused, dynamic, fixed, example, exampleExists} = report;
  if (format === 'json') return JSON.stringify(report, null, 2);
  if (format === 'github') {
    return [
      ...missing.flatMap(({key, locations}) => locations.map(loc => annotation('error', 'Missing ' + key + ' from ' + example, loc))),
      ...unused.map(({key, locations: [loc]}) => annotation('warning', 'Unused environment variable: ' + key, loc)),
      ...dynamic.map(loc => annotation('warning', 'Dynamic environment variable read; key could not be determined', loc)),
      ...fixed.map(({key}) => annotation('notice', 'Added ' + key + ' to ' + example)),
    ].join('\n');
  }
  const summary = missing.length + ' missing, ' + unused.length + ' unused, ' + dynamic.length + ' dynamic' +
    (fixed.length ? ', ' + fixed.length + ' fixed' : '');
  if (format === 'markdown') {
    const lines = ['## env-drift', '', 'Example: ' + markdown(example) + (exampleExists ? '' : ' (not found)'), '', '**' + summary + '**'];
    for (const [title, entries] of [['Missing', missing], ['Unused', unused], ['Fixed', fixed]]) {
      if (entries.length) lines.push('', '### ' + title, '', ...entries.map(({key, locations}) => (
        '- **' + markdown(key) + '** — ' + locations.map(loc => markdown(place(loc))).join(', ')
      )));
    }
    if (dynamic.length) lines.push('', '### Dynamic reads', '', ...dynamic.map(loc => '- ' + markdown(place(loc))));
    return lines.join('\n');
  }
  const paint = (value, code) => color ? '\x1b[' + code + 'm' + value + '\x1b[0m' : value;
  const lines = ['env-drift: ' + singleLine(example) + (exampleExists ? '' : ' (not found)'), summary];
  for (const [title, entries, code] of [['missing', missing, 31], ['unused', unused, 33], ['fixed', fixed, 32]]) {
    for (const {key, locations} of entries) lines.push('  ' + paint(title, code) + ' ' + key + ' — ' + locations.map(place).join(', '));
  }
  for (const loc of dynamic) lines.push('  ' + paint('dynamic', 33) + ' — ' + place(loc));
  return lines.join('\n');
}
