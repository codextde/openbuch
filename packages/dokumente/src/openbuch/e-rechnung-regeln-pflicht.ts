import { vorhanden, type Knoten, suche, wert, zahlVon } from "./e-rechnung-baum.ts";
import type { Befund, Rechnungsfall } from "./e-rechnung-pruefung.ts";

/* Pflichtangaben: EN 16931-1 (BR-01 bis BR-65, BR-CO), § 14 Abs. 4 UStG und die Zusätze der XRechnung (BR-DE) */

type Angabe = {
  regel: string;
  feld: string;
  terme: string[];
  text: string;
  vorsteuer?: boolean;
  stufe?: Befund["stufe"];
  /** Bei Rechnungen bis 250 € verzichtbar (§ 33 UStDV) */
  kleinbetragFrei?: boolean;
  /** Der Norm genügt diese Gruppe, auch leer; Straße und Ort verlangt erst § 14 Abs. 4 Satz 1 Nr. 1 UStG */
  genuegt?: string;
};

const BITTE = "Bitte den Lieferanten um eine korrigierte Rechnung.";

const befund = (a: Omit<Befund, "gruppe" | "wert" | "tun" | "stufe" | "vorsteuer"> & Partial<Befund>): Befund => ({
  stufe: "fehler",
  gruppe: "pflichtangaben",
  wert: "",
  tun: BITTE,
  vorsteuer: false,
  ...a,
});

const KOPF: Angabe[] = [
  { regel: "BR-01", feld: "Kennung des Formats (BT-24)", terme: ["BT-24"], text: "Die Datei sagt nicht, nach welchem Format sie aufgebaut ist." },
  { regel: "BR-02", feld: "Rechnungsnummer (BT-1)", terme: ["BT-1"], text: "Die Rechnungsnummer fehlt.", vorsteuer: true, kleinbetragFrei: true },
  { regel: "BR-03", feld: "Rechnungsdatum (BT-2)", terme: ["BT-2"], text: "Das Rechnungsdatum fehlt.", vorsteuer: true },
  { regel: "BR-04", feld: "Art der Rechnung (BT-3)", terme: ["BT-3"], text: "Es fehlt, ob das eine Rechnung, Gutschrift oder Korrektur ist." },
  { regel: "BR-05", feld: "Währung (BT-5)", terme: ["BT-5"], text: "Die Währung fehlt." },
  { regel: "BR-06", feld: "Name des Lieferanten (BT-27)", terme: ["BT-27"], text: "Der Name des Lieferanten fehlt.", vorsteuer: true },
  { regel: "BR-07", feld: "Name des Kunden (BT-44)", terme: ["BT-44"], text: "Dein Name als Kunde fehlt.", vorsteuer: true, kleinbetragFrei: true },
  {
    regel: "BR-08",
    feld: "Anschrift des Lieferanten (BG-5)",
    terme: ["BT-35", "BT-36", "BT-37", "BT-38"],
    text: "Die Anschrift des Lieferanten fehlt.",
    vorsteuer: true,
    genuegt: "BG-5",
  },
  { regel: "BR-09", feld: "Land des Lieferanten (BT-40)", terme: ["BT-40"], text: "Das Land des Lieferanten fehlt." },
  {
    regel: "BR-10",
    feld: "Anschrift des Kunden (BG-8)",
    terme: ["BT-50", "BT-51", "BT-52", "BT-53"],
    text: "Deine Anschrift als Kunde fehlt.",
    vorsteuer: true,
    kleinbetragFrei: true,
    genuegt: "BG-8",
  },
  { regel: "BR-11", feld: "Land des Kunden (BT-55)", terme: ["BT-55"], text: "Das Land des Kunden fehlt." },
  { regel: "BR-12", feld: "Summe der Positionen (BT-106)", terme: ["BT-106"], text: "Die Summe der Positionen fehlt." },
  { regel: "BR-13", feld: "Netto (BT-109)", terme: ["BT-109"], text: "Der Nettobetrag fehlt.", vorsteuer: true },
  { regel: "BR-14", feld: "Gesamt (BT-112)", terme: ["BT-112"], text: "Der Gesamtbetrag fehlt." },
  { regel: "BR-15", feld: "Zu zahlen (BT-115)", terme: ["BT-115"], text: "Der Betrag fehlt, der zu zahlen ist." },
];

