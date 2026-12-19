use actix_web::{web, HttpResponse, Responder};

use super::repo::CustomerRepo;

pub async fn get_customer(path: web::Path<i64>, repo: web::Data<CustomerRepo>) -> impl Responder {
    HttpResponse::Ok().json(repo.by_id(path.into_inner()))
}
