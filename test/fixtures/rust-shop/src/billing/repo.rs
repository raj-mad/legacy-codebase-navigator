use sqlx::PgPool;

use super::model::Invoice;

pub struct InvoiceRepo {
    pool: PgPool,
}

impl InvoiceRepo {
    pub async fn by_order(&self, order_id: i64) -> Option<Invoice> {
        sqlx::query_as::<_, Invoice>("SELECT id, order_id, amount FROM invoices WHERE order_id = $1")
            .bind(order_id)
            .fetch_optional(&self.pool)
            .await
            .unwrap()
    }

    pub async fn insert(&self, order_id: i64, amount: f64) {
        sqlx::query("INSERT INTO invoices (order_id, amount) VALUES ($1, $2)")
            .bind(order_id)
            .bind(amount)
            .execute(&self.pool)
            .await
            .unwrap();
    }
}
