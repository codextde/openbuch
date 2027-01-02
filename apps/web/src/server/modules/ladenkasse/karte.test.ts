import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { fangeKartenAb, KOPPLUNGSCODE, STRIPE_GERAET, stripeTestzugang, SUMUP_GERAET, SUMUP_TESTZUGANG, type TestKarten, testKarten } from "./test/karte.ts";
import { echterBeleg, erfasse, eroeffne, laden, lea, stelle, summe } from "./test/laden.ts";

/* Bezahlen am Kartengerät: Kein Beleg ohne bestätigte Zahlung, keine zweite Belastung, und jeder Beleg trägt eine gültige Signatur */

const l = laden();
const offen = { karten: null as unknown as TestKarten, zurueck: () => {} };
beforeEach(() => {
  offen.karten = testKarten();
  offen.zurueck = fangeKartenAb(offen.karten);
});
afterEach(() => offen.zurueck());

const ZUGAENGE = {
  SumUp: { geraet: SUMUP_GERAET, zugang: SUMUP_TESTZUGANG },
  Stripe: { geraet: STRIPE_GERAET, zugang: stripeTestzugang() },
} as const;
type Anbieter = keyof typeof ZUGAENGE;

async function mitGeraet(anbieter: Anbieter): Promise<TestKarten> {
  await eroeffne(l);
  await l.kasse.verbindeKartengeraet(lea.id, { kasseId: l.kasseId, ...ZUGAENGE[anbieter] }, l.jetzt);
  return offen.karten;
}

async function starte(vorgangId: string, id: string = crypto.randomUUID()) {
  const k = await l.kasse.starteKartenzahlung(lea.id, { id, vorgangId, summe: await summe(l, vorgangId) }, l.jetzt);
  return { ...k, pruefe: () => l.kasse.pruefeKartenzahlung(lea.id, id, l.jetzt) };
}
const belege = async () => (await l.kasse.listeBelege({ seite: 0 })).belege;

