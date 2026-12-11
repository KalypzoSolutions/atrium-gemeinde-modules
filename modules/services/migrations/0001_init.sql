-- Dienstplan: Dienste (Küster, Lektor …), wer welchen Dienst übernehmen kann, Termine mit Wiederholung und Eintragungen
CREATE TABLE IF NOT EXISTS duties (
	id text PRIMARY KEY,
	name text NOT NULL,
	color text,
	position integer NOT NULL DEFAULT 0,
	CONSTRAINT duties_name_check CHECK (length(name) BETWEEN 1 AND 60),
	CONSTRAINT duties_color_check CHECK (color IS NULL OR color ~ '^#[0-9a-f]{6}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS duties_name_idx ON duties (lower(name));
INSERT INTO duties (id, name, color, position) VALUES
	(gen_random_uuid()::text, 'Küster', '#b45309', 0),
	(gen_random_uuid()::text, 'Lektor', '#2563eb', 1)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS helpers (
	user_id text NOT NULL,
	duty_id text NOT NULL REFERENCES duties (id) ON DELETE CASCADE,
	PRIMARY KEY (user_id, duty_id)
);
CREATE INDEX IF NOT EXISTS helpers_duty_idx ON helpers (duty_id);

CREATE TABLE IF NOT EXISTS appointments (
	id text PRIMARY KEY,
	title text NOT NULL,
	place text,
	note text,
	starts_on date NOT NULL,
	starts_at text NOT NULL,
	ends_at text,
	recurrence jsonb,
	until date,
	created_by text,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT appointments_title_check CHECK (length(title) BETWEEN 1 AND 120),
	CONSTRAINT appointments_time_check CHECK (starts_at ~ '^\d{2}:\d{2}$' AND (ends_at IS NULL OR ends_at ~ '^\d{2}:\d{2}$'))
);

CREATE TABLE IF NOT EXISTS appointment_duties (
	appointment_id text NOT NULL REFERENCES appointments (id) ON DELETE CASCADE,
	duty_id text NOT NULL REFERENCES duties (id) ON DELETE CASCADE,
	needed smallint NOT NULL DEFAULT 1,
	PRIMARY KEY (appointment_id, duty_id),
	CONSTRAINT appointment_duties_needed_check CHECK (needed BETWEEN 1 AND 20)
);
CREATE INDEX IF NOT EXISTS appointment_duties_duty_idx ON appointment_duties (duty_id);

CREATE TABLE IF NOT EXISTS cancellations (
	appointment_id text NOT NULL REFERENCES appointments (id) ON DELETE CASCADE,
	date date NOT NULL,
	PRIMARY KEY (appointment_id, date)
);

-- Eintragungen „ich habe Zeit“: die ersten `needed` je Termin und Dienst sind eingeteilt, alle weiteren Ersatz
CREATE TABLE IF NOT EXISTS signups (
	id text PRIMARY KEY,
	appointment_id text NOT NULL REFERENCES appointments (id) ON DELETE CASCADE,
	date date NOT NULL,
	duty_id text NOT NULL REFERENCES duties (id) ON DELETE CASCADE,
	user_id text NOT NULL,
	created_by text,
	created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
	CONSTRAINT signups_unique UNIQUE (appointment_id, date, duty_id, user_id)
);
CREATE INDEX IF NOT EXISTS signups_date_idx ON signups (date);
CREATE INDEX IF NOT EXISTS signups_user_idx ON signups (user_id);
CREATE INDEX IF NOT EXISTS signups_duty_idx ON signups (duty_id);
