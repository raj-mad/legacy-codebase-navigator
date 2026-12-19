-- Oracle schema for the legacy shop. One shared database for every area.

CREATE TABLE customers (
  id            NUMBER(10)    NOT NULL,
  name          VARCHAR2(100) NOT NULL,
  credit_limit  NUMBER(12,2)  DEFAULT 0,
  balance       NUMBER(12,2)  DEFAULT 0,
  CONSTRAINT pk_customers PRIMARY KEY (id)
);

CREATE TABLE stock_items (
  sku      VARCHAR2(30) NOT NULL,
  on_hand  NUMBER(10)   DEFAULT 0,
  CONSTRAINT pk_stock_items PRIMARY KEY (sku)
);

CREATE TABLE orders (
  id           NUMBER(10)   NOT NULL,
  customer_id  NUMBER(10)   NOT NULL,
  status       VARCHAR2(20) NOT NULL,
  CONSTRAINT pk_orders PRIMARY KEY (id),
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);

CREATE TABLE order_lines (
  id        NUMBER(10)   NOT NULL,
  order_id  NUMBER(10)   NOT NULL,
  sku       VARCHAR2(30) NOT NULL,
  quantity  NUMBER(10)   NOT NULL,
  CONSTRAINT pk_order_lines PRIMARY KEY (id),
  CONSTRAINT fk_lines_order FOREIGN KEY (order_id) REFERENCES orders (id),
  CONSTRAINT fk_lines_stock FOREIGN KEY (sku) REFERENCES stock_items (sku)
);

CREATE TABLE invoices (
  id           NUMBER(10)   NOT NULL,
  order_id     NUMBER(10)   NOT NULL,
  customer_id  NUMBER(10)   NOT NULL,
  amount       NUMBER(12,2) NOT NULL,
  CONSTRAINT pk_invoices PRIMARY KEY (id),
  CONSTRAINT fk_invoices_order FOREIGN KEY (order_id) REFERENCES orders (id),
  CONSTRAINT fk_invoices_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);

CREATE TABLE shipments (
  id        NUMBER(10)   NOT NULL,
  order_id  NUMBER(10)   NOT NULL,
  carrier   VARCHAR2(40),
  CONSTRAINT pk_shipments PRIMARY KEY (id),
  CONSTRAINT fk_shipments_order FOREIGN KEY (order_id) REFERENCES orders (id)
);

CREATE INDEX ix_orders_customer ON orders (customer_id);
