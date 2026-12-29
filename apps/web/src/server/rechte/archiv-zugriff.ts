import type { ArchivSeitenquelle } from "../../lib/belegseiten.ts";
import { RECHT_FEHLT } from "../../openbuch/rechte/freigabe.ts";
import { UserError } from "../errors.ts";
import { ansichtIn, siehtBereich } from "./konto.ts";

/**
 * Seiten eines PDF brauchen das Recht seines Downloads: Dateien aus dem Archiv „Buchhaltung“, der Beleg und seine weiteren
 * Dateien „Belege“. Die Ansicht prüft das Modul je Quelle
 */
export function archivZugriff(user: Parameters<typeof ansichtIn>[0], archiv: ArchivSeitenquelle | undefined) {
  if (archiv) return { quelle: archiv, rolle: ansichtIn(user, archiv === "belegdatei" ? "belege" : "buchhaltung", "lesen") };
  if (!siehtBereich(user, "belege")) throw new UserError(RECHT_FEHLT);
  return undefined;
}
