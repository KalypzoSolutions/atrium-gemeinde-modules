/**
 * Vertrag der Dienste, die `groups` anderen Modulen anbietet (`ModuleDefinition.provides`). Erste Nutzerin: die
 * Raumplanung `rooms` (Gruppen samt Farbe im Belegungsplan).
 *
 * Abruf: `await core.modules.useOptional<GroupsService>('groups', '<aufrufendes Modul>')` (Aufrufer führt `groups` in
 * `optionalDependencies`). Nur AUSSERHALB offener Transaktionen aufrufen.
 */
import type { RequestContext } from '$lib/sdk/types';

export interface GroupRef {
	id: string;
	name: string;
	color: string | null;
	active: boolean;
}

export interface GroupsService {
	/**
	 * Alle Gruppen (auch inaktive, damit bestehende Zuordnungen ihren Namen behalten). Name und Farbe sind keine
	 * personenbezogenen Daten; es gibt bewusst keine Rechteprüfung (wie Gruppen bei Freigaben).
	 */
	listGroups(ctx: RequestContext): Promise<GroupRef[]>;
}
