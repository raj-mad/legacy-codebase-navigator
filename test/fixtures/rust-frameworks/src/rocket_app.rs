use rocket::{get, post, routes};

#[get("/pets/<id>")]
fn get_pet(id: u32) -> String { id.to_string() }

#[post("/pets", data = "<pet>")]
fn add_pet(pet: String) -> String { pet }

pub fn rocket() -> rocket::Rocket<rocket::Build> {
    rocket::build().mount("/api", routes![get_pet, add_pet])
}