const POSITION: Angabe[] = [
  { regel: "BR-21", feld: "Nummer (BT-126)", terme: ["BT-126"], text: "Die Position hat keine Nummer." },
  { regel: "BR-22", feld: "Menge (BT-129)", terme: ["BT-129"], text: "Die Menge fehlt.", vorsteuer: true },
  { regel: "BR-23", feld: "Einheit (BT-130)", terme: ["BT-130"], text: "Die Einheit der Menge fehlt." },
  { regel: "BR-24", feld: "Betrag (BT-131)", terme: ["BT-131"], text: "Der Betrag der Position fehlt." },
  { regel: "BR-25", feld: "Bezeichnung (BT-153)", terme: ["BT-153"], text: "Es fehlt, was geliefert oder geleistet wurde.", vorsteuer: true },
  { regel: "BR-26", feld: "Preis (BT-146)", terme: ["BT-146"], text: "Der Preis fehlt." },
];

const STEUERZEILE: Angabe[] = [
  { regel: "BR-45", feld: "Netto je Satz (BT-116)", terme: ["BT-116"], text: "Zu einem Steuersatz fehlt der Nettobetrag.", vorsteuer: true },
  { regel: "BR-46", feld: "Steuer je Satz (BT-117)", terme: ["BT-117"], text: "Zu einem Steuersatz fehlt der Steuerbetrag.", vorsteuer: true },
  {
    regel: "BR-47",
    feld: "Art der Besteuerung (BT-118)",
    terme: ["BT-118"],
    text: "Zu einer Steuerzeile fehlt, ob sie steuerpflichtig oder steuerfrei ist.",
    vorsteuer: true,
  },
];

const XRECHNUNG: Angabe[] = [
  { regel: "BR-DE-1", feld: "Angaben zur Zahlung (BG-16)", terme: ["BT-81"], text: "Es fehlt, wie bezahlt werden soll." },
  { regel: "BR-DE-3", feld: "Ort des Lieferanten (BT-37)", terme: ["BT-37"], text: "Der Ort des Lieferanten fehlt." },
  { regel: "BR-DE-4", feld: "Postleitzahl des Lieferanten (BT-38)", terme: ["BT-38"], text: "Die Postleitzahl des Lieferanten fehlt." },
  { regel: "BR-DE-5", feld: "Ansprechpartner des Lieferanten (BT-41)", terme: ["BT-41"], text: "Der Ansprechpartner fehlt." },
  { regel: "BR-DE-6", feld: "Telefon des Lieferanten (BT-42)", terme: ["BT-42"], text: "Die Telefonnummer des Ansprechpartners fehlt." },
  { regel: "BR-DE-7", feld: "E-Mail des Lieferanten (BT-43)", terme: ["BT-43"], text: "Die E-Mail-Adresse des Ansprechpartners fehlt." },
  { regel: "BR-DE-8", feld: "Ort des Kunden (BT-52)", terme: ["BT-52"], text: "Dein Ort fehlt." },
  { regel: "BR-DE-9", feld: "Postleitzahl des Kunden (BT-53)", terme: ["BT-53"], text: "Deine Postleitzahl fehlt." },
  { regel: "BR-DE-15", feld: "Referenz des Käufers (BT-10)", terme: ["BT-10"], text: "Die Referenz des Käufers fehlt; eine XRechnung verlangt sie immer." },
  {
    regel: "BR-DE-16",
    feld: "Steuernummer oder USt-IdNr. (BT-31, BT-32)",
    terme: ["BT-31", "BT-32", "BT-63"],
    text: "Die Steuernummer oder USt-IdNr. des Lieferanten fehlt.",
  },
  {
    regel: "PEPPOL-EN16931-R020",
    feld: "Elektronische Adresse des Lieferanten (BT-34)",
    terme: ["BT-34"],
    text: "Die elektronische Adresse des Lieferanten fehlt.",
  },
  { regel: "PEPPOL-EN16931-R010", feld: "Elektronische Adresse des Kunden (BT-49)", terme: ["BT-49"], text: "Deine elektronische Adresse fehlt." },
];

