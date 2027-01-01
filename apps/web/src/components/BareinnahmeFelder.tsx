import { bareinnahmeText, istOss, istSphaerenEinnahme, OSS_BEHANDLUNG_KEYS, SPHAEREN_EINNAHMEN, type BareinnahmeAngabe } from "@haben/core";
import { EuKundeWahl } from "../openbuch/umsatzsteuer/EuKundeWahl.tsx";
import { Field } from "./Field.tsx";
import { OssZahlungFelder } from "./OssZahlungFelder.tsx";

/** Steuer einer Bareinnahme ohne Rechnung (#276); Kleinunternehmer ohne Umsatzsteuer, sonst 19 %, 7 % oder 0 % für Photovoltaik */
const OPTIONEN: { angabe: BareinnahmeAngabe; kleinunternehmer: boolean | null }[] = [
  { angabe: { behandlung: "regulaer", steuersatz: 1900 }, kleinunternehmer: false },
  { angabe: { behandlung: "regulaer", steuersatz: 700 }, kleinunternehmer: false },
  { angabe: { behandlung: "regulaer", steuersatz: 0 }, kleinunternehmer: false },
  { angabe: { behandlung: "kleinunternehmer", steuersatz: 0 }, kleinunternehmer: true },
  { angabe: { behandlung: "steuerfrei", steuersatz: 0 }, kleinunternehmer: null },
  { angabe: { behandlung: "spendeErhalten", steuersatz: 0 }, kleinunternehmer: null },
  { angabe: { behandlung: "zuschuss", steuersatz: 0 }, kleinunternehmer: null },
  ...OSS_BEHANDLUNG_KEYS.map((behandlung) => ({ angabe: { behandlung, steuersatz: 0 }, kleinunternehmer: false })),
];

/** Den Satz des Ziellands wählt ein eigenes Feld */
const wert = (a: BareinnahmeAngabe) => (istOss(a.behandlung) ? a.behandlung : `${a.behandlung}:${a.steuersatz}`);

/** Spende und Zuschuss nur mit eingeschalteten Sphären (#3769), die Steuer des Ziellands nur mit dem One-Stop-Shop */
const passend = (kleinunternehmer: boolean, mitSphaeren: boolean, mitZielland: boolean) =>
  OPTIONEN.filter(
    ({ angabe: { behandlung }, kleinunternehmer: nur }) =>
      (nur === null || nur === kleinunternehmer) && (mitSphaeren || !istSphaerenEinnahme(behandlung)) && (mitZielland || !istOss(behandlung)),
  );

/**
 * Die gewählte Behandlung, wenn sie zum Kleinunternehmer-Stand im Monat der Bareinnahme passt, sonst die erste passende
 * (19 % bzw. Kleinunternehmer): Mit dem Datum kann sich der Stand ändern
 */
export function bareinnahmeWahl(gewaehlt: BareinnahmeAngabe | null, kleinunternehmer: boolean, mitSphaeren: boolean, mitZielland = false): BareinnahmeAngabe {
  const optionen = passend(kleinunternehmer, mitSphaeren, mitZielland);
  return gewaehlt !== null && optionen.some((o) => wert(o.angabe) === wert(gewaehlt)) ? gewaehlt : optionen[0]!.angabe;
}

export function BareinnahmeFelder({
  kleinunternehmer,
  mitSphaeren,
  mitZielland = false,
  tag,
  value,
  onChange,
}: {
  kleinunternehmer: boolean;
  mitSphaeren: boolean;
  mitZielland?: boolean;
  /** Tag der Bareinnahme, Vorgabe für das Leistungsdatum bei der Steuer des Ziellands */
  tag?: string;
  value: BareinnahmeAngabe;
  onChange: (angabe: BareinnahmeAngabe) => void;
}) {
  const optionen = passend(kleinunternehmer, mitSphaeren, mitZielland);
  const art = (
    <Field
      label={mitSphaeren ? "Einnahme und Umsatzsteuer" : "Umsatzsteuer"}
      hint={istSphaerenEinnahme(value.behandlung) && SPHAEREN_EINNAHMEN[value.behandlung].hint}
      announceHint
    >
      {(control) => (
        <select
          {...control}
          value={wert(value)}
          onChange={(e) => onChange(optionen.find((o) => wert(o.angabe) === e.target.value)?.angabe ?? optionen[0]!.angabe)}
        >
          {optionen.map((o) => (
            <option key={wert(o.angabe)} value={wert(o.angabe)}>
              {o.angabe.behandlung === "regulaer" ? `Regulär ${bareinnahmeText(o.angabe)}` : bareinnahmeText(o.angabe)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
  const { behandlung, steuersatz, oss } = value;
  if (behandlung === "regulaer" && steuersatz > 0 && tag)
    return (
      <>
        {art}
        <div style={{ gridColumn: "1 / -1" }}>
          <EuKundeWahl value={oss} buchungstag={tag} onChange={(euKunde) => onChange({ behandlung, steuersatz, oss: euKunde })} />
        </div>
      </>
    );
  if (!istOss(behandlung)) return art;
  return (
    <>
      {art}
      <div style={{ gridColumn: "1 / -1" }}>
        <OssZahlungFelder
          value={{ kategorie: behandlung, steuersatz, oss: oss ?? null }}
          buchungstag={tag}
          onChange={(neu) => onChange({ behandlung, steuersatz: neu.steuersatz, oss: neu.oss ?? null })}
        />
      </div>
    </>
  );
}
