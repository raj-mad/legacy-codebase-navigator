use rdkafka::consumer::{Consumer, StreamConsumer};
use rdkafka::producer::{FutureProducer, FutureRecord};
use sqlx::PgPool;

use super::model::Invoice;
use super::repo::InvoiceRepo;

pub struct InvoiceService {
    pool: PgPool,
    invoices: InvoiceRepo,
    producer: FutureProducer,
}

impl InvoiceService {
    pub fn new(pool: PgPool, invoices: InvoiceRepo, producer: FutureProducer) -> Self {
        InvoiceService { pool, invoices, producer }
    }

    pub fn blank(&self, order_id: i64) -> Invoice {
        Invoice { id: 0, order_id, amount: 0.0 }
    }

    pub async fn run(&self, consumer: &StreamConsumer) {
        consumer.subscribe(&["order.placed"]).unwrap();
    }

    pub async fn bill(&self, order_id: i64, customer_id: i64) -> Option<Invoice> {
        sqlx::query("SELECT total FROM orders WHERE id = $1").bind(order_id).fetch_one(&self.pool).await.unwrap();
        self.invoices.insert(order_id, 10.0).await;
        sqlx::query("UPDATE customers SET balance = balance + $1 WHERE id = $2").execute(&self.pool).await.unwrap();
        let record = FutureRecord::to("invoice.created").key("k").payload("{}");
        let _ = self.producer.send(record, std::time::Duration::from_secs(1)).await;
        self.invoices.by_order(order_id).await
    }
}
