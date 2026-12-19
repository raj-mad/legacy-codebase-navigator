# Architecture

```
scan_codebase -> walk files -> analyzer per language -> CodebaseModel (.navigator/model.json)
                                                             |
         list_endpoints / map_data_access / map_messaging <--+--> propose_service_boundaries
                                                             |
                                      generate_requirements / generate_stories
```

## Model

`CodebaseModel` (src/types.ts) holds components, endpoints, data access and messaging links. Every finding carries a `file:line` reference so output stays checkable.

## Known limits of the starter

- Java analyzer is line-based regex. Misses multi-line annotations, SQL text blocks, XML wiring, MyBatis mappers.
- Module grouping is by package folder, not by real coupling.
- Generated requirements and stories are skeletons. Business rules come from reading the code (the skill covers this).

## Roadmap

1. Replace regex with tree-sitter parsing for Java.
2. Call graph and shared-table analysis to drive boundary proposals.
3. Stored procedure and DB schema ingestion (Oracle, DB2, PostgreSQL).
4. Analyzers for C#, TypeScript/JavaScript, Go, Rust, Python.
5. Export formats (Markdown files, Jira CSV).
