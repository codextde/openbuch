import { expect, type Page } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { dkbCsv } from "./bank-bestaetigen-schritte.ts";
import { gehe } from "./warten.ts";

/** Der September ist abgegeben, zwei Einnahmen von damals kommen erst jetzt: gemeinsam gebucht, fragt OpenBuch einmal für beide (#4413) */
export async function sammelbuchungInAbgegebenenZeitraum(page: Page, actor: string, datenbank: string) {
  const bank = await import("../src/server/modules/bank/index.ts");
  const umsaetze = ["Werkstattgespräch eins", "Werkstattgespräch zwei"] as const;
  await bank.importStatement(
    actor,
    dkbCsv([
      ["21.09.26", "Atelier Beispiel", umsaetze[0], "119,00"],
      ["22.09.26", "Atelier Beispiel", umsaetze[1], "238,00"],
      ["02.10.26", "Atelier Beispiel", "Werkstattgespräch drei", "357,00"],
    ]),
    null,
  );
  const sql = testClient(datenbank, { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', ${actor}, true)`;
      await tx`insert into vat_returns (year, month, status, source, sent_at, locked_at) values (2026, 9, 'sent', 'manuell', now(), now())`;
    });
  } finally {
    await sql.end();
  }
  const zeile = (text: string) => page.locator(".tx-wrap").filter({ hasText: text });
  const buche = async (texte: readonly string[]) => {
    for (const text of texte) await zeile(text).getByRole("checkbox").check();
    await page.getByRole("button", { name: "Kategorie …" }).click();
    const dialog = page.getByRole("dialog", { name: `${texte.length} Umsätze auf eine Kategorie buchen` });
    await dialog.getByRole("button", { name: `${texte.length} Umsätze buchen` }).click();
  };
  const frage = page.getByRole("dialog", { name: "Trotz abgegebener Voranmeldung September 2026 buchen?" });

  await gehe(page, "/bank?filter=alle");
  await buche([...umsaetze, "Werkstattgespräch drei"]);
  await expect(frage).toContainText("+57,00 € Umsatzsteuer");
  await frage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByText("1 Umsatz gebucht, 2 nicht.")).toBeVisible();
  await expect(zeile("Werkstattgespräch drei")).toContainText("Zugeordnet");
  for (const text of umsaetze) await expect(zeile(text)).not.toContainText("Zugeordnet");

  await buche(umsaetze);
  await frage.getByRole("button", { name: "Trotzdem buchen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "der abgegebenen Voranmeldung September 2026" })).toBeVisible();
  await expect(page.getByText("2 Umsätze gebucht.")).toBeVisible();
  for (const text of umsaetze) await expect(zeile(text)).toContainText("Zugeordnet");
}
