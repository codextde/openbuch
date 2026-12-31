import {
  type CarDrive,
  dienstwagenvorteil,
  EINZELBEWERTUNG_FAHRTEN,
  formatEuro,
  hybridReichweite,
  parseEuro,
  PRIVATE_USE_RATE_LABELS,
  type PrivateUseRate,
  privateUseMonth,
  suggestedPrivateUseRate,
  volleKilometer,
} from "@haben/core";
import { type ReactNode, useState } from "react";
import { rateHint } from "../../components/asset-form-lesen.ts";
import { DRIVE_OPTIONS, rateOptions } from "../../components/AssetFormTeile.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { Select } from "../../components/Select.tsx";
import { RechtLink } from "../rechte/use-recht.tsx";
import { Ergebnis } from "./FahrzeugWege.tsx";

/*
 * Rechner für den geldwerten Vorteil eines Dienstwagens im Monat (§ 8 Abs. 2 Satz 2 bis 5 EStG). Er bucht und speichert nichts. Den
 * Verbrenner mit 1 % und 0,03 % rechnet und bucht die Lohnabrechnung aus den Stammdaten selbst (lohnabrechnung/dienstwagen.ts); alles
 * andere kommt als Sachbezug von Hand hinein, nie beides.
 */

const WEGE = [
  { value: "monat", label: "0,03 % im Monat" },
  { value: "fahrten", label: "0,002 % je Fahrt" },
] as const;

const leer = {
  /** satz null: der Vorschlag */
  ...{ preis: "", antrieb: "verbrenner" as CarDrive, anschaffung: "", satz: null as PrivateUseRate | null, privat: true, km: "" },
  ...{ wege: "monat" as (typeof WEGE)[number]["value"], fahrten: "", vorher: "", entgelt: "" },
};
type Eingabe = typeof leer;

const zahl = (text: string) => Number(text) || 0;

/** null, solange Listenpreis oder, beim Elektro- und Hybridauto, das Datum fehlt */
export function rechneDienstwagen(e: Eingabe) {
  const listPrice = parseEuro(e.preis);
  if (!listPrice || listPrice < 0 || (e.antrieb !== "verbrenner" && !e.anschaffung)) return null;
  const rate = e.satz ?? suggestedPrivateUseRate(e.antrieb, listPrice, e.anschaffung);
  const { withdrawal } = privateUseMonth({ drive: e.antrieb, listPrice, rate, vat: false });
  const vorteil = dienstwagenvorteil({
    einProzent: withdrawal,
    privat: e.privat,
    km: volleKilometer(e.km),
    fahrten: e.wege === "fahrten" ? { imMonat: zahl(e.fahrten), vorher: zahl(e.vorher) } : null,
    nutzungsentgelt: Math.max(parseEuro(e.entgelt) ?? 0, 0),
  });
  return { rate, vorteil, imLohn: e.antrieb === "verbrenner" && e.privat && e.wege === "monat" && vorteil.nutzungsentgelt === 0 };
}

/** Wohin der Betrag gehört, damit er genau einmal im Lohn steht */
function ImLohn({ selbst }: { selbst: boolean }) {
  return (
    <p className="small" style={{ margin: 0 }}>
      {selbst
        ? "Das rechnet die Lohnabrechnung selbst: Trag Listenpreis und Kilometer beim Mitarbeiter unter „Dienstwagen“ ein, nicht noch einmal als Sachbezug."
        : "Diesen Fall rechnet die Lohnabrechnung nicht selbst: Trag den Betrag jeden Monat als „Sachbezug, steuerpflichtig“ ein und lass „Dienstwagen“ beim Mitarbeiter frei. Die Umsatzsteuer auf die Überlassung buchst du dann von Hand."}
    </p>
  );
}

function Zahl({ label, hint, wert, onWert, dezimal }: { label: string; hint?: ReactNode; wert: string; onWert: (wert: string) => void; dezimal?: boolean }) {
  return (
    <Field label={label} hint={hint}>
      {(control) => (
        <input
          {...control}
          className="num"
          inputMode={dezimal ? "decimal" : "numeric"}
          autoComplete="off"
          value={wert}
          onChange={(e) => onWert(dezimal ? e.target.value : e.target.value.replace(/\D/g, ""))}
        />
      )}
    </Field>
  );
}

