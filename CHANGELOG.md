# Changelog

## 0.1.0

First public release.

- MCP server over stdio with tools: `scan_codebase`, `list_endpoints`, `map_data_access`, `map_messaging`, `propose_service_boundaries`, `generate_architecture`, `generate_requirements`, `generate_stories` and `export_modernization_pack`.
- Java (Spring) analyzer built on tree-sitter: multi-line annotations, SQL text blocks, nested classes, constants, JPA entities, embedded SQL, stored procedure calls, JMS, Kafka, RabbitMQ and SQS.
- Service boundaries clustered by type dependencies and shared tables, with shared tables, shared base types and messaging seams reported.
- Architecture report with Mermaid diagrams of the current structure and a suggested target, plus table ownership, communication and migration order suggestions.
- Export of the architecture, requirements, stories and a Jira CSV into `docs/modernization` on a local branch.
- Skill describing the workflow, and a legacy-shop example with a committed report.

Known limits: only Java is analyzed, SQL files and stored procedure bodies are not read, and XML wiring and MyBatis mappers are not read. See `docs/validation.md`.
