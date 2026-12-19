# Contributing

Thanks for helping. This project is small and the rules are few.

## Set up

```bash
git clone https://github.com/raj-mad/legacy-migration-navigator.git
cd legacy-migration-navigator
npm install
npm run build
npm test
```

Node 20 or newer is required. `npm run build` and `npm test` must pass before a pull request is merged. CI runs both.

## How we work

- **Fixtures first.** A fix or new analyzer starts with a small fixture under `test/fixtures/` and a failing test. Real-world bugs are the best fixtures: scan a public project, note what is wrong, reduce it to a few files.
- **One change per pull request.** Keep pull requests small and say what you checked.
- **Cite the source.** Every finding carries a `file:line` reference. Do not add findings that cannot be traced to a line.
- **Plain writing.** Docs, comments and commit messages are plain and professional. Avoid em dashes.
- **Say why for new dependencies.** The server must run with `npx` and without a native toolchain, so prefer WebAssembly or pure JavaScript.
- **Update the docs.** When behavior changes, update `README.md`, `docs/architecture.md` and the skill in `skills/`.
- **The README example is generated.** Run `npm run example` after changes that affect the legacy-shop output. A test fails if the committed report or README block is out of date.

## Good first issues

- An analyzer for another language: C#, TypeScript or JavaScript, Go, Rust or Python. See "Adding a language" in the README.
- Read SQL schema files and stored procedure bodies (Oracle, DB2, PostgreSQL).
- Read MyBatis mapper XML and Spring XML wiring.
- Run the tool on a public legacy project, then add what it missed to `docs/validation.md` with a fixture.
- Record method-level call edges for more accurate boundaries.

## Reporting a problem

Open an issue with the codebase type, the tool you ran and what you expected. A link to a public repository that shows the problem is the most useful thing you can add.
