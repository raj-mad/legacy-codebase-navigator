CREATE OR REPLACE PROCEDURE sp_credit_check (p_customer IN NUMBER, p_ok OUT NUMBER) IS
  v_balance NUMBER;
BEGIN
  SELECT balance INTO v_balance FROM customers WHERE id = p_customer;
  IF v_balance < 0 THEN
    p_ok := 0;
    UPDATE customers SET balance = 0 WHERE id = p_customer;
  ELSE
    p_ok := 1;
  END IF;
  INSERT INTO audit_log (id, note) VALUES (1, 'checked');
END sp_credit_check;
/

CREATE OR REPLACE PROCEDURE sp_close_orders AS
BEGIN
  FOR r IN (SELECT id FROM orders WHERE total = 0) LOOP
    DELETE FROM order_lines WHERE order_id = r.id;
  END LOOP;
  sp_credit_check(1, NULL);
  EXECUTE IMMEDIATE 'TRUNCATE TABLE tmp_work';
END;
/

CREATE OR REPLACE FUNCTION fn_total (p_order NUMBER) RETURN NUMBER IS
  v NUMBER;
BEGIN
  SELECT SUM(CASE WHEN sku IS NULL THEN 0 ELSE 1 END) INTO v FROM order_lines WHERE order_id = p_order;
  RETURN v;
END;
/

CREATE OR REPLACE TRIGGER trg_orders_audit
AFTER UPDATE ON orders
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (id, note) VALUES (2, 'order changed');
END;
/

CREATE OR REPLACE PACKAGE pkg_billing AS
  PROCEDURE bill (p_order NUMBER);
END pkg_billing;
/

CREATE OR REPLACE PACKAGE BODY pkg_billing AS
  PROCEDURE bill (p_order NUMBER) IS
  BEGIN
    UPDATE orders SET total = total + 1 WHERE id = p_order;
    INSERT INTO invoices (id, order_id) VALUES (1, p_order);
  END bill;
END pkg_billing;
/
