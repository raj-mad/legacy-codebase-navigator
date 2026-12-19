use actix_web::{get, web, HttpResponse, Responder};

use super::invoicing::InvoiceService;

#[get("/invoices/{order_id}")]
pub async fn get_invoice(path: web::Path<i64>, svc: web::Data<InvoiceService>) -> impl Responder {
    HttpResponse::Ok().json(svc.bill(path.into_inner(), 0).await)
}
