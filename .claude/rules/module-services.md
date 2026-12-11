---
paths: ["modules/services/**"]
---

# Modul `services` (Dienste / Dienstplan Küster & Lektoren)

Schema `mod_services`, Version 1.0.0 (Migr. 0001), keine Abhängigkeiten. Navigation „Dienstplan“ (`calendar`, `order` 16).

## Fachliche Regeln (Nutzerentscheidungen 2026-12-11)
- **Zugang**: Die Verwaltung (`services.plan.manage`) trägt Konten unter „Personen“ mit ihren Diensten ein (`helpers`).
  Alle Eingetragenen bekommen automatisch die Rolle **„Küster & Lektoren“** (`defaultRoleGrants` → `services.plan.view`,
  verliehen über `core.roles.replaceModuleGrants` in `syncGrants`, nach jeder Änderung + stündlicher Job `sync-grants`,
  nach Wiederherstellen; `backup.adminOnlyRestore`). Personen ohne Konto lädt die Verwaltung im Core ein (Modul legt keine Konten an).
- **Dienste** (`duties`): Küster und Lektor vorbelegt, weitere frei (z. B. Organist).
- **Termine** (`appointments`): einmalig oder wiederkehrend (`recurrence.ts`): `weekly` alle 1–4 Wochen, `monthly-day`
  (am N.; fehlt der Tag, entfällt der Termin), `monthly-weekday` (n-ter oder letzter Wochentag). Optional `until`.
  Je Termin die gebrauchten Dienste mit Anzahl (`appointment_duties.needed`). Einzelne Termine absagen (`cancellations`).
  Ändern löscht Eintragungen an entfallenen Daten/Diensten.
- **Eintragen** (`signups`, „ich habe Zeit“): nur für eigene Dienste, nur ab heute, auch wenn schon jemand steht. Reihenfolge
  `created_at`: die ersten `needed` sind eingeteilt, alle weiteren **Ersatz**; fällt jemand aus, rückt der Nächste nach.
  Verwaltung trägt andere (nur passende Helfer*innen) ein und aus, auch rückwirkend.
- Übersicht: „Diese Woche“ (Art `service`) eigene Dienste, „Zu erledigen“ offene Plätze eigener Dienste in 14 Tagen.

## Dateien
`recurrence.ts` (rein, mit Unit-Test), `data.ts` (`buildPlan`, `syncGrants`), `services.endpoints.ts`, `dashboard.ts`,
`privacy.ts`; Seiten `ServicesPage` (Monat, Tabelle Termine × Dienste, Handy Karten), `AppointmentsTab`, `PeopleTab`.
Tests `tests/unit/recurrence.test.ts`, `tests/integration/services.test.ts`.

## Offen
Keine Benachrichtigungen (Erinnerung vor dem Dienst, „Ersatz gesucht“), kein Tausch zwischen Personen, kein iCal-Export.
