import { companyFilename, dateienAnhaengen } from "@haben/dokumente";
import { loadCompany } from "../../stammdaten/index.ts";
import { ausdruckQuelle, lstbMitarbeiter } from "../bescheinigung-stand.ts";
import { lstbAusdruck } from "../bescheinigung.ts";

/** Alle übermittelten Lohnsteuerbescheinigungen eines Jahres in einem PDF zum Ausdrucken; null, wenn es keine gibt */
export async function alleLstbAusdrucke(year: number, heute: string): Promise<{ pdf: Uint8Array; filename: string; employeeIds: string[] } | null> {
  const employeeIds = (await lstbMitarbeiter(year, heute)).filter((m) => ausdruckQuelle(m)?.uebermittlung).map((m) => m.id);
  const [erste, ...weitere] = await Promise.all(employeeIds.map((id) => lstbAusdruck(id, year, heute)));
  if (!erste) return null;
  const pdf = await dateienAnhaengen(
    erste.pdf,
    weitere.map((d) => ({ bytes: d!.pdf, art: "pdf" })),
  );
  return { pdf, filename: companyFilename(`Lohnsteuerbescheinigungen-${year}`, (await loadCompany()).name, "pdf"), employeeIds };
}