describe.skipIf(!testDatabaseUrl).each(["SumUp", "Stripe"] as const)("%s", (anbieter) => {
  it("macht aus dem Verkauf erst dann einen Beleg, wenn die Karte belastet ist", async () => {
    const karten = await mitGeraet(anbieter);
    const verkauf = await erfasse(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
    const k = await starte(verkauf);
    expect(k.stand).toBe("laeuft");
    expect((await k.pruefe()).stand).toBe("laeuft");
    expect(await belege()).toEqual([]);
    karten.zahle();
    expect((await k.pruefe()).stand).toBe("bezahlt");
    const bon = await echterBeleg(l, verkauf);
    expect(bon.zahlungen).toEqual([{ name: `Karte (${anbieter})`, betrag: 14_10 }]);
    expect(karten.abgebucht).toEqual([14_10]);
    // Noch einmal gefragt oder noch einmal geschickt: derselbe Beleg, keine zweite Belastung
    expect((await k.pruefe()).stand).toBe("bezahlt");
    expect((await starte(verkauf, k.id)).stand).toBe("bezahlt");
    expect(karten.abgebucht).toEqual([14_10]);
  });

  it("lässt nach einer abgelehnten Karte noch einmal oder bar bezahlen", async () => {
    const karten = await mitGeraet(anbieter);
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    karten.kunde = "abgelehnt";
    expect((await starte(verkauf)).stand).toBe("gescheitert");
    karten.kunde = "zahlt";
    expect((await starte(verkauf)).stand).toBe("bezahlt");
    await echterBeleg(l, verkauf);
    karten.kunde = "abgelehnt";
    const zweiter = await erfasse(l, [{ artikelId: l.brot }]);
    await starte(zweiter);
    await l.kasse.bezahle(lea.id, { vorgangId: zweiter, zahlart: "bar", summe: 4_20 }, l.jetzt);
    expect((await echterBeleg(l, zweiter)).zahlungen[0]!.name).toBe("Bar");
    expect(karten.abgebucht).toEqual([4_20]);
  });

  it("ändert am Verkauf nichts, solange der Kunde am Gerät zahlt", async () => {
    await mitGeraet(anbieter);
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    await starte(verkauf);
    const laeuft = "Am Kartengerät läuft gerade die Zahlung. Brich sie erst ab.";
    await expect(erfasse(l, [{ artikelId: l.kerze }], verkauf)).rejects.toThrow(laeuft);
    await expect(l.kasse.bezahle(lea.id, { vorgangId: verkauf, zahlart: "bar", summe: 4_20 }, l.jetzt)).rejects.toThrow(laeuft);
    await expect(l.kasse.bezahle(lea.id, { vorgangId: verkauf, zahlart: "karte", summe: 4_20 }, l.jetzt)).rejects.toThrow(laeuft);
    await expect(l.kasse.brichAb(lea.id, verkauf, l.jetzt)).rejects.toThrow(laeuft);
    await expect(starte(verkauf)).rejects.toThrow(laeuft);
    await expect(l.kasse.trenneKartengeraet(lea.id, l.kasseId)).rejects.toThrow("läuft noch eine Zahlung");
    expect((await l.kasse.laufenderVerkauf(verkauf)).kartenzahlung).not.toBeNull();
  });

  it("bricht am Gerät ab; hat der Kunde eben noch bezahlt, gilt die Zahlung", async () => {
    const karten = await mitGeraet(anbieter);
    const erster = await erfasse(l, [{ artikelId: l.brot }]);
    const a = await starte(erster);
    expect((await l.kasse.brichKartenzahlungAb(lea.id, a.id, l.jetzt)).stand).toBe("gescheitert");
    await l.kasse.brichAb(lea.id, erster, l.jetzt);
    const zweiter = await erfasse(l, [{ artikelId: l.brot }]);
    const b = await starte(zweiter);
    karten.zahle();
    expect((await l.kasse.brichKartenzahlungAb(lea.id, b.id, l.jetzt)).stand).toBe("bezahlt");
    await echterBeleg(l, zweiter);
    expect(karten.abgebucht).toEqual([4_20]);
  });

  it("meldet ein ausgeschaltetes Gerät, ohne dass etwas offen bleibt", async () => {
    const karten = await mitGeraet(anbieter);
    karten.geraet = "aus";
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    const k = await starte(verkauf);
    expect(k.stand).toBe("gescheitert");
    expect(k.hinweis).toContain(`${anbieter} lehnt ab`);
    await l.kasse.bezahle(lea.id, { vorgangId: verkauf, zahlart: "karte", summe: 4_20, ohneGeraet: "Gerät aus, Ersatzgerät benutzt" }, l.jetzt);
    await echterBeleg(l, verkauf);
  });

  it("bucht nicht, wenn ein anderer Betrag belastet wurde", async () => {
    const karten = await mitGeraet(anbieter);
    karten.zuviel = 1_00;
    karten.kunde = "zahlt";
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    const k = await starte(verkauf);
    expect(k.stand).toBe("unklar");
    expect(await belege()).toEqual([]);
  });

  it("macht nach einem Absturz mit derselben Zahlung weiter", async () => {
    const karten = await mitGeraet(anbieter);
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    const k = await starte(verkauf);
    karten.zahle();
    // Der Server war weg, als der Kunde bezahlt hat: Am nächsten Tag schließt die Kasse ab und fragt vorher nach
    stelle(l, "2027-01-05", "03:00");
    await l.kasse.schliesseVergessene(l.jetzt);
    expect((await l.kasse.pruefeKartenzahlung(lea.id, k.id, l.jetzt)).stand).toBe("bezahlt");
    await echterBeleg(l, verkauf);
    expect(karten.abgebucht).toEqual([4_20]);
  });
});

describe.skipIf(!testDatabaseUrl)("verlorene Antwort", () => {
  it("SumUp: fragt den Kassierer, und erst seine Antwort beendet den Verkauf", async () => {
    const karten = await mitGeraet("SumUp");
    karten.netz = "verloren";
    karten.kunde = "zahlt";
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    const k = await starte(verkauf);
    expect(k).toMatchObject({ stand: "unklar", hinweis: "Ob das Gerät den Betrag bekommen hat, ist unklar. Sieh auf das Gerät." });
    // Der Abschluss rät nicht
    stelle(l, "2027-01-05", "03:00");
    expect((await l.kasse.schliesseVergessene(l.jetzt))[0]!.fehler).toContain("Kartenzahlung offen");
    expect((await l.kasse.entscheideKartenzahlung(lea.id, { id: k.id, bezahlt: true }, l.jetzt)).stand).toBe("bezahlt");
    await echterBeleg(l, verkauf);
    const [row] = await l.sql<
      { stand: string; entschieden_von: string }[]
    >`select stand, entschieden_von from openbuch_ladenkasse_kartenzahlungen where id = ${k.id}`;
    expect(row).toEqual({ stand: "bezahlt", entschieden_von: lea.id });
  });

  it("Stripe: sieht selbst nach, was am Gerät geschehen ist", async () => {
    const karten = await mitGeraet("Stripe");
    karten.netz = "verloren";
    karten.kunde = "zahlt";
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    expect((await starte(verkauf)).stand).toBe("bezahlt");
    await echterBeleg(l, verkauf);
    expect(karten.abgebucht).toEqual([4_20]);
  });

  it("ohne Netz bleibt alles offen; weiß es der Anbieter später besser, gilt seine Antwort", async () => {
    const karten = await mitGeraet("SumUp");
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    const k = await starte(verkauf);
    karten.zahle();
    karten.netz = "weg";
    expect((await k.pruefe()).stand).toBe("unklar");
    karten.netz = "ok";
    expect((await l.kasse.entscheideKartenzahlung(lea.id, { id: k.id, bezahlt: false }, l.jetzt)).stand).toBe("bezahlt");
    await echterBeleg(l, verkauf);
  });
});

describe.skipIf(!testDatabaseUrl)("einrichten", () => {
  it("koppelt ein SumUp-Gerät mit dem Code auf seinem Bildschirm", async () => {
    const neu = await l.kasse.koppleKartengeraet({ zugang: SUMUP_TESTZUGANG, code: KOPPLUNGSCODE.toLowerCase(), name: "Solo Markt" });
    expect(neu.at(-1)).toEqual({ id: "rdr_TEST2", name: "Solo Markt", umgebung: "echt", hinweis: "Das Gerät bestätigt die Kopplung noch." });
    await expect(l.kasse.koppleKartengeraet({ zugang: SUMUP_TESTZUGANG, code: "ABCDEFGH", name: "Solo" })).rejects.toThrow("SumUp lehnt ab (404)");
    await expect(l.kasse.sucheKartengeraete({ ...SUMUP_TESTZUGANG, schluessel: "sup_sk_falschfalsch" })).rejects.toThrow("SumUp nimmt den Schlüssel nicht an");
  });

  it("nimmt an der echten Kasse kein Testgerät, auch nicht an der Datenbank vorbei", async () => {
    await eroeffne(l);
    offen.karten.umgebung = "test";
    const zugang = stripeTestzugang(false);
    await expect(l.kasse.verbindeKartengeraet(lea.id, { kasseId: l.kasseId, geraet: STRIPE_GERAET, zugang }, l.jetzt)).rejects.toThrow(
      "Eine echte Kasse braucht ein echtes Gerät.",
    );
    await expect(
      l.sql`insert into openbuch_ladenkasse_kartengeraete (kasse_id, anbieter, umgebung, name, geraet, ciphertext, created_by) values (${l.kasseId}, 'stripe', 'test', 'x', 'y', '\\x00', 'x')`,
    ).rejects.toThrow("eine echte Kasse nimmt kein Testgerät");
  });

  it("vergisst den Schlüssel beim Trennen und lässt danach den Kassierer tippen", async () => {
    await mitGeraet("Stripe");
    await l.kasse.trenneKartengeraet(lea.id, l.kasseId, l.jetzt);
    const [row] = await l.sql<{ ciphertext: Buffer | null }[]>`select ciphertext from openbuch_ladenkasse_kartengeraete`;
    expect(row!.ciphertext).toBeNull();
    expect(await l.kasse.geraetDerKasse(l.kasseId)).toBeUndefined();
    const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
    await expect(starte(verkauf)).rejects.toThrow("Zu dieser Kasse gehört kein Kartengerät.");
  });

  it("gibt den Schlüssel in keiner Protokollzeile preis", async () => {
    await mitGeraet("SumUp");
    const rows = await l.sql<{ alles: string }[]>`select to_jsonb(a)::text as alles from audit_log a where table_name = 'openbuch_ladenkasse_kartengeraete'`;
    expect(rows.length).toBeGreaterThan(0);
    for (const { alles } of rows) expect(alles).not.toContain('ciphertext": "\\\\x');
  });
});

it.skipIf(!testDatabaseUrl)("die Datenbank lässt keinen Beleg neben einer belasteten Karte zu", async () => {
  const karten = await mitGeraet("SumUp");
  const verkauf = await erfasse(l, [{ artikelId: l.brot }]);
  const k = await starte(verkauf);
  const bar = () =>
    l.sql`insert into openbuch_ladenkasse_zahlversuche (vorgang_id, ergebnis, summe, zahlungen, vorgangsdaten, beendet_am, created_by)
      values (${verkauf}, 'beleg', 420, '[{"art":"Bar","name":"Bar","betrag":420}]', 'x', now(), 'x')`;
  await expect(bar()).rejects.toThrow("läuft eine Kartenzahlung");
  karten.zahle();
  await l.sql`update openbuch_ladenkasse_kartenzahlungen set stand = 'bezahlt', beendet_am = now() where id = ${k.id}`;
  await expect(bar()).rejects.toThrow("läuft eine Kartenzahlung");
  await expect(l.sql`update openbuch_ladenkasse_kartenzahlungen set stand = 'gescheitert' where id = ${k.id}`).rejects.toThrow("steht fest");
  await k.pruefe();
  await echterBeleg(l, verkauf);
});
