import {
  type Cents,
  fahrtageImMonat,
  fahrtKilometergeld,
  fahrtkostenHoechstens,
  formatEuro,
  kilometergeldDE,
  type Lohnart,
  mahlzeitenBetrag,
  mahlzeitenwerte,
  monatsgrenzen,
  parseEuro,
} from "@haben/core";
import { type ReactNode, useState } from "react";
import { Field } from "../Field.tsx";

/* Rechnet den Betrag eines Bezugs aus Kilometern, Tagen oder Mahlzeiten; er bleibt im Feld darunter änderbar */

interface Ergebnis {
  betrag: Cents;
  bezeichnung: string;
}
interface Props {
  jahr: number;
  setze: (e: Ergebnis) => void;
}

const FUENF_TAGE = 5;
const zahl = (text: string) => (/^\d{1,4}$/.test(text.trim()) ? Number(text) : 0);

function Zahlfeld({ label, hint, value, onChange }: { label: string; hint?: ReactNode; value: string; onChange: (text: string) => void }) {
  return (
    <Field label={label} hint={hint}>
      {(control) => <input {...control} value={value} onChange={(e) => onChange(e.target.value)} inputMode="decimal" autoComplete="off" />}
    </Field>
  );
}

function Fahrten({ jahr, setze }: Props) {
  const [km, setKm] = useState("");
  const [tage, setTage] = useState(String(fahrtageImMonat(FUENF_TAGE)));
  const rechne = (strecke: string, anzahl: string) => {
    const betrag = fahrtkostenHoechstens(jahr, zahl(strecke), zahl(anzahl));
    if (betrag > 0) setze({ betrag, bezeichnung: `Fahrtkostenzuschuss, ${zahl(strecke)} km an ${zahl(anzahl)} Tagen` });
  };
  return (
    <div className="form-row cols-2">
      <Zahlfeld
        label="Weg zur Arbeit in km"
        hint="Einfache Strecke in vollen Kilometern"
        value={km}
        onChange={(text) => {
          setKm(text);
          rechne(text, tage);
        }}
      />
      <Zahlfeld
        label="Arbeitstage im Monat"
        hint={`Ohne Nachweis ${fahrtageImMonat(FUENF_TAGE)} bei fünf Tagen in der Woche, ${fahrtageImMonat(3)} bei drei`}
        value={tage}
        onChange={(text) => {
          setTage(text);
          rechne(km, text);
        }}
      />
    </div>
  );
}

function Mahlzeiten({ jahr, setze }: Props) {
  const [w, setW] = useState({ fruehstueck: "", hauptmahlzeit: "", zuzahlung: "" });
  const werte = mahlzeitenwerte(jahr);
  if (!werte) return null;
  const set = (teil: Partial<typeof w>) => {
    const neu = { ...w, ...teil };
    setW(neu);
    const anzahl = { fruehstueck: zahl(neu.fruehstueck), hauptmahlzeit: zahl(neu.hauptmahlzeit) };
    const betrag = mahlzeitenBetrag(jahr, anzahl, parseEuro(neu.zuzahlung) ?? 0);
    if (betrag) setze({ betrag, bezeichnung: `Mahlzeiten vom Betrieb (${anzahl.fruehstueck + anzahl.hauptmahlzeit})` });
  };
  return (
    <>
      <div className="form-row cols-2">
        <Zahlfeld label="Frühstücke" hint={`je ${formatEuro(werte.fruehstueck)}`} value={w.fruehstueck} onChange={(fruehstueck) => set({ fruehstueck })} />
        <Zahlfeld
          label="Mittag- und Abendessen"
          hint={`je ${formatEuro(werte.hauptmahlzeit)}`}
          value={w.hauptmahlzeit}
          onChange={(hauptmahlzeit) => set({ hauptmahlzeit })}
        />
      </div>
      <Zahlfeld
        label="Das zahlt die Person selbst (optional)"
        hint="Für alle zusammen, in Euro"
        value={w.zuzahlung}
        onChange={(zuzahlung) => set({ zuzahlung })}
      />
    </>
  );
}

function Kilometer({ jahr, setze }: Props) {
  const [km, setKm] = useState("");
  const [fahrzeug, setFahrzeug] = useState(kilometergeldDE.fahrzeuge[0]!.id);
  const rechne = (strecke: string, art: string) => {
    const r = fahrtKilometergeld(kilometergeldDE, { datum: monatsgrenzen(jahr, 1).erster, km: zahl(strecke), fahrzeug: art, hinUndZurueck: false });
    if (r && r.betrag > 0) setze({ betrag: r.betrag, bezeichnung: `Kilometergeld, ${zahl(strecke)} km` });
  };
  return (
    <div className="form-row cols-2">
      <Zahlfeld
        label="Gefahrene Kilometer"
        value={km}
        onChange={(text) => {
          setKm(text);
          rechne(text, fahrzeug);
        }}
      />
      <Field label="Fahrzeug">
        {(control) => (
          <select
            {...control}
            value={fahrzeug}
            onChange={(e) => {
              setFahrzeug(e.target.value);
              rechne(km, e.target.value);
            }}
          >
            {kilometergeldDE.fahrzeuge.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
}

const RECHNER = { fahrten: Fahrten, mahlzeiten: Mahlzeiten, kilometer: Kilometer };

export function Betragsrechner({ art, ...props }: Props & { art: NonNullable<Lohnart["rechner"]> }) {
  const Rechner = RECHNER[art];
  return <Rechner {...props} />;
}
