import { expect, type Page, test } from "@playwright/test";
import { starteDatevServer, TESTCLIENT, type Testdatev } from "../src/server/modules/kanzleiversand/datev/test-datev.ts";
import { DATEV_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, CUSTOMERS, durchlaufSeite, einrichten, INVOICES, kontaktAnlegen, rechnungFestschreiben } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/*
 * Direkte Übertragung an DATEV in eigener, leerer Datenbank (docs/datev-direkt.md). DATEV baut test-datev.ts auf DATEV_PORT nach. Ablehnungen,
 * verlorene Antworten und Doppeltes prüft modules/kanzleiversand/datev; hier zählt der Weg über die Oberfläche.
 */

test.describe.configure({ mode: "serial" });

const RECHNUNG = INVOICES[2]!;
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const MONAT = `${MONATE[Number(RECHNUNG.date.slice(5, 7)) - 1]} ${RECHNUNG.date.slice(0, 4)}`;
const SEITE = `/exporte/datev?jahr=${RECHNUNG.date.slice(0, 4)}`;

let page: Page;
let pageErrors: string[] = [];
let datev: Testdatev;

test.beforeAll(async ({ browser }) => {
  datev = await starteDatevServer(DATEV_PORT);
  ({ page, pageErrors } = await durchlaufSeite(browser));
});

test.afterAll(async () => {
  await page?.context().close();
  await datev?.schliessen();
});

test("Einrichtung: ohne Verbindung steht nirgends ein Weg zu DATEV außer in den Einstellungen", async () => {
  test.setTimeout(180_000);
  await einrichten(page);
  await kontaktAnlegen(page, CUSTOMERS[2]!);
  await rechnungFestschreiben(page, RECHNUNG);
  await gehe(page, "/exporte");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Exporte");
  await expect(page.getByText("mit DATEV verbunden")).toHaveCount(0);
  await gehe(page, SEITE);
  await page.getByRole("link", { name: "Verbindung einrichten" }).click();
  await expect(page.getByText("die DATEV geprüft und freigegeben hat")).toBeVisible();
  await expect(page.getByText("DATEV leitet nur zu Adressen mit https:// weiter.")).toBeVisible();
});

test("Testumgebung: anmelden, Ampel, Person und Ablauf", async () => {
  await page.getByRole("link", { name: "Zur Testumgebung" }).click();
  await expect(page.getByText("sieht deine Kanzlei nicht")).toBeVisible();
  await page.getByLabel("Beraternummer des Testmandanten").fill("455148");
  await page.getByLabel("Mandantennummer des Testmandanten").fill("1");
  await page.getByLabel("Client-ID").fill(TESTCLIENT.clientId);
  await page.getByRole("button", { name: "Mit DATEV verbinden" }).click();
  await expect(page.getByText("Clientschlüssel fehlt.")).toBeVisible();
  await page.getByLabel("Clientschlüssel").fill(TESTCLIENT.clientSecret);
  await page.getByRole("button", { name: "Mit DATEV verbinden" }).click();
  const karte = page.getByRole("region", { name: "Verbindung" });
  await expect(karte.getByText("Verbunden", { exact: true })).toBeVisible();
  await expect(karte).toContainText("Muster GmbH 1 (455148 / 1)");
  await expect(karte).toContainText("Erika Mustermann");
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Monat prüfen, senden und den Stand sehen", async () => {
  await gehe(page, SEITE);
  await expect(page.getByText("sieht deine Kanzlei nicht")).toBeVisible();
  const zeile = page.getByRole("row", { name: new RegExp(MONAT) });
  await expect(zeile).toContainText("Noch nicht gesendet");
  await zeile.getByRole("button", { name: `${MONAT} senden` }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Muster GmbH 1");
  await expect(dialog).toContainText("1 Datei");
  // Der Monat begann, bevor OpenBuch hier Buch führte: Beide Folgen stehen da, und ohne Häkchen geht nichts
  await expect(dialog).toContainText("OpenBuch kann nicht prüfen, ob die Kanzlei vorher schon etwas bekam");
  await expect(dialog.getByRole("button", { name: "An DATEV senden" })).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await bestaetigen(page, "An DATEV senden");
  const protokoll = page.getByRole("region", { name: MONAT });
  await expect(protokoll).toContainText("DATEV verarbeitet", { timeout: 60_000 });
  expect(datev.auftraege).toHaveLength(1);
  expect(datev.belege.size).toBe(1);
  // Den Auftrag fragt der Minutenlauf ab
  await expect(protokoll.getByText("Übertragen", { exact: true })).toBeVisible({ timeout: 150_000 });
  await expect(zeile).toContainText("Vollständig");
  await expect(zeile.getByRole("button")).toHaveCount(0);
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("trennen beendet den Zugriff auch bei DATEV, der Stand bleibt", async () => {
  await gehe(page, "/einstellungen/datev?umgebung=sandbox");
  await page.getByRole("button", { name: "Trennen" }).click();
  await bestaetigen(page, "Trennen");
  await expect(page.getByText("Der Zugriff ist auch bei DATEV beendet.")).toBeVisible();
  expect(datev.widerrufen).toContain("refresh_token");
  expect(pageErrors).toEqual([]);
});
