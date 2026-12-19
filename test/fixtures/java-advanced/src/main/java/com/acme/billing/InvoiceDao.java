package com.acme.billing;

public class InvoiceDao {

    private static final String LIST_SQL = """
        SELECT i.id, c.name
          FROM invoices i
          JOIN customers c ON c.id = i.customer_id
         WHERE i.status = ?
        """;

    public void run() {
        jdbcTemplate.query(LIST_SQL, mapper);
        jdbcTemplate.update("""
            INSERT INTO invoice_audit (invoice_id, action)
            VALUES (?, ?)
            """);
        jdbcTemplate.update("DELETE FROM " + "invoice_lines WHERE invoice_id = ?");
        jdbcTemplate.execute("{call close_invoice_period(?)}");
        String note = "Please update the record and call back";
    }
}
