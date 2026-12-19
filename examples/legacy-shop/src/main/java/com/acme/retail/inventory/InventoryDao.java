package com.acme.retail.inventory;

public class InventoryDao {
    public StockItem load(Long sku) {
        return jdbcTemplate.queryForObject("SELECT sku, on_hand FROM STOCK_ITEMS WHERE sku = ?", mapper, sku);
    }

    public void reserve(Object order) {
        jdbcTemplate.execute("{call sp_reserve_stock(?)}");
    }

    public void release(Long orderId) {
        jdbcTemplate.update("UPDATE STOCK_ITEMS SET on_hand = on_hand + 1 WHERE sku IN (SELECT sku FROM ORDER_LINES WHERE order_id = ?)");
    }
}
