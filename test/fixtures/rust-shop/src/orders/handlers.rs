use actix_web::{get, post, web, HttpResponse, Responder};

use super::model::NewOrder;
use super::service::OrderService;

#[get("/{id}")]
pub async fn get_order(path: web::Path<i64>, svc: web::Data<OrderService>) -> impl Responder {
    match svc.find(path.into_inner()).await {
        Some(order) => HttpResponse::Ok().json(order),
        None => HttpResponse::NotFound().finish(),
    }
}

#[post("")]
pub async fn create_order(body: web::Json<NewOrder>, svc: web::Data<OrderService>) -> impl Responder {
    let order = svc.place(body.into_inner()).await;
    HttpResponse::Created().json(order)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[get("/never-an-endpoint")]
    async fn in_tests() {}
}
