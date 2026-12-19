package com.acme.retail.order;

import com.acme.retail.common.BaseEntity;

@Entity
@Table(name = "ORDER_LINES")
public class OrderLine extends BaseEntity {
    private Long orderId;
    private Long sku;
    private int quantity;
}
