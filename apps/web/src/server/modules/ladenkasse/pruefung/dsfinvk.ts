import { type Cents, KASSEN_STEUER_KEYS, KASSEN_STEUERN, type KassenSteuer, TSE_VORGANGSART, tseZeit } from "@haben/core";
import type { DsfinvkKassentag, DsfinvkZeilen } from "@haben/import";
import type { ladenkasseTse } from "../../../db/openbuch/ladenkasse.ts";
import { today } from "../../../today.ts";
import { MODELL } from "../ablauf/kassentag.ts";
import type { Pruefbon, Prueftag } from "./lesen.ts";

/*
 * Ein Kassentag in den Dateien der DSFinV-K 2.4. Verweise auf Textziffern und Anhänge meinen dieses Dokument des BZSt.
 * Sein Anfangsbestand ist kein Vorgang der Kasse und steht deshalb nicht im Export (Anhang C, „Anfangsbestand“: nicht
 * zwingend); er ist der Bestand in cash_per_currency.csv vom Abschluss davor.
 */

type Tse = typeof ladenkasseTse.$inferSelect;

const FASSUNG = "2.4";

const ortszeit = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "medium" });
const abstand = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", timeZoneName: "longOffset" });

/** `2027-01-04T10:00:00+01:00` (RFC 3339 mit Ortszeit, wie Anhang E sie verlangt) */
export function exportZeit(zeit: Date): string {
  const versatz = abstand
    .formatToParts(zeit)
    .find((teil) => teil.type === "timeZoneName")!
    .value.replace("GMT", "");
  return `${ortszeit.format(zeit).replace(" ", "T")}${versatz || "Z"}`;
}

const summe = (werte: readonly number[]): Cents => werte.reduce((a, c) => a + c, 0);
const schluesselVon = (steuer: KassenSteuer) => KASSEN_STEUERN[steuer].schluessel;

/** Steuerfrei und § 19 UStG teilen sich einen Schlüssel; im Export darf er je Beleg nur einmal stehen */
function jeSchluessel(steuern: Pruefbon["steuern"]) {
  const schluessel = [...new Set(steuern.map((s) => schluesselVon(s.steuer)))].toSorted((a, c) => a - c);
  return schluessel.map((nummer) => {
    const teile = steuern.filter((s) => schluesselVon(s.steuer) === nummer);
    return { nummer, brutto: summe(teile.map((t) => t.brutto)), netto: summe(teile.map((t) => t.netto)), ust: summe(teile.map((t) => t.ust)) };
  });
}

const bonId = ({ vorgang }: Pick<Pruefbon, "vorgang">) => String(vorgang.nummer);
const istBeleg = ({ bon }: Pruefbon) => bon.ergebnis === "beleg";

/** Base64 ohne die Zeilen von PEM; von einer Kette das erste, mit ihm prüft man die Signaturen */
const zertifikatBase64 = (pem: string) => pem.split("-----END CERTIFICATE-----")[0]!.replace("-----BEGIN CERTIFICATE-----", "").replace(/\s+/g, "");

function stammdaten({ tag, abschluss, bons }: Prueftag, tse: readonly Tse[]): DsfinvkZeilen {
  const { firma, kasse, software } = tag.stammdaten;
  const zahlungen = bons.flatMap((bon) => bon.zahlungen);
  return {
    cashpointclosing: [
      {
        ...(tag.tag === today(abschluss.erstelltAm) ? {} : { Z_BUCHUNGSTAG: tag.tag }),
        TAXONOMIE_VERSION: FASSUNG,
        Z_START_ID: String(abschluss.erster ?? ""),
        Z_ENDE_ID: String(abschluss.letzter ?? ""),
        NAME: firma.name,
        STRASSE: firma.strasse,
        PLZ: firma.plz,
        ORT: firma.ort,
        LAND: firma.land,
        STNR: firma.steuernummer,
        USTID: firma.ustId,
        Z_SE_ZAHLUNGEN: summe(zahlungen.map((z) => z.betrag)),
        Z_SE_BARZAHLUNGEN: summe(zahlungen.filter((z) => z.art === "Bar").map((z) => z.betrag)),
      },
    ],
    location: [{ LOC_NAME: firma.name, LOC_STRASSE: firma.strasse, LOC_PLZ: firma.plz, LOC_ORT: firma.ort, LOC_LAND: firma.land, LOC_USTID: firma.ustId }],
    cashregister: [
      {
        KASSE_BRAND: software.name,
        KASSE_MODELL: MODELL,
        KASSE_SERIENNR: kasse.seriennummer,
        KASSE_SW_BRAND: software.name,
        KASSE_SW_VERSION: software.version,
        KASSE_BASISWAEH_CODE: "EUR",
        KEINE_UST_ZUORDNUNG: "0",
      },
    ],
    vat: [...new Map(KASSEN_STEUER_KEYS.map((key) => [schluesselVon(key), KASSEN_STEUERN[key]])).values()].map((s) => ({
      UST_SCHLUESSEL: s.schluessel,
      UST_SATZ: s.satz,
      UST_BESCHR: s.beschreibung,
    })),
    tse: tse.map((t, i) => ({
      TSE_ID: i + 1,
      TSE_SERIAL: t.seriennummer!,
      TSE_SIG_ALGO: t.algorithmus!,
      TSE_ZEITFORMAT: t.zeitformat!,
      TSE_PD_ENCODING: "UTF-8",
      TSE_PUBLIC_KEY: t.schluessel!,
    })),
  };
}

