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

## Java analyzer

`src/analyzers/java.ts` parses each file with tree-sitter (`web-tree-sitter`, loading the vendored `grammars/tree-sitter-java.wasm`) and walks the syntax tree. It handles:

- Annotations that span several lines, including array values such as `topics = {"a", "b"}`.
- SQL in text blocks and in string literals joined with `+`.
- `static final String` constants used as annotation values or message destinations, resolved within the same file.
- Nested and inner classes. Component names are qualified, for example `Outer.Inner`, and endpoint paths use the base path of the class that declares the handler.

SQL detection requires a statement shape (`SELECT ... FROM`, `INSERT INTO`, `UPDATE ... SET`, `DELETE FROM`, `MERGE INTO`), so prose that merely contains the word "update" is not reported. Citations point at the first line of the annotation or literal that produced the finding.

The grammar is a WebAssembly file so that `npm install` never needs a native toolchain and the server runs the same way under `npx` on any platform.

## Known limits

- XML-configured wiring and MyBatis mapper XML are not read.
- `.sql` schema and migration files are not read yet (roadmap item 3).
- Constants are resolved only within the same file.
- Relationships between classes (injection, calls) and the link from a repository to its entity are not recorded yet (roadmap item 2).
- Annotations such as `@PreAuthorize` are not carried into the model.
- Module grouping is by package folder, not by real coupling.
- Generated requirements and stories are skeletons. Business rules come from reading the code (the skill covers this).

## Roadmap

1. Tree-sitter parsing for Java (done).
2. Call graph and shared-table analysis to drive boundary proposals.
3. Stored procedure and DB schema ingestion (Oracle, DB2, PostgreSQL).
4. Analyzers for C#, TypeScript/JavaScript, Go, Rust, Python.
5. Export formats (Markdown files, Jira CSV).
