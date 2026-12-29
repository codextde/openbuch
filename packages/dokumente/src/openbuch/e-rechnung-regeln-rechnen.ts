import { abstand, aufCent, betragText, cents, durch, type Knoten, mal, suche, summe, vorhanden, wert, zahl, zahlText, zahlVon } from "./e-rechnung-baum.ts";
import type { Befund, Rechnungsfall } from "./e-rechnung-pruefung.ts";

/* Rechnerische Prüfungen: EN 16931-1, BR-CO-10 bis BR-CO-17, BR-S-08 und die Zeilenrechnung (PEPPOL-EN16931-R120) */

const VERGLEICH = "Vergleiche den Betrag mit dem, was du bestellt hast, und bitte um eine korrigierte Rechnung.";

const HUNDERT = 100n * 10n ** 10n;

function abweichung(
  { waehrung }: Rechnungsfall,
  a: { regel: string; feld: string; ist: bigint | undefined; soll: bigint; toleranz?: bigint; text: string; stufe?: Befund["stufe"]; vorsteuer?: boolean },
): Befund[] {
  if (a.ist === undefined || abstand(a.ist, a.soll) <= (a.toleranz ?? 0n)) return [];
  return [
    {
      regel: a.regel,
      stufe: a.stufe ?? "fehler",
      gruppe: "rechnung",
      feld: a.feld,
      wert: betragText(a.ist, waehrung),
      text: `${a.text} Gerechnet sind es ${betragText(aufCent(a.soll), waehrung)}.`,
      tun: VERGLEICH,
      vorsteuer: a.vorsteuer ?? false,
    },
  ];
}

const betraege = (knoten: readonly Knoten[], term: string) => summe(knoten.map((k) => zahlVon(k, term)));

/** Kopfsummen; ein fehlender Betrag zählt null, dass er fehlt, melden schon die Pflichtangaben */
function kopfsummen(fall: Rechnungsfall): Befund[] {
  const { root, zeilen, steuern } = fall;
  const z = (term: string) => zahlVon(root, term);
  const ab = betraege(suche(root, "BG-20"), "BT-92");
  const zu = betraege(suche(root, "BG-21"), "BT-99");
  const steuer = z("BT-110") ?? 0n;
  return [
    ...abweichung(fall, {
      regel: "BR-CO-10",
      feld: "Summe der Positionen (BT-106)",
      ist: zeilen.length > 0 ? z("BT-106") : undefined,
      soll: betraege(zeilen, "BT-131"),
      text: "Die Summe passt nicht zu den Beträgen der Positionen.",
    }),
    ...abweichung(fall, { regel: "BR-CO-11", feld: "Nachlässe (BT-107)", ist: z("BT-107"), soll: ab, text: "Die Summe der Nachlässe stimmt nicht." }),
    ...abweichung(fall, { regel: "BR-CO-12", feld: "Zuschläge (BT-108)", ist: z("BT-108"), soll: zu, text: "Die Summe der Zuschläge stimmt nicht." }),
    ...abweichung(fall, {
      regel: "BR-CO-13",
      feld: "Netto (BT-109)",
      ist: z("BT-106") === undefined ? undefined : z("BT-109"),
      soll: (z("BT-106") ?? 0n) - (z("BT-107") ?? 0n) + (z("BT-108") ?? 0n),
      text: "Das Netto passt nicht zu Positionen, Nachlässen und Zuschlägen.",
      vorsteuer: true,
    }),
    ...abweichung(fall, {
      regel: "BR-CO-14",
      feld: "Umsatzsteuer (BT-110)",
      ist: steuern.length > 0 ? steuer : undefined,
      soll: betraege(steuern, "BT-117"),
      text: "Die Umsatzsteuer passt nicht zu den Beträgen je Steuersatz.",
      vorsteuer: true,
    }),
    ...abweichung(fall, {
      regel: "BR-CO-15",
      feld: "Gesamt (BT-112)",
      ist: z("BT-109") === undefined ? undefined : z("BT-112"),
      soll: (z("BT-109") ?? 0n) + steuer,
      text: "Netto und Umsatzsteuer ergeben nicht den Gesamtbetrag.",
      vorsteuer: true,
    }),
    ...abweichung(fall, {
      regel: "BR-CO-16",
      feld: "Zu zahlen (BT-115)",
      ist: z("BT-112") === undefined ? undefined : z("BT-115"),
      soll: (z("BT-112") ?? 0n) - (z("BT-113") ?? 0n) + (z("BT-114") ?? 0n),
      text: "Der Zahlbetrag passt nicht zu Gesamtbetrag und schon Bezahltem.",
    }),
  ];
}

/** Kategorie und Satz; ein fehlender Satz zählt als null */
const satzSchluessel = (kategorie: string | undefined, satz: bigint | undefined) => `${kategorie ?? ""}|${satz ?? 0n}`;

