package com.acme.retail.shipping;

import com.acme.retail.common.BaseEntity;

@Entity
@Table(name = "SHIPMENTS")
public class Shipment extends BaseEntity {
    private Long orderId;
    private String carrier;
}
