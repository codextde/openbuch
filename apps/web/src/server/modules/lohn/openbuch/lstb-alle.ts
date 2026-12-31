import { companyFilename, dateienAnhaengen } from "@haben/dokumente";
import { loadCompany } from "../../stammdaten/index.ts";
import { ausdruckQuelle, lstbMitarbeiter } from "../bescheinigung-stand.ts";
import { lstbAusdruck } from "../bescheinigung.ts";

/** Alle übermittelten Lohnsteuerbescheinigungen eines Jahres in einem PDF zum Ausdrucken; null, wenn es keine gibt */
export async function alleLstbAusdrucke(year: number, heute: string): Promise<{ pdf: Uint8Array; filename: string; employeeIds: string[] } | null> {
  const employeeIds = (await lstbMitarbeiter(year, heute)).filter((m) => ausdruckQuelle(m)?.uebermittlung).map((m) => m.id);
  // Nacheinander: Ein Prozess setzt alle PDFs der App, und zwischen zweien kommt auch eine Rechnung dran
  const ausdrucke: Uint8Array[] = [];
  for (const id of employeeIds) ausdrucke.push((await lstbAusdruck(id, year, heute))!.pdf);
  const [erste, ...weitere] = ausdrucke;
  if (!erste) return null;
  const pdf = await dateienAnhaengen(
    erste,
    weitere.map((bytes) => ({ bytes, art: "pdf" })),
  );
  return { pdf, filename: companyFilename(`Lohnsteuerbescheinigungen-${year}`, (await loadCompany()).name, "pdf"), employeeIds };
}
