import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { actor, faellig, jetzt, nachricht, termin, versandUmgebung } from "../test-geplanter-versand.ts";

/* Unterlagen des Kontakts und einmalige Dateien in E-Mails, mit Name, Größe und Prüfsumme im Protokoll */

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const DOCX = zipSync({ "[Content_Types].xml": new Uint8Array(1), "word/document.xml": new Uint8Array(1) });

describe.skipIf(!testDatabaseUrl)("Unterlagen in E-Mails (Postgres)", () => {
  const { u, lauf, stand } = versandUmgebung({ mailTransport: () => import("../../mail/mail.ts"), umsatzStand: kleinunternehmerStand });
  const ablegen = (filename: string, bytes: Uint8Array, contactId = u.contactId) =>
    u.stammdaten.addContactFile(actor, contactId, { label: filename, date: "2026-05-01" }, { bytes, filename });
  const senden = (ids: string[], einmalig: Parameters<typeof u.rechnungen.mitUnterlagen>[2] = []) =>
    u.rechnungen.mitUnterlagen(u.rechnung, ids, einmalig, () => u.rechnungen.sendInvoiceMail(actor, u.rechnung.id, nachricht));
  const planen = (ids: string[]) => u.rechnungen.planeMitUnterlagen(u.rechnung, ids, () => u.rechnungen.planMail(actor, u.rechnung, nachricht, termin, jetzt));
  const dateinamen = () => u.sent.map((mail) => mail.attachments!.map(({ filename }) => filename));
  const RECHNUNG = "Rechnung-2026-001-Testfirma.pdf";

  it("schickt Unterlage und einmalige Datei hinter der Rechnung mit und hält fest, was hinausging", async () => {
    const plan = await ablegen("Lageplan.png", PNG);
    const einmalig = Buffer.from("%PDF-1.7 nur einmal");
    expect(await senden([plan], [{ filename: "Anfahrt.pdf", content: einmalig, contentType: "application/pdf", herkunft: "einmalig" }])).toMatchObject({
      ok: true,
    });
    expect(dateinamen()).toEqual([[RECHNUNG, "Lageplan.png", "Anfahrt.pdf"]]);
    const dateien = await u.sql`select name, groesse::int, pruefsumme, herkunft from openbuch_mail_dateien order by position`;
    expect(dateien).toMatchObject([
      { name: RECHNUNG, herkunft: "dokument" },
      { name: "Lageplan.png", groesse: 8, pruefsumme: sha(PNG), herkunft: "unterlage" },
      { name: "Anfahrt.pdf", groesse: einmalig.length, pruefsumme: sha(einmalig), herkunft: "einmalig" },
    ]);
    // Die nächste E-Mail geht wieder nur mit der Rechnung hinaus
    await u.rechnungen.sendInvoiceMail(actor, u.rechnung.id, nachricht);
    expect(dateinamen().at(-1)).toEqual([RECHNUNG]);
  });

  it("bietet nur an, was sich verschicken lässt, und nur vom Kontakt der Rechnung", async () => {
    const bild = await ablegen("Lageplan.png", PNG);
    const word = await ablegen("Vertrag.docx", DOCX);
    const { id: fremder } = await u.stammdaten.createContact(actor, {
      kundennummer: "10002",
      name: "Südwerk",
      strasse: "",
      plz: "",
      ort: "",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const fremde = await ablegen("Geheim.png", PNG, fremder);
    expect((await u.rechnungen.unterlagenFuerMail(u.rechnung)).map(({ id }) => id)).toEqual([bild]);
    for (const id of [word, fremde]) await expect(senden([id])).rejects.toThrow(/liegt nicht mehr am Kontakt/);
    expect(u.sent).toHaveLength(0);
  });

  it("lehnt mehr als 20 MB ab, bevor etwas hinausgeht", async () => {
    const gross = Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024 - 100)]);
    await expect(senden([], [{ filename: "gross.png", content: gross, contentType: "image/png", herkunft: "einmalig" }])).rejects.toThrow(/größer als 20 MB/);
    expect(u.sent).toHaveLength(0);
    expect(await u.sql`select 1 from openbuch_mail_dateien`).toHaveLength(0);
  });

  it("nimmt Unterlagen zum geplanten Termin mit, und ohne sie geht nichts hinaus", async () => {
    const bild = await ablegen("Lageplan.png", PNG);
    await planen([bild]);
    expect(await u.rechnungen.geplanteUnterlagenZu(u.rechnung)).toEqual([bild]);
    // Ein Termin ohne Angabe zu den Unterlagen ändert daran nichts
    await u.rechnungen.planMail(actor, u.rechnung, nachricht, termin, jetzt);
    expect(await u.rechnungen.geplanteUnterlagenZu(u.rechnung)).toEqual([bild]);
    await planen([]);
    expect(await u.rechnungen.geplanteUnterlagenZu(u.rechnung)).toEqual([]);

    await planen([bild]);
    await u.stammdaten.deleteContactFile(actor, bild);
    await lauf();
    expect(u.sent).toHaveLength(0);
    expect(await stand(u.rechnung, faellig)).toMatchObject({ status: "failed", note: expect.stringContaining("liegt nicht mehr am Kontakt") });

    await planen([await ablegen("Lageplan neu.png", PNG)]);
    expect(await lauf()).toMatchObject({ sent: 1, errors: [] });
    expect(dateinamen()).toEqual([[RECHNUNG, "Lageplan neu.png"]]);
  });
});
