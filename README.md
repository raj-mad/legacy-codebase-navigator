# Legacy Migration Navigator

[![CI](https://github.com/raj-mad/legacy-migration-navigator/actions/workflows/ci.yml/badge.svg)](https://github.com/raj-mad/legacy-migration-navigator/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/legacy-migration-navigator)](https://www.npmjs.com/package/legacy-migration-navigator)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-%3E%3D20-brightgreen)

[![legacy-migration-navigator MCP server](https://glama.ai/mcp/servers/raj-mad/legacy-migration-navigator/badges/score.svg)](https://glama.ai/mcp/servers/raj-mad/legacy-migration-navigator)

**Point an AI assistant at a legacy Java monolith. Get a map of what it does, a suggested microservice split, and the requirements and stories to build it, every finding tied to a source line.**

An open-source [MCP](https://modelcontextprotocol.io) server and skill. The server reads the code and answers structured questions. The skill carries the method for turning those answers into something a team can build from.

## What you get

- **A map of the code.** HTTP endpoints, JPA entities, embedded SQL, stored procedure calls and messaging (JMS, Kafka, RabbitMQ, SQS), each with a `file:line` citation.
- **The database schema.** Tables, keys and indexes from SQL files, and what each stored procedure, view and trigger reads and writes. Tables hidden inside procedures count as shared use, and foreign keys that cross proposed services are listed.
- **Boundaries based on real coupling.** Types and tables are clustered by dependencies and shared tables, not by package folders. Shared tables, shared base classes and messaging seams are reported.
- **Architecture diagrams.** Mermaid diagrams of the current structure and a suggested target architecture, with suggested table owners, communication patterns and a migration order. See the example below.
- **Requirements and stories.** Drafts with citations and acceptance criteria skeletons. Stories export as a Jira CSV, requirements as Markdown for Confluence or Word.
- **A pull request ready to review.** One tool writes all of it into `docs/modernization` of the analyzed repo on a local branch. It never pushes, so you decide what to publish.

It is static analysis. It tells you what the code shows and proposes the obvious next move. Business rules still need a person reading the handlers, and the skill guides that part.

## See a real run

We ran this tool on a small legacy shop application and saved the results in that application's own repository:

**[github.com/raj-mad/legacy-shop](https://github.com/raj-mad/legacy-shop)**

**What we did.** We pointed the tool at the shop's Java code and asked it to export a modernization pack on a new branch. The tool made one commit and did not push. We pushed it and opened [pull request #1](https://github.com/raj-mad/legacy-shop/pull/1), so the results could be reviewed like any other change.

**What the pull request added.** Only documents, under `docs/modernization/`. The code was not changed.

| File | What it gives you |
|---|---|
| [`ARCHITECTURE.md`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/ARCHITECTURE.md) | Two diagrams: how the code is organized today, and a suggested set of services. Also who should own each table and which service to move first |
| [`REQUIREMENTS.md`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/REQUIREMENTS.md) | Draft requirements. Each one points to the file and line it came from |
| [`STORIES.md`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/STORIES.md) | Draft stories for each service |
| [`jira-stories.csv`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/jira-stories.csv) | The same stories, ready to import into Jira |

**What it found in the shop:**

- The code splits into six services: customer, order, inventory, billing, shipping and report.
- Billing writes straight into the customers table, which belongs to another service.
- Orders and inventory depend on each other, so that loop has to be broken first.
- The nightly report reads tables from four other areas.
- Three messages already pass between areas (`order.placed`, `order.cancelled`, `invoice.created`). These are the easiest places to cut.

These are drafts from reading the code. A person still needs to check them and add the business rules.

Want to do the same on your code? Ask your AI assistant to run `export_modernization_pack` with a branch name. See [Tools](#tools).

## Quick start

You need Node 20 or newer. Nothing else is installed, and no native build runs.

**Claude Code**

```bash
claude mcp add legacy-migration-navigator -- npx -y legacy-migration-navigator
```

**Claude Desktop and other MCP clients** (add to the client's MCP config)

```json
{
  "mcpServers": {
    "legacy-migration-navigator": {
      "command": "npx",
      "args": ["-y", "legacy-migration-navigator"]
    }
  }
}
```

To enable the guided workflow, copy [`skills/legacy-migration-navigator`](skills/legacy-migration-navigator) into your client's skills directory.

**Try it**

> Scan C:\path\to\monolith with legacy-migration-navigator. Propose service boundaries, draw the current and target architecture, then export the modernization pack on a new branch.

The scan writes a cache to `.navigator/model.json` inside the scanned folder, and the export writes to `docs/modernization`. Scan a clone if you do not want either in your working copy. Test sources (`src/test`) are skipped unless you pass `include_tests`.

No codebase handy? Use the bundled example: clone this repo and scan `test/fixtures/legacy-shop`.

## Try it online

Browse the tools, check the quality score and test the server in [MCP Inspector](https://glama.ai/mcp/inspector) on its [Glama listing](https://glama.ai/mcp/servers/raj-mad/legacy-migration-navigator).

## Tools

| Tool | Purpose |
|---|---|
| `scan_codebase` | Build the index and save it to `.navigator/model.json`. Skips test sources unless `include_tests` is set |
| `list_endpoints` | HTTP endpoints with handlers and locations |
| `map_data_access` | Entities, SQL tables, stored procedures |
| `map_messaging` | JMS, Kafka, RabbitMQ, SQS consumers and producers |
| `propose_service_boundaries` | Candidate modules clustered by type dependencies and shared tables, with shared tables and messaging seams |
| `map_schema` | Tables, keys and indexes from SQL files, what each stored procedure, view and trigger reads and writes (Oracle, DB2, PostgreSQL, MySQL), who calls them, and foreign keys that cross modules |
| `generate_architecture` | Mermaid diagrams of the current structure and a suggested target architecture, with data ownership, communication and migration order suggestions |
| `export_modernization_pack` | Write the architecture, requirements, stories and a Jira CSV into the codebase under `docs/modernization`, optionally on a local branch ready for a pull request |
| `generate_requirements` | Draft requirements with citations |
| `generate_stories` | Draft stories with acceptance criteria skeletons |

## Example: a legacy monolith and the suggested target

`test/fixtures/legacy-shop` is a small retail monolith with the usual legacy problems: one shared database, billing writing to the customers table, stored procedures, JMS between areas, services calling each other directly, and a nightly report that reads every table. These diagrams are the real output of `generate_architecture` on it. Regenerate them with `npm run example`.

<!-- architecture-example:start -->
### Legacy structure

What the code does today, grouped by proposed module. Solid arrows are references inside a module. Dashed arrows cross module lines and are the coupling to break. Cylinders are tables and procedures, hexagons are messaging destinations.

```mermaid
flowchart LR
  subgraph sg_order["order"]
    n_order_ctrl["Controllers (1)<br/>OrderController"]
    n_order_svc["Services (1)<br/>OrderService"]
    n_order_ent["Entities (2)<br/>Order, OrderLine"]
    n_order_other["Other classes (1)<br/>OrderDao"]
  end
  subgraph sg_billing["billing"]
    n_billing_ctrl["Controllers (1)<br/>InvoiceController"]
    n_billing_svc["Services (1)<br/>BillingService"]
    n_billing_ent["Entities (1)<br/>Invoice"]
    n_billing_other["Other classes (1)<br/>InvoiceDao"]
  end
  subgraph sg_customer["customer"]
    n_customer_ctrl["Controllers (1)<br/>CustomerController"]
    n_customer_svc["Services (1)<br/>CustomerService"]
    n_customer_ent["Entities (1)<br/>Customer"]
    n_customer_other["Other classes (1)<br/>CustomerDao"]
  end
  subgraph sg_inventory["inventory"]
    n_inventory_ctrl["Controllers (1)<br/>InventoryController"]
    n_inventory_svc["Services (1)<br/>InventoryService"]
    n_inventory_ent["Entities (1)<br/>StockItem"]
    n_inventory_other["Other classes (1)<br/>InventoryDao"]
  end
  subgraph sg_shipping["shipping"]
    n_shipping_ctrl["Controllers (1)<br/>ShipmentController"]
    n_shipping_svc["Services (1)<br/>ShippingService"]
    n_shipping_ent["Entities (1)<br/>Shipment"]
    n_shipping_other["Other classes (1)<br/>ShipmentDao"]
  end
  subgraph sg_report["report"]
    n_report_other["Other classes (2)<br/>NightlyReport, ReportDao"]
  end
  n_billing_svc --> n_billing_other
  n_billing_ctrl --> n_billing_svc
  n_customer_ctrl --> n_customer_svc
  n_customer_svc --> n_customer_other
  n_inventory_ctrl --> n_inventory_svc
  n_inventory_svc --> n_inventory_other
  n_order_ctrl --> n_order_svc
  n_order_svc --> n_order_other
  n_order_svc -.->|"uses"| n_customer_svc
  n_order_svc -.->|"uses"| n_inventory_svc
  n_order_svc --> n_order_ent
  n_shipping_ctrl --> n_shipping_svc
  n_shipping_svc --> n_shipping_other
  t_customers[("customers")]
  t_orders[("orders")]
  t_invoices[("invoices")]
  t_order_lines[("order_lines")]
  t_shipments[("shipments")]
  t_stock_items[("stock_items")]
  t_p_sp_credit_check[("proc sp_credit_check")]
  t_p_sp_reserve_stock[("proc sp_reserve_stock")]
  n_billing_ent -->|"mapping"| t_invoices
  n_billing_other -->|"read"| t_invoices
  n_billing_other -->|"read"| t_orders
  n_billing_other -->|"write"| t_invoices
  n_billing_other -->|"write"| t_customers
  n_customer_ent -->|"mapping"| t_customers
  n_customer_other -->|"read"| t_customers
  n_customer_other -->|"write"| t_customers
  n_customer_other -->|"call"| t_p_sp_credit_check
  n_inventory_other -->|"read"| t_stock_items
  n_inventory_other -->|"call"| t_p_sp_reserve_stock
  n_inventory_other -->|"write"| t_stock_items
  n_inventory_other -->|"read"| t_order_lines
  n_inventory_ent -->|"mapping"| t_stock_items
  n_order_ent -->|"mapping"| t_orders
  n_order_other -->|"read"| t_orders
  n_order_other -->|"read"| t_customers
  n_order_other -->|"write"| t_orders
  n_order_other -->|"write"| t_order_lines
  n_order_ent -->|"mapping"| t_order_lines
  n_report_other -->|"read"| t_orders
  n_report_other -->|"read"| t_customers
  n_report_other -->|"read"| t_invoices
  n_report_other -->|"read"| t_shipments
  n_shipping_ent -->|"mapping"| t_shipments
  n_shipping_other -->|"read"| t_shipments
  n_shipping_other -->|"read"| t_orders
  n_shipping_other -->|"write"| t_shipments
  n_customer_other -->|"read (via sp_credit_check)"| t_customers
  n_customer_other -->|"read (via sp_credit_check)"| t_invoices
  n_customer_other -->|"write (via sp_credit_check)"| t_customers
  n_inventory_other -->|"read (via sp_reserve_stock)"| t_order_lines
  n_inventory_other -->|"write (via sp_reserve_stock)"| t_stock_items
  q_jms_order_placed{{"order.placed"}}
  q_jms_order_placed -->|"consumes"| n_billing_svc
  q_jms_invoice_created{{"invoice.created"}}
  n_billing_svc -->|"publishes"| q_jms_invoice_created
  q_jms_order_cancelled{{"order.cancelled"}}
  q_jms_order_cancelled -->|"consumes"| n_inventory_svc
  n_order_svc -->|"publishes"| q_jms_order_placed
  n_order_svc -->|"publishes"| q_jms_order_cancelled
  q_jms_invoice_created -->|"consumes"| n_shipping_svc
```

### Suggested target architecture

One box per proposed service with the tables it should own. Solid arrows are API calls found in the code. Dashed red arrows are direct database sharing that needs a decision. Hexagons are queues between services.

```mermaid
flowchart LR
  subgraph sv_order["order service"]
    api_order["API: 3 endpoints<br/>GET /api/orders/{id}, POST /api/orders, PUT /api/orders/{id}/cancel"]
    core_order["Logic: 5 types"]
    api_order --> core_order
    tb_order_lines[("order_lines")]
    core_order --> tb_order_lines
    tb_orders[("orders")]
    core_order --> tb_orders
  end
  subgraph sv_billing["billing service"]
    api_billing["API: 1 endpoint<br/>GET /api/invoices/{id}"]
    core_billing["Logic: 4 types"]
    api_billing --> core_billing
    tb_invoices[("invoices")]
    core_billing --> tb_invoices
  end
  subgraph sv_customer["customer service"]
    api_customer["API: 2 endpoints<br/>GET /api/customers/{id}, POST /api/customers"]
    core_customer["Logic: 4 types"]
    api_customer --> core_customer
    tb_customers[("customers")]
    core_customer --> tb_customers
    tb_p_sp_credit_check[("proc sp_credit_check")]
    core_customer --> tb_p_sp_credit_check
  end
  subgraph sv_inventory["inventory service"]
    api_inventory["API: 1 endpoint<br/>GET /api/stock/{sku}"]
    core_inventory["Logic: 4 types"]
    api_inventory --> core_inventory
    tb_p_sp_reserve_stock[("proc sp_reserve_stock")]
    core_inventory --> tb_p_sp_reserve_stock
    tb_stock_items[("stock_items")]
    core_inventory --> tb_stock_items
  end
  subgraph sv_shipping["shipping service"]
    api_shipping["API: 1 endpoint<br/>GET /api/shipments/{id}"]
    core_shipping["Logic: 4 types"]
    api_shipping --> core_shipping
    tb_shipments[("shipments")]
    core_shipping --> tb_shipments
  end
  subgraph sv_report["report service"]
    core_report["Logic: 2 types"]
  end
  core_order -->|"API call"| core_customer
  core_order -->|"API call"| core_inventory
  core_billing -.->|"writes (shared)"| tb_customers
  core_order -.->|"reads (shared)"| tb_customers
  core_report -.->|"reads (shared)"| tb_customers
  core_customer -.->|"reads (shared)"| tb_invoices
  core_report -.->|"reads (shared)"| tb_invoices
  core_inventory -.->|"reads (shared)"| tb_order_lines
  core_billing -.->|"reads (shared)"| tb_orders
  core_report -.->|"reads (shared)"| tb_orders
  core_shipping -.->|"reads (shared)"| tb_orders
  core_report -.->|"reads (shared)"| tb_shipments
  q_jms_invoice_created{{"invoice.created"}}
  core_billing -->|"publishes"| q_jms_invoice_created
  q_jms_invoice_created -->|"consumes"| core_shipping
  q_jms_order_placed{{"order.placed"}}
  core_order -->|"publishes"| q_jms_order_placed
  q_jms_order_placed -->|"consumes"| core_billing
  q_jms_order_cancelled{{"order.cancelled"}}
  core_order -->|"publishes"| q_jms_order_cancelled
  q_jms_order_cancelled -->|"consumes"| core_inventory
  classDef shared fill:#fdecea,stroke:#c0392b,stroke-width:2px
  class tb_customers,tb_invoices,tb_order_lines,tb_orders,tb_shipments shared
```

### Suggested migration order

Least entangled first, scored as two points per module it depends on plus one per module that depends on it. Dependencies include direct references and tables owned by another module.

| Order | Module | Depends on | Used by | Shared tables touched | Events | Note |
|---|---|---|---|---|---|---|
| 1 | inventory | order | order | `order_lines` | consumes order.cancelled | Circular with order. Break the cycle first, with an event or by moving the shared data to one side. |
| 2 | shipping | order | report | `orders` | consumes invoice.created | Depends on order and is used by report. Extract later. |
| 3 | customer | billing | billing, order, report | `invoices` | none | Circular with billing. Break the cycle first, with an event or by moving the shared data to one side. |
| 4 | billing | customer, order | customer, report | `customers`, `orders` | publishes invoice.created; consumes order.placed | Circular with customer. Break the cycle first, with an event or by moving the shared data to one side. |
| 5 | order | customer, inventory | billing, inventory, report, shipping | `customers` | publishes order.cancelled; publishes order.placed | Circular with inventory. Break the cycle first, with an event or by moving the shared data to one side. |
| 6 | report | billing, customer, order, shipping | none | `customers`, `invoices`, `orders`, `shipments` | none | Depends on billing, customer, order, shipping. Extract after those, or replace the dependencies with APIs first. |

The full report, with data ownership and communication suggestions, is in [`test/fixtures/legacy-shop/ARCHITECTURE.md`](test/fixtures/legacy-shop/ARCHITECTURE.md).
<!-- architecture-example:end -->

### See it on a real repository

The same example lives in its own repository, [raj-mad/legacy-shop](https://github.com/raj-mad/legacy-shop), as if a team had pointed the navigator at their legacy code. The tool's `export_modernization_pack` command wrote the output into that repository as [pull request #1](https://github.com/raj-mad/legacy-shop/pull/1), so the architecture, requirements and stories were reviewed next to the code:

- [`docs/modernization/ARCHITECTURE.md`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/ARCHITECTURE.md): the diagrams above, current and suggested target
- [`docs/modernization/REQUIREMENTS.md`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/REQUIREMENTS.md): draft requirements with `file:line` citations, one page per module under `requirements/` for Confluence or Word
- [`docs/modernization/STORIES.md`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/STORIES.md) and [`jira-stories.csv`](https://github.com/raj-mad/legacy-shop/blob/main/docs/modernization/jira-stories.csv): draft stories, and an epic-per-module CSV for Jira import

To do the same on your own code, run `export_modernization_pack` with a branch name. It commits the files locally and never pushes, so you decide when to publish and open the pull request.

## How it works

```
scan_codebase -> walk files -> analyzer per language -> CodebaseModel (.navigator/model.json)
                                                             |
         list_endpoints / map_data_access / map_messaging <--+--> propose_service_boundaries
                                                             |
              generate_architecture / generate_requirements / generate_stories
                                                             |
                                                  export_modernization_pack
```

A skill alone struggles on very large repos, and a server alone produces drafts without the reasoning around them. Together they cover both. See [docs/architecture.md](docs/architecture.md) for the model, the clustering rules and the roadmap, and [docs/validation.md](docs/validation.md) for results on real code, including what went wrong.

## Languages and limits

| Area | Status |
|---|---|
| Java: Spring MVC, JPA, JDBC, JMS, Kafka, RabbitMQ, SQS | Analyzed with a tree-sitter parser |
| Rust: actix-web, axum, rocket, sqlx, diesel, sea-orm, Kafka, RabbitMQ, NATS, SQS, Redis | Analyzed with a tree-sitter parser. See the Rust notes below |
| C#, TypeScript, JavaScript, Go, Python | Files are counted. Analyzers are planned |
| SQL files: Oracle, DB2, PostgreSQL, MySQL | Tables, keys, indexes, and what stored procedures, views and triggers read and write. SQL built at run time is flagged, not followed |
| XML wiring, MyBatis mappers | Not read |

Rust notes: a module is a folder, so `src/orders/` becomes `orders`. Free functions belong to their file, so a handler in `orders/handlers.rs` is grouped with the rest of `orders` even when `main.rs` registers it. Routes come from attributes (`#[get("/x")]`), `.route(...)`, `web::scope`, `web::resource`, `.nest`, and rocket `.mount`. SQL is found in strings and in `sqlx::query!` style macros, diesel tables from `schema::table`, and entities from `table_name` attributes. Diesel `table!` and `joinable!` blocks are read as a schema. Code under `#[cfg(test)]`, `#[test]`, `tests/` and `benches/` is skipped.

Dependencies between classes are matched by simple class name, and method-level calls are not recorded. Table ownership and target architecture are rule-based suggestions for a design discussion, not decisions. The [validation notes](docs/validation.md) list known misses.

## Develop

```bash
git clone https://github.com/raj-mad/legacy-migration-navigator.git
cd legacy-migration-navigator
npm install
npm run dev     # run the server from source over stdio
npm run build
npm test        # fixture-based tests
```

To run your local build in a client, point it at `node /absolute/path/to/legacy-migration-navigator/dist/index.js`. To try the server interactively, use the [MCP Inspector](https://github.com/modelcontextprotocol/inspector):

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

## Adding a language

1. Create `src/analyzers/<language>.ts` implementing `Analyzer` (see `src/analyzers/analyzer.ts`).
2. Register it in `src/analyzers/index.ts`.
3. Add a fixture under `test/fixtures/` and a test.

`analyze` may be async, so parser-backed analyzers can load a grammar on first use. Grammar files live in `grammars/` (see `grammars/README.md`).

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), which lists good first issues such as new language analyzers.

## License

[MIT](LICENSE)

## Related

[visualize-anything](https://github.com/raj-mad/visualize-anything): a Claude skill that turns any PDF, doc or codebase into an interactive, source-traced map at three zoom levels.
