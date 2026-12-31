import { type AbwesenheitAngaben, type Fehlgeburt, formatEuro, KIND_KRANK_ALTER, MUTTERSCHAFTSGELD_JE_TAG } from "@haben/core";
import { useState } from "react";
import { Accordion } from "../Accordion.tsx";
import { AddButton } from "../AddButton.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { BetragFeld } from "../lohn/BetragFeld.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import type { Felder } from "./angaben.ts";

/* Felder, die nur zu einzelnen Arten der Abwesenheit gehören */

interface Props {
  w: Felder;
  setze: (teil: Partial<AbwesenheitAngaben>) => void;
}

/** § 3 Abs. 2 und 5 MuSchG */
const FEHLGEBURTEN: [Fehlgeburt, string][] = [
  [13, "Zwei Wochen: Fehlgeburt in der 13. bis 16. Woche"],
  [17, "Sechs Wochen: Fehlgeburt in der 17. bis 19. Woche"],
  [20, "Acht Wochen: Fehlgeburt ab der 20. Woche"],
];
const SCHUTZ_NACH: Record<string, Pick<AbwesenheitAngaben, "verlaengert" | "fehlgeburt">> = {
  "": { verlaengert: undefined, fehlgeburt: undefined },
  lang: { verlaengert: true, fehlgeburt: undefined },
  ...Object.fromEntries(FEHLGEBURTEN.map(([woche]) => [woche, { verlaengert: undefined, fehlgeburt: woche }])),
};

