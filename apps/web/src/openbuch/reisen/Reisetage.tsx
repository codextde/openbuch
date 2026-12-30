import { formatEuro, type Mahlzeit, MAHLZEIT_LABEL, MAHLZEITEN, type Nacht, NAECHTE_ARTEN, wieArbeitnehmer } from "@haben/core";
import { useId, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { formatDate } from "../../lib/format.ts";
import { LandWahl } from "./LandWahl.tsx";
import type { ReiseZustand } from "./use-reise.ts";
import { einLand, type FormTag, mitUebernachtung, ohneZuzahlung } from "./zustand.ts";

/* Verpflegung und Nächte, eine Zeile je Reisetag */

const WOCHENTAG = new Intl.DateTimeFormat("de-DE", { weekday: "short", timeZone: "UTC" });
const tagText = (datum: string) => `${WOCHENTAG.format(new Date(datum))}, ${formatDate(datum)}`;

const ART_KURZ = { anreise: "Anreise", abreise: "Abreise", ganztag: "24 Stunden", eintaegig: "Mehr als 8 Stunden" } as const;

type TagAendern = (datum: string, teil: Partial<FormTag>) => void;

function Mahlzeiten({ t, aendern, zuzahlung }: { t: FormTag; aendern: TagAendern; zuzahlung: boolean }) {
  const setze = (m: Mahlzeit, an: boolean) => {
    const { [m]: _, ...rest } = t.mahlzeiten;
    aendern(t.datum, { mahlzeiten: an ? { ...t.mahlzeiten, [m]: "" } : rest });
  };
  return (
    <div className="reisetag-mahlzeiten" role="group" aria-label={`Gestellte Mahlzeiten am ${formatDate(t.datum)}`}>
      {MAHLZEITEN.map((m) => (
        <div key={m}>
          <label className="checkbox">
            <input type="checkbox" checked={t.mahlzeiten[m] !== undefined} disabled={t.privat} onChange={(e) => setze(m, e.target.checked)} />
            {MAHLZEIT_LABEL[m]}
          </label>
          {zuzahlung && t.mahlzeiten[m] !== undefined && (
            <Field label={`Selbst gezahlt für ${MAHLZEIT_LABEL[m]} am ${formatDate(t.datum)}`} hideLabel>
              {(control) => (
                <input
                  {...control}
                  className="num"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={t.mahlzeiten[m]}
                  onChange={(e) => aendern(t.datum, { mahlzeiten: { ...t.mahlzeiten, [m]: e.target.value } })}
                />
              )}
            </Field>
          )}
        </div>
      ))}
    </div>
  );
}

function NachtWahl({ t, nachtarten, aendern }: { t: FormTag; nachtarten: readonly Nacht[]; aendern: TagAendern }) {
  return (
    <Field label={`Nacht nach dem ${formatDate(t.datum)}`} hideLabel>
      {(control) => (
        <select {...control} value={t.nacht ?? "beleg"} onChange={(e) => aendern(t.datum, { nacht: e.target.value as Nacht })}>
          {nachtarten.map((n) => (
            <option key={n} value={n}>
              {NAECHTE_ARTEN[n]}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

interface Spalten {
  land: boolean;
  mahlzeiten: boolean;
  nachtarten: readonly Nacht[] | null;
  zuzahlung: boolean;
}

function Tag({ t, z, spalten, aendern }: { t: FormTag; z: ReiseZustand; spalten: Spalten; aendern: TagAendern }) {
  const zeile = z.abrechnung.tage.find((x) => x.datum === t.datum);
  const unter = [zeile?.art && ART_KURZ[zeile.art], zeile?.grund].filter(Boolean).join(". ");
  return (
    <li className="reisetag">
      <div className="reisetag-kopf">
        <strong>{tagText(t.datum)}</strong>
        {unter && <span className="small muted">{unter}</span>}
      </div>
      {spalten.land && (
        <div className="reisetag-land">
          <LandWahl control={{ label: `Land am ${formatDate(t.datum)}` }} datum={t.datum} ort={t.ort} onChange={(ort) => aendern(t.datum, { ort })} />
        </div>
      )}
      {spalten.mahlzeiten && <Mahlzeiten t={t} aendern={aendern} zuzahlung={spalten.zuzahlung} />}
      {spalten.nachtarten && t.nacht && !t.privat && (
        <div className="reisetag-nacht">
          <NachtWahl t={t} nachtarten={spalten.nachtarten} aendern={aendern} />
        </div>
      )}
      <div className="reisetag-betrag">
        <strong className="amount">{formatEuro(zeile?.betrag ?? 0)}</strong>
        {zeile && zeile.kuerzung > 0 && (
          <span className="small muted">
            {formatEuro(zeile.satz)} − {formatEuro(zeile.kuerzung)}
          </span>
        )}
      </div>
      <MoreActionsMenu
        ghost
        schwebend
        label={`Aktionen für ${formatDate(t.datum)}`}
        items={[{ key: "privat", label: "Privater Tag", checked: t.privat, onSelect: () => aendern(t.datum, { privat: !t.privat }) }]}
      />
    </li>
  );
}

/** Dreimonatsfrist: nur zu sehen, wenn OpenBuch frühere Reisen an dasselbe Ziel kennt oder schon ein Tag eingetragen ist */
function Einsatzort({ z }: { z: ReiseZustand }) {
  const { f, aendern, umfeld } = z;
  const vorschlag = umfeld?.einsatzortSeit ?? null;
  const [offen, setOffen] = useState(f.einsatzortSeit !== null);
  if (!offen) {
    return (
      <p className="small muted reise-dreimonate">
        {vorschlag
          ? `Du warst seit dem ${formatDate(vorschlag)} schon öfter an diesem Ziel. Bei mindestens drei Tagen in der Woche am selben Einsatzort endet die Pauschale nach drei Monaten. `
          : "Länger als drei Monate am selben Einsatzort? "}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setOffen(true);
            aendern({ einsatzortSeit: vorschlag ?? f.beginn });
          }}
        >
          Ersten Tag dort eintragen
        </button>
      </p>
    );
  }
  return (
    <Field label="Am selben Einsatzort seit" hint="Leer lassen, wenn du dort an höchstens zwei Tagen in der Woche arbeitest.">
      {(control) => <DatumFeld {...control} value={f.einsatzortSeit ?? ""} max={f.beginn} onChange={(datum) => aendern({ einsatzortSeit: datum || null })} />}
    </Field>
  );
}

export function Reisetage({ z }: { z: ReiseZustand }) {
  const titel = useId();
  const { f, aendern, abrechnung } = z;
  const arbeitnehmer = wieArbeitnehmer(f.reisender);
  const [jeTag, setJeTag] = useState(() => new Set(f.tage.map((t) => t.ort)).size > 1);
  const [zuzahlung, setZuzahlung] = useState(() => f.tage.some((t) => Object.values(t.mahlzeiten).some(Boolean)));
  const gestellt = arbeitnehmer && f.tage.some((t) => Object.keys(t.mahlzeiten).length > 0);
  const ersterOrt = f.tage[0]?.ort ?? "";
  // Was danach niemand mehr sieht, rechnet auch nicht weiter: ein Land für alle Tage, keine eigene Zuzahlung
  const landJeTag = (an: boolean) => {
    setJeTag(an);
    if (!an) aendern({ tage: einLand(f.tage, ersterOrt) });
  };
  const mitZuzahlung = (an: boolean) => {
    setZuzahlung(an);
    if (!an) aendern({ tage: ohneZuzahlung(f.tage) });
  };
  const tagAendern: TagAendern = (datum, teil) => aendern({ tage: f.tage.map((t) => (t.datum === datum ? { ...t, ...teil } : t)) });
  const nachtarten: Nacht[] = arbeitnehmer ? ["beleg", "pauschale", "gestellt", "fahrzeug"] : ["beleg", "gestellt", "fahrzeug"];
  const spalten = { land: jeTag, mahlzeiten: arbeitnehmer, nachtarten: mitUebernachtung(f) ? nachtarten : null, zuzahlung };
  return (
    <section className="form-section" aria-labelledby={titel}>
      <h2 id={titel}>Verpflegung{spalten.nachtarten && " und Nächte"}</h2>
      <div className="reise-land">
        {!jeTag && (
          <Field label="Land">
            {(control) => <LandWahl control={control} datum={f.beginn} ort={ersterOrt} onChange={(ort) => aendern({ tage: einLand(f.tage, ort) })} />}
          </Field>
        )}
        {f.tage.length > 1 && (
          <label className="checkbox">
            <input type="checkbox" checked={jeTag} onChange={(e) => landJeTag(e.target.checked)} />
            Nicht jeden Tag im selben Land
          </label>
        )}
      </div>
      {jeTag && (
        <p className="small muted">Es zählt der Ort, den du vor Mitternacht erreichst, am Tag der Rückreise der letzte Ort, an dem du gearbeitet hast.</p>
      )}
      {arbeitnehmer && (
        <p className="small muted">Hake Mahlzeiten an, die der Betrieb gestellt oder bezahlt hat, etwa das Frühstück im Hotel. Sie kürzen die Pauschale.</p>
      )}
      <ul
        className={["reisetage", spalten.mahlzeiten && "mit-mahlzeiten", spalten.land && "mit-land", spalten.nachtarten && "mit-nacht"]
          .filter(Boolean)
          .join(" ")}
      >
        {f.tage.map((t) => (
          <Tag key={t.datum} t={t} z={z} spalten={spalten} aendern={tagAendern} />
        ))}
      </ul>
      {gestellt && (
        <label className="checkbox">
          <input type="checkbox" checked={zuzahlung} onChange={(e) => mitZuzahlung(e.target.checked)} />
          Für gestellte Mahlzeiten wurde etwas dazugezahlt
        </label>
      )}
      <Einsatzort z={z} />
      <p className="reise-summe">
        Verpflegung <strong className="amount">{formatEuro(abrechnung.summen.verpflegung)}</strong>
      </p>
    </section>
  );
}
