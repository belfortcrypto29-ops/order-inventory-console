CREATE TABLE IF NOT EXISTS inventory (
  sku text PRIMARY KEY,
  label text NOT NULL,
  on_hand integer NOT NULL CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= on_hand)
);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  customer text NOT NULL,
  sku text NOT NULL REFERENCES inventory,
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','reserved','cancelled'))
);
CREATE TABLE IF NOT EXISTS audit (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders,
  result text NOT NULL CHECK (result IN ('reserved','cancelled','rejected')),
  detail text NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
