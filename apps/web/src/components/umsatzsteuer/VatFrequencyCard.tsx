import {
  formatEuroKurz,
  FREQUENCY_START_MONTHS,
  KLEINUNTERNEHMER_OHNE_SATZ_4,
  MONTHS,
  neugruendungMonatlich,
  neugruendungNachSteuer,
  VAT_FREQUENCIES,
  voranmeldungsGrenzen,
  VAT_FREQUENCY_LABEL,
  type VatFrequency,
  ZM_JAHR_EU_BIS,
  ZM_JAHR_UMSATZ_BIS,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import { useAction } from "../../lib/use-action.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { saveVatFrequency, type getVatPeriod } from "../../server/functions/vat.ts";
import { Field } from "../Field.tsx";
import { Select } from "../Select.tsx";
import { zeitraumKurz } from "./zeitraum-kurz.ts";
import { nachPruefung } from "../../lib/felder-pruefen.ts";

type FrequencyOverviewData = Awaited<ReturnType<typeof getVatPeriod>>["frequency"];
type StartMonth = (typeof FREQUENCY_START_MONTHS)[number];

const ZM_WAHL = [
  { value: "quartal", label: "vierteljährlich" },
  { value: "jaehrlich", label: "jährlich", description: "§ 18a Abs. 9 UStG" },
];
const ZM_HINWEIS = `Jährlich geht nur bis ${formatEuroKurz(ZM_JAHR_UMSATZ_BIS)} Umsatz und bis ${formatEuroKurz(ZM_JAHR_EU_BIS)} an Unternehmer im EU-Ausland, im Vorjahr und voraussichtlich in diesem Jahr. Neue Fahrzeuge darfst du nicht dorthin liefern.`;

/**
 * Warum es keinen Vorschlag gibt und welche Steuer dann zählt (§ 18 Abs. 2 UStG). Ist die Gründung bekannt, bleibt außer dem
 * älteren Betrieb nur 2021 bis 2026 übrig (Satz 6) oder ein Kleinunternehmer, sonst schlägt `suggestFrequency` monatlich vor
 * (Satz 4).
 */
function ohneVorschlag(overview: FrequencyOverviewData): string {
  const { year, taetigkeitAb } = overview;
  const ohneVorjahr = `Ohne Buchungen im Vorjahr kein Vorschlag; maßgeblich ist die Steuer ${year - 1}`;
  if (taetigkeitAb !== null && taetigkeitAb > year) return `Kein Vorschlag: Die Tätigkeit beginnt erst ${taetigkeitAb}.`;
  if (overview.kleinunternehmer && monatlichBeiGruendung(overview)) {
    const grund = taetigkeitAb === year ? `Kein Vorschlag: Vor dem Gründungsjahr ${year} gab es keine Tätigkeit, deren Steuer zählt.` : `${ohneVorjahr}.`;
    return `${grund} ${KLEINUNTERNEHMER_OHNE_SATZ_4}`;
  }
  if (taetigkeitAb === year) return `Kein Vorschlag: Im Gründungsjahr ${year} zählt die voraussichtliche Steuer ${year}.`;
  return `${ohneVorjahr}${gruendungsfall(year, taetigkeitAb)}.`;
}

/** Fällt das Jahr unter die Regel für Neugründungen (§ 18 Abs. 2 Satz 4 UStG), sicher oder weil der Beginn unbekannt ist? */
function monatlichBeiGruendung({ year, taetigkeitAb, suggestion }: FrequencyOverviewData): boolean {
  return taetigkeitAb === null ? suggestion === null && !neugruendungNachSteuer(year) : neugruendungMonatlich(year, taetigkeitAb);
}

/** Was bei einer Gründung im Vorjahr oder, wenn der Beginn unbekannt ist, auch im Jahr selbst statt der Steuer des Vorjahres zählt */
function gruendungsfall(year: number, taetigkeitAb: number | null): string {
  if (taetigkeitAb === year - 1) return ", auf ein Jahr hochgerechnet";
  if (taetigkeitAb !== null) return "";
  return neugruendungNachSteuer(year)
    ? `, bei Gründung ${year - 1} auf ein Jahr hochgerechnet, bei Gründung ${year} die voraussichtliche Steuer ${year}`
    : `, bei Gründung ${year - 1} oder ${year} gilt monatlich`;
}

/** Der Vorschlag mit seiner Begründung; ist er unvollständig oder gilt er bei nur steuerfreien Umsätzen nicht (#4038), steht das darunter */
function Vorschlag({ overview }: { overview: FrequencyOverviewData }) {
  const { suggestion } = overview;
  return (
    <>
      <p className="small muted" style={{ margin: 0 }}>
        {suggestion ? `Vorschlag: ${VAT_FREQUENCY_LABEL[suggestion.frequency]}. ${suggestion.reason}` : ohneVorschlag(overview)}
      </p>
      {suggestion?.unvollstaendig && (
        <p className="small" style={{ margin: 0 }}>
          {suggestion.unvollstaendig}
        </p>
      )}
      {!overview.kleinunternehmer && monatlichBeiGruendung(overview) && (
        <p className="small muted" style={{ margin: 0 }}>
          Hast du nur steuerfreie Umsätze ohne Vorsteuerabzug, musst du nicht allein wegen der Gründung monatlich abgeben
          {overview.taetigkeitAb === overview.year - 1 ? "; es zählt die Steuer des Vorjahres" : ""} (§ 4 Nr. 8 ff. UStG, Abschn. 18.7 Abs. 1 Satz 4 UStAE).
          Haben berücksichtigt das hier nicht: mit Steuerberatung abstimmen.
        </p>
      )}
    </>
  );
}

/**
 * Voranmeldungszeitraum eines Jahres (§ 18 Abs. 2 UStG) mit Vorschlag aus der Steuer des Vorjahres. Ein Wechsel im Jahr geht nur ab einem Quartal.
 */
export function VatFrequencyCard({ frequency: overview, onGespeichert }: { frequency: FrequencyOverviewData; onGespeichert?: () => void }) {
  const router = useRouter();
  const save = useServerFn(saveVatFrequency);
  const { busy, notice, run, setNotice } = useAction();
  const [frequency, setFrequency] = useState<VatFrequency>(overview.own.at(-1)?.frequency ?? overview.frequency);
  const [fromMonth, setFromMonth] = useState<StartMonth>(1);
  const [zmJaehrlich, setZmJaehrlich] = useState(overview.zmJaehrlich);
  /** Gesendete Voranmeldungen, die nicht mehr zum neuen Zeitraum passen: erst nachfragen */
  const [unpassend, setUnpassend] = useState("");
  const knopf = useRef<HTMLButtonElement>(null);
  const { year } = overview;
  // Die jährliche Meldung gilt nur für ein ganzes befreites Kalenderjahr; bei einem Wechsel im Jahr bleibt sie, wie sie ist
  const zmWaehlbar = frequency === "keine" && fromMonth === 1;

  const source =
    overview.own.length > 0
      ? zeitraumKurz(overview)
      : `${zeitraumKurz(overview)} (ohne eigene Einstellung für ${year}, ${overview.inherited ? "aus dem Vorjahr übernommen" : "wie bisher"})`;

  function speichern(ersetzen: boolean) {
    void run(async () => {
      const result = await save({ data: { year, fromMonth, frequency, ersetzen, ...(zmWaehlbar && { zmJaehrlich }) } });
      if (result.unpassend) return setUnpassend(result.unpassend);
      // Passt der Zeitraum jetzt, klappte die Seite den Bereich sonst samt der Meldung zu
      onGespeichert?.();
      await router.invalidate();
      const orphaned =
        result.orphanedDrafts.length > 0 ? ` Entwürfe, die nicht mehr dazu passen und sich nicht senden lassen: ${result.orphanedDrafts.join(", ")}.` : "";
      const ersetzt = ersetzen ? " Sende jetzt die Voranmeldungen für den richtigen Zeitraum." : "";
      const text = [`Voranmeldungszeitraum ${year} gespeichert.${ersetzt}${orphaned}`, ...result.zmGrenzen].join(" ");
      setNotice({ tone: result.zmGrenzen.length > 0 ? "info" : "ok", text });
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    speichern(false);
  }

  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="vat-frequency-heading">
      <h2 id="vat-frequency-heading">Voranmeldungszeitraum {year}</h2>
      <p className="small" style={{ margin: 0 }}>
        Eingestellt: {source}
      </p>
      <Vorschlag overview={overview} />
      <p className="small muted" style={{ margin: 0 }}>
        Bei mehr als {formatEuroKurz(voranmeldungsGrenzen(year).monthlyAbove)} Steuer im Vorjahr gilt die monatliche Abgabe auch ohne Schreiben des Finanzamts.
        Über eine Befreiung entscheidet das Finanzamt. Einen Wechsel im Jahr trägst du nur ein, wenn das Finanzamt ihn festlegt. Hast du eine Voranmeldung für
        den falschen Zeitraum gesendet, stell hier den richtigen ein; OpenBuch fragt dann nach.
      </p>
      <div className="form-grid">
        <Field label="Zeitraum">
          {(control) => (
            <select {...control} value={frequency} onChange={(event) => setFrequency(event.target.value as VatFrequency)}>
              {VAT_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {VAT_FREQUENCY_LABEL[f]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Gilt ab"
          hint={frequency === "keine" && !zmWaehlbar ? "Ob du die Zusammenfassende Meldung jährlich abgibst, änderst du nur mit „Gilt ab“ Januar." : undefined}
        >
          {(control) => (
            <select {...control} value={fromMonth} onChange={(event) => setFromMonth(Number(event.target.value) as StartMonth)}>
              {FREQUENCY_START_MONTHS.map((m) => (
                <option key={m} value={m}>
                  {MONTHS[m - 1]} {year}
                </option>
              ))}
            </select>
          )}
        </Field>
        {zmWaehlbar && (
          <Field label="Zusammenfassende Meldung" hint={ZM_HINWEIS} style={{ gridColumn: "1 / -1" }}>
            {(control) => (
              <Select {...control} value={zmJaehrlich ? "jaehrlich" : "quartal"} options={ZM_WAHL} onChange={(wahl) => setZmJaehrlich(wahl === "jaehrlich")} />
            )}
          </Field>
        )}
      </div>
      <div className="actions">
        <button ref={knopf} type="submit" className="btn" disabled={busy}>
          Zeitraum speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={unpassend !== ""}
        title="Gesendete Voranmeldungen ersetzen?"
        confirmLabel="Zeitraum ändern und ersetzen"
        facts={[
          { label: "Gesendet", value: unpassend },
          { label: `Neu ab ${MONTHS[fromMonth - 1]} ${year}`, value: VAT_FREQUENCY_LABEL[frequency] },
        ]}
        fokusDanach={knopf}
        onConfirm={() => speichern(true)}
        onClose={() => setUnpassend("")}
      >
        <p>
          Die gesendeten Voranmeldungen passen nicht zum neuen Zeitraum. Sie bleiben gespeichert, zählen in OpenBuch aber nicht mehr: nicht als abgegeben, nicht
          in den Vorauszahlungen des Jahres und nicht als offener Betrag. Zahlungen dazu rechnet OpenBuch auf die Voranmeldungen an, die an ihre Stelle treten.
        </p>
        <p>Beim Finanzamt liegen sie weiter vor: Sende danach die für den richtigen Zeitraum und schreib deinem Finanzamt, dass diese die falschen ersetzen.</p>
      </ConfirmDialog>
    </form>
  );
}
