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

## Rust analyzer

`src/analyzers/rust.ts` uses the same approach with the vendored `grammars/tree-sitter-rust.wasm`. Rust has no classes, so the model maps like this:

- A struct, enum, trait or union is a type. Derives (`FromRow`, `Queryable`, `Insertable`, `DeriveEntityModel`) or a `table_name` attribute make it an entity and record the table. Name suffixes (`Service`, `Repository`, `Controller`) set the component kind.
- Free functions have no owner, so each file gets a pseudo type named after its folder and stem (`orders::handlers`). This keeps a handler with its own folder even when another file registers the route. `impl` blocks use the type they implement, and `impl Trait for T` records an `implements` link.
- Route registration can sit far from the handler. Routes are created after all files are read, so `.service(handler)`, `.route("/p", get(handler))` and rocket `.mount` resolve the handler to the file that defines it.
- Messaging is only searched in files that mention the matching crate (`rdkafka`, `lapin`, `async_nats`, `aws_sdk_sqs`, `redis`).
- Module paths such as `orders::create` are not dependencies. Only type paths (`Order::new`) are. The module graph comes from structs, fields, signatures and `impl` blocks.
- Diesel `table!` and `joinable!` macros become schema tables and foreign keys, and merge with SQL migrations by table name.

SQL string detection moved to `src/analyzers/sqltext.ts` and is shared with Java. Each table takes the operation of the keyword before it, so an `INSERT` inside a `WITH` is a write and names defined by `WITH` are not tables. When a type is pulled equally toward two groups, clustering now uses the folder it lives in as a tie-break (`TIE_TOLERANCE`).

## Service boundaries

`src/generate/graph.ts` builds a graph and clusters it:

1. **Nodes** are types and tables. Stored procedures count as table-like nodes.
2. **Test sources are skipped** by default (`src/test` and similar), so test classes do not shape the groups. `scan_codebase` takes `include_tests` to scan them.
3. **Edges** between types come from dependencies, weighted by how strong the coupling is: nesting 5, `extends` and `implements` 3, fields, constructor parameters and generic arguments 2, `new` and static calls 1, method signatures and local variables 0.5. Edges from a type to a table are weighted by access: write or unknown 3, procedure call 2, read 1. Table names are compared case-insensitively without a schema prefix.
4. **Shared base types are not glue.** A type with at least three subtypes and no findings of its own, such as `BaseEntity`, has its inheritance edges ignored. Otherwise every entity in the codebase lands in one group. These types are listed in the report instead.
5. **Messaging is not an edge.** A queue between two groups is where a service boundary can sit, so producer and consumer pairs in different modules are reported as seams instead.
6. **Louvain modularity** groups tightly coupled nodes. It splits sparse chains such as controller, service and repository, so a merge step joins two groups when the weight between them is at least 25 percent of the smaller group's total coupling. When both groups own a table, a call between their services is treated as a boundary and the bar is 50 percent. References between entities or tables (JPA associations) keep the 25 percent bar, because that is data-model coupling.
7. Types with no detected edges join the group that holds most of their directory, otherwise the package folder groups them.
8. Groups are named by their package folder when it holds most of the group and no other group claims it, otherwise by their most accessed table. The package prefix shared by the whole codebase (for example `org/springframework/samples/petclinic`) is ignored when naming.

JPQL queries name entities, not tables. After scanning, a SQL target that matches a JPA entity class name is replaced by that entity's table (`src/scan/resolve.ts`).

`propose_service_boundaries` reports the modules, shared tables with every access cited, dependencies between modules, and messaging seams. `generate_requirements` and `generate_stories` use the same modules.

The clustering is a starting point. Heavily shared utility types and base classes pull groups together, a reference by a name that matches more than one class is skipped and listed as unresolved, and an unannotated class is only reached if some other type references it by name.

## Architecture report

`generate_architecture` (`src/generate/architecture.ts`) turns the boundary analysis into a report with two Mermaid diagrams and four suggestion sections. GitHub, GitLab and most documentation tools render Mermaid.

- **Current structure.** Per module, the controllers, services, repositories, entities and other classes found, with the references between them, the tables and procedures they touch (read, write, call or entity mapping) and the messaging destinations. Dashed arrows cross module lines. At most 25 tables are drawn.
- **Proposed service map.** One box per module with its API, its logic and the tables it should own. Solid arrows are direct references that would become API calls. Dashed red arrows are tables touched from another module. Hexagons are queues between modules.
- **Suggested data ownership.** The owner of a table is the module that writes it most (entity mapping and writes count 3, procedure calls 2, reads 1). For each other module the pattern is a read API or replicated read model when it only reads, and routing writes through the owner, or moving the logic, when it writes. Stored procedures are treated the same way.
- **Suggested communication.** Direct references between modules become an API or an event. Existing messaging seams are kept.
- **Suggested migration order.** Modules are scored as two points per module they depend on plus one per module that depends on them, lowest first. Dependencies include direct references and tables owned elsewhere. Circular dependencies are called out.

