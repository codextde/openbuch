import { describe, expect, it } from "vitest";
import { type BankAbgang, type BelegZurZahlung, zahlungenZuBelegen } from "./zahlung-zum-beleg.ts";

/* Die Regel „gehört diese Abbuchung zu diesem Beleg?“ als Tabelle. Alle Angaben sind erfunden, Beträge in Cent */

const BUERO = "DE02120300000000202051";
const ANDERE = "DE75512108001245126199";
const REF = "HABEN-00112233AABBCCDD";
const REF2 = "HABEN-99887766FFEEDDCC";
const KENNUNG = "DE98ZZZ09999999999";

const ab = (id: string, teil: Partial<BankAbgang> = {}): BankAbgang => ({
  ...{ id, tag: "2026-09-17", betrag: 11_900, kontoId: "k1", name: "Büro GmbH", iban: BUERO, purpose: "Danke", endToEndId: null, bankReference: null },
  ...teil,
});
const beleg = (id: string, teil: Partial<BelegZurZahlung> = {}): BelegZurZahlung => {
  const datum = teil.datum === undefined ? "2026-09-10" : teil.datum;
  return { id, nummern: [id], name: "Büro GmbH", ibans: [BUERO], datum, ab: datum ?? "2026-09-10", betraege: [11_900], ueberweisungen: [], ...teil };
};
/** Mit OpenBuch überwiesen, vom Konto k1 am 16.09. */
const ueberwiesen = (referenz = REF, betrag = 11_900, teil: Partial<BelegZurZahlung["ueberweisungen"][number]> = {}) => ({
  ...{ referenz, betrag, kontoId: "k1", ab: "2026-09-16", gefunden: false },
  ...teil,
});
const mit = (id: string, teil: Partial<BelegZurZahlung> = {}) => beleg(id, { betraege: [], ueberweisungen: [ueberwiesen()], ...teil });
const miete = (monat: string, teil: Partial<BelegZurZahlung> = {}) =>
  beleg(`M${monat}`, { nummern: [], name: "Haus Verwaltung", ibans: [ANDERE], datum: `2026-${monat}-01`, betraege: [100_000], ...teil });
const mietabgang = (id: string, tag: string, teil: Partial<BankAbgang> = {}) =>
  ab(id, { tag, betrag: 100_000, name: "Haus Verwaltung", iban: ANDERE, purpose: "Miete", ...teil });

type Vorwissen = NonNullable<Parameters<typeof zahlungenZuBelegen>[2]>;
type Fall = [name: string, abgaenge: BankAbgang[], belege: BelegZurZahlung[], erwartet: Record<string, string>, vorwissen?: Vorwissen];

