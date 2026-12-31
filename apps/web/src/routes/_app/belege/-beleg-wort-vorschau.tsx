import { formatTaxRate, ohneUnsichtbares } from "@haben/core";
import type { Word } from "@speicherstadt/pdf/text-layer";
import { type RefObject, useEffect, useState } from "react";
import { BelegVorschau } from "../../../components/BelegVorschau.tsx";
import { Field } from "../../../components/Field.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { Select, type SelectGroup } from "../../../components/Select.tsx";
import { zielVonFeld } from "../../../openbuch/belege/wortfeld.ts";
import { ibansImText } from "../../../openbuch/belege/wortwert.ts";
import { useRahmenAn } from "../../../openbuch/belege/rahmen-an.ts";
import type { BelegFormApi } from "./-beleg-aktionen.tsx";
import type { Detail } from "./-beleg-vorschau.tsx";
import { gewaehltesZiel, type WortZiel } from "./-beleg-wort.ts";
import { ZahlungsangabenDialog } from "./-beleg-zahlungsangaben.tsx";

/** So lange wartet die Zeile, bevor sie sagt, dass der Text noch gelesen wird: Ein PDF mit Text ist vorher da */
const WARTEN_MS = 1500;

/** Die Felder zur Wahl; die IBAN nur, wo es Zahlungsangaben gibt und der Lieferant nicht selbst abbucht */
function zielGruppen(saetze: readonly number[], positionen: readonly number[], iban: boolean): SelectGroup[] {
  return [
    {
      title: "Belegdaten",
      options: [
        { value: "lieferant", label: "Rechnungssteller" },
        { value: "nummer", label: "Rechnungsnummer" },
        { value: "datum", label: "Belegdatum" },
        { value: "faellig", label: "Fälligkeit" },
        { value: "von", label: "Leistung von" },
        { value: "bis", label: "Leistung bis" },
        { value: "ustId", label: "USt-IdNr." },
        ...(iban ? [{ value: "iban", label: "IBAN" }] : []),
        { value: "notiz", label: "Notiz" },
      ],
    },
    {
      title: "Beträge",
      options: [
        { value: "gesamt", label: "Gesamt laut Beleg" },
        ...saetze.map((satz) => ({ value: `satz:${satz}`, label: `Umsatzsteuer ${formatTaxRate(satz)} laut Beleg` })),
      ],
    },
    {
      title: "Positionen",
      options: positionen.flatMap((key, i) => [
        { value: `text:${key}`, label: `Beschreibung Position ${i + 1}` },
        { value: `betrag:${key}`, label: `Betrag Position ${i + 1}` },
      ]),
    },
  ].filter((gruppe) => gruppe.options.length > 0);
}

/**
 * Die Vorschau eines offenen Belegs: Ein angeklicktes oder mit der Tastatur gewähltes Wort und der Text in einem Rahmen
 * wandern in das Feld, das über den Seiten gewählt ist (#2289): das im Formular zuletzt angeklickte. Bei Scans und Fotos
 * kommen die Wörter aus der Texterkennung; ohne sie hat ein Bild keine Wahl.
 * `saetze` sind die Steuersätze des Formulars, `positionen` die Schlüssel seiner Positionen. Gesperrte Belege zeigen die
 * Vorschau ohne Wahl.
 */
export function BelegWortVorschau({
  beleg,
  saetze,
  positionen,
  weg,
  api,
}: {
  beleg: Detail["document"] & { eRechnung: boolean };
  saetze: readonly number[];
  positionen: readonly number[];
  weg: Detail["zahlungsweg"];
  api: RefObject<BelegFormApi | null>;
}) {
  const [gewaehlt, setZiel] = useState<WortZiel>("nummer");
  const [stand, setStand] = useState<string | null>(null);
  const [iban, setIban] = useState<string | null>(null);
  const [rahmen, setRahmen] = useRahmenAn();
  const { text, setText } = useTextstand();
  const gruppen = zielGruppen(saetze, positionen, weg !== null && !weg.angaben.abbuchung);
  // Verschwindet das gewählte Feld, gilt die Rechnungsnummer, dauerhaft; der Effekt übernimmt den Rückfall
  const ziel = gewaehltesZiel(gewaehlt, saetze, positionen);
  useEffect(() => {
    if (ziel !== gewaehlt) setZiel(ziel);
  }, [ziel, gewaehlt]);
  useEffect(() => {
    const merken = ({ target }: FocusEvent) => {
      const feld = target instanceof Element ? zielVonFeld(target) : null;
      if (feld) setZiel(feld);
    };
    document.addEventListener("focusin", merken);
    return () => document.removeEventListener("focusin", merken);
  }, []);
  const bezeichnung = gruppen.flatMap((gruppe) => gruppe.options).find((o) => o.value === ziel)?.label ?? "das Feld";

  function uebernehmen(wort: Word | null) {
    if (!wort) return setStand("Hier steht kein lesbarer Text.");
    const gezeigt = kurz(ohneUnsichtbares(wort.text.replace(/\s+/g, " ")));
    if (ziel === "iban") {
      const [gefunden] = ibansImText(wort.text);
      setIban(gefunden ?? null);
      return setStand(gefunden ? null : `„${gezeigt}“ ist keine gültige IBAN.`);
    }
    const eingetragen = api.current?.einfuegen(ziel, wort.text) ?? false;
    setStand(eingetragen ? `„${gezeigt}“ steht in ${bezeichnung}.` : `„${gezeigt}“ lässt sich in ${bezeichnung} nicht übernehmen.`);
  }

  // Ein PDF hat meist Text und zeigt die Zeile gleich; ein Foto erst, wenn seine Wörter da sind oder gerade gelesen werden
  const mitWahl = beleg.mimeType === "application/pdf" || text === "da" || text === "wartet";
  return (
    <>
      <BelegVorschau
        beleg={beleg}
        onWort={uebernehmen}
        rahmen={rahmen}
        onText={(vorhanden) => setText(vorhanden ? "da" : "fehlt")}
        wahl={
          mitWahl && (
            <div className="beleg-wort-wahl">
              <button
                type="button"
                className={rahmen ? "btn btn-sm rahmen-knopf an" : "btn btn-sm rahmen-knopf"}
                aria-pressed={rahmen}
                onClick={() => setRahmen(!rahmen)}
              >
                <Icon name="crop" size={16} />
                <span>Rahmen ziehen</span>
              </button>
              <Field label="Wort übernehmen in">
                {(control) => <Select {...control} value={ziel} groups={gruppen} onChange={(next) => setZiel(next as WortZiel)} />}
              </Field>
              <p className="small muted" role="status">
                {text === "wartet" ? "Der Text des Belegs wird gerade gelesen." : stand}
              </p>
            </div>
          )
        }
      />
      {iban && weg && <ZahlungsangabenDialog documentId={beleg.id} weg={weg} iban={iban} onClose={() => setIban(null)} />}
    </>
  );
}

/** Ein Rahmen kann Absätze treffen; in der Meldung genügt der Anfang */
const kurz = (text: string) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);

/** Ob die Wörter der ersten Seite da sind; „wartet“ erst, wenn es spürbar dauert */
function useTextstand() {
  const [text, setText] = useState<"offen" | "wartet" | "da" | "fehlt">("offen");
  useEffect(() => {
    const uhr = setTimeout(() => setText((bisher) => (bisher === "offen" ? "wartet" : bisher)), WARTEN_MS);
    return () => clearTimeout(uhr);
  }, []);
  return { text, setText };
}
