import { createHash, randomBytes } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { ANONYMOUS, SESSION } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe } from "./warten.ts";

/*
 * Zugänge für Programme (Einstellungen → KI-Assistenten und API): Token kopieren und verlängern, eine App per OAuth verbinden,
 * und was der KI-Assistent vorbereitet, selbst prüfen und festschreiben. Die Regeln dahinter prüfen token-laufzeit.test.ts,
 * oauth-apps.test.ts und ki-tools.test.ts gegen Postgres.
 */

test.use({ storageState: SESSION });
test.describe.configure({ mode: "serial" });

const KI = "/einstellungen?bereich=ki";
const KUNDE = "Zugangstest Studio GmbH";

async function oeffne(page: Page) {
  await gehe(page, KI);
  const zugang = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  if (!(await zugang.isChecked())) await zugang.click();
  await expect(zugang).toBeChecked();
  await sitzungAuffrischen();
}

/** Legt ein Token für den Assistenten mit allen vorbereitenden Rechten an */
async function assistentenToken(page: Page, name: string): Promise<string> {
  await oeffne(page);
  const form = page.getByRole("form", { name: "Neues Token" });
  await form.getByLabel("Name").fill(name);
  await form.getByRole("group", { name: "KI-Assistent (MCP): Buchhaltung" }).getByRole("button", { name: "Entwürfe" }).click();
  await form.locator("summary", { hasText: "Weitere Rechte" }).click();
  for (const recht of ["Kontakte anlegen und ändern", "Aufträge vorbereiten", "Belege ergänzen"]) await form.getByRole("checkbox", { name: recht }).check();
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const token = await page.getByLabel(`Token für „${name}“`).inputValue();
  expect(token).toMatch(/^hb_/);
  return token;
}