const sicher: Fall[] = [
  [
    "die Referenz der eigenen Überweisung, auch mit fremder IBAN und falschem Zweck",
    [ab("d", { endToEndId: REF, iban: ANDERE, purpose: "R-99" })],
    [mit("R-77")],
    { d: "sicher R-77" },
  ],
  ["die Referenz im Verwendungszweck", [ab("d", { purpose: `EREF: ${REF} SVWZ: Danke` })], [mit("R-77")], { d: "sicher R-77" }],
  ["Runde 2, A: mit dem GiroCode bezahlt, IBAN und Nummer passen", [ab("d", { purpose: "R-77" })], [beleg("R-77")], { d: "sicher R-77" }],
  ["die Nummer anders geschrieben", [ab("d", { purpose: "Rechnung 2026 77" })], [beleg("a", { nummern: ["RE-2026-0077"] })], { d: "sicher a" }],
  ["die erste Rate nennt die Nummer, der Betrag ist ein anderer", [ab("d", { betrag: 5_000, purpose: "R-77 Rate 1" })], [beleg("R-77")], { d: "sicher R-77" }],
  ["mit Gutschrift verrechnet", [ab("d", { betrag: 10_000, purpose: "R-77 abzgl. Gutschrift G-5" })], [beleg("R-77")], { d: "sicher R-77" }],
  [
    "zwei Rechnungen eines Tages, jede mit ihrer Nummer",
    [ab("d1", { purpose: "A-2" }), ab("d2", { purpose: "A-1" })],
    [beleg("A-1"), beleg("A-2")],
    { d1: "sicher A-2", d2: "sicher A-1" },
  ],
  [
    "zwei Rechnungen in einer Zahlung",
    [ab("d", { betrag: 16_900, purpose: "R-77, R-78" })],
    [beleg("R-77"), beleg("R-78", { betraege: [5_000] })],
    { d: "sicher R-77+R-78" },
  ],
  [
    "die Person hat Ja gesagt, obwohl nichts passt",
    [ab("d", { betrag: 1, iban: null })],
    [beleg("R-77")],
    { d: "sicher R-77" },
    { antworten: [{ abgang: "d", beleg: "R-77", gehoert: true }] },
  ],
  [
    "Runde 2, C: die Referenz von A-1 kommt zuerst und hängt nicht an A-2",
    [ab("d", { endToEndId: REF })],
    [mit("A-2", { ueberweisungen: [ueberwiesen(REF2)] }), mit("A-1")],
    { d: "sicher A-1" },
  ],
  [
    "ein Foto ohne Nummer und dieselbe Rechnung aus der E-Mail sind eine",
    [ab("d", { purpose: "R-77" })],
    [beleg("foto", { nummern: [] }), beleg("R-77")],
    { d: "sicher foto=R-77" },
  ],
  [
    "Runde 3, 2: Der Lieferant zieht mit bekannter Gläubiger-ID von einer anderen IBAN ein",
    [ab("d", { iban: ANDERE, glaeubiger: KENNUNG })],
    [beleg("R-77", { glaeubiger: [KENNUNG] })],
    { d: "sicher R-77" },
  ],
  [
    "bekannte Gläubiger-ID und die Nummer, eine Rate",
    [ab("d", { iban: ANDERE, name: "Zahldienst", glaeubiger: KENNUNG, betrag: 5_000, purpose: "R-77" })],
    [beleg("R-77", { glaeubiger: [KENNUNG] })],
    { d: "sicher R-77" },
  ],
  [
    "zwei gleiche Raten mit der Nummer",
    [ab("d1", { betrag: 5_950, purpose: "R-77" }), ab("d2", { betrag: 5_950, purpose: "R-77", tag: "2026-10-17" })],
    [beleg("R-77")],
    { d1: "sicher R-77", d2: "sicher R-77" },
  ],
];

