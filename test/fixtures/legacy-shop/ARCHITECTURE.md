# Architecture report

Generated from static analysis: 6 modules, 8 endpoints, 8 tables and procedures, 6 messaging links. Proposed services, owners and patterns are suggestions to start a design discussion. Check them against the code and the business before committing.

## Current structure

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

## Proposed service map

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

## Suggested data ownership

The owner is the module that writes the table most. Every other module needs a way to get the data without touching the table.

| Table | Suggested owner | Other module | Access | Suggested pattern | Evidence |
|---|---|---|---|---|---|
| `customers` | customer | billing | write | Route writes through the owner's API, or move this logic into the owner | src/main/java/com/acme/retail/billing/InvoiceDao.java:12 |
| `customers` | customer | order | read | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/order/OrderDao.java:5 |
| `customers` | customer | report | read | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/report/ReportDao.java:5 |
| `invoices` | billing | customer | read (via sp_credit_check) | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/customer/CustomerDao.java:14 |
| `invoices` | billing | report | read | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/report/ReportDao.java:5 |
| `order_lines` | order | inventory | read, read (via sp_reserve_stock) | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/inventory/InventoryDao.java:13; src/main/java/com/acme/retail/inventory/InventoryDao.java:9 |
| `orders` | order | billing | read | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/billing/InvoiceDao.java:9 |
| `orders` | order | report | read | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/report/ReportDao.java:5 |
| `orders` | order | shipping | read | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/shipping/ShipmentDao.java:9 |
| `shipments` | shipping | report | read | The owner exposes a read API or a replicated read model fed by events | src/main/java/com/acme/retail/report/ReportDao.java:5 |

## Foreign keys across services

These keys point from a table in one proposed service to a table in another. They cannot stay as database constraints once the tables live in different databases. Keep the id as a plain column, check it through the owner's API or an event, and let the owner delete or archive in a way the others can follow.

| Table | Key | References | From | To | Defined in |
|---|---|---|---|---|---|
| `invoices` | customer_id | `customers` | billing | customer | src/main/resources/db/schema.sql:35 |
| `invoices` | order_id | `orders` | billing | order | src/main/resources/db/schema.sql:35 |
| `order_lines` | sku | `stock_items` | order | inventory | src/main/resources/db/schema.sql:25 |
| `orders` | customer_id | `customers` | order | customer | src/main/resources/db/schema.sql:17 |
| `shipments` | order_id | `orders` | shipping | order | src/main/resources/db/schema.sql:45 |

## Suggested communication

- **order calls customer** (coupling 4): OrderService -> CustomerService. Replace the direct reference with an API, or an event if the caller does not need an answer.
- **order calls inventory** (coupling 4): OrderService -> InventoryService. Replace the direct reference with an API, or an event if the caller does not need an answer.
- **billing publishes `invoice.created`, shipping consumes it** (jms). Already asynchronous, so this is the cleanest seam. Keep it and define the message schema.
- **order publishes `order.placed`, billing consumes it** (jms). Already asynchronous, so this is the cleanest seam. Keep it and define the message schema.
- **order publishes `order.cancelled`, inventory consumes it** (jms). Already asynchronous, so this is the cleanest seam. Keep it and define the message schema.

## Suggested migration order

Least entangled first, scored as two points per module it depends on plus one per module that depends on it. Dependencies include direct references and tables owned by another module.

| Order | Module | Depends on | Used by | Shared tables touched | Events | Note |
|---|---|---|---|---|---|---|
| 1 | inventory | order | order | `order_lines` | consumes order.cancelled | Circular with order. Break the cycle first, with an event or by moving the shared data to one side. |
| 2 | shipping | order | report | `orders` | consumes invoice.created | Depends on order and is used by report. Extract later. |
| 3 | customer | billing | billing, order, report | `invoices` | none | Circular with billing. Break the cycle first, with an event or by moving the shared data to one side. |
| 4 | billing | customer, order | customer, report | `customers`, `orders` | publishes invoice.created; consumes order.placed | Circular with customer. Break the cycle first, with an event or by moving the shared data to one side. |
| 5 | order | customer, inventory | billing, inventory, report, shipping | `customers` | publishes order.cancelled; publishes order.placed | Circular with inventory. Break the cycle first, with an event or by moving the shared data to one side. |
| 6 | report | billing, customer, order, shipping | none | `customers`, `invoices`, `orders`, `shipments` | none | Depends on billing, customer, order, shipping. Extract after those, or replace the dependencies with APIs first. |

