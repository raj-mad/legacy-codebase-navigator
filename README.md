# Legacy Codebase Navigator

[![CI](https://github.com/raj-mad/legacy-codebase-navigator/actions/workflows/ci.yml/badge.svg)](https://github.com/raj-mad/legacy-codebase-navigator/actions/workflows/ci.yml)

An open-source MCP server and skill that reads a legacy codebase, maps its APIs, data access and messaging, and drafts requirements and stories for re-platforming it into microservices.

Status: early scaffold. Java (Spring style) is analyzed with a tree-sitter parser. Other languages are counted but not analyzed yet.

## Why both an MCP server and a skill

- The **MCP server** does the mechanical work: walk a large repo, index it, and answer structured questions with source citations. It works in any MCP client (Claude, Codex, and others).
- The **skill** carries the method: how to use the index, read the code behind it, and turn findings into requirements and stories.

A skill alone struggles on very large repos. An MCP server alone produces drafts without the reasoning around them. Together they cover both.

## Tools

| Tool | Purpose |
|---|---|
| `scan_codebase` | Build the index and save it to `.navigator/model.json`. Skips test sources unless `include_tests` is set |
| `list_endpoints` | HTTP endpoints with handlers and locations |
| `map_data_access` | Entities, SQL tables, stored procedures |
| `map_messaging` | JMS, Kafka, RabbitMQ, SQS consumers and producers |
| `propose_service_boundaries` | Candidate modules clustered by type dependencies and shared tables, with shared tables and messaging seams |
| `generate_requirements` | Draft requirements with citations |
| `generate_stories` | Draft stories with acceptance criteria skeletons |

## Install

```bash
git clone https://github.com/raj-mad/legacy-codebase-navigator.git
cd legacy-codebase-navigator
npm install
npm run build
```

Add to an MCP client config:

```json
{
  "mcpServers": {
    "legacy-codebase-navigator": {
      "command": "node",
      "args": ["/absolute/path/to/legacy-codebase-navigator/dist/index.js"]
    }
  }
}
```

Copy `skills/legacy-codebase-navigator` into your client's skills directory to enable the workflow.

## Develop

```bash
npm run dev     # run the server from source over stdio
npm test        # fixture-based tests
```

## Adding a language

1. Create `src/analyzers/<language>.ts` implementing `Analyzer` (see `src/analyzers/analyzer.ts`).
2. Register it in `src/analyzers/index.ts`.
3. Add a fixture under `test/fixtures/` and a test.

`analyze` may be async, so parser-backed analyzers can load a grammar on first use. Grammar files live in `grammars/` (see `grammars/README.md`).

See `docs/architecture.md` for the model and roadmap.

## License

MIT
