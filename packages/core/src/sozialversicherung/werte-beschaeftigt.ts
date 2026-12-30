import type { BasisPoints, Cents } from "../money.ts";
import type { SvJahreswerte } from "./werte.ts";

/**
 * Rechengrößen für sozialversicherungspflichtig Beschäftigte je Jahr, zusätzlich zu den Werten für Minijobs in
 * `werte.ts`. Beträge je Monat in Cent, Sätze in Basispunkten (1860 = 18,6 %), Faktor F in Zehntausendsteln. Ein Jahr
 * ohne Eintrag hier rechnet nur Minijobs und Geschäftsführer (2025).
 */
export interface SvBeschaeftigtWerte {
  /** Beitragsbemessungsgrenze der Krankenversicherung */
  bbgKv: Cents;
  /** Beitragsbemessungsgrenze der Pflegeversicherung */
  bbgPv: Cents;
  /** Beitragsbemessungsgrenze der allgemeinen Renten- und Arbeitslosenversicherung, bundeseinheitlich */
  bbgRvAv: Cents;
  /** Allgemeine Jahresarbeitsentgeltgrenze (§ 6 Abs. 6 SGB V), ein Zwölftel */
  jaeg: Cents;
  /** Grenze für alle, die am 31.12.2026 versicherungsfrei und privat versichert waren (§ 6 Abs. 8 SGB V), ein Zwölftel */
  jaegPrivatVor2027: Cents | null;
  /** Allgemeiner Beitragssatz der Krankenversicherung ohne Zusatzbeitrag */
  kv: BasisPoints;
  /** Durchschnittlicher Zusatzbeitragssatz: Zuschuss zur privaten Krankenversicherung und Faktor F */
  kvZusatzDurchschnitt: BasisPoints;
  pv: BasisPoints;
  /** Anteile an der Pflegeversicherung in Sachsen, ohne Zuschlag und Abschläge */
  pvAnSachsen: BasisPoints;
  pvAgSachsen: BasisPoints;
  /** Beitragszuschlag für Kinderlose, trägt der Beschäftigte allein */
  pvZuschlagKinderlos: BasisPoints;
  /** Abschlag je Kind unter 25 ab dem zweiten Kind, nur beim Beschäftigten */
  pvAbschlagJeKind: BasisPoints;
  /** Höchstzahl der Abschläge (zweites bis fünftes Kind) */
  pvAbschlaegeHoechstens: number;
  av: BasisPoints;
  /** Obere Grenze des Übergangsbereichs */
  uebergangsbereichBis: Cents;
  /** Faktor F des Übergangsbereichs in Zehntausendsteln, wie bekannt gemacht mit vier Dezimalstellen */
  faktorF: number;
  /** Gesetzlicher Mindestlohn je Stunde */
  mindestlohn: Cents;
}

/** Alle Werte, die eine versicherungspflichtige Beschäftigung braucht */
export type SvWerteVoll = SvJahreswerte & SvBeschaeftigtWerte;

export interface SvBeschaeftigtJahr {
  werte: SvBeschaeftigtWerte;
  quellen: Record<keyof SvBeschaeftigtWerte, string>;
  vorlaeufig?: Partial<Record<keyof SvBeschaeftigtWerte, string>>;
}

const GII = "https://www.gesetze-im-internet.de";
const BANZ = "https://www.bundesanzeiger.de/pub/publication";
const RECHENGROESSEN_2026 = `Sozialversicherungsrechengrößen-Verordnung 2026 vom 24.11.2025, BGBl. 2025 I Nr. 278 (${GII}/svbezgrv_2026/)`;
const RECHENGROESSEN_2027 = "Sozialversicherungsrechengrößen-Verordnung 2027, BGBl. 2026 I Nr. 387 (https://www.recht.bund.de/bgbl/1/2026/387/VO.html)";
const BMAS_2027 =
  "BMAS vom 21.12.2026, „Das ändert sich im neuen Jahr“ (https://www.bmas.de/DE/Service/Presse/Pressemitteilungen/2026/das-aendert-sich-im-neuen-jahr.html)";
const PNOG = "Pflegeneuordnungsgesetz vom 22.12.2026, BGBl. 2026 I Nr. 438 (https://www.recht.bund.de/bgbl/1/2026/438/VO.html)";

/**
 * Stand der Pflegereform für 2027 und die einzige Stelle zum Umschalten: „erwartet“ rechnet mit ihr und nennt ihre Werte
 * vorläufig, „verkuendet“ rechnet gleich und lässt den Hinweis weg, „entfallen“ rechnet nach geltendem Recht. Der
 * Wechsel auf „entfallen“ gibt den Werten eine neue Fassung, damit schon festgeschriebene Monate auffallen.
 */
