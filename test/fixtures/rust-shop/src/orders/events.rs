use rdkafka::producer::{FutureProducer, FutureRecord};

const ORDER_PLACED: &str = "order.placed";

pub struct EventPublisher {
    producer: FutureProducer,
}

impl EventPublisher {
    pub async fn order_placed(&self, id: i64) {
        let key = id.to_string();
        let record = FutureRecord::to(ORDER_PLACED).key(&key).payload("{}");
        let _ = self.producer.send(record, std::time::Duration::from_secs(1)).await;
    }
}
