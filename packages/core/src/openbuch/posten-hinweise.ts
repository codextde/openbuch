import { type Cents, formatEuro } from "../money.ts";
import type { Kontenrahmen } from "../kontenplan.ts";
import { addMonthsAnchored } from "../recurring.ts";
import { POSTEN_ARTEN, type PostenArt, type PostenKontierung, postenKonto } from "./posten.ts";

/* Hinweise zu sonstigen Posten: was am Stichtag geklärt sein will und was bei Darlehen von und an Gesellschafter gilt. Nichts davon sperrt */

export interface PostenStichtag {
  art: PostenArt;
  bezeichnung: string;
  beginn: string;
  ende: string | null;
  /** Positiv: der Betrieb schuldet; negativ: er bekommt */
  bestand: Cents;
}

/** Fremdes Geld geht meist binnen Wochen weiter; danach lohnt die Frage, ob es wirklich durchläuft */
const DURCHLAUFEND_MONATE = 3;

const tag = (iso: string) => iso.split("-").reverse().join(".");

/** Was an einem offenen Posten auffällt; null = nichts */
export function postenAuffaellig({ art, beginn, ende, bestand }: PostenStichtag, stichtag: string): string | null {
  if (bestand === 0) return null;
  const { seite } = POSTEN_ARTEN[art];
  if ((seite === "verbindlichkeit" && bestand < 0) || (seite === "forderung" && bestand > 0))
    return `${formatEuro(Math.abs(bestand))} mehr zurückgezahlt als offen war`;
  if (ende && ende < stichtag) return `Sollte seit dem ${tag(ende)} ausgeglichen sein`;
  if (art === "durchlaufend" && addMonthsAnchored(beginn, DURCHLAUFEND_MONATE, Number(beginn.slice(8))) < stichtag)
    return `Läuft seit dem ${tag(beginn)} durch, ohne ausgeglichen zu sein`;
  return null;
}

/** Offene Posten am Bilanzstichtag, die vor dem Abschluss einen Blick brauchen, als ganzer Satz */
export const postenZumStichtag = (posten: readonly PostenStichtag[], stichtag: string): string[] =>
  posten.flatMap((p) => {
    const auffaellig = postenAuffaellig(p, stichtag);
    return auffaellig ? [`${p.bezeichnung}: ${auffaellig}.`] : [];
  });

/** Konten, auf die außer sonstigen Posten nichts bucht. Erhaltene Kautionen stehen auch ohne Posten aus Rechnungen dort, Anzahlungen aus Belegen */
const EIGENE_KONTEN: ReadonlySet<PostenArt> = new Set([
  "kautionGezahlt",
  "durchlaufend",
  "darlehenGegeben",
  "gesellschafterdarlehen",
  "gesellschafterforderung",
  "stilleBeteiligung",
]);

/** Wo die Posten nicht zu den Salden ihrer Konten passen (Soll positiv), je Konto ein Satz */
export function postenAbgleich(
  posten: readonly (PostenKontierung & { bestand: Cents })[],
  salden: ReadonlyMap<string, Cents>,
  kontenrahmen: Kontenrahmen,
  stichtag: string,
): string[] {
  const jeKonto = new Map<string, Cents>();
  for (const p of posten.filter((x) => EIGENE_KONTEN.has(x.art))) {
    const konto = postenKonto(p, kontenrahmen);
    jeKonto.set(konto, (jeKonto.get(konto) ?? 0) - p.bestand);
  }
  return [...jeKonto].flatMap(([konto, soll]) => {
    const saldo = salden.get(konto) ?? 0;
    if (saldo === soll) return [];
    const [posten, bilanz] = [soll, saldo].map((x) => `${formatEuro(Math.abs(x))} ${x < 0 ? "Haben" : "Soll"}`);
    return [
      `Konto ${konto}: Die sonstigen Posten ergeben am ${tag(stichtag)} ${posten}, in der Bilanz stehen ${bilanz}. Meist fehlt der Bestand in der Eröffnung.`,
    ];
  });
}