All of this is rule-based. It states what the code shows and proposes the obvious next move. Business reasoning, such as whether a read model is acceptable, stays with the team and the skill.

The `view` argument limits the output to `current` or `target`. A codebase with one module gets the current structure and a statement that there is nothing to split.

`test/fixtures/legacy-shop` is a retail monolith written to show the usual legacy problems. Its generated report is committed, and the diagrams in the README are copied from it. `npm run example` regenerates both, and a test fails if either is out of date.

## Modernization pack

`export_modernization_pack` (`src/export/pack.ts`) writes the outputs into the analyzed codebase so they can be reviewed in a pull request next to the code. The default folder is `docs/modernization`:

- `ARCHITECTURE.md` and `BOUNDARIES.md`, the diagrams and module grouping.
- `REQUIREMENTS.md` and `requirements/<module>.md`, one page per module for Confluence or a Word conversion.
- `STORIES.md` and `stories/<module>.md`.
- `jira-stories.csv`, one epic per module and one story per item, linked by epic name, with the columns Issue Type, Summary, Description, Epic Name, Epic Link and Labels.
- `README.md`, which says what each file is and how to import it.

The output folder must stay inside the scanned folder. With a `branch` argument the tool creates a local git branch and commits only that folder. It never pushes and never opens a pull request, so publishing stays a person's decision.

## SQL schema and stored procedures

`src/analyzers/sql/` reads `.sql`, `.ddl`, `.pks`, `.pkb`, `.plsql`, `.prc`, `.fnc` and `.trg` files outside test folders. It has no dependencies. A small tokenizer drops comments and understands quoted names, `''` strings, PostgreSQL dollar quoting, the Oracle `/` terminator, MySQL `DELIMITER` and the DB2 `--#SET TERMINATOR` directive. A statement splitter ends a routine where its BEGIN and END balance, or at a terminator.

The model gains `schemaTables` (columns, primary key, foreign keys, indexes) and `routines` (procedures, functions, triggers, views, package bodies, each with the tables it reads and writes and the routines it calls). A table or routine defined more than once, such as the per dialect copies of `schema.sql` in a project, is merged.

After the scan, `resolveRoutines` links Java to SQL. A call to a stored procedure, and a query on a view, add data access entries for the tables behind them. Those entries carry `via` with the procedure or view name and point at the Java call site. They count for shared table reports and ownership, so a customer service that calls a procedure which reads invoices shows up as a reader of invoices. They are left out of the clustering graph, because adding them made small examples flip between groupings.

Foreign keys are also left out of the graph. Legacy schemas link almost every table to another, and using the links as edges joined every module into one. They are reported as foreign keys across services instead, with the suggestion to replace each with a plain id checked through the owner's API or an event.

`map_schema` prints tables, routines, who calls them, tables no code touches and foreign keys across modules. The modernization pack includes it as `SCHEMA.md` when SQL files exist.

## Validation

See `docs/validation.md` for results on real codebases.

## Known limits

- XML-configured wiring and MyBatis mapper XML are not read.
- SQL files are read as text. Statements built at run time (EXECUTE IMMEDIATE, PREPARE, EXEC with a string) are flagged, not followed. A routine called by another routine is followed only when it is called with CALL, EXEC, PERFORM or a plain `name(...);` statement and the name exists in the scan. Triggers are listed but their effect on other tables is not added to the code that fires them. Package specifications are ignored and a package body is treated as one routine.
- Foreign keys do not influence the grouping, only the report.
- Constants are resolved only within the same file.
- Dependencies are matched by simple type name. Imports are not used, so two classes with the same name in different packages are only told apart by directory.
- Method-level call edges are not recorded. A field of a type is treated as a dependency on it.
- Dependencies from XML wiring are not recorded.
- A base class with only two subtypes is not treated as a shared base type, so it can still link two groups.
- Annotations such as `@PreAuthorize` are not carried into the model.
- Generated requirements and stories are skeletons. Business rules come from reading the code (the skill covers this).

## Roadmap

1. Tree-sitter parsing for Java (done).
2. Dependency graph and shared-table analysis to drive boundary proposals (done).
3. Stored procedure and DB schema ingestion (Oracle, DB2, PostgreSQL, MySQL) (done).
4. Analyzers for Rust (done), then C#, TypeScript/JavaScript, Go, Python.
5. Export formats (Markdown files, Jira CSV).
