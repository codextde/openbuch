import { beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { erfasse, eroeffne, laden, lea, stelle, verkaufe } from "../ladenkasse/test/laden.ts";

/* Ausfall der TSE: Der Inhaber erfährt es, sobald er beginnt, und nach einem Tag noch einmal; die Kasse verkauft weiter (Postgres) */

describe.skipIf(!testDatabaseUrl)("Meldung über einen Ausfall der TSE (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(async () => {
    await leeren(l.sql)`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_rechte, "user" cascade`;
    await l.sql`insert into "user" (id, name, email, role) values ('inhaberin', 'Lea', 'lea@example.de', 'inhaber'), ('kassierer', 'Ben', 'ben@example.de', 'mitarbeiter')`;
    await l.sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('kassierer', 'ladenkasse', 'bearbeiten')`;
    await eroeffne(l);
  }, 60_000);

  const stoere = (ja: boolean) => l.fiskaly.stoere((a) => (ja && a.pfad.includes("/tx/") ? { art: "status", status: 503 } : undefined));
  const ohneSignatur = async () => {
    const vorgangId = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId, zahlart: "bar", summe: 4_20 }, l.jetzt);
    expect(await l.kasse.ladeKassenbon(vorgangId)).toMatchObject({ summe: 4_20, tse: null });
  };
  /** Zwei Läufe, wie jede Minute einer: Der zweite bringt nie etwas Neues */
  const neues = async () => {
    const { meldeLadenkasse } = await import("./index.ts");
    await meldeLadenkasse(l.jetzt);
    await meldeLadenkasse(l.jetzt);
    const zeilen = await l.sql`select user_id as wer, titel, text, pfad, in_app and mail_offen and push_offen as alle_wege from openbuch_benachrichtigungen
      where gelesen_at is null order by erstellt_at`;
    await l.sql`update openbuch_benachrichtigungen set gelesen_at = now()`;
    return zeilen;
  };
  const meldung = (titel: string, text: unknown) => ({ wer: "inhaberin", titel, text, pfad: "/ladenkasse", alle_wege: true });

  it("kommt einmal beim Beginn und noch einmal nach einem Tag, auf jedem gewählten Weg und nur beim Inhaber", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await neues()).toEqual([]);

    stoere(true);
    await ohneSignatur();
    const beginn = /^Seit 04\.01\.2027, 10:00: .*überlastet.* 1 Beleg trägt deshalb keine Signatur\. Behebe das sofort, so lange darfst du weiterverkaufen\.$/;
    expect(await neues()).toEqual([meldung("TSE „TSE Laden“ ausgefallen", expect.stringMatching(beginn))]);
    await ohneSignatur();
    stelle(l, "2027-01-05", "09:55");
    expect(await neues()).toEqual([]);
    stelle(l, "2027-01-05", "10:05");
    expect(await neues()).toEqual([
      meldung("TSE „TSE Laden“ seit über einem Tag ausgefallen", expect.stringContaining("2 Belege tragen deshalb keine Signatur.")),
    ]);
    stelle(l, "2027-01-08");
    expect(await neues()).toEqual([]);

    stoere(false);
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await neues()).toEqual([]);
  });

  it("meldet auch einen, der zwischen zwei Läufen schon wieder vorbei war, und zählt mit, wenn es öfter vorkommt", async () => {
    const kurz = async (uhr: string, danach: string) => {
      stelle(l, "2027-01-04", uhr);
      stoere(true);
      await ohneSignatur();
      stelle(l, "2027-01-04", danach);
      stoere(false);
      await verkaufe(l, [{ artikelId: l.brot }]);
    };
    await kurz("10:00", "10:01");
    const text = /^Ausgefallen von 04\.01\.2027, 10:00 bis 10:01: .* 1 Beleg trägt deshalb keine Signatur\.$/;
    expect(await neues()).toEqual([meldung("TSE „TSE Laden“ war ausgefallen", expect.stringMatching(text))]);
    await kurz("12:00", "12:01");
    expect(await neues()).toEqual([
      meldung("TSE „TSE Laden“ war ausgefallen, zum 2. Mal in 7 Tagen", expect.stringContaining("Ausgefallen von 04.01.2027, 12:00 bis 12:01")),
    ]);
  });
});
