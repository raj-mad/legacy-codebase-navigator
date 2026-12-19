# Architecture

```
scan_codebase -> walk files -> analyzer per language -> CodebaseModel (.navigator/model.json)
                                                             |
         list_endpoints / map_data_access / map_messaging <--+--> propose_service_boundaries
                                                             |
                                      generate_requirements / generate_stories
```

## Model

`CodebaseModel` (src/types.ts) holds components, endpoints, data access, messaging links, types and dependencies. Every finding carries a `file:line` reference so output stays checkable.

- `types` lists every class, interface, enum and record, annotated or not. They are the nodes of the dependency graph. A type that is also a component carries its `componentId`.
- `dependencies` records references from one type to another type name: fields, constructor parameters, method signatures, local variables, `new`, static calls, `extends`, `implements`, generic arguments (for example `JpaRepository<Claim, UUID>`) and nesting.
- Endpoints, data access and messaging links carry an `owner`, the id of the type that contains them.

Models saved by older versions have no `types` or `dependencies`. They still load, and boundary proposals fall back to package folders until the codebase is scanned again.

## Java analyzer

`src/analyzers/java.ts` parses each file with tree-sitter (`web-tree-sitter`, loading the vendored `grammars/tree-sitter-java.wasm`) and walks the syntax tree. It handles:

- Annotations that span several lines, including array values such as `topics = {"a", "b"}`.
- SQL in text blocks and in string literals joined with `+`.
- `static final String` constants used as annotation values or message destinations, resolved within the same file.
- Nested and inner classes. Component names are qualified, for example `Outer.Inner`, and endpoint paths use the base path of the class that declares the handler.

SQL detection requires a statement shape (`SELECT ... FROM`, `INSERT INTO`, `UPDATE ... SET`, `DELETE FROM`, `MERGE INTO`), so prose that merely contains the word "update" is not reported. Citations point at the first line of the annotation or literal that produced the finding.

The grammar is a WebAssembly file so that `npm install` never needs a native toolchain and the server runs the same way under `npx` on any platform.

## Service boundaries

`src/generate/graph.ts` builds a graph and clusters it:

1. **Nodes** are types and tables. Stored procedures count as table-like nodes.
2. **Edges** between types come from dependencies, weighted by how strong the coupling is: nesting 5, `extends` and `implements` 3, fields, constructor parameters and generic arguments 2, `new` and static calls 1, method signatures and local variables 0.5. Edges from a type to a table are weighted by access: write or unknown 3, procedure call 2, read 1. Table names are compared case-insensitively without a schema prefix.
3. **Messaging is not an edge.** A queue between two groups is where a service boundary can sit, so producer and consumer pairs in different modules are reported as seams instead.
4. **Louvain modularity** groups tightly coupled nodes. It splits sparse chains such as controller, service and repository, so a merge step joins two groups when the weight between them is at least 25 percent of the smaller group's total coupling.
5. Types with no detected edges join the group that holds most of their directory, otherwise the package folder groups them.
6. Groups are named by their package folder when it holds most of the group and no other group claims it, otherwise by their most accessed table.

`propose_service_boundaries` reports the modules, shared tables with every access cited, dependencies between modules, and messaging seams. `generate_requirements` and `generate_stories` use the same modules.

The clustering is a starting point. Heavily shared utility types and base classes pull groups together, a reference by a name that matches more than one class is skipped and listed as unresolved, and an unannotated class is only reached if some other type references it by name.

## Known limits

- XML-configured wiring and MyBatis mapper XML are not read.
- `.sql` schema and migration files are not read yet (roadmap item 3).
- Constants are resolved only within the same file.
- Dependencies are matched by simple type name. Imports are not used, so two classes with the same name in different packages are only told apart by directory.
- Method-level call edges are not recorded. A field of a type is treated as a dependency on it.
- Dependencies from XML wiring are not recorded.
- Annotations such as `@PreAuthorize` are not carried into the model.
- Generated requirements and stories are skeletons. Business rules come from reading the code (the skill covers this).

## Roadmap

1. Tree-sitter parsing for Java (done).
2. Dependency graph and shared-table analysis to drive boundary proposals (done).
3. Stored procedure and DB schema ingestion (Oracle, DB2, PostgreSQL).
4. Analyzers for C#, TypeScript/JavaScript, Go, Rust, Python.
5. Export formats (Markdown files, Jira CSV).
