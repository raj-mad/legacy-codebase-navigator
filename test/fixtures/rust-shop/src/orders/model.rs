use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Order {
    pub id: i64,
    pub customer_id: i64,
    pub status: String,
    pub lines: Vec<OrderLine>,
}

#[derive(Debug, Deserialize)]
pub struct NewOrder {
    pub customer_id: i64,
    pub skus: Vec<String>,
}

#[derive(Debug, diesel::Insertable)]
#[diesel(table_name = order_lines)]
pub struct OrderLine {
    pub order_id: i64,
    pub sku: String,
}