/** Netto je Kategorie und Satz aus Positionen, Nachlässen und Zuschlägen, in einem Durchgang für alle Sätze */
function nettoJeSatz({ root, zeilen }: Rechnungsfall): Map<string, bigint> {
  const netto = new Map<string, bigint>();
  const dazu = (knoten: readonly Knoten[], [kategorie, satz, betrag]: readonly [string, string, string], vorzeichen: 1n | -1n) => {
    for (const k of knoten) {
      const schluessel = satzSchluessel(wert(k, kategorie), zahlVon(k, satz));
      netto.set(schluessel, (netto.get(schluessel) ?? 0n) + vorzeichen * (zahlVon(k, betrag) ?? 0n));
    }
  };
  dazu(zeilen, ["BT-151", "BT-152", "BT-131"], 1n);
  dazu(suche(root, "BG-20"), ["BT-95", "BT-96", "BT-92"], -1n);
  dazu(suche(root, "BG-21"), ["BT-102", "BT-103", "BT-99"], 1n);
  return netto;
}

function jeSatz(fall: Rechnungsfall): Befund[] {
  const { zeilen, steuern } = fall;
  const nettoAusZeilen = nettoJeSatz(fall);
  const jedeMitKategorie = zeilen.length > 0 && zeilen.every((k) => vorhanden(k, "BT-151"));
  return steuern.flatMap((s) => {
    const kategorie = wert(s, "BT-118");
    const satz = zahlVon(s, "BT-119");
    const netto = zahlVon(s, "BT-116");
    const name = `${zahlText(satz ?? 0n)}\u00a0%`;
    if (netto === undefined || satz === undefined) return [];
    const steuerfrei = kategorie !== undefined && ["Z", "E", "AE", "K", "G", "O"].includes(kategorie);
    if (steuerfrei) {
      const steuer = zahlVon(s, "BT-117") ?? 0n;
      const falsch = steuer !== 0n || satz !== 0n;
      return falsch
        ? abweichung(fall, {
            regel: `BR-${kategorie === "K" ? "IC" : kategorie}-09`,
            feld: "Steuer ohne Steuerpflicht (BT-117)",
            ist: steuer,
            soll: 0n,
            toleranz: -1n,
            text: `Der Umsatz ist als steuerfrei oder nicht steuerpflichtig ausgewiesen, trägt aber Steuer oder den Satz ${name}.`,
            vorsteuer: true,
          })
        : [];
    }
    return [
      ...(kategorie === "S" && satz === 0n
        ? [
            {
              regel: "BR-S-05",
              stufe: "fehler" as const,
              gruppe: "rechnung" as const,
              feld: "Steuersatz (BT-119)",
              wert: name,
              text: "Der Umsatz ist als steuerpflichtig ausgewiesen, der Satz ist aber 0 %.",
              tun: "Frag den Lieferanten, ob der Umsatz steuerfrei ist oder welcher Satz gilt.",
              vorsteuer: true,
            },
          ]
        : []),
      // Rundung je Zeile und je Satz darf um einen Cent abweichen
      ...abweichung(fall, {
        regel: "BR-CO-17",
        feld: `Steuer zu ${name} (BT-117)`,
        ist: zahlVon(s, "BT-117"),
        soll: durch(mal(netto, satz), HUNDERT),
        toleranz: cents(1),
        text: `Die Steuer passt nicht zum Netto und dem Satz von ${name}.`,
        vorsteuer: true,
      }),
      ...(jedeMitKategorie
        ? abweichung(fall, {
            regel: "BR-S-08",
            feld: `Netto zu ${name} (BT-116)`,
            ist: netto,
            soll: nettoAusZeilen.get(satzSchluessel(kategorie, satz)) ?? 0n,
            toleranz: cents(1),
            text: `Das Netto zu ${name} passt nicht zu den Positionen mit diesem Satz.`,
            vorsteuer: true,
          })
        : []),
    ];
  });
}

/** Menge × Preis ÷ Preisbasis, Nachlässe und Zuschläge der Zeile: ein Hinweis, denn der Betrag der Zeile gilt */
function jePosition(fall: Rechnungsfall): Befund[] {
  return fall.zeilen.flatMap((k, i) => {
    const [menge, preis] = [zahlVon(k, "BT-129"), zahlVon(k, "BT-146")];
    if (menge === undefined || preis === undefined) return [];
    const basis = zahl(wert(k, "BT-149")) || 10n ** 10n;
    const soll = durch(mal(menge, preis), basis) - betraege(suche(k, "BG-27"), "BT-136") + betraege(suche(k, "BG-28"), "BT-141");
    const nummer = wert(k, "BT-126") ?? String(i + 1);
    return [
      ...abweichung(fall, {
        regel: "PEPPOL-EN16931-R120",
        stufe: "warnung",
        feld: `Position ${nummer}: Betrag (BT-131)`,
        ist: zahlVon(k, "BT-131"),
        soll,
        toleranz: cents(2),
        text: "Menge mal Preis ergibt einen anderen Betrag.",
      }),
      ...(preis < 0n
        ? [
            {
              regel: "BR-27",
              stufe: "fehler" as const,
              gruppe: "rechnung" as const,
              feld: `Position ${nummer}: Preis (BT-146)`,
              wert: betragText(preis, fall.waehrung),
              text: "Der Preis ist negativ; ein Abzug gehört in die Menge.",
              tun: "Der Betrag kann trotzdem stimmen. Sag dem Lieferanten Bescheid, dass die Norm das nicht zulässt.",
              vorsteuer: false,
            },
          ]
        : []),
    ];
  });
}

export const rechenBefunde = (fall: Rechnungsfall): Befund[] => [...kopfsummen(fall), ...jeSatz(fall), ...jePosition(fall)];