/** Kassenabschlussmodul (Tz. 3.3): Summen je Geschäftsvorfall, je Zahlart und das Bargeld */
function abschlussmodul({ bons, abschluss }: Prueftag): DsfinvkZeilen {
  const faelle = new Map<string, { typ: string; name: string; nummer: number; brutto: Cents; netto: Cents; ust: Cents }>();
  const zahlarten = new Map<string, { typ: string; name: string; betrag: Cents }>();
  for (const bon of bons.filter(istBeleg)) {
    // Ein Beleg hat immer nur eine Art von Geschäftsvorfall
    const { gvTyp: typ, gvName: name } = bon.positionen.find((p) => !p.gestrichen)!;
    for (const { nummer, brutto, netto, ust } of jeSchluessel(bon.steuern)) {
      const key = `${typ}|${name}|${nummer}`;
      const da = faelle.get(key) ?? { typ, name, nummer, brutto: 0, netto: 0, ust: 0 };
      faelle.set(key, { ...da, brutto: da.brutto + brutto, netto: da.netto + netto, ust: da.ust + ust });
    }
    for (const { art, name: zahlart, betrag } of bon.zahlungen) {
      const key = `${art}|${zahlart}`;
      zahlarten.set(key, { typ: art, name: zahlart, betrag: (zahlarten.get(key)?.betrag ?? 0) + betrag });
    }
  }
  return {
    businesscases: [...faelle.values()].map((f) => ({
      GV_TYP: f.typ,
      GV_NAME: f.name,
      AGENTUR_ID: 0,
      UST_SCHLUESSEL: f.nummer,
      Z_UMS_BRUTTO: f.brutto,
      Z_UMS_NETTO: f.netto,
      Z_UST: f.ust,
    })),
    payment: [...zahlarten.values()].map((z) => ({ ZAHLART_TYP: z.typ, ZAHLART_NAME: z.name, Z_ZAHLART_BETRAG: z.betrag })),
    // Was nach dem Abschluss in der Kasse liegt, nicht was an dem Tag dazukam (Tz. 3.3.3: „Kassensturzfähigkeit“)
    cash_per_currency: [{ ZAHLART_WAEH: "EUR", ZAHLART_BETRAG_WAEH: abschluss.bestand }],
  };
}

function tseZeile(bon: Pruefbon, tseId: number): NonNullable<DsfinvkZeilen["transactions_tse"]>[number] {
  const { ende, beginn, fehler } = bon;
  const gemeinsam = { BON_ID: bonId(bon), TSE_ID: tseId, TSE_VORGANGSDATEN: bon.bon.vorgangsdaten };
  if (ende)
    return {
      ...gemeinsam,
      TSE_TANR: ende.transaktion!,
      TSE_TA_START: tseZeit(ende.startzeit!),
      TSE_TA_ENDE: tseZeit(ende.zeit!),
      TSE_TA_VORGANGSART: TSE_VORGANGSART,
      TSE_TA_SIGZ: ende.zaehler!,
      TSE_TA_SIG: ende.signatur!,
    };
  // Ausgefallene TSE: Der Beleg sagt es, der Export nennt den Grund. Begann der Vorgang noch bei ihr, bleibt seine Nummer stehen
  return {
    ...gemeinsam,
    ...(beginn?.transaktion != null ? { TSE_TANR: beginn.transaktion, TSE_TA_START: tseZeit(beginn.zeit!) } : {}),
    TSE_TA_FEHLER: `TSE ausgefallen: ${fehler ?? ""}`,
  };
}