const wahrscheinlich: Fall[] = [
  ["IBAN und Betrag, ohne Nummer im Zweck", [ab("d")], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  ["mit Skonto bezahlt", [ab("d", { betrag: 11_662 })], [beleg("R-77", { betraege: [11_900, 11_662] })], { d: "wahrscheinlich R-77" }],
  ["am Tag des Belegs", [ab("d", { tag: "2026-09-10" })], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  ["mit OpenBuch überwiesen, die Bank nennt weder Referenz noch IBAN", [ab("d", { iban: null, name: "" })], [mit("R-77")], { d: "wahrscheinlich R-77" }],
  ["die Bank nennt keine IBAN, aber den Namen", [ab("d", { iban: null })], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  [
    "am Beleg ist keine IBAN bekannt, Name, Nummer und Betrag passen",
    [ab("d", { purpose: "R-77" })],
    [beleg("R-77", { ibans: [] })],
    { d: "wahrscheinlich R-77" },
  ],
  [
    "Raten ohne Nummer, als zwei Überweisungen",
    [ab("d1", { betrag: 5_000 }), ab("d2", { betrag: 6_900 })],
    [mit("foto", { nummern: [], ueberweisungen: [ueberwiesen(REF, 5_000), ueberwiesen(REF2, 6_900)] })],
    { d1: "wahrscheinlich foto", d2: "wahrscheinlich foto" },
  ],
  [
    "zwei gleiche Überweisungen ohne Nummer: Die erste Abbuchung gehört zur älteren",
    [ab("d1"), ab("d2", { tag: "2026-09-19" })],
    [
      mit("f2", { nummern: [], datum: "2026-09-12", ueberweisungen: [ueberwiesen(REF2, 11_900, { ab: "2026-09-17" })] }),
      mit("f1", { nummern: [], datum: "2026-09-10" }),
    ],
    { d1: "wahrscheinlich f1", d2: "wahrscheinlich f2" },
  ],
  [
    "mit OpenBuch überwiesen geht vor einem gleichen Beleg, der noch offen ist",
    [ab("d")],
    [beleg("f2", { nummern: [], datum: "2026-09-12" }), mit("f1", { nummern: [] })],
    { d: "wahrscheinlich f1" },
  ],
  [
    "die Miete: jede Abbuchung zu ihrem Monat",
    [mietabgang("s", "2026-09-02"), mietabgang("o", "2026-10-02")],
    [miete("09"), miete("10")],
    { s: "wahrscheinlich M09", o: "wahrscheinlich M10" },
  ],
  [
    "Runde 2, C: Miete 09 bezahlt und ungebucht; die späteren Abbuchungen sind frei",
    [mietabgang("s", "2026-09-02"), mietabgang("o", "2026-10-02"), mietabgang("n", "2026-11-02")],
    [miete("09")],
    { s: "wahrscheinlich M09" },
  ],
  [
    "Runde 2, F: zwei Überweisungen als eine Summe",
    [ab("d", { betrag: 16_900, iban: null, name: "", purpose: "SAMMLER" })],
    [mit("S-1"), mit("S-2", { ueberweisungen: [ueberwiesen(REF2, 5_000)] })],
    { d: "wahrscheinlich S-1+S-2" },
    { sammler: [{ kontoId: "k1", summe: 16_900, ab: "2026-09-16", belege: ["S-1", "S-2"] }] },
  ],
];

/** Runde 3, 2: Der Lieferant zieht von einer anderen IBAN ein, oder am Beleg steht keine */
const ohneGleicheIban: Fall[] = [
  ["Name, Nummer und Betrag", [ab("d", { iban: ANDERE, purpose: "Rechnung R-77" })], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  ["Name und Betrag", [ab("d", { iban: ANDERE })], [beleg("R-77")], { d: "wahrscheinlich R-77" }],
  ["am Beleg keine IBAN, Name und Betrag", [ab("d")], [beleg("R-77", { ibans: [] })], { d: "wahrscheinlich R-77" }],
  [
    "Nummer und Betrag, eingezogen von jemand anderem",
    [ab("d", { iban: ANDERE, name: "Zahldienst", purpose: "re 77" })],
    [beleg("R-77")],
    { d: "wahrscheinlich R-77" },
  ],
  [
    "Nummer und Betrag mit Skonto",
    [ab("d", { iban: ANDERE, betrag: 11_662, purpose: "R-77" })],
    [beleg("R-77", { betraege: [11_900, 11_662] })],
    { d: "wahrscheinlich R-77" },
  ],
  [
    "die Bank kürzt den Namen und schreibt Umlaute aus",
    [ab("d", { iban: ANDERE, name: "BUERO" })],
    [beleg("R-77", { name: "Büro Technik GmbH" })],
    { d: "wahrscheinlich R-77" },
  ],
  [
    "im Voraus bezahlt, die Nummer stand im Angebot",
    [ab("d", { iban: ANDERE, tag: "2026-09-01", purpose: "R-77" })],
    [beleg("R-77")],
    { d: "wahrscheinlich R-77" },
  ],
  [
    "die Gläubiger-ID kennt OpenBuch, der Name ist ein anderer",
    [ab("d", { iban: ANDERE, name: "Zahldienst", glaeubiger: KENNUNG })],
    [beleg("R-77", { glaeubiger: [KENNUNG] })],
    { d: "wahrscheinlich R-77" },
  ],
  [
    "zwei Rechnungen eines Tages: Die Nummer entscheidet",
    [ab("d", { iban: ANDERE, purpose: "A-2" })],
    [beleg("A-1"), beleg("A-2")],
    { d: "wahrscheinlich A-2" },
  ],
  ["zwei Rechnungen eines Tages, keine genannt", [ab("d", { iban: ANDERE })], [beleg("A-1"), beleg("A-2")], { d: "mehrdeutig A-1=A-2" }],
  [
    "geht sie an die IBAN einer Rechnung, zählt die mit einer anderen nicht",
    [ab("d")],
    [beleg("A-1"), beleg("A-2", { ibans: [ANDERE] })],
    { d: "wahrscheinlich A-1" },
  ],
  ["am letzten Tag der Frist", [ab("d", { iban: ANDERE, tag: "2026-10-24" })], [beleg("R-77", { bis: "2026-10-24" })], { d: "wahrscheinlich R-77" }],
  ["lange nach der Fälligkeit reicht der Name nicht", [ab("d", { iban: ANDERE, tag: "2026-10-25" })], [beleg("R-77", { bis: "2026-10-24" })], {}],
  [
    "die Nummer reicht auch dann",
    [ab("d", { iban: ANDERE, tag: "2026-12-25", purpose: "R-77" })],
    [beleg("R-77", { bis: "2026-10-24" })],
    { d: "wahrscheinlich R-77" },
  ],
  ["dieselbe IBAN auch", [ab("d", { tag: "2026-12-25" })], [beleg("R-77", { bis: "2026-10-24" })], { d: "wahrscheinlich R-77" }],
  ["anderer Name, keine Nummer", [ab("d", { iban: ANDERE, name: "Tankstelle" })], [beleg("R-77")], {}],
  ["ein gemeinsames Wort ist nicht derselbe Lieferant", [ab("d", { iban: ANDERE, name: "Stadtwerke Süd" })], [beleg("R-77", { name: "Stadtwerke Nord" })], {}],
  ["gleicher Name, aber die Nummer einer anderen Rechnung", [ab("d", { iban: ANDERE, purpose: "R-78" })], [beleg("R-77")], {}],
  ["die Nummer mit einem anderen Betrag", [ab("d", { iban: ANDERE, betrag: 5_000, purpose: "R-77" })], [beleg("R-77")], {}],
];

const bezahlt = (id: string, teil: Partial<BelegZurZahlung> = {}) => beleg(id, { betraege: [], bezahlt: [{ tag: "2026-09-12", betrag: 11_900 }], ...teil });

/** Runde 3, 3: Eine Rechnung ist bezahlt, und dasselbe Geld geht noch einmal ab */
const zweimal: Fall[] = [
  ["die gebuchte Rechnung ist bezahlt", [ab("d", { purpose: "R-77" })], [bezahlt("R-77")], { d: "doppelt R-77 seit 2026-09-12" }],
  ["von einer anderen IBAN, gleicher Name", [ab("d", { iban: ANDERE, purpose: "Rechnung R-77" })], [bezahlt("R-77")], { d: "doppelt R-77 seit 2026-09-12" }],
  [
    "vor dem Buchen: Die erste wartet auf den Beleg, die zweite ist eine zu viel",
    [ab("d1", { purpose: "R-77" }), ab("d2", { purpose: "R-77", tag: "2026-09-20" })],
    [beleg("R-77")],
    { d1: "sicher R-77", d2: "doppelt R-77 seit 2026-09-17" },
  ],
  [
    "mit OpenBuch überwiesen, und der Lieferant zieht trotzdem ein: Zu viel ist sein Einzug, auch wenn er früher kommt",
    [ab("einzug", { iban: ANDERE, purpose: "R-77" }), ab("d", { endToEndId: REF, tag: "2026-09-18" })],
    [mit("R-77")],
    { d: "sicher R-77", einzug: "doppelt R-77 seit 2026-09-18" },
  ],
  [
    "eine zweite Überweisung aus OpenBuch",
    [ab("d", { endToEndId: REF })],
    [bezahlt("R-77", { ueberweisungen: [ueberwiesen()] })],
    { d: "doppelt R-77 seit 2026-09-12" },
  ],
  [
    "dieselbe Rechnung liegt noch als Foto da",
    [ab("d", { purpose: "R-77" })],
    [bezahlt("mail", { nummern: ["R-77"] }), beleg("R-77")],
    { d: "doppelt mail=R-77 seit 2026-09-12" },
  ],
  [
    "in Raten bezahlt, eine Rate kommt noch einmal",
    [ab("d", { betrag: 5_000, purpose: "R-77" })],
    [
      bezahlt("R-77", {
        bezahlt: [
          { tag: "2026-09-12", betrag: 5_000 },
          { tag: "2026-10-12", betrag: 6_900 },
        ],
      }),
    ],
    { d: "doppelt R-77 seit 2026-10-12" },
  ],
  ["ohne Nummer ist es die nächste Miete", [ab("d", { tag: "2026-10-02" })], [bezahlt("R-77")], {}],
  ["eine Vertragsnummer nennt keine Rechnung", [ab("d", { purpose: "V-4711" })], [bezahlt("a", { nummern: [] })], {}],
  ["ein anderer Betrag", [ab("d", { betrag: 5_000, purpose: "R-77" })], [bezahlt("R-77")], {}],
  ["eine andere Nummer", [ab("d", { purpose: "R-78" })], [bezahlt("R-77")], {}],
  ["ein anderer Lieferant mit derselben Nummer", [ab("d", { iban: ANDERE, name: "Tankstelle", purpose: "R-77" })], [bezahlt("R-77")], {}],
  ["die Person hat Nein gesagt", [ab("d", { purpose: "R-77" })], [bezahlt("R-77")], {}, { antworten: [{ abgang: "d", beleg: "R-77", gehoert: false }] }],
];

/** Die Miete unter MV-12: Der Beleg vom 01.09. ist bezahlt, jede Abbuchung nennt dieselbe Nummer */
const mv = (teil: Partial<BelegZurZahlung> = {}) =>
  miete("09", { nummern: ["MV-12"], betraege: [], frist: "2026-09-15", bezahlt: [{ tag: "2026-09-02", betrag: 100_000, abgang: "s" }], ...teil });
const rate = (id: string, tag: string, teil: Partial<BankAbgang> = {}) => mietabgang(id, tag, { purpose: "Miete MV-12", ...teil });

/** Runde 4, 1: dieselbe Nummer jeden Monat. Die Regel bucht weiter; gefragt wird nach einer zweiten Zahlung für dasselbe */
const jedenMonat: Fall[] = [
  ["die Miete des nächsten Monats", [rate("o", "2026-10-02")], [mv()], {}],
  ["und der Monate danach", [rate("o", "2026-10-02"), rate("n", "2026-11-02"), rate("d", "2026-12-01")], [mv()], {}],
  ["sie ging im selben Monat noch einmal ab", [rate("x", "2026-09-28")], [mv()], { x: "doppelt M09 seit 2026-09-02" }],
  [
    "oder wenige Tage später im nächsten",
    [rate("x", "2026-10-01")],
    [mv({ bezahlt: [{ tag: "2026-09-28", betrag: 100_000 }] })],
    { x: "doppelt M09 seit 2026-09-28" },
  ],
  [
    "im November zweimal: Zu viel ist die zweite, bezahlt ist seit der ersten",
    [rate("o", "2026-10-02"), rate("n", "2026-11-02"), rate("x", "2026-11-05")],
    [mv()],
    { x: "doppelt M09 seit 2026-11-02" },
  ],
  [
    "die früheren Monate sind längst gebucht",
    [rate("n", "2026-11-02"), rate("x", "2026-11-05")],
    [mv()],
    { x: "doppelt M09 seit 2026-11-02" },
    { daneben: [rate("s", "2026-09-02"), rate("o", "2026-10-02")] },
  ],
  [
    "Zahltag ist der Letzte, ein Wochenende schiebt ihn: zwei Raten in einem Monat",
    [rate("o", "2026-11-02"), rate("n", "2026-11-30")],
    [mv({ bezahlt: [{ tag: "2026-09-30", betrag: 100_000 }] })],
    {},
  ],
  [
    "in der Frist der einen Rechnung, von Hand früh bezahlt",
    [rate("x", "2026-10-07")],
    [mv({ frist: "2026-10-15" })],
    { x: "doppelt M09 seit 2026-09-02" },
    { daneben: [rate("s", "2026-09-02")] },
  ],
  ["nach der Frist ist es die nächste Rate", [rate("o", "2026-10-16")], [mv({ frist: "2026-10-15" })], {}],
  [
    "in der Frist, aber die Nummer kam schon in einem anderen Monat",
    [rate("o", "2026-10-07")],
    [mv({ frist: "2026-10-15" })],
    {},
    { daneben: [rate("a", "2026-08-03")] },
  ],
  ["in der Frist, aber der Beleg gilt für mehrere Monate", [rate("o", "2026-10-02")], [mv({ frist: "2026-10-15", laufend: true })], {}],
  [
    "der Beleg gilt für mehrere Monate, und sie kommt nach drei Tagen wieder",
    [rate("x", "2026-09-05")],
    [mv({ laufend: true })],
    { x: "doppelt M09 seit 2026-09-02" },
  ],
  [
    "derselbe Betrag unter einer anderen Nummer sagt über diese nichts",
    [rate("x", "2026-10-07")],
    [mv({ frist: "2026-10-15" })],
    { x: "doppelt M09 seit 2026-09-02" },
    { daneben: [rate("a", "2026-08-03", { purpose: "Miete MV-13" }), rate("b", "2026-08-03", { name: "Tankstelle", iban: null })] },
  ],
  [
    "jede Woche: Nach „Anders zuordnen“ fragt OpenBuch zu dieser Nummer nicht noch einmal",
    [rate("b", "2026-09-16")],
    [mv()],
    {},
    { daneben: [rate("a", "2026-09-09")], antworten: [{ abgang: "a", beleg: "M09", gehoert: false }] },
  ],
  [
    "der Beleg ist noch nicht gebucht: Die erste wartet, die nächsten Monate nicht",
    [rate("s", "2026-09-02"), rate("o", "2026-10-02"), rate("n", "2026-11-02")],
    [miete("09", { nummern: ["MV-12"], frist: "2026-09-15" })],
    { s: "sicher M09" },
  ],
  [
    "den Vertrag gibt es schon länger: Der Beleg bekommt die Zahlung seines Monats, nicht die älteste",
    [rate("j", "2026-07-02"), rate("a", "2026-08-03"), rate("s", "2026-09-02"), rate("o", "2026-10-02")],
    [miete("09", { nummern: ["MV-12"], frist: "2026-09-15" })],
    { s: "sicher M09" },
  ],
  [
    "im Voraus bezahlt und kurz darauf eingezogen: Eine von beiden ist zu viel",
    [rate("v", "2026-08-28"), rate("s", "2026-09-10")],
    [miete("09", { nummern: ["MV-12"], frist: "2026-09-15" })],
    { s: "sicher M09", v: "doppelt M09 seit 2026-09-10" },
  ],
];

/** Runde 4, 2: Ein Zahlungsdienst zieht ein, und nur der Zweck nennt den Lieferanten */
const canva = (teil: Partial<BelegZurZahlung> = {}) => beleg("CV-88", { name: "Canva Pty Ltd", ibans: [], betraege: [1_190], bis: "2026-10-24", ...teil });
const dienst = (teil: Partial<BankAbgang> = {}) => ab("d", { betrag: 1_190, name: "PayPal Europe", iban: ANDERE, purpose: "Ihr Einkauf bei Canva", ...teil });
const zahlungsdienst: Fall[] = [
  ["PayPal", [dienst()], [canva()], { d: "wahrscheinlich CV-88" }],
  ["PayPal mit seiner Nummer davor", [dienst({ purpose: "1034567890 PP.6793.PP . CANVA, Ihr Einkauf bei CANVA" })], [canva()], { d: "wahrscheinlich CV-88" }],
  ["Klarna", [dienst({ name: "Klarna Bank AB", purpose: "Canva 20260917" })], [canva()], { d: "wahrscheinlich CV-88" }],
  ["Stripe auf der Kreditkarte", [dienst({ name: "STRIPE", iban: null, purpose: "CANVA* I04321-77 SYDNEY" })], [canva()], { d: "wahrscheinlich CV-88" }],
  ["Amazon Pay", [dienst({ name: "AMAZON PAYMENTS EUROPE S.C.A.", purpose: "302-1234567-7654321 canva.com" })], [canva()], { d: "wahrscheinlich CV-88" }],
  [
    "der Dienst nennt nur den Anfang des Namens",
    [dienst({ purpose: "Ihr Einkauf bei Zoom, 1034567890" })],
    [canva({ name: "Zoom Video Communications, Inc." })],
    { d: "wahrscheinlich CV-88" },
  ],
  [
    "der Lieferant heißt auf der Rechnung mit Land",
    [dienst({ purpose: "GOOGLE*WORKSPACE" })],
    [canva({ name: "Google Ireland Limited" })],
    { d: "wahrscheinlich CV-88" },
  ],
  ["der Zweck nennt einen anderen", [dienst({ purpose: "Ihr Einkauf bei Stadtwerke Süd" })], [canva({ name: "Stadtwerke Nord" })], {}],
  ["der Zweck nennt niemanden", [dienst({ purpose: "Abbuchung 1034567890" })], [canva()], {}],
  ["anderer Betrag", [dienst({ betrag: 1_290 })], [canva()], {}],
  ["lange nach der Fälligkeit", [dienst({ tag: "2026-10-25" })], [canva()], {}],
  ["zwei Rechnungen dieses Lieferanten", [dienst()], [canva(), canva({ id: "CV-89", nummern: ["CV-89"] })], { d: "mehrdeutig CV-88=CV-89" }],
  ["zwei Lieferanten über denselben Betrag", [dienst()], [canva(), canva({ id: "Z-1", nummern: ["Z-1"], name: "Zoom" })], { d: "wahrscheinlich CV-88" }],
  [
    "das eigene PayPal-Konto liegt in OpenBuch: Bezahlt hat die Buchung dort",
    [
      dienst({ eigenerDienst: true, purpose: "Ihr Einkauf bei Canva CV-88" }),
      ab("pp", { betrag: 1_190, kontoId: "paypal", name: "Canva", iban: null, tag: "2026-09-18" }),
    ],
    [canva()],
    { pp: "wahrscheinlich CV-88" },
  ],
  [
    "schon bezahlt und noch einmal eingezogen",
    [dienst({ purpose: "Ihr Einkauf bei Canva CV-88" })],
    [canva({ betraege: [], bezahlt: [{ tag: "2026-09-12", betrag: 1_190 }] })],
    { d: "doppelt CV-88 seit 2026-09-12" },
  ],
];

const nichts: Fall[] = [
  ["anderer Betrag", [ab("d", { betrag: 11_800 })], [beleg("R-77")], {}],
  ["älter als der Beleg", [ab("d", { tag: "2026-09-09" })], [beleg("R-77")], {}],
  ["nennt die Nummer einer Rechnung, die OpenBuch nicht kennt", [ab("d", { purpose: "R-78" })], [beleg("R-77")], {}],
  ["dieselbe Nummer, aber lange vor dem Beleg", [ab("d", { tag: "2025-01-10", purpose: "R-77" })], [beleg("R-77")], {}],
  ["nennt eine andere Rechnung mit dem Wort davor", [ab("d", { purpose: "Rechnung 4712" })], [beleg("a", { nummern: ["4711"] })], {}],
  ["nennt die Referenz einer Überweisung, die zu keinem dieser Belege gehört", [ab("d", { endToEndId: REF2, purpose: "R-77" })], [beleg("R-77")], {}],
  ["mit OpenBuch überwiesen, aber von einem anderen Konto abgebucht", [ab("d", { kontoId: "k2" })], [mit("R-77")], {}],
  ["ohne IBAN und mit anderem Namen", [ab("d", { iban: null, name: "Tankstelle" })], [beleg("R-77")], {}],
  ["die Person hat Nein gesagt", [ab("d", { purpose: "R-77" })], [beleg("R-77")], {}, { antworten: [{ abgang: "d", beleg: "R-77", gehoert: false }] }],
  [
    "eine Summe, die zu zwei Dateien passt",
    [ab("d", { betrag: 16_900, iban: null, name: "" })],
    [mit("S-1")],
    {},
    {
      sammler: [
        { kontoId: "k1", summe: 16_900, ab: "2026-09-16", belege: ["S-1"] },
        { kontoId: "k1", summe: 16_900, ab: "2026-09-16", belege: ["S-3"] },
      ],
    },
  ],
];

const mehrere: Fall[] = [
  ["zwei Rechnungen eines Tages, die Abbuchung nennt keine", [ab("d")], [beleg("A-1"), beleg("A-2")], { d: "mehrdeutig A-1=A-2" }],
  ["Runde 2, C: Miete 09 und 10 offen, die Abbuchung für 09 fehlt", [mietabgang("o", "2026-10-02")], [miete("09"), miete("10")], { o: "mehrdeutig M09=M10" }],
  [
    "Runde 2, E: zwei Fotos ohne Nummer, laut Person zwei Rechnungen",
    [ab("d")],
    [beleg("f1", { nummern: [] }), beleg("f2", { nummern: [] })],
    { d: "mehrdeutig f1=f2" },
    { verschiedene: [["f2", "f1"]] },
  ],
];

const text = (z: { art: string; belege: readonly string[]; zusammen: boolean; bezahltAm?: string }) =>
  `${z.art} ${z.belege.join(z.zusammen ? "+" : "=")}${z.bezahltAm ? ` seit ${z.bezahltAm}` : ""}`;

describe("zahlungenZuBelegen", () => {
  describe.each([
    ["sicher", sicher],
    ["wahrscheinlich", wahrscheinlich],
    ["ohne gleiche IBAN", ohneGleicheIban],
    ["doppelt", zweimal],
    ["jeden Monat dieselbe Nummer", jedenMonat],
    ["über einen Zahlungsdienst", zahlungsdienst],
    ["nichts", nichts],
    ["mehrdeutig", mehrere],
  ])("%s", (_, faelle) => {
    it.each(faelle)("%s", (_name, abgaenge, belege, erwartet, vorwissen) => {
      const ergebnis = zahlungenZuBelegen(abgaenge, belege, vorwissen);
      expect(Object.fromEntries([...ergebnis].map(([id, z]) => [id, text(z)]))).toEqual(erwartet);
      // Die Reihenfolge, in der die Datenbank liefert, ändert nichts daran, wohin eine Abbuchung gehört
      const umgekehrt = zahlungenZuBelegen(abgaenge.toReversed(), belege, vorwissen);
      expect([...umgekehrt].map(([id, z]) => `${id} ${text(z)}`).sort()).toEqual([...ergebnis].map(([id, z]) => `${id} ${text(z)}`).sort());
    });
  });

  it("bleibt bei 1.000 Belegen und 1.000 Abbuchungen eines Lieferanten schnell", () => {
    const n = 1_000;
    const belege = Array.from({ length: n }, (_, i) => beleg(`R-${1_000 + i}`, { betraege: [10_000 + i] }));
    const abgaenge = Array.from({ length: n }, (_, i) => ab(`d${i}`, { betrag: 10_000 + i }));
    const start = performance.now();
    expect(zahlungenZuBelegen(abgaenge, belege).size).toBe(n);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