function fehlende(knoten: Knoten, angaben: readonly Angabe[], wo = "", kleinbetrag = false): Befund[] {
  return angaben
    .filter((a) => !a.terme.some((t) => vorhanden(knoten, t)))
    .flatMap((a) => {
      const frei = Boolean(kleinbetrag && a.kleinbetragFrei);
      const nurGesetz = a.genuegt !== undefined && suche(knoten, a.genuegt).length > 0;
      if (nurGesetz && frei) return [];
      return [
        befund({
          regel: nurGesetz ? "§ 14 UStG" : a.regel,
          feld: `${wo}${a.feld}`,
          text: a.text,
          stufe: a.stufe ?? "fehler",
          vorsteuer: Boolean(a.vorsteuer) && !frei,
        }),
      ];
    });
}

const positionName = (zeile: Knoten, platz: number) => `Position ${wert(zeile, "BT-126") ?? platz + 1}: `;

/** § 14 Abs. 4 Satz 1 Nr. 6 UStG: Zeitpunkt der Leistung; bei Anzahlungen und Korrekturen gibt es keinen neuen */
function leistungszeit({ root, zeilen, kleinbetrag }: Rechnungsfall): Befund[] {
  const art = wert(root, "BT-3") ?? "380";
  if (kleinbetrag || ["386", "381", "384"].includes(art)) return [];
  const genannt = ["BT-72", "BT-73", "BT-74"].some((t) => vorhanden(root, t)) || zeilen.some((z) => vorhanden(z, "BT-134") || vorhanden(z, "BT-135"));
  if (genannt) return [];
  return [
    befund({
      regel: "§ 14 UStG",
      feld: "Zeitpunkt der Leistung (BT-72)",
      stufe: "warnung",
      text: "Es fehlt, wann geliefert oder geleistet wurde. Steht es nur im Text der Rechnung, ist es für Programme nicht lesbar.",
      tun: "Prüfe die Hinweise der Rechnung. Fehlt der Zeitpunkt dort auch, bitte um eine Korrektur.",
      vorsteuer: true,
    }),
  ];
}

const GRUND_NOETIG: Record<string, [regel: string, text: string]> = {
  E: ["BR-E-10", "Die Rechnung ist steuerfrei, nennt aber keinen Grund dafür."],
  AE: ["BR-AE-10", "Die Steuer soll auf dich übergehen (§ 13b UStG), der Hinweis darauf fehlt."],
  K: ["BR-IC-10", "Bei einer innergemeinschaftlichen Lieferung fehlt der Hinweis auf die Steuerbefreiung."],
  G: ["BR-G-10", "Bei einer Ausfuhr fehlt der Hinweis auf die Steuerbefreiung."],
  O: ["BR-O-10", "Die Leistung soll nicht steuerbar sein, der Grund fehlt."],
};

function steuerAngaben({ root, steuern, kleinbetrag }: Rechnungsfall): Befund[] {
  const kategorien = steuern.map((s) => wert(s, "BT-118") ?? "");
  const verkaeuferSteuer = ["BT-31", "BT-32", "BT-63"].some((t) => vorhanden(root, t));
  const gruende = steuern.flatMap((s) => {
    const noetig = GRUND_NOETIG[wert(s, "BT-118") ?? ""];
    if (!noetig || vorhanden(s, "BT-120") || vorhanden(s, "BT-121")) return [];
    return [befund({ regel: noetig[0], feld: "Grund ohne Steuer (BT-120)", text: noetig[1], vorsteuer: false })];
  });
  const saetze = steuern
    .filter((s) => !vorhanden(s, "BT-119") && wert(s, "BT-118") !== "O")
    .map(() => befund({ regel: "BR-48", feld: "Steuersatz (BT-119)", text: "Zu einer Steuerzeile fehlt der Steuersatz.", vorsteuer: true }));
  return [
    ...(steuern.length === 0
      ? [befund({ regel: "BR-CO-18", feld: "Umsatzsteuer (BG-23)", text: "Die Aufteilung nach Steuersätzen fehlt.", vorsteuer: true })]
      : []),
    ...(!verkaeuferSteuer && steuern.length > 0 && !kategorien.every((k) => k === "O")
      ? [
          befund({
            regel: kategorien.includes("S") ? "BR-S-02" : "BR-CO-26",
            feld: "Steuernummer oder USt-IdNr. (BT-31, BT-32)",
            text: "Weder Steuernummer noch USt-IdNr. des Lieferanten steht in der Rechnung.",
            vorsteuer: !kleinbetrag,
          }),
        ]
      : []),
    ...saetze,
    ...gruende,
    ...(kategorien.some((k) => k === "K") && !vorhanden(root, "BT-48")
      ? [
          befund({
            regel: "BR-IC-02",
            feld: "Deine USt-IdNr. (BT-48)",
            text: "Bei einer innergemeinschaftlichen Lieferung muss deine USt-IdNr. in der Rechnung stehen.",
          }),
        ]
      : []),
    ...(kategorien.some((k) => k === "AE") && !vorhanden(root, "BT-48") && !vorhanden(root, "BT-47")
      ? [
          befund({
            regel: "BR-AE-02",
            feld: "Deine USt-IdNr. (BT-48)",
            stufe: "warnung",
            text: "Geht die Steuer auf dich über, soll deine USt-IdNr. in der Rechnung stehen.",
          }),
        ]
      : []),
  ];
}