const HINWEISE: Partial<Record<PostenArt, readonly string[]>> = {
  gesellschafterdarlehen: [
    "Der Zins muss dem entsprechen, was ein Fremder verlangt hätte. Was darüber liegt, ist eine verdeckte Gewinnausschüttung (§ 8 Abs. 3 Satz 2 KStG).",
    "Zinsen erhöhen den Gewerbeertrag zu einem Viertel, soweit alle Hinzurechnungen zusammen über 200.000 € liegen (§ 8 Nr. 1 GewStG). OpenBuch rechnet das in der Steuerberechnung ein.",
    "Die Zinsschranke (§ 8a KStG, § 4h EStG) greift erst ab 3 Mio. € Nettozinsaufwand im Jahr.",
    "Kapitalertragsteuer behält die Gesellschaft bei festem Zins nicht ein. Hängt der Zins vom Gewinn ab, schon (§ 43 Abs. 1 Satz 1 Nr. 3 EStG); das bucht OpenBuch nicht.",
    "Ist der Gesellschafter zu mindestens 10 % beteiligt, versteuert er die Zinsen mit seinem persönlichen Satz statt mit 25 % (§ 32d Abs. 2 Satz 1 Nr. 1 Buchst. b EStG).",
  ],
  gesellschafterforderung: [
    "Verlangt die Gesellschaft keinen oder zu wenig Zins, ist der fehlende Teil eine verdeckte Gewinnausschüttung (§ 8 Abs. 3 Satz 2 KStG).",
    "Halte Vertrag, Rückzahlung und Sicherheiten schriftlich fest, bevor Geld fließt.",
  ],
  stilleBeteiligung: [
    "Deine Rechtsform ändert sich nicht: Die Einlage geht in dein Vermögen über, und nur du haftest und wirst Vertragspartner (§ 230 HGB). Für OpenBuch ist sie eine Schuld.",
    "Der Gewinnanteil ist Betriebsausgabe. Er erhöht den Gewerbeertrag zu einem Viertel, soweit alle Hinzurechnungen zusammen über 200.000 € liegen (§ 8 Nr. 1 Buchst. c GewStG); OpenBuch rechnet das in der Steuerberechnung ein.",
    "Von jedem Gewinnanteil behältst du 25 % Kapitalertragsteuer und darauf 5,5 % Solidaritätszuschlag ein, dazu Kirchensteuer, wenn der stille Gesellschafter in der Kirche ist (§ 43 Abs. 1 Satz 1 Nr. 3, § 43a Abs. 1, § 51a EStG).",
    "Ohne Regel im Vertrag gilt der Anteil am Tag nach Aufstellung der Bilanz als zugeflossen, spätestens sechs Monate nach Ende des Geschäftsjahres. Bis zum 10. des Folgemonats meldest und zahlst du die Steuer (§ 44 Abs. 1 Satz 5, Abs. 3 EStG).",
    "Kapitalertragsteuer-Anmeldung und Steuerbescheinigung erstellst du in Mein ELSTER oder mit der Steuerberatung, OpenBuch macht sie hier nicht. Auch die Beteiligung an einem Verlust bucht es nicht.",
    "Ist der stille Gesellschafter auch an Firmenwert und stillen Reserven beteiligt oder redet er wie ein Mitunternehmer mit, gilt das alles nicht (atypisch still, § 15 Abs. 1 Satz 1 Nr. 2 EStG). Das bildet OpenBuch nicht ab.",
  ],
  durchlaufend: [
    "Durchlaufend ist nur Geld, das du im Namen und für Rechnung eines anderen einnimmst und ausgibst (§ 10 Abs. 1 Satz 4 UStG, § 4 Abs. 3 Satz 2 EStG). Legst du Kosten im eigenen Namen aus, sind sie Ausgabe und mit der Weiterberechnung Einnahme.",
  ],
  anzahlung: ["Vorsteuer gibt es erst, wenn eine Rechnung da ist (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). Kommt sie, verrechnest du die Anzahlung mit dem Beleg."],
};

export const postenRechtshinweise = (art: PostenArt): readonly string[] => HINWEISE[art] ?? [];
