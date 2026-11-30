CREATE TABLE users (
 id UUID PRIMARY KEY, full_name VARCHAR(120) NOT NULL, email VARCHAR(254) NOT NULL UNIQUE,
 password_hash VARCHAR(255) NOT NULL, role VARCHAR(16) NOT NULL CHECK (role IN ('USER','ORGANIZER')),
 phone VARCHAR(30), avatar_url TEXT, is_active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK (email = lower(btrim(email)))
);
CREATE TABLE refresh_tokens (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id), token_hash VARCHAR(64) NOT NULL UNIQUE,
 family_id UUID NOT NULL, expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ,
 replaced_by_token_id UUID REFERENCES refresh_tokens(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens(user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens(family_id);
CREATE INDEX refresh_tokens_expiry_idx ON refresh_tokens(expires_at);
CREATE TABLE password_reset_tokens (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id), token_hash VARCHAR(64) NOT NULL UNIQUE,
 expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX reset_tokens_user_idx ON password_reset_tokens(user_id);
CREATE INDEX reset_tokens_expiry_idx ON password_reset_tokens(expires_at);
CREATE TABLE categories (
 id UUID PRIMARY KEY, name VARCHAR(80) NOT NULL UNIQUE, slug VARCHAR(80) NOT NULL UNIQUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE events (
 id UUID PRIMARY KEY, organizer_id UUID NOT NULL REFERENCES users(id), category_id UUID NOT NULL REFERENCES categories(id),
 title VARCHAR(200) NOT NULL, description TEXT NOT NULL, venue_name VARCHAR(200) NOT NULL, address VARCHAR(500) NOT NULL,
 city VARCHAR(100) NOT NULL, image_url TEXT, starts_at TIMESTAMPTZ NOT NULL, ends_at TIMESTAMPTZ NOT NULL,
 timezone VARCHAR(80) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','CANCELLED')),
 currency VARCHAR(3) NOT NULL DEFAULT 'PKR' CHECK (currency ~ '^[A-Z]{3}$'), published_at TIMESTAMPTZ, cancelled_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), CHECK (ends_at > starts_at),
 CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL), CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);
CREATE INDEX events_organizer_idx ON events(organizer_id, created_at DESC);
CREATE INDEX events_discovery_idx ON events(status, starts_at, id);
CREATE INDEX events_category_idx ON events(category_id, status, starts_at);
CREATE INDEX events_city_idx ON events(lower(city), status, starts_at);
CREATE TABLE ticket_types (
 id UUID PRIMARY KEY, event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 name VARCHAR(16) NOT NULL CHECK (name IN ('General','VIP')), price NUMERIC(14,2) NOT NULL CHECK (price >= 0),
 capacity INTEGER NOT NULL CHECK (capacity >= 0), sold_quantity INTEGER NOT NULL DEFAULT 0,
 is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(event_id,name), CHECK (sold_quantity >= 0 AND sold_quantity <= capacity)
);
CREATE TABLE bookings (
 id UUID PRIMARY KEY, booking_reference VARCHAR(40) NOT NULL UNIQUE, user_id UUID NOT NULL REFERENCES users(id),
 event_id UUID NOT NULL REFERENCES events(id), status VARCHAR(16) NOT NULL CHECK (status IN ('CONFIRMED','CANCELLED')),
 currency VARCHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'), subtotal NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0),
 total_amount NUMERIC(14,2) NOT NULL CHECK (total_amount = subtotal), payment_status VARCHAR(16) NOT NULL DEFAULT 'UNPAID' CHECK (payment_status = 'UNPAID'),
 idempotency_key VARCHAR(128) NOT NULL, request_hash VARCHAR(64) NOT NULL, confirmed_at TIMESTAMPTZ NOT NULL, cancelled_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(user_id,idempotency_key),
 CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);
CREATE INDEX bookings_user_idx ON bookings(user_id,created_at DESC);
CREATE INDEX bookings_event_idx ON bookings(event_id,status);
CREATE TABLE booking_items (
 id UUID PRIMARY KEY, booking_id UUID NOT NULL REFERENCES bookings(id), ticket_type_id UUID NOT NULL REFERENCES ticket_types(id),
 ticket_type_name VARCHAR(16) NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 20),
 unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0), line_total NUMERIC(14,2) NOT NULL CHECK (line_total = quantity * unit_price),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(booking_id,ticket_type_id)
);
CREATE INDEX booking_items_type_idx ON booking_items(ticket_type_id);
CREATE TABLE tickets (
 id UUID PRIMARY KEY, booking_item_id UUID NOT NULL REFERENCES booking_items(id), ticket_code VARCHAR(64) NOT NULL UNIQUE,
 status VARCHAR(16) NOT NULL CHECK (status IN ('VALID','CANCELLED')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tickets_item_idx ON tickets(booking_item_id);
CREATE TABLE notifications (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id), type VARCHAR(50) NOT NULL, title VARCHAR(200) NOT NULL,
 message TEXT NOT NULL, data JSONB NOT NULL DEFAULT '{}', read_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id,created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;