function verweise(bon: Pruefbon, kasse: string): NonNullable<DsfinvkZeilen["references"]>[number][] {
  const { storniert, vorgang, positionen } = bon;
  return [
    ...(vorgang.storniertId
      ? [
          {
            BON_ID: bonId(bon),
            REF_TYP: "Transaktion",
            REF_DATUM: exportZeit(storniert.abschlussAm!),
            REF_Z_KASSE_ID: kasse,
            REF_Z_NR: storniert.zNummer!,
            REF_BON_ID: String(storniert.nummer),
          },
        ]
      : []),
    ...(vorgang.rechnungId ? [{ BON_ID: bonId(bon), REF_TYP: "ExterneRechnung", REF_BON_ID: (positionen[0]?.text ?? "").replace(/^Rechnung /, "") }] : []),
  ];
}

/** Einzelaufzeichnungsmodul (Tz. 3.1) */
function einzelmodul(bons: readonly Pruefbon[], kasse: string, tseNummer: (id: string) => number): DsfinvkZeilen {
  return {
    transactions: bons.map((b) => ({
      BON_ID: bonId(b),
      BON_NR: b.vorgang.nummer,
      BON_TYP: istBeleg(b) ? "Beleg" : "AVBelegabbruch",
      BON_STORNO: b.vorgang.storniertId ? "1" : "0",
      BON_START: exportZeit(b.vorgang.begonnenAm),
      BON_ENDE: exportZeit(b.bon.beendetAm),
      BEDIENER_ID: b.vorgang.bedienerId,
      BEDIENER_NAME: b.vorgang.bediener,
      UMS_BRUTTO: b.bon.summe,
      BON_NOTIZ: b.vorgang.notiz,
    })),
    transactions_vat: bons.flatMap((b) =>
      jeSchluessel(b.steuern).map((s) => ({ BON_ID: bonId(b), UST_SCHLUESSEL: s.nummer, BON_BRUTTO: s.brutto, BON_NETTO: s.netto, BON_UST: s.ust })),
    ),
    // Ein Abbruch endet ohne Zahlung, dafür steht die Zahlart „Keine“ (Anhang B)
    datapayment: bons.flatMap((b) =>
      b.zahlungen.length > 0
        ? b.zahlungen.map((z) => ({ BON_ID: bonId(b), ZAHLART_TYP: z.art as string, ZAHLART_NAME: z.name, BASISWAEH_BETRAG: z.betrag }))
        : [{ BON_ID: bonId(b), ZAHLART_TYP: "Keine", BASISWAEH_BETRAG: 0 }],
    ),
    lines: bons.flatMap((b) =>
      b.positionen.map((p) => ({
        BON_ID: bonId(b),
        POS_ZEILE: String(p.zeile),
        ARTIKELTEXT: p.text,
        GV_TYP: p.gvTyp,
        GV_NAME: p.gvName,
        INHAUS: "0",
        P_STORNO: p.gestrichen ? "1" : "0",
        AGENTUR_ID: 0,
        ART_NR: p.artikelnummer,
        GTIN: p.gtin,
        MENGE: p.menge,
        FAKTOR: 1000,
        EINHEIT: p.einheit,
        STK_BR: p.einzelpreis,
      })),
    ),
    lines_vat: bons.flatMap((b) =>
      b.positionen.map((p) => ({ BON_ID: bonId(b), POS_ZEILE: String(p.zeile), UST_SCHLUESSEL: schluesselVon(p.steuer), POS_BRUTTO: p.betrag })),
    ),
    transactions_tse: bons.map((b) => tseZeile(b, tseNummer(b.vorgang.tseId))),
    references: bons.flatMap((b) => verweise(b, kasse)),
  };
}

export function dsfinvkTag(tag: Prueftag, alleTse: ReadonlyMap<string, Tse>): DsfinvkKassentag {
  const kasse = tag.tag.stammdaten.kasse.seriennummer;
  const ids = [...new Set(tag.bons.map(({ vorgang }) => vorgang.tseId))];
  const tse = ids.map((id) => alleTse.get(id)!);
  return {
    abschluss: { Z_KASSE_ID: kasse, Z_ERSTELLUNG: exportZeit(tag.abschluss.erstelltAm), Z_NR: tag.tag.zNummer },
    zertifikate: new Map(tse.map((t, i) => [i + 1, zertifikatBase64(t.zertifikat)])),
    zeilen: { ...stammdaten(tag, tse), ...abschlussmodul(tag), ...einzelmodul(tag.bons, kasse, (id) => ids.indexOf(id) + 1) },
  };
}
