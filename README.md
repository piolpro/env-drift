# env-drift

env-drift compares environment variable reads in JavaScript, TypeScript, Python, and Go with an example env file. It reports **missing** keys (read by code but not documented) and **unused** keys (documented but not found by the scanner). Dynamic reads are warnings, with source locations.

It runs locally or as a GitHub Action, with no dependencies and no need to load your real .env file. Reports contain variable names and source locations, not values.

## Run it

With Node.js 18 or newer, run from the repository you want to check:

```sh
npx github:piolpro/env-drift#v0.1.0
npx github:piolpro/env-drift#v0.1.0 ./backend --format markdown --fail-on any
npx github:piolpro/env-drift#v0.1.0 --fix
```

From a checkout of env-drift itself, use `node bin/env-drift.js [dir]`. Run `npm test` for the tests or `npm run check` for syntax checks and tests.

| Option | Behavior |
| --- | --- |
| `[dir]` | Directory to scan; defaults to the current directory. |
| `--example FILE` | Example file, relative to the scan directory; absolute paths also work. |
| `--format text\|json\|github\|markdown` | Choose human-readable text (default), JSON, GitHub annotations, or Markdown. Text uses color on a terminal unless `NO_COLOR` is set. |
| `--fail-on missing\|unused\|any\|none` | Select which findings cause exit 1; defaults to `missing`. Missing keys have error annotations and unused and dynamic findings have warning annotations regardless of exit policy. |
| `--ignore GLOB` | Skip matching paths; repeat for multiple patterns. Quote the glob to avoid shell expansion. |
| `--allow VAR` | Exempt a key from missing and unused reports; repeat for multiple names. |
| `--fix` | Append missing keys with empty values and a comment pointing to the first read. Never removes unused keys or changes existing values. Exit status reflects what remains after the fix. |
| `--help` / `--version` | Show usage or the installed version. |

Checks return 0 when no selected drift remains, 1 when the chosen policy finds drift, and 2 for invalid arguments, invalid configuration, or file errors. Dynamic reads never fail a check on their own.

By default, env-drift tries `.env.example`, `.env.sample`, then `.env.template`. If none exists, it checks against an empty example and `--fix` can create `.env.example`. An explicitly selected file must exist unless `--fix` is used. Example files accept `KEY=value`, optional `export`, blank lines, and comments; quoted values can include `#` and span multiple lines.

## Detected reads

| Language | Patterns |
| --- | --- |
| JavaScript / TypeScript | `process.env.KEY`, `process.env['KEY']`, `process.env["KEY"]`, `const { A, B: alias, C = 1 } = process.env`, `import.meta.env.VITE_KEY`, `Deno.env.get('KEY')`, `Bun.env.KEY`. Reads in template literals' interpolated expressions are scanned. |
| Python | `os.environ['KEY']`, `os.environ.get('KEY')`, `os.environ.setdefault('KEY', 'default')`, `os.getenv('KEY')`, `environ.get('KEY')`, and direct or aliased imports such as `from os import environ, getenv as get_env` and `import os as operating`. |
| Go | `os.Getenv("KEY")` and `os.LookupEnv("KEY")`, including raw string literals. `os.Setenv` is not a read. |

Scanned extensions: `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts`, `.cts`, `.vue` and `.svelte` (script blocks only for the last two), `.py`, and `.go`. Plain assignments to supported environment objects are not counted as reads.

## Configuration and suppressions

Add an optional `.env-drift.json` to the directory being scanned:

```json
{
  "example": ".env.example",
  "ignore": ["tests/**", "**/generated/**"],
  "allow": ["OPTIONAL_PLATFORM_VAR"],
  "languages": ["js", "python", "go"]
}
```

All fields are optional. `--example` takes precedence; CLI and config `ignore` and `allow` lists are combined. If you set `languages`, only those languages are scanned. Glob paths use `/`: `*` and `?` do not cross directory separators, and `**` can span directories. A pattern without a slash matches a basename at any depth; prefix with `./` to anchor at the scan root.

The default directory exclusions are `node_modules`, `.git`, `vendor`, `dist`, `build`, `.venv`, `venv`, `__pycache__`, and `coverage`. Symlinks are not followed during the source walk. The default key exemptions are `NODE_ENV`, `PATH`, `HOME`, `PWD`, `USER`, `SHELL`, `TZ`, `LANG`, `CI`, and keys starting with `GITHUB_`, `RUNNER_`, or `VERCEL_`. `PORT` is not exempt.

- To skip a read, add `// env-drift-ignore` in JS/TS or Go, or `# env-drift-ignore` in Python, as a comment on that line.
- To keep a documented key without requiring a matching read, use `KEY= # env-drift-ignore` in the example file.

## GitHub Actions

```yaml
name: Check env drift
on: [push, pull_request]
permissions:
  contents: read
jobs:
  env-drift:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: piolpro/env-drift@v0.1.0
        with:
          path: '.'
          # example: .env.example
          fail-on: missing
          format: github
```

The Action scans checked-out files without executing their code. All inputs are optional. `path` is relative to the workspace, `example` is relative to that directory, and `fail-on` and `format` accept the same values as the CLI. The Action defaults to GitHub annotations and also writes a Markdown job summary.

## Limitations

This is a lexical scan, not a build or type analysis. It does not trace wrapper functions, aliases of JS or Go environment APIs, whole-object reads, computed keys, dynamic imports, or settings frameworks (such as Pydantic Settings). Unresolved keys in recognized access patterns appear as dynamic warnings. It does not analyze shell, Docker, YAML, Python f-string interpolations, or framework markup; lexical edge cases such as shadowed names and complex JSX can also affect findings. It checks one example file at a time and does not interpret `.gitignore`. For monorepos, run it per service and use `--ignore` for vendored or generated sources.

See [real-world results](docs/real-world.md) for example output and how to interpret it.

## License

[MIT](LICENSE)