/** Termin und Geburt; daraus kommen die Tage der Schutzfrist */
export function GeburtFelder({ w: { angaben: a }, setze }: Props) {
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Voraussichtlicher Geburtstermin" hint="Laut Bescheinigung der Praxis oder Hebamme. Daraus kommen die Tage unten">
          {(control) => <DatumFeld {...control} value={a.termin ?? ""} onChange={(tag) => setze({ termin: tag || undefined })} />}
        </Field>
        <Field label="Tag der Geburt" hint="Trag ihn nach der Geburt ein, die Tage rücken dann mit">
          {(control) => <DatumFeld {...control} value={a.geburt ?? ""} onChange={(tag) => setze({ geburt: tag || undefined })} />}
        </Field>
      </div>
      {(a.geburt || a.verlaengert || a.fehlgeburt) && (
        <Field label="Schutz nach der Geburt">
          {(control) => (
            <select {...control} value={a.fehlgeburt ?? (a.verlaengert ? "lang" : "")} onChange={(e) => setze(SCHUTZ_NACH[e.target.value]!)}>
              <option value="">Acht Wochen</option>
              <option value="lang">Zwölf Wochen: Früh- oder Mehrlingsgeburt, Kind mit Behinderung</option>
              {FEHLGEBURTEN.map(([woche, text]) => (
                <option key={woche} value={woche}>
                  {text}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </>
  );
}

function ZuschussFelder({ w: { angaben: a }, setze }: Props) {
  const [offen, setOffen] = useState(Boolean(a.nettoJeTag || a.weiteresNettoJeTag));
  return (
    <Accordion inKarte>
      <EinklappAbschnitt id="zuschuss-besonders" titel="Zuschuss von Hand" offen={offen} onOffen={setOffen}>
        <p className="small muted" style={{ margin: 0 }}>
          OpenBuch rechnet das Netto je Kalendertag aus den letzten drei Abrechnungen vor der Schutzfrist und zieht {formatEuro(MUTTERSCHAFTSGELD_JE_TAG)} ab.
          Fehlen die Abrechnungen oder arbeitet sie noch woanders, trag es hier ein.
        </p>
        <div className="form-row cols-2">
          <BetragFeld
            label="Netto je Kalendertag"
            value={a.nettoJeTag ?? 0}
            onChange={(cents) => setze({ nettoJeTag: cents || undefined })}
            hint="Leer: aus den Abrechnungen"
          />
          <BetragFeld
            label="Dazu bei anderen Arbeitgebern"
            value={a.weiteresNettoJeTag ?? 0}
            onChange={(cents) => setze({ weiteresNettoJeTag: cents || undefined })}
            hint="Netto je Kalendertag; die Firmen teilen sich den Zuschuss danach"
          />
        </div>
      </EinklappAbschnitt>
    </Accordion>
  );
}

const VERBOTE = [
  { value: "aerztlich", label: "Ärztliches Attest" },
  { value: "betrieblich", label: "Gefährdung am Arbeitsplatz oder verbotene Arbeit" },
] as const;

function VerbotFelder({ w: { angaben: a }, setze }: Props) {
  return (
    <>
      <Optionsfelder label="Warum" options={VERBOTE} value={a.verbot ?? null} onChange={(verbot) => setze({ verbot })} />
      <label className="checkbox">
        <input type="checkbox" checked={a.teilweise ?? false} onChange={(e) => setze({ teilweise: e.target.checked || undefined })} />
        Gilt nur für einen Teil der Stunden, sonst arbeitet sie weiter
      </label>
      <Field label="Voraussichtlicher Geburtstermin (optional)" hint="Die Krankenkasse fragt danach, wenn du die Erstattung beantragst">
        {(control) => <DatumFeld {...control} value={a.termin ?? ""} onChange={(tag) => setze({ termin: tag || undefined })} />}
      </Field>
    </>
  );
}

function KindFeld({ w: { angaben: a }, setze, kinder }: Props & { kinder: readonly string[] }) {
  if (kinder.length === 0) return null;
  const namen = a.kind && !kinder.includes(a.kind) ? [...kinder, a.kind] : kinder;
  return (
    <Field label="Welches Kind (optional)" hint={`Kinderkrankengeld gibt es je Kind unter ${KIND_KRANK_ALTER} Jahren für eine Zahl von Tagen im Jahr`}>
      {(control) => (
        <select {...control} value={a.kind ?? ""} onChange={(e) => setze({ kind: e.target.value || undefined })}>
          <option value="">Keine Angabe</option>
          {namen.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function PhasenFelder({ w, setze }: Props) {
  const phasen = w.angaben.phasen ?? [];
  const aendere = (i: number, teil: Partial<(typeof phasen)[number]>) => setze({ phasen: phasen.map((p, j) => (j === i ? { ...p, ...teil } : p)) });
  return (
    <>
      {phasen.map((p, i) => (
        <div key={i} className="stack sub-group" style={{ gap: 12 }} role="group" aria-label={`Teilzeit ${i + 1}`}>
          <div className="form-row cols-2">
            <Field label="Teilzeit ab">
              {(control) => <DatumFeld {...control} value={p.von} min={w.von} max={w.bis ?? undefined} onChange={(von) => aendere(i, { von })} required />}
            </Field>
            <Field label="Bis (optional)" hint="Leer: bis zum Ende der Elternzeit">
              {(control) => (
                <DatumFeld
                  {...control}
                  value={p.bis ?? ""}
                  min={p.von || w.von}
                  max={w.bis ?? undefined}
                  onChange={(bis) => aendere(i, { bis: bis || null })}
                />
              )}
            </Field>
          </div>
          <div className="actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setze({ phasen: phasen.filter((_, j) => j !== i) })}>
              Entfernen<span className="visually-hidden">: Teilzeit {i + 1}</span>
            </button>
          </div>
        </div>
      ))}
      <AddButton flush onClick={() => setze({ phasen: [...phasen, { von: "", bis: null }] })}>
        Teilzeit in einem Teil der Zeit
      </AddButton>
    </>
  );
}

const URSACHEN = { "": "Keine besondere", arbeitsunfall: "Arbeitsunfall oder Berufskrankheit", dritte: "Jemand anderes ist schuld, etwa bei einem Unfall" };

/** Alles, was nach den Tagen kommt */
export function AngabenFelder(props: Props & { kinder: readonly string[] }) {
  const { w, setze } = props;
  if (w.art === "mutterschutz") return <ZuschussFelder {...props} />;
  if (w.art === "beschaeftigungsverbot") return <VerbotFelder {...props} />;
  if (w.art === "kind_krank") return <KindFeld {...props} />;
  if (w.art === "elternzeit" && !w.arbeitet) return <PhasenFelder {...props} />;
  if (w.art !== "krank") return null;
  return (
    <Field
      label="Ursache"
      hint={w.angaben.ursache === "dritte" ? "Dein Anspruch auf Schadenersatz geht mit der Erstattung an die Krankenkasse (§ 5 AAG)" : undefined}
    >
      {(control) => (
        <select
          {...control}
          value={w.angaben.ursache ?? ""}
          onChange={(e) => setze({ ursache: (e.target.value || undefined) as AbwesenheitAngaben["ursache"] })}
        >
          {Object.entries(URSACHEN).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
