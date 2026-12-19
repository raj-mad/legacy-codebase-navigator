pub async fn nats(client: async_nats::Client) {
    let mut sub = client.subscribe("inventory.updated").await.unwrap();
    client.publish("inventory.requested", "x".into()).await.unwrap();
    let _ = &mut sub;
}
