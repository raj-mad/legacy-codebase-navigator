use diesel::prelude::*;

#[derive(Debug, Queryable, Insertable)]
#[diesel(table_name = invoices)]
pub struct Invoice {
    pub id: i64,
    pub order_id: i64,
    pub amount: f64,
}
