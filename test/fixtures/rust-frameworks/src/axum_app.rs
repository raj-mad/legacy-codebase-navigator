use axum::{routing::get, Router};

use crate::items::{create_item, get_item, list_items, stats};

pub fn app() -> Router {
    Router::new()
        .route("/items", get(list_items).post(create_item))
        .route("/items/:id", get(get_item))
        .nest("/admin", Router::new().route("/stats", get(stats)))
}
