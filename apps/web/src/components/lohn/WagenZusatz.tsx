import {
  currentYear,
  type DienstwagenWege,
  type DienstwagenZusatz,
  formatEuro,
  hybridReichweite,
  type LohnDienstwagen,
  OHNE_WAGENZUSATZ,
  wagenImMonat,
} from "@haben/core";
import { useState } from "react";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import type { AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { Select } from "../Select.tsx";
import { BetragFeld } from "./BetragFeld.tsx";
import { kilometerkosten, kilometerkostenText, satzText } from "./fahrzeuge.ts";

/* Felder zum Dienstwagen über Listenpreis, Antrieb und Entfernung hinaus; Werte und Prüfung in fahrzeuge.ts */

const BEWERTUNG = [
  { value: "listenpreis", label: "nach dem Listenpreis (1 % im Monat)" },
  { value: "fahrtenbuch", label: "nach dem Fahrtenbuch" },
];
const WEGE: { value: DienstwagenWege; label: string }[] = [
  { value: "monat", label: "0,03 % im Monat, unabhängig von den Fahrten" },
  { value: "fahrten", label: "0,002 % je Tag mit einer Fahrt" },
];
const ZAHLUNG = [
  { value: "lohn", label: "geht vom Netto ab" },
  { value: "direkt", label: "zahlt die Person selbst, etwa als Leasingrate" },
];
const WOCHENTAGE = [5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: n === 1 ? "1 Tag" : `${n} Tage` }));

function KostenFeld({
  label,
  hint,
  value,
  onChange,
  error,
}: {
  label: string;
  hint: string;
  value: number | null;
  onChange: (n: number | null) => void;
  error?: string | undefined;
}) {
  const [text, setText] = useState(kilometerkostenText(value));
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <input
          {...control}
          value={text}
          inputMode="decimal"
          placeholder="0,0000"
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value);
            onChange(kilometerkosten(e.target.value));
          }}
        />
      )}
    </Field>
  );
}

/** Nach dem Antrieb: wann angeschafft und welcher Teil des Listenpreises zählt */
function Ermaessigung({ d, gelesen, aendern, error }: FelderProps) {
  const z = d.zusatz ?? OHNE_WAGENZUSATZ;
  if (d.antrieb === "verbrenner") return null;
  const bruchteil = z.anschaffung !== null && z.anschaffung >= "2019-01-01" && z.anschaffung < "2031-01-01";
  return (
    <>
      <div className="form-row cols-2">
        <Field
          label="Gekauft, geleast oder zuerst überlassen am"
          hint={gelesen && z.anschaffung ? satzText(gelesen) : undefined}
          announceHint
          error={error("dienstwagenAnschaffung")}
        >
          {(control) => <DatumFeld {...control} value={z.anschaffung ?? ""} onChange={(tag) => aendern({ anschaffung: tag || null })} required />}
        </Field>
      </div>
      {d.antrieb === "hybrid" && bruchteil && (
        <label className="checkbox">
          <input type="checkbox" checked={z.satz !== 100} onChange={(e) => aendern({ satz: e.target.checked ? 50 : 100 })} />
          Höchstens 50 g CO₂ je Kilometer oder mindestens {hybridReichweite(z.anschaffung!)} km rein elektrisch: Der halbe Listenpreis zählt
        </label>
      )}
    </>
  );
}

interface FelderProps {
  d: LohnDienstwagen;
  /** Mit den Zahlen aus den Textfeldern, null solange etwas nicht stimmt */
  gelesen: LohnDienstwagen | null;
  aendern: (teil: Partial<DienstwagenZusatz>) => void;
  error: AbschnittProps["error"];
}

