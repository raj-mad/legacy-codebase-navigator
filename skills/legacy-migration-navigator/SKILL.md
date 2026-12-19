---
name: legacy-migration-navigator
description: Analyze a legacy monolith (Java/Spring and Rust, other languages planned) and turn it into microservice requirements and user stories. Use when asked to understand, map, document or re-platform a legacy codebase, find its APIs, data access, stored procedures or messaging, or write migration requirements and stories. Works best with the legacy-migration-navigator MCP server connected.
---

# Legacy Migration Navigator

The MCP server indexes the code. You supply the judgment: reading the code, finding business rules, and writing requirements a team can build from.

## Workflow

1. **Scan.** Call `scan_codebase` with the repo's absolute path. Report the counts and any languages that were counted but not analyzed.
2. **Map the surface.** Call `list_endpoints`, `map_data_access` and `map_messaging`. Note shared tables, stored procedures and message destinations used by more than one area. If the project has SQL files, call `map_schema` too: it shows what each stored procedure reads and writes, which tables no code touches, and foreign keys that will have to be cut.
3. **Propose boundaries.** Call `propose_service_boundaries`. It clusters by type dependencies and shared tables, and reports shared tables, dependencies between modules and messaging seams. Challenge it: read the cited code for each shared table, merge modules that still look like one capability, and split modules that mix unrelated ones. A messaging seam is a good candidate for a service boundary, and a shared table is a migration risk that needs an owner.
4. **Draw the architecture.** Call `generate_architecture` to get diagrams of the current structure and the proposed service map, plus suggested table owners, communication patterns and a migration order. Treat these as drafts to challenge.
5. **Read the code behind the index.** For each candidate service, open the handlers, services and stored procedure definitions the tools cite. Capture business rules, validations, error handling, transaction boundaries and side effects. The scanner does not extract these.
6. **Generate drafts.** Call `generate_requirements` and `generate_stories` for one module at a time. Merge in what you learned in step 5, replacing every TODO or open question you can resolve.
7. **Review with the user.** Present boundaries, assumptions and unresolved questions before finalizing.
8. **Publish for review.** Call `export_modernization_pack` with a branch name such as `docs/modernization-pack`. It writes the pack into the codebase and commits it locally. With the user's approval, push the branch and open a pull request so the team reviews the architecture, requirements and stories next to the code. Stories go to Jira from `jira-stories.csv`, requirements to Confluence or Word from the markdown. Never push without asking.

## Rules

- Cite `file:line` for every requirement. Do not state behavior you have not seen in code.
- Mark gaps explicitly (for example "unknown: retry policy"). Never guess.
- Treat the scanner as a starting index. The Java analyzer parses code with tree-sitter, so multi-line annotations, SQL text blocks and inner classes are covered. It still misses XML-configured wiring, MyBatis mapper XML and method-level calls. The Rust analyzer follows routes, SQL strings, diesel tables and messaging crates, but not trait objects or macros that build routes. SQL files are read as text for tables, keys and routine bodies, but SQL built at run time is only flagged. Dependencies are matched by simple class name. Search the code directly when something looks missing.
- Prefer stories that preserve existing behavior first. Redesign is a separate decision for the user.
- Call out direct database sharing and stored procedures as migration risks.

## Output shape

For each service: purpose, owned data, APIs, events consumed and produced, dependencies on other modules, requirements (with citations), stories (with Given/When/Then criteria), open questions.
