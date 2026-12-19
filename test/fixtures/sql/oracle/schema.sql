-- Oracle schema
CREATE TABLE customers (
  id            NUMBER(10)     NOT NULL,
  name          VARCHAR2(100)  NOT NULL,
  balance       NUMBER(12,2)   DEFAULT 0,
  created_at    TIMESTAMP WITH TIME ZONE,
  CONSTRAINT pk_customers PRIMARY KEY (id)
);

CREATE TABLE orders (
  id          NUMBER(10) PRIMARY KEY,
  customer_id NUMBER(10) NOT NULL,
  total       NUMBER(12,2),
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);

CREATE TABLE order_lines (
  id       NUMBER(10) NOT NULL,
  order_id NUMBER(10) NOT NULL,
  sku      VARCHAR2(30)
);

ALTER TABLE order_lines ADD CONSTRAINT pk_order_lines PRIMARY KEY (id);
ALTER TABLE order_lines ADD CONSTRAINT fk_lines_order FOREIGN KEY (order_id) REFERENCES orders (id);

CREATE UNIQUE INDEX ux_customers_name ON customers (name);

CREATE OR REPLACE VIEW v_open_orders AS
  SELECT o.id, c.name FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.total > 0;