export function WagenZusatz(props: Omit<FelderProps, "aendern"> & { setze: (d: LohnDienstwagen) => void }) {
  const { d, setze, error } = props;
  const z = d.zusatz ?? OHNE_WAGENZUSATZ;
  const aendern = (teil: Partial<DienstwagenZusatz>) => setze({ ...d, zusatz: { ...z, ...teil } });
  const wege = (props.gelesen ?? d).entfernungKm > 0;
  const buch = z.fahrtenbuch;
  return (
    <>
      <Ermaessigung {...props} aendern={aendern} />
      <div className="form-row cols-2">
        <Field label="Bewertung" hint="Gilt für das ganze Kalenderjahr; ein Wechsel geht zum Jahresanfang oder mit einem anderen Wagen">
          {(control) => (
            <Select
              {...control}
              value={buch ? "fahrtenbuch" : "listenpreis"}
              options={BEWERTUNG}
              onChange={(wahl) => aendern(wahl === "fahrtenbuch" ? { fahrtenbuch: { kosten: null, netto: null }, privat: true } : { fahrtenbuch: null })}
            />
          )}
        </Field>
        {!buch && wege && (
          <Field
            label="Fahrten zur Arbeit"
            hint={
              z.wege === "fahrten"
                ? "Die Tage trägst du jeden Monat beim Lohn ein, im Jahr zählen höchstens 180. Die Person nennt sie dir schriftlich"
                : undefined
            }
          >
            {(control) => <Select {...control} value={z.wege} options={WEGE} onChange={(neu) => aendern({ wege: neu as DienstwagenWege })} />}
          </Field>
        )}
      </div>
      {buch && (
        <>
          <p className="field-hint" style={{ margin: 0 }}>
            Die Kilometer trägst du jeden Monat beim Lohn ein. Bis die Kosten des Jahres feststehen, rechnet OpenBuch mit 0,001 % des Listenpreises je
            Kilometer. Danach trägst du die Kosten je Kilometer hier rückwirkend ab Januar ein und korrigierst die Monate.
          </p>
          <div className="form-row cols-2">
            <KostenFeld
              label="Kosten je Kilometer in Euro (optional)"
              hint="Alle Kosten des Jahres mit Umsatzsteuer und 12,5 % Abschreibung, geteilt durch alle Kilometer; bei Elektroautos die Abschreibung nur anteilig"
              value={buch.kosten}
              onChange={(kosten) => aendern({ fahrtenbuch: { ...buch, kosten } })}
            />
            <KostenFeld
              label="Kosten je Kilometer netto in Euro (optional)"
              hint="Für die Umsatzsteuer: ohne Umsatzsteuer und mit der vollen Abschreibung"
              value={buch.netto}
              onChange={(netto) => aendern({ fahrtenbuch: { ...buch, netto } })}
              error={error("dienstwagenKosten")}
            />
          </div>
        </>
      )}
      {!buch && wege && (
        <label className="checkbox">
          <input type="checkbox" checked={!z.privat} onChange={(e) => aendern({ privat: !e.target.checked })} />
          Nur für Fahrten zur Arbeit: Privatfahrten sind schriftlich untersagt
        </label>
      )}
      {wege && (
        <label className="checkbox">
          <input type="checkbox" checked={z.pauschal15} onChange={(e) => aendern({ pauschal15: e.target.checked })} />
          Fahrten zur Arbeit bis zur Entfernungspauschale mit 15 % versteuern; die Steuer zahlt der Betrieb, Beiträge fallen nicht an
        </label>
      )}
      <div className="form-row cols-2">
        {wege && z.pauschal15 && z.wege === "monat" && !buch && (
          <Field label="Arbeitstage in der Woche vor Ort" hint="Bei fünf Tagen gelten 15 Fahrten im Monat, sonst entsprechend weniger">
            {(control) => <Select {...control} value={String(z.wochentage)} options={WOCHENTAGE} onChange={(n) => aendern({ wochentage: Number(n) })} />}
          </Field>
        )}
        <BetragFeld
          label="Nutzungsentgelt im Monat in Euro (optional)"
          hint="Was die Person für die private Nutzung zahlt; es mindert den Sachbezug"
          value={z.nutzungsentgelt}
          onChange={(nutzungsentgelt) => aendern({ nutzungsentgelt })}
        />
        {z.nutzungsentgelt > 0 && (
          <Field label="Das Nutzungsentgelt">
            {(control) => (
              <Select {...control} value={z.direkt ? "direkt" : "lohn"} options={ZAHLUNG} onChange={(wahl) => aendern({ direkt: wahl === "direkt" })} />
            )}
          </Field>
        )}
      </div>
    </>
  );
}

/** Werte eines Monats mit den Zusatzangaben; bei einzelnen Fahrten und Fahrtenbuch das, was eine Fahrt oder ein Kilometer kostet */
export function wagenVorschau(d: LohnDienstwagen): { privat: number; fahrten: number; je: "monat" | "fahrt" | "km" } | null {
  const buch = d.zusatz?.fahrtenbuch != null;
  const einzeln = d.zusatz?.wege === "fahrten";
  // Je Kilometer aus 1.000 Kilometern, damit der Betrag nicht auf ganze Cent gerundet ist
  const r = wagenImMonat(d, currentYear(), { tage: [1], vorher: 0, kmPrivat: 1_000, kmWege: 0 });
  if (!r.ok) return null;
  return { privat: r.monat.privat, fahrten: r.monat.wege, je: buch ? "km" : einzeln ? "fahrt" : "monat" };
}

export function WagenVorschau({ d, mitBeitraegen }: { d: LohnDienstwagen; mitBeitraegen: boolean }) {
  const v = wagenVorschau(d);
  if (!v) return null;
  const pauschal = d.zusatz?.pauschal15 === true;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      <span aria-live="polite">
        {v.je === "km" ? (
          <>
            Sachbezug je Kilometer:{" "}
            <span className="amount">{(v.privat / 100_000).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} €</span>
            {d.zusatz?.fahrtenbuch?.kosten === null && ", vorläufig"}.
          </>
        ) : (
          <>
            Sachbezug je Monat: <span className="amount">{formatEuro(v.privat)}</span> für private Fahrten
            {v.fahrten > 0 && (
              <>
                {" und "}
                <span className="amount">{formatEuro(v.fahrten)}</span> {v.je === "fahrt" ? "je Tag mit einer Fahrt zur Arbeit" : "für die Fahrten zur Arbeit"}
              </>
            )}
            {(d.zusatz?.nutzungsentgelt ?? 0) > 0 && ", nach dem Nutzungsentgelt"}.
          </>
        )}
      </span>{" "}
      Er zählt zum Brutto{mitBeitraegen && " und zum Entgelt der Sozialversicherung"}, wird versteuert und nicht ausgezahlt
      {pauschal && "; der pauschal versteuerte Teil zählt für Steuer und Beiträge der Person nicht"}.
    </p>
  );
}
