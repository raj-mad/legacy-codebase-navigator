use diesel::prelude::*;

use super::model::Customer;
use crate::schema::customers;

pub struct CustomerRepo;

impl CustomerRepo {
    pub fn by_id(&self, conn: &mut PgConnection, id: i64) -> Customer {
        customers::table.find(id).first::<Customer>(conn).unwrap()
    }

    pub fn credit_ok(&self, conn: &mut PgConnection, id: i64) -> bool {
        diesel::update(customers::table.find(id))
            .set(customers::balance.eq(0.0))
            .execute(conn)
            .is_ok()
    }
}