function zahlung({ root }: Rechnungsfall): Befund[] {
  const offen = zahlVon(root, "BT-115") ?? 0n;
  const wege = suche(root, "BG-16");
  const ueberweisung = wege.filter((w) => ["30", "58"].includes(wert(w, "BT-81") ?? ""));
  return [
    ...(offen > 0n && !vorhanden(root, "BT-9") && !vorhanden(root, "BT-20")
      ? [
          befund({
            regel: "BR-CO-25",
            feld: "Fälligkeit (BT-9, BT-20)",
            text: "Es fehlt, bis wann zu zahlen ist.",
            tun: "Du kannst die Fälligkeit am Beleg selbst eintragen.",
            stufe: "warnung",
          }),
        ]
      : []),
    ...(ueberweisung.length > 0 && !ueberweisung.some((w) => vorhanden(w, "BT-84"))
      ? [
          befund({
            regel: "BR-61",
            feld: "IBAN (BT-84)",
            text: "Du sollst überweisen, aber die IBAN fehlt.",
            tun: "Frag den Lieferanten nach der IBAN, nicht über eine Nummer aus der Rechnung.",
          }),
        ]
      : []),
  ];
}

function bezuege({ root }: Rechnungsfall): Befund[] {
  const art = wert(root, "BT-3");
  if (art !== "384" || suche(root, "BT-25").some((k) => k.value)) return [];
  return [
    befund({
      regel: "BR-DE-26",
      feld: "Ursprüngliche Rechnung (BT-25)",
      stufe: "warnung",
      text: "Die Rechnung korrigiert eine andere, nennt aber deren Nummer nicht.",
      tun: "Ohne den Bezug wirkt die Korrektur nicht auf die erste Rechnung zurück. Bitte um den Hinweis.",
    }),
  ];
}

export function pflichtBefunde(fall: Rechnungsfall): Befund[] {
  const { root, zeilen, steuern, xrechnung, kleinbetrag } = fall;
  return [
    ...fehlende(root, KOPF, "", kleinbetrag),
    ...(zeilen.length === 0
      ? [befund({ regel: "BR-16", feld: "Positionen (BG-25)", text: "Die Rechnung enthält keine Position.", vorsteuer: true })]
      : zeilen.flatMap((z, i) => fehlende(z, POSITION, positionName(z, i)))),
    ...steuern.flatMap((s) => fehlende(s, STEUERZEILE)),
    ...steuerAngaben(fall),
    ...leistungszeit(fall),
    ...zahlung(fall),
    ...bezuege(fall),
    // Verstöße nur gegen die deutsche Fassung ändern nichts an der Rechnung selbst
    ...(xrechnung
      ? fehlende(root, XRECHNUNG).map(
          (b): Befund => ({ ...b, stufe: "warnung", tun: "Für die Buchung ist das ohne Folgen. Sag dem Lieferanten Bescheid, wenn du es öfter siehst." }),
        )
      : []),
  ];
}
