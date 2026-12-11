---
paths: ["modules/groups/**"]
---

# Modul `groups` (Gruppen der Gemeinde)

Schema `mod_groups`, Version 1.0.0 (Migr. 0001), keine Abhängigkeiten. Navigation „Gruppen“ (`users`, `order` 60).

## Regeln (Nutzerentscheidung 2026-12-11)
- Gruppe: Name (eindeutig), Beschreibung, Art, Farbe, Treffen (Freitext), Ort, Kontakt E-Mail/Telefon, aktiv/pausiert.
- **Leitung** = Konten (`group_leaders`, nur die Verwaltung `groups.group.manage` bestimmt sie). Leitungen ändern Texte und
  pflegen die **Mitgliederliste** (`group_members`: Name, E-Mail, Telefon, Notiz – Personen ohne Konto).
- `groups.group.view` (Rolle „Mitglied“) sieht Gruppen, Treffzeit, Kontakt, Leitung und die Anzahl – **nicht** die Mitgliederliste.
- Dienst `GroupsService.listGroups` (`contract.ts`, ohne Rechteprüfung, nur Name/Farbe/aktiv). Die Raumplanung (`rooms`,
  `parish-groups.ts`) übernimmt die Gruppen samt Farbe (gleiche ID, `external`), Vorrang bleibt dort.

## Tests
`tests/integration/groups.test.ts` (Leitung, Mitgliederliste, Rechte, Konto gelöscht, Modul aus).
