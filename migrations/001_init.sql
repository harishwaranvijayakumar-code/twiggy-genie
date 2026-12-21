CREATE TABLE IF NOT EXISTS restaurants (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  city         TEXT NOT NULL,
  cuisine      TEXT NOT NULL,
  description  TEXT NOT NULL,
  lat          DOUBLE PRECISION NOT NULL,
  lng          DOUBLE PRECISION NOT NULL,
  rating       REAL NOT NULL,
  open_hours   TEXT NOT NULL,
  is_open      BOOLEAN NOT NULL,
  price_band   SMALLINT NOT NULL CHECK (price_band BETWEEN 1 AND 4)
);

CREATE TABLE IF NOT EXISTS dishes (
  id             TEXT PRIMARY KEY,
  restaurant_id  TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  veg_type       TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly  BOOLEAN NOT NULL,
  spice_level    SMALLINT NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens      TEXT[] NOT NULL DEFAULT '{}',
  price          INTEGER NOT NULL CHECK (price > 0),
  prep_minutes   SMALLINT NOT NULL CHECK (prep_minutes > 0),
  rating         REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_restaurants_city_open ON restaurants(city, is_open);
CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants(cuisine);
CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_diet ON dishes(veg_type, jain_friendly);
CREATE INDEX IF NOT EXISTS idx_dishes_allergens ON dishes USING GIN (allergens);

CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY,
  email           TEXT UNIQUE NOT NULL,
  password_hash   TEXT NOT NULL,
  name            TEXT NOT NULL,
  address         TEXT NOT NULL,
  city            TEXT NOT NULL,
  lat             DOUBLE PRECISION NOT NULL,
  lng             DOUBLE PRECISION NOT NULL,
  diet            TEXT NOT NULL CHECK (diet IN ('jain', 'veg', 'eggetarian', 'nonveg')),
  allergens       TEXT[] NOT NULL DEFAULT '{}',
  default_budget  INTEGER CHECK (default_budget IS NULL OR default_budget > 0),
  is_eval         BOOLEAN NOT NULL DEFAULT FALSE,
  is_guest        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);

CREATE TABLE IF NOT EXISTS carts (
  user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id  TEXT REFERENCES restaurants(id),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cart_items (
  cart_user_id  UUID NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id       TEXT NOT NULL REFERENCES dishes(id),
  quantity      INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 25),
  PRIMARY KEY (cart_user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_confirmations (
  confirmation_id         TEXT PRIMARY KEY,
  user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash               TEXT NOT NULL,
  address_hash            TEXT NOT NULL,
  stage                   SMALLINT NOT NULL CHECK (stage IN (1, 2)),
  requires_reconfirmation BOOLEAN NOT NULL,
  computed_total          INTEGER NOT NULL,
  parent_confirmation_id  TEXT REFERENCES order_confirmations(confirmation_id),
  expires_at              TIMESTAMPTZ NOT NULL,
  used_at                 TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_confirmations_user ON order_confirmations(user_id);

CREATE TABLE IF NOT EXISTS orders (
  id                TEXT PRIMARY KEY,
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id     TEXT NOT NULL REFERENCES restaurants(id),
  confirmation_id   TEXT UNIQUE,
  idempotency_key   TEXT,
  items_json        JSONB NOT NULL,
  subtotal          INTEGER NOT NULL,
  gst               INTEGER NOT NULL,
  delivery_fee      INTEGER NOT NULL,
  total             INTEGER NOT NULL,
  delivery_address  TEXT NOT NULL,
  eta_minutes       INTEGER NOT NULL,
  status            TEXT NOT NULL CHECK (
    status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')
  ),
  placed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cancelled_at      TIMESTAMPTZ,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_orders_user_placed ON orders(user_id, placed_at DESC);