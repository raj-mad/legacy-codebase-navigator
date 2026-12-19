use axum::extract::Path;

pub async fn list_items() -> &'static str { "[]" }
pub async fn create_item() -> &'static str { "created" }
pub async fn get_item(Path(id): Path<u32>) -> String { id.to_string() }
pub async fn stats() -> &'static str { "stats" }
