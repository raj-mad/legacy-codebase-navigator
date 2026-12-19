use crate::customers::repo::CustomerRepo;

use super::events::EventPublisher;
use super::model::{NewOrder, Order};
use super::repo::OrderRepo;

pub struct OrderService {
    repo: OrderRepo,
    customers: CustomerRepo,
    events: EventPublisher,
}

impl OrderService {
    pub async fn find(&self, id: i64) -> Option<Order> {
        self.repo.by_id(id).await
    }

    pub async fn place(&self, new_order: NewOrder) -> Order {
        let customer = self.customers.credit_ok(new_order.customer_id).await;
        let order = self.repo.insert(&new_order).await;
        self.events.order_placed(order.id).await;
        order
    }
}
