diesel::table! {
    customers (id) {
        id -> Int8,
        name -> Text,
        balance -> Numeric,
        nickname -> Nullable<Text>,
    }
}

diesel::table! {
    order_lines (id) {
        id -> Int8,
        order_id -> Int8,
        sku -> Text,
    }
}

diesel::joinable!(order_lines -> customers (id));