/** Ob ein Plug-in-Hybrid begünstigt ist, hängt an CO₂-Ausstoß und Reichweite; das weiß nur, wer den Wagen kennt */
function Satz({ e, rate, onSatz }: { e: Eingabe; rate: PrivateUseRate; onSatz: (satz: PrivateUseRate) => void }) {
  const preis = parseEuro(e.preis);
  const vorschlag = suggestedPrivateUseRate(e.antrieb, preis ?? 0, e.anschaffung);
  const hybrid =
    e.antrieb === "hybrid" && vorschlag === 50
      ? `0,5\u00a0% nur mit höchstens 50\u00a0g CO₂ je km oder mindestens ${hybridReichweite(e.anschaffung)}\u00a0km rein elektrischer Reichweite. Sonst gilt 1\u00a0%.`
      : null;
  const wagen = { acquisitionDate: e.anschaffung, openingDate: "", disposalDate: "", privateUseDate: null };
  return (
    <Field label="Satz je Monat" hint={hybrid ?? rateHint(e.antrieb, preis, wagen, rate)} announceHint>
      {(control) => (
        <Select {...control} value={String(rate)} options={rateOptions(vorschlag, e.anschaffung)} onChange={(v) => onSatz(Number(v) as PrivateUseRate)} />
      )}
    </Field>
  );
}

export function Dienstwagen() {
  const [e, setE] = useState(leer);
  const set = (neu: Partial<Eingabe>) => setE((alt) => ({ ...alt, ...neu }));
  const r = rechneDienstwagen(e);
  return (
    <section className="card stack" aria-labelledby="dienstwagen-heading">
      <h2 id="dienstwagen-heading">Dienstwagen: was im Lohn dazukommt</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Darf ein Mitarbeiter oder Geschäftsführer den Wagen auch privat oder für den Weg zur Arbeit fahren, ist das Arbeitslohn. Rechne hier den Betrag für
        einen Monat aus. Gespeichert wird hier nichts.
      </p>
      <div className="form-grid">
        <Zahl
          label="Bruttolistenpreis (€)"
          hint="Neupreis bei der Erstzulassung mit Sonderausstattung und Umsatzsteuer"
          wert={e.preis}
          onWert={(preis) => set({ preis })}
          dezimal
        />
        <Field label="Antrieb">
          {(control) => <Select {...control} value={e.antrieb} options={DRIVE_OPTIONS} onChange={(v) => set({ antrieb: v as CarDrive, satz: null })} />}
        </Field>
        {e.antrieb !== "verbrenner" && (
          <Field label="Angeschafft am" hint="Beim Leasing der Beginn">
            {(control) => <DatumFeld {...control} value={e.anschaffung} onChange={(anschaffung) => set({ anschaffung, satz: null })} />}
          </Field>
        )}
        {e.antrieb !== "verbrenner" && r && <Satz e={e} rate={r.rate} onSatz={(satz) => set({ satz })} />}
        <Zahl
          label="Zuzahlung im Monat (€, optional)"
          hint="Was die Person selbst für den Wagen zahlt"
          wert={e.entgelt}
          onWert={(entgelt) => set({ entgelt })}
          dezimal
        />
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={e.privat} onChange={(ev) => set({ privat: ev.target.checked })} />
        <span>Auch für private Fahrten</span>
      </label>
      <Optionsfelder label="Wege zur Arbeit" options={WEGE} value={e.wege} onChange={(wege) => set({ wege })} />
      <div className="form-grid">
        <Zahl label="Kilometer einfach" wert={e.km} onWert={(km) => set({ km })} dezimal />
        {e.wege === "fahrten" && (
          <>
            <Zahl label="Fahrten in diesem Monat" hint="Tage, mit Datum aufgeschrieben" wert={e.fahrten} onWert={(fahrten) => set({ fahrten })} />
            <Zahl
              label="Fahrten davor im Jahr"
              hint={`Es zählen höchstens ${EINZELBEWERTUNG_FAHRTEN} im Jahr`}
              wert={e.vorher}
              onWert={(vorher) => set({ vorher })}
            />
          </>
        )}
      </div>
      {e.wege === "fahrten" && (
        <p className="small muted" style={{ margin: 0 }}>
          Lohnt sich bei weniger als 15 Fahrten im Monat. Die Art gilt einheitlich für das ganze Jahr.
        </p>
      )}
      {r ? (
        <>
          <Ergebnis
            zeilen={[
              ...(e.privat ? [{ label: `Private Fahrten, ${PRIVATE_USE_RATE_LABELS[r.rate]} des Listenpreises`, value: formatEuro(r.vorteil.privat) }] : []),
              { label: r.vorteil.fahrten === null ? "Wege zur Arbeit" : `Wege zur Arbeit, ${r.vorteil.fahrten} Fahrten`, value: formatEuro(r.vorteil.wege) },
              ...(r.vorteil.nutzungsentgelt > 0 ? [{ label: "Zuzahlung", value: formatEuro(-r.vorteil.nutzungsentgelt) }] : []),
              { label: "Geldwerter Vorteil im Monat", value: formatEuro(r.vorteil.gesamt), strong: true as const },
            ]}
          />
          <ImLohn selbst={r.imLohn} />
        </>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>
          {parseEuro(e.preis) ? "Es fehlt noch das Datum der Anschaffung." : "Trag den Listenpreis ein, dann steht hier der Betrag."}
        </p>
      )}
      <div className="actions">
        <RechtLink to="/lohn" className="btn">
          Zur Lohnabrechnung
        </RechtLink>
      </div>
    </section>
  );
}
