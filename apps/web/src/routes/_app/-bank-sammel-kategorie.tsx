import { DIRECT_BOOKINGS, NOTIZ_MAX_ZEICHEN } from "@haben/core";
import { getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { kategorieAngabe, KategorieFelder, kategorieWahlFuer, type KategorieWahl, steuerfreieKategorieFehler } from "../../components/KategorieFelder.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { kategorisiereUmsaetzeFn } from "../../server/functions/bank-abgleich.ts";
import { type Data, zuordnungsOptionen } from "./-bank-daten.ts";
import { type BankKostenwahl, BankKostenstellenWahl } from "./-bank-kostenstellen.tsx";
import { mitMinus, sammelRichtung, sammelSumme, sammelVorschau, umsaetzeText, type VorschauZeile } from "./-bank-sammel.ts";
import { type Auswahl, useSammelaktion } from "./-bank-sammel-aktion.ts";
import { mitSammelRueckfrage } from "./-bank-sammel-rueckfrage.ts";

const bankRoute = getRouteApi("/_app/bank");

/** Alle markierten Umsätze auf eine Kategorie buchen, etwa Kontoführung oder Kartenzahlungen ohne Rechnung */
export function SammelKategorieDialog({ b, data, onClose }: { b: Auswahl; data: Data; onClose: () => void }) {
  const richtung = sammelRichtung(b.auswahl);
  if (richtung === "gemischt") {
    return (
      <FormDialog open title="Auf eine Kategorie buchen" onClose={onClose}>
        <form onSubmit={(event) => event.preventDefault()} noValidate>
          <p style={{ marginBottom: 0 }}>
            Markiert sind Eingänge und Ausgänge. Eine Kategorie gilt nur für eines von beiden. Mit den Filtern „Zugänge“ und „Abgänge“ über der Liste siehst du
            nur eine Richtung.
          </p>
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Zurück
            </button>
          </div>
        </form>
      </FormDialog>
    );
  }
  return <KategorieFormular b={b} data={data} onClose={onClose} />;
}

function KategorieFormular({ b, data, onClose }: { b: Auswahl; data: Data; onClose: () => void }) {
  const kategorisieren = mitSammelRueckfrage(useServerFn(kategorisiereUmsaetzeFn));
  const ausfuehren = useSammelaktion(b);
  const { wirtschaftsjahrBeginn } = bankRoute.useRouteContext();
  const { kategorieOptionen } = zuordnungsOptionen(data);
  const summe = sammelSumme(b.auswahl);
  // Steuerfreie Erlöse brauchen je Umsatz Leistungstag und Vorschrift und werden einzeln gebucht
  const options = {
    ...kategorieOptionen,
    kategorien: kategorieOptionen.kategorien.filter((k) => k.art === (summe > 0 ? "einnahme" : "ausgabe") && k.value !== "steuerfrei"),
  };
  // Bankgebühren und Zinsen haben ihr festes Konto und keine Kategorie
  const fest = summe > 0 ? "zinsertrag" : "gebuehren";
  const [festesKonto, setFestesKonto] = useState(false);
  const [wahl, setWahl] = useState<KategorieWahl>(() => kategorieWahlFuer(options, summe));
  const [kosten, setKosten] = useState<BankKostenwahl>({});
  const [note, setNote] = useState("");
  const angabe = kategorieAngabe(wahl, options.ownAccounts ?? []);
  const vorschau = sammelVorschau(b.auswahl, festesKonto ? fest : angabe, data.kontenrahmen, wirtschaftsjahrBeginn);
  const { form, check, error } = useSubmitCheck({ befreiung: festesKonto ? null : steuerfreieKategorieFehler(wahl, summe).befreiung }, { feldregeln: true });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void ausfuehren(
      () =>
        kategorisieren({
          data: {
            transactionIds: b.auswahl.map((u) => u.id),
            kategorie: festesKonto ? fest : { kategorie: wahl.kategorie, steuersatz: wahl.steuersatz, ownAccountId: wahl.ownAccountId, oss: angabe.oss },
            ...kosten,
            note: note.trim() || undefined,
          },
        }),
      "gebucht",
    );
    onClose();
  }

  return (
    <FormDialog open title={`${umsaetzeText(b.auswahl.length)} auf eine Kategorie buchen`} onClose={onClose}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <Field label="Buchen als">
          {(control) => (
            <select {...control} value={festesKonto ? fest : "kategorie"} onChange={(e) => setFestesKonto(e.target.value === fest)}>
              <option value="kategorie">{summe > 0 ? "Einnahme nach Kategorie" : "Ausgabe nach Kategorie"}</option>
              <option value={fest}>{DIRECT_BOOKINGS[fest]}</option>
            </select>
          )}
        </Field>
        {!festesKonto && (
          <KategorieFelder
            options={options}
            value={wahl}
            amount={summe}
            buchungstag={b.auswahl[0]?.bookingDate}
            jeUmsatz
            befreiungFehler={error("befreiung")}
            onChange={setWahl}
          />
        )}
        <BankKostenstellenWahl kostenstellen={data.kostenstellen} wert={kosten} onChange={setKosten} />
        <Field label="Notiz (optional)">
          {(control) => <input {...control} maxLength={NOTIZ_MAX_ZEICHEN} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {vorschau && <Vorschau zeilen={vorschau} />}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            {umsaetzeText(b.auswahl.length)} buchen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Summe je Konto, damit eine falsche Kategorie vor dem Buchen auffällt */
function Vorschau({ zeilen }: { zeilen: readonly VorschauZeile[] }) {
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="section-label">Wird gebucht</div>
      <table aria-label="Summen je Konto" className="sammel-vorschau">
        <tbody>
          {zeilen.map((z) => (
            <tr key={`${z.konto}|${z.steuer}`}>
              <th scope="row">
                <span className="mono">{z.konto}</span>
                {z.kontoName && ` · ${z.kontoName}`}
              </th>
              <td className="muted">{z.steuer === "ohne" ? "" : z.steuer}</td>
              <td className="amount">{mitMinus(z.betrag)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
