-- Stored procedures called from Java. The business rules live here.

CREATE OR REPLACE PROCEDURE sp_credit_check (p_customer IN NUMBER, p_ok OUT NUMBER) IS
  v_open NUMBER;
  v_limit NUMBER;
BEGIN
  SELECT credit_limit INTO v_limit FROM customers WHERE id = p_customer;
  SELECT NVL(SUM(amount), 0) INTO v_open FROM invoices WHERE customer_id = p_customer;
  IF v_open > v_limit THEN
    p_ok := 0;
    UPDATE customers SET balance = v_open WHERE id = p_customer;
  ELSE
    p_ok := 1;
  END IF;
END sp_credit_check;
/

CREATE OR REPLACE PROCEDURE sp_reserve_stock (p_order IN NUMBER) IS
BEGIN
  FOR line IN (SELECT sku, quantity FROM order_lines WHERE order_id = p_order) LOOP
    UPDATE stock_items SET on_hand = on_hand - line.quantity WHERE sku = line.sku;
  END LOOP;
END sp_reserve_stock;
/
