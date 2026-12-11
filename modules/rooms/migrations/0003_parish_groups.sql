-- Gruppen aus dem Modul „Gruppen“ (groups): Name und Farbe kommen von dort, Vorrang bleibt hier einstellbar
ALTER TABLE groups ADD COLUMN IF NOT EXISTS external boolean NOT NULL DEFAULT false;
