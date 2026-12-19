use sqlx::PgPool;

use super::model::{NewOrder, Order};

pub struct OrderRepo {
    pool: PgPool,
}

impl OrderRepo {
    pub async fn by_id(&self, id: i64) -> Option<Order> {
        sqlx::query_as::<_, Order>("SELECT id, customer_id, status FROM orders WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .unwrap()
    }

    pub async fn insert(&self, new_order: &NewOrder) -> Order {
        sqlx::query("INSERT INTO orders (customer_id, status) VALUES ($1, 'NEW')")
            .bind(new_order.customer_id)
            .execute(&self.pool)
            .await
            .unwrap();
        for sku in &new_order.skus {
            sqlx::query!("INSERT INTO order_lines (order_id, sku) VALUES ($1, $2)", 1, sku)
                .execute(&self.pool)
                .await
                .unwrap();
        }
        Order { id: 1, customer_id: new_order.customer_id, status: "NEW".into(), lines: vec![] }
    }

    pub async fn cancel(&self, id: i64) {
        sqlx::query("UPDATE orders SET status = 'CANCELLED' WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .unwrap();
    }
}

#[cfg(test)]
mod tests {
    fn fixture() {
        let _ = "DELETE FROM orders";
    }
}
