use actix_web::{route, web};

#[route("/legacy", method = "GET", method = "HEAD")]
async fn legacy() -> &'static str { "ok" }

pub fn config(cfg: &mut web::ServiceConfig) {
    cfg.service(web::scope("/v2").service(legacy))
        .service(web::resource("/ping").to(ping));
}

async fn ping() -> &'static str { "pong" }
