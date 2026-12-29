import type { ArchivSeitenquelle } from "../../lib/belegseiten.ts";
import { ansichtIn, verlangeRecht } from "./konto.ts";

/**
 * Seiten eines PDF brauchen das Recht seines Downloads: Dateien aus dem Archiv „Buchhaltung“, alles aus der Ablage
 * „Belege“. Die Ansicht prüft das Modul je Quelle
 */
export function archivZugriff(user: Parameters<typeof ansichtIn>[0], archiv: ArchivSeitenquelle | undefined) {
  if (archiv) return { quelle: archiv, rolle: ansichtIn(user, "buchhaltung", "lesen") };
  verlangeRecht(user, "belege", "lesen");
  return undefined;
}