const PFLEGEREFORM_2027 = "verkuendet" as "erwartet" | "verkuendet" | "entfallen";
const MIT_REFORM = PFLEGEREFORM_2027 !== "entfallen";
const REFORM_STAND = { erwartet: ", noch nicht im Bundesgesetzblatt", verkuendet: "", entfallen: ", 2027 nicht in Kraft" }[PFLEGEREFORM_2027];
/** Fassung der Werte 2027 (`SvJahr.version`) */
export const FASSUNG_2027 = MIT_REFORM ? "2027-1" : "2027-2";

const SV_BESCHAEFTIGT: Readonly<Record<number, SvBeschaeftigtJahr>> = {
  2026: {
    werte: {
      bbgKv: 5812_50,
      bbgPv: 5812_50,
      bbgRvAv: 8450_00,
      jaeg: 6450_00,
      jaegPrivatVor2027: null,
      kv: 1460,
      kvZusatzDurchschnitt: 290,
      pv: 360,
      pvAnSachsen: 230,
      pvAgSachsen: 130,
      pvZuschlagKinderlos: 60,
      pvAbschlagJeKind: 25,
      pvAbschlaegeHoechstens: 4,
      av: 260,
      uebergangsbereichBis: 2000_00,
      faktorF: 6619,
      mindestlohn: 13_90,
    },
    quellen: {
      bbgKv: `${RECHENGROESSEN_2026}, § 2 Abs. 2: 69.750 € im Jahr, 5.812,50 € im Monat, Beitragsbemessungsgrenze nach § 223 Abs. 3 SGB V`,
      bbgPv: `§ 55 Abs. 2 SGB XI (${GII}/sgb_11/__55.html): Grenze der Krankenversicherung, ${RECHENGROESSEN_2026}`,
      bbgRvAv: `${RECHENGROESSEN_2026}, § 4 Abs. 1 Nr. 1: 101.400 € im Jahr, 8.450 € im Monat; Arbeitslosenversicherung § 341 Abs. 4 SGB III`,
      jaeg: `${RECHENGROESSEN_2026}, § 2 Abs. 1: 77.400 € im Jahr (§ 6 Abs. 6 SGB V)`,
      jaegPrivatVor2027: `gilt erst ab 2027 (§ 6 Abs. 8 SGB V, ${GII}/sgb_5/__6.html)`,
      kv: `§ 241 SGB V: 14,6 % (${GII}/sgb_5/__241.html)`,
      kvZusatzDurchschnitt: `Bekanntmachung des BMG nach § 242a Abs. 2 SGB V vom 7.11.2025, BAnz AT 10.11.2025 B7: 2,9 % (${BANZ}/oUJYVk8GYRXybnb9Y4h/content/oUJYVk8GYRXybnb9Y4h/BAnz%20AT%2010.11.2025%20B7.pdf)`,
      pv: `§ 1 Abs. 1 Pflege-Beitragssatz-Anpassungsverordnung 2025: 3,6 % ab 1.1.2025 (${GII}/pbav_2025/__1.html)`,
      pvAnSachsen: `§ 58 Abs. 3 SGB XI (${GII}/sgb_11/__58.html): 1 % trägt der Beschäftigte allein, (3,6 % − 1 %) / 2 + 1 % = 2,3 %`,
      pvAgSachsen: `§ 58 Abs. 3 SGB XI (${GII}/sgb_11/__58.html): (3,6 % − 1 %) / 2 = 1,3 %`,
      pvZuschlagKinderlos: `§ 55 Abs. 3 Satz 1 SGB XI: 0,6 Beitragssatzpunkte (${GII}/sgb_11/__55.html), § 58 Abs. 1 Satz 3 SGB XI`,
      pvAbschlagJeKind: `§ 55 Abs. 3 Satz 4 SGB XI: 0,25 Beitragssatzpunkte je Kind vom zweiten bis zum fünften, solange es unter 25 ist (${GII}/sgb_11/__55.html)`,
      pvAbschlaegeHoechstens: `§ 55 Abs. 3 Satz 4 SGB XI: zweites bis fünftes Kind (${GII}/sgb_11/__55.html)`,
      av: `§ 341 Abs. 2 SGB III: 2,6 % (${GII}/sgb_3/__341.html)`,
      uebergangsbereichBis: `§ 20 Abs. 2 SGB IV: regelmäßig höchstens 2.000 € im Monat (${GII}/sgb_4/__20.html)`,
      faktorF: `Bekanntmachung des BMAS vom 25.11.2025, BAnz AT 18.12.2025 B5: 28 % / 42,3 % = 0,6619 (${BANZ}/tEVvKJtcxc4VdUgfyAg/content/tEVvKJtcxc4VdUgfyAg/BAnz%20AT%2018.12.2025%20B5.pdf)`,
      mindestlohn: `Fünfte Mindestlohnanpassungsverordnung: 13,90 € ab 1.1.2026, 14,60 € ab 1.1.2027; ${GII}/milog/__1.html`,
    },
  },
  2027: {
    werte: {
      bbgKv: 6375_00,
      bbgPv: MIT_REFORM ? 6375_00 : 6075_00,
      bbgRvAv: 8850_00,
      jaeg: 7012_50,
      jaegPrivatVor2027: 6712_50,
      kv: 1460,
      kvZusatzDurchschnitt: 290,
      pv: 360,
      pvAnSachsen: 230,
      pvAgSachsen: 130,
      pvZuschlagKinderlos: MIT_REFORM ? 90 : 60,
      pvAbschlagJeKind: 25,
      pvAbschlaegeHoechstens: 4,
      av: 260,
      uebergangsbereichBis: 2000_00,
      faktorF: 7683,
      mindestlohn: 14_60,
    },
    quellen: {
      bbgKv: `${RECHENGROESSEN_2027}: 76.500 € im Jahr, 6.375 € im Monat`,
      bbgPv: `§ 55 Abs. 2 SGB XI, ${PNOG}, Art. 1 Nr. 47 Buchst. b${REFORM_STAND}: Grenze der Krankenversicherung, 6.375 €. Ohne das Gesetz sind es 6.075 €`,
      bbgRvAv: `${RECHENGROESSEN_2027}: 106.200 € im Jahr, 8.850 € im Monat`,
      jaeg: `${RECHENGROESSEN_2027}: 84.150 € im Jahr (§ 6 Abs. 6 SGB V, ${GII}/sgb_5/__6.html)`,
      jaegPrivatVor2027: `${RECHENGROESSEN_2027}, § 2 Abs. 3: 80.550 € im Jahr (§ 6 Abs. 8 SGB V)`,
      kv: `§ 241 SGB V: 14,6 % (${GII}/sgb_5/__241.html)`,
      kvZusatzDurchschnitt:
        "BMG, „Zusatzbeitragssatz für 2027 festgelegt“: 2,9 % (https://www.bundesgesundheitsministerium.de/presse/pressemitteilungen/zusatzbeitragssatz-gkv-2027-festgelegt)",
      pv: `§ 55 Abs. 1 Satz 1 SGB XI, ${PNOG}, Art. 1 Nr. 47 Buchst. a: 3,6 %`,
      pvAnSachsen: `§ 58 Abs. 3 SGB XI (${GII}/sgb_11/__58.html): 2,3 % wie 2026`,
      pvAgSachsen: `§ 58 Abs. 3 SGB XI (${GII}/sgb_11/__58.html): 1,3 % wie 2026`,
      pvZuschlagKinderlos: `§ 55 Abs. 3 Satz 1 SGB XI, ${PNOG}, Art. 1 Nr. 47 Buchst. c${REFORM_STAND}: 0,9 Beitragssatzpunkte ab 1.1.2027 statt 0,6`,
      pvAbschlagJeKind: `§ 55 Abs. 3 Satz 4 SGB XI: 0,25 Beitragssatzpunkte (${GII}/sgb_11/__55.html)`,
      pvAbschlaegeHoechstens: `§ 55 Abs. 3 Satz 4 SGB XI: zweites bis fünftes Kind (${GII}/sgb_11/__55.html)`,
      av: `§ 341 Abs. 2 SGB III: 2,6 % (${GII}/sgb_3/__341.html)`,
      uebergangsbereichBis: `§ 20 Abs. 2 SGB IV: regelmäßig höchstens 2.000 € im Monat (${GII}/sgb_4/__20.html)`,
      // Solange der Bundesanzeiger nicht berichtigt ist, steht die abweichende Zahl hier
      faktorF: `§ 20 Abs. 2a SGB IV in der Fassung des BGBl. 2026 I Nr. 228, Art. 2 Nr. 1, und ${BMAS_2027}: 0,7683. Die Bekanntmachung im Bundesanzeiger (BAnz AT 21.12.2026 B5) nennt noch 0,6619 nach der alten Formel; das Gesetz geht vor`,
      mindestlohn: `Fünfte Mindestlohnanpassungsverordnung: 14,60 € ab 1.1.2027; ${GII}/milog/__1.html; ${BMAS_2027}`,
    },
    ...(PFLEGEREFORM_2027 === "erwartet"
      ? {
          vorlaeufig: {
            bbgPv: "Beitragsbemessungsgrenze der Pflegeversicherung 6.375 € (Pflegereform, noch nicht verkündet)",
            pvZuschlagKinderlos: "Zuschlag für Kinderlose 0,9 % (Pflegereform, noch nicht verkündet)",
          },
        }
      : {}),
  },
};

/** Werte für versicherungspflichtig Beschäftigte, oder null, wenn das Jahr keine hat */
export const svBeschaeftigtJahr = (jahr: number): SvBeschaeftigtJahr | null => SV_BESCHAEFTIGT[jahr] ?? null;
