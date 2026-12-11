-- Gruppen der Gemeinde (Chor, Jugend, Seniorenkreis …) mit Leitung (Konten) und Mitgliederliste (auch ohne Konto)
CREATE TABLE IF NOT EXISTS groups (
	id text PRIMARY KEY,
	name text NOT NULL,
	description text NOT NULL DEFAULT '',
	category text,
	color text,
	meeting text,
	place text,
	contact_email text,
	contact_phone text,
	active boolean NOT NULL DEFAULT true,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT groups_name_check CHECK (length(name) BETWEEN 1 AND 80),
	CONSTRAINT groups_color_check CHECK (color IS NULL OR color ~ '^#[0-9a-f]{6}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS groups_name_idx ON groups (lower(name));

CREATE TABLE IF NOT EXISTS group_leaders (
	group_id text NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
	user_id text NOT NULL,
	PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_leaders_user_idx ON group_leaders (user_id);

CREATE TABLE IF NOT EXISTS group_members (
	id text PRIMARY KEY,
	group_id text NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
	name text NOT NULL,
	email text,
	phone text,
	note text,
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT group_members_name_check CHECK (length(name) BETWEEN 1 AND 120)
);
CREATE INDEX IF NOT EXISTS group_members_group_idx ON group_members (group_id);
