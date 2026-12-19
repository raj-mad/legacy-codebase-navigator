use actix_web::{web, App, HttpServer};

mod billing;
mod customers;
mod orders;
mod schema;

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    HttpServer::new(|| {
        App::new()
            .service(
                web::scope("/api/orders")
                    .service(orders::handlers::get_order)
                    .service(orders::handlers::create_order),
            )
            .service(
                web::scope("/api")
                    .route("/customers/{id}", web::get().to(customers::handlers::get_customer)),
            )
            .service(billing::handlers::get_invoice)
            .service(web::resource("/health").route(web::get().to(health)))
    })
    .bind(("0.0.0.0", 8080))?
    .run()
    .await
}

async fn health() -> &'static str {
    "ok"
}
