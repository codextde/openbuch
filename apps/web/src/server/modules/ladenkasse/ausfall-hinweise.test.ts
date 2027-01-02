import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { eroeffne, laden, lea, stelle, erfasse, verkaufe } from "./test/laden.ts";

/* Nach einem Ausfall der TSE steht auf der Seite der Ladenkasse, was ohne Signatur blieb, bis der Inhaber es gesehen hat (Postgres) */

describe.skipIf(!testDatabaseUrl)("Hinweis nach einem Ausfall der TSE (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);

  const hinweise = async (art = "ausfall_vorbei") => (await l.kasse.kassenHinweise(l.jetzt)).filter((h) => h.art === art);
  const texte = async () => (await hinweise()).map((h) => h.text);
  const stoere = (ja: boolean) => l.fiskaly.stoere((a) => (ja && a.pfad.includes("/tx/") ? { art: "status", status: 503 } : undefined));
  const ohneSignatur = async () => {
    const vorgangId = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId, zahlart: "bar", summe: 4_20 }, l.jetzt);
    expect((await l.kasse.ladeKassenbon(vorgangId)).tse).toBeNull();
  };
  /** Fällt um diese Uhrzeit für so viele Belege aus und geht danach wieder */
  const ausfall = async (tag: string, von: string, bis: string, belege: number) => {
    stelle(l, tag, von);
    stoere(true);
    for (let i = 0; i < belege; i++) await ohneSignatur();
    stelle(l, tag, bis);
    stoere(false);
    await verkaufe(l, [{ artikelId: l.brot }]);
  };

  it("nennt Anzahl und Zeit der Belege ohne Signatur, bis der Inhaber es gesehen hat", async () => {
    stoere(true);
    await ohneSignatur();
    await ohneSignatur();
    expect(await hinweise("ausfall")).toHaveLength(1);
    expect(await hinweise()).toEqual([]);
    const [offen] = await l.kasse.listeAusfaelle();
    // Was noch andauert, lässt sich nicht im Voraus wegklicken
    await l.kasse.merkeAusfallGesehen(lea.id, [offen!.id]);

    stelle(l, "2027-01-04", "10:20");
    stoere(false);
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await hinweise("ausfall")).toEqual([]);
    const danach = {
      art: "ausfall_vorbei",
      text: "Die TSE „TSE Laden“ war von 04.01.2027, 10:00 bis 10:20 ausgefallen. 2 Belege tragen deshalb keine Signatur.",
      dringend: false,
      frist: null,
      ausfaelle: [offen!.id],
    };
    expect(await hinweise()).toEqual([danach]);
    stelle(l, "2027-02-20");
    expect(await hinweise()).toEqual([danach]);

    await l.kasse.merkeAusfallGesehen(lea.id, [offen!.id]);
    await l.kasse.merkeAusfallGesehen(lea.id, [offen!.id]);
    expect(await hinweise()).toEqual([]);
    expect(await l.sql`select ausfall_id, created_by from openbuch_ladenkasse_ausfall_gesehen`).toEqual([{ ausfall_id: offen!.id, created_by: lea.id }]);
    // Für das Finanzamt bleibt er stehen
    expect(await l.kasse.listeAusfaelle()).toMatchObject([{ id: offen!.id, belege: 2 }]);
  });

  it("fasst mehrere kurze Ausfälle in wenigen Tagen zusammen und sagt es, einen späteren nennt es allein", async () => {
    await ausfall("2027-01-04", "10:00", "10:05", 1);
    await ausfall("2027-01-04", "15:00", "15:12", 1);
    // Nur der Beginn scheitert, beim Bezahlen geht sie wieder: kein Beleg ohne Signatur, ausgefallen war sie trotzdem
    stelle(l, "2027-01-06", "09:00");
    stoere(true);
    const vorgangId = await erfasse(l, [{ artikelId: l.brot }]);
    await expect.poll(async () => (await l.kasse.listeAusfaelle()).length, { timeout: 30_000 }).toBe(3);
    stelle(l, "2027-01-06", "09:02");
    stoere(false);
    await l.kasse.bezahle(lea.id, { vorgangId, zahlart: "bar", summe: 4_20 }, l.jetzt);
    await ausfall("2027-01-29", "09:00", "12:30", 1);
    expect(await texte()).toEqual([
      "Die TSE „TSE Laden“ ist zwischen 04.01.2027, 10:00 und 06.01.2027, 09:02 3-mal ausgefallen, jedes Mal höchstens 12 Minuten. 2 Belege tragen deshalb keine Signatur. Kommt das wieder vor, prüfe die Verbindung zur TSE.",
      "Die TSE „TSE Laden“ war von 29.01.2027, 09:00 bis 12:30 ausgefallen. 1 Beleg trägt deshalb keine Signatur.",
    ]);
    await ausfall("2027-02-20", "09:00", "09:00", 1);
    expect((await texte()).at(-1)).toBe("Die TSE „TSE Laden“ war am 20.02.2027, 09:00 kurz ausgefallen. 1 Beleg trägt deshalb keine Signatur.");
    // Gesehen ist nur, was dastand
    const [erste] = await hinweise();
    await l.kasse.merkeAusfallGesehen(lea.id, erste!.ausfaelle!);
    expect(await texte()).toEqual([expect.stringContaining("29.01.2027"), expect.stringContaining("20.02.2027")]);
  });

  it("sagt es auch, wenn die Kasse inzwischen an einer anderen TSE hängt und die alte nie wieder antwortet", async () => {
    const [alte] = [...l.fiskaly.tss.keys()];
    l.fiskaly.stoere((a) => (a.pfad.includes("/tx/") && a.pfad.includes(alte!) ? { art: "status", status: 503 } : undefined));
    await ohneSignatur();
    const zugang = { apiKey: l.fiskaly.apiKey, apiSecret: "test_secret" };
    const { id: tseId } = await l.kasse.legeFiskalyTseAn(lea.id, { name: "Neue TSE", ...zugang, umgebung: "echt" });
    await l.kasse.wechsleTse(lea.id, { id: l.kasseId, tseId }, l.jetzt);
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await texte()).toEqual(["Die TSE „TSE Laden“ ist am 04.01.2027, 10:00 ausgefallen und inzwischen ersetzt. 1 Beleg trägt deshalb keine Signatur."]);
  });
});
