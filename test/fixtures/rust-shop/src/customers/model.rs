use diesel::prelude::*;

#[derive(Debug, Queryable, Identifiable)]
#[diesel(table_name = customers)]
pub struct Customer {
    pub id: i64,
    pub name: String,
    pub balance: f64,
}
