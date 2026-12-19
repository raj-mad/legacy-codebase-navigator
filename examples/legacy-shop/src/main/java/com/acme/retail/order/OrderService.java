package com.acme.retail.order;

import com.acme.retail.customer.CustomerService;
import com.acme.retail.inventory.InventoryService;
import org.springframework.stereotype.Service;

@Service
public class OrderService {
    private final OrderDao dao;
    private final CustomerService customers;
    private final InventoryService inventory;

    public OrderService(OrderDao dao, CustomerService customers, InventoryService inventory) {
        this.dao = dao;
        this.customers = customers;
        this.inventory = inventory;
    }

    public Order find(Long id) { return dao.load(id); }

    public Order place(Order request) {
        Order order = new Order();
        order.setCustomerId(request.getCustomerId());
        for (Object item : request.items()) {
            OrderLine line = new OrderLine();
            line.setQuantity(1);
            order.addLine(line);
        }
        if (!customers.creditOk(order.getCustomerId(), order.getTotal())) {
            throw new IllegalStateException("credit");
        }
        inventory.reserve(order);
        dao.insert(order);
        jmsTemplate.convertAndSend("order.placed", order);
        return order;
    }

    public void cancel(Long id) {
        dao.updateStatus(id, "CANCELLED");
        jmsTemplate.convertAndSend("order.cancelled", id);
    }
}
