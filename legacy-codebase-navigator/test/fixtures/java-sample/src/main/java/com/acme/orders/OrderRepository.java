package com.acme.orders;

@Repository
public class OrderRepository {
    public void archive(long id) {
        jdbcTemplate.update("UPDATE orders SET status = 'ARCHIVED' WHERE id = ?", id);
        jdbcTemplate.execute("{call recalc_order_totals(?)}");
    }

    @KafkaListener(topics = "payments.settled")
    public void onPayment(String msg) {}
}
