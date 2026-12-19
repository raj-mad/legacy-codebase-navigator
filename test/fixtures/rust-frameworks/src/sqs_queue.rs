pub async fn sqs(client: &aws_sdk_sqs::Client) {
    client.receive_message().queue_url("https://sqs.example/jobs-in").send().await.unwrap();
    client.send_message().queue_url("https://sqs.example/jobs-out").message_body("x").send().await.unwrap();
}
