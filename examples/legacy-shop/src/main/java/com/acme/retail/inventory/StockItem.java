package com.acme.retail.inventory;

import com.acme.retail.common.BaseEntity;

@Entity
@Table(name = "STOCK_ITEMS")
public class StockItem extends BaseEntity {
    private Long sku;
    private int onHand;
}