async function werkzeug(page: Page, token: string, name: string, args: Record<string, unknown>) {
  const response = await page.request.post("/api/mcp", {
    headers: { Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  const { result } = (await response.json()) as { result: { isError?: boolean; content: [{ text: string }] } };
  expect(result.isError, result.content[0].text).toBeFalsy();
  return JSON.parse(result.content[0].text) as Record<string, string>;
}

const pfad = (link: string) => link.replace(/^https?:\/\/[^/]+/, "");

test("Auftragsbestätigung vom Assistenten prüfen und festschreiben, Lieferschein mit einem Klick", async ({ page }) => {
  const token = await assistentenToken(page, "Zugangstest Assistent");
  const kunde = await werkzeug(page, token, "kontakt_anlegen", { kennung: "e2e", name: KUNDE, strasse: "Kaistraße 9", plz: "20457", ort: "Hamburg" });
  const auftrag = {
    kennung: "e2e",
    kundeId: kunde.id,
    positionen: [{ bezeichnung: "Montage", menge: 6, einheit: "Std.", einzelpreis: 84 }],
  };
  await werkzeug(page, token, "auftragsbestaetigung_vorbereiten", auftrag);

  await gehe(page, "/auftragsbestaetigungen");
  const karte = page.getByRole("region", { name: "Vom KI-Assistenten vorbereitet" });
  await expect(karte).toContainText("599,76 € brutto");
  expect(await axeVerstoesse(page)).toEqual([]);
  await karte.getByRole("link", { name: `Prüfen: ${KUNDE}` }).click();
  await expect(page.getByText("Diesen Entwurf hat der KI-Assistent „Zugangstest Assistent“ angelegt.")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue(new RegExp(KUNDE));
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Festschreiben" }).click();
  await expect(page).toHaveURL(/\/auftragsbestaetigungen\?suche=/);
  await expect(page.getByRole("link", { name: new RegExp(KUNDE) }).first()).toBeVisible();
  await expect(karte).toHaveCount(0);

  // Der Link öffnet nur die Rückfrage; ohne den Klick bleibt es ein Entwurf
  const positionen = [{ bezeichnung: "Leihgerät", menge: 1, einheit: "Stk." }];
  const lieferschein = await werkzeug(page, token, "lieferschein_entwurf_anlegen", { kennung: "e2e", kundeId: kunde.id, positionen });
  await gehe(page, pfad(lieferschein.linkZumFestschreiben!));
  const frage = page.getByRole("dialog", { name: "Lieferschein festschreiben?" });
  await expect(frage).toBeVisible();
  await expect(page).not.toHaveURL(/#/);
  await frage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Lieferscheinentwurf");
});

test("Neue Anschrift eines Kontakts schlägt der Assistent nur vor; übernommen steht sie gleich im Formular", async ({ page }) => {
  const token = await assistentenToken(page, "Zugangstest Kontakt");
  const alt = { strasse: "Kaistraße 9", plz: "20457", ort: "Hamburg", email: "alt@zugangstest.example" };
  const kunde = await werkzeug(page, token, "kontakt_anlegen", { kennung: "e2e-vorschlag", name: "Vorschlagstest GmbH", ...alt });
  await werkzeug(page, token, "kontakt_aendern", { id: kunde.id, ort: "Kiel", email: "neu@zugangstest.example" });
  await gehe(page, "/kontakte");
  const vorschlag = page.getByRole("region", { name: "Vom KI-Assistenten vorgeschlagen" });
  await expect(vorschlag).toContainText("Kiel statt Hamburg");
  expect(await axeVerstoesse(page)).toEqual([]);
  await vorschlag.getByRole("link", { name: "Vorschlagstest GmbH" }).click();
  const ort = page.getByLabel("Ort", { exact: true }).first();
  await expect(ort).toHaveValue("Hamburg");
  await vorschlag.getByRole("button", { name: /^Übernehmen/ }).click();
  await expect(page.getByText("Übernommen.")).toBeVisible();
  await expect(vorschlag).toHaveCount(0);
  await expect(ort).toHaveValue("Kiel");
  await expect(page.getByRole("textbox", { name: "E-Mail-Adresse" })).toHaveValue("neu@zugangstest.example");
});

test("Belege über den Link des Assistenten hochladen, ohne Anmeldung", async ({ page, browser }) => {
  const token = await assistentenToken(page, "Zugangstest Upload");
  const upload = await werkzeug(page, token, "beleg_upload_link", { kennung: "e2e", dateien: 2 });
  const fremd = await browser.newContext(ANONYMOUS);
  const handy = await fremd.newPage();
  await gehe(handy, pfad(upload.link!));
  await expect(handy.getByText("Noch 2 Dateien")).toBeVisible();
  expect(await axeVerstoesse(handy)).toEqual([]);
  const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% ${name} ${randomBytes(8).toString("hex")}\n%%EOF`) });
  await handy
    .getByLabel("Dateien auswählen")
    .last()
    .setInputFiles([pdf("zugang-eins.pdf"), pdf("zugang-zwei.pdf")]);
  await expect(handy.getByText("zugang-zwei.pdf ist angekommen.")).toBeVisible();
  await expect(handy.getByText("Alle Dateien sind da.")).toBeVisible();
  await gehe(handy, "/hochladen");
  await expect(handy.getByRole("alert")).toContainText("fehlt der Schlüssel");
  await fremd.close();
  await gehe(page, "/belege?suche=zugang-eins");
  await expect(page.getByText("zugang-eins.pdf").first()).toBeVisible();
});

test("Token verlängern und kopieren; das kopierte hat dieselben Rechte und ein eigenes Geheimnis", async ({ page }) => {
  await oeffne(page);
  const tokens = page.getByRole("region", { name: "API-Tokens" });
  const zeile = tokens.locator(".history-row", { hasText: "Zugangstest Upload" }).first();
  await zeile.getByRole("button", { name: "Verlängern" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Verlängern" }).click();
  await expect(page.getByText(/„Zugangstest Upload“ gilt jetzt bis/)).toBeVisible();

  await sitzungAuffrischen();
  await zeile.getByRole("button", { name: "Kopieren", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Token kopieren" });
  await dialog.getByLabel("Name").fill("Zugangstest Kopie");
  await dialog.getByRole("button", { name: "Kopie anlegen" }).click();
  const kopie = await page.getByLabel("Token für „Zugangstest Kopie“").inputValue();
  await werkzeug(page, kopie, "beleg_upload_link", { kennung: "kopie" });
});

test("App eintragen, Rechte zulassen, die REST-API nutzen und die App entfernen", async ({ page }) => {
  await oeffne(page);
  const apps = page.getByRole("region", { name: "Apps verbinden (OAuth)" });
  await apps.getByLabel("Name der App").fill("Zugangstest App");
  await apps.getByLabel("Rücksprungadresse").fill("https://app.example.test/callback");
  await apps.getByRole("button", { name: "App eintragen" }).click();
  const clientId = await apps.getByLabel("Client-ID für „Zugangstest App“").inputValue();
  const secret = await apps.getByLabel(/^Client-Secret/).inputValue();

  const verifier = randomBytes(32).toString("base64url");
  const anfrage = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "https://app.example.test/callback",
    scope: "kontakte:lesen rechnungen:lesen",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state: "e2e",
  });
  await sitzungAuffrischen();
  await gehe(page, `/oauth/autorisieren?${anfrage}`);
  // Nur eines der beiden verlangten Rechte
  await page.getByRole("checkbox", { name: /Rechnungen/ }).uncheck();
  expect(await axeVerstoesse(page)).toEqual([]);
  const zurueck = page.waitForRequest((r) => r.url().startsWith("https://app.example.test/callback"));
  await page.route("https://app.example.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<p>zurück</p>" }));
  await page.getByRole("button", { name: "Zulassen" }).click();
  const code = new URL((await zurueck).url()).searchParams.get("code")!;
  const form = { grant_type: "authorization_code", code, client_id: clientId, client_secret: secret, code_verifier: verifier };
  const antwort = await page.request.post("/api/oauth/token", { form: { ...form, redirect_uri: "https://app.example.test/callback" } });
  const { access_token: access, scope } = (await antwort.json()) as { access_token: string; scope: string };
  expect(scope).toBe("kontakte:lesen");
  const kopf = { headers: { Authorization: `Bearer ${access}` } };
  expect((await page.request.get("/api/v1/kontakte", kopf)).status()).toBe(200);
  expect((await page.request.get("/api/v1/rechnungen", kopf)).status()).toBe(403);

  await oeffne(page);
  await apps.locator(".history-row", { hasText: "Zugangstest App" }).getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Entfernen" }).click();
  await expect(apps.getByText("App entfernt.")).toBeVisible();
  expect((await page.request.get("/api/v1/kontakte", kopf)).status()).toBe(401);
});
