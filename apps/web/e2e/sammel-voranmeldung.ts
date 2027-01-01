import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { dkbCsv } from "./bank-bestaetigen-schritte.ts";
import { gebuchterBeleg } from "./bankabgleich-kasse.ts";
import { gehe } from "./warten.ts";

const frageVor = (page: Page) => page.getByRole("dialog", { name: "Trotz abgegebener Voranmeldung September 2026 buchen?" });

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
  const frage = frageVor(page);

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

/** Danach: Eine korrigierte E-Rechnung ersetzt einen Beleg aus demselben September. Erst „Trotzdem buchen“ storniert den alten */
export async function ersetzenInAbgegebenenZeitraum(page: Page, actor: string) {
  const vorlage = new URL("../../../packages/dokumente/test-fixtures/e-rechnung/rechnung-19-xr-cii.xml", import.meta.url);
  const buffer = Buffer.from(readFileSync(vorlage, "utf8").replace("20261002", "20260930"));
  const alt = `/belege/${await gebuchterBeleg(actor, 119, "2026-09-10")}`;
  const frage = frageVor(page);
  const ersetze = async () => {
    await page.getByLabel("Korrigierte Rechnung").setInputFiles({ name: "korrigiert.xml", mimeType: "application/xml", buffer });
    await page.getByRole("dialog", { name: "Beleg ersetzen?" }).getByRole("button", { name: "Ersetzen und buchen" }).click();
    await expect(frage).toContainText("+2.779,68 € Vorsteuer");
  };

  await gehe(page, alt);
  await ersetze();
  await frage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(frage).toBeHidden();
  await gehe(page, alt);
  await expect(page.getByText("Storniert", { exact: true })).toHaveCount(0);

  await ersetze();
  await frage.getByRole("button", { name: "Trotzdem buchen" }).click();
  await expect(page.getByText("Der Beleg K-119 ist storniert, dieser hier ist gebucht.")).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(alt));
}
