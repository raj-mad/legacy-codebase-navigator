use lapin::{options::*, Channel};

const QUEUE: &str = "payments.settled";

pub async fn rabbit(channel: &Channel) {
    channel.basic_consume(QUEUE, "tag", BasicConsumeOptions::default(), Default::default()).await.unwrap();
    channel.basic_publish("", "payments.requested", BasicPublishOptions::default(), b"x", Default::default()).await.unwrap();
}
