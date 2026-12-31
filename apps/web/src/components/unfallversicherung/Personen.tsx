import { formatDecimal, monatsname, uvBezeichnung } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { formatMonthLabel } from "../../lib/month-picker.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { loescheZuordnungFn, saveUvStundenFn, saveZuordnungFn } from "../../server/functions/lohn-unfallversicherung.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Status } from "../Status.tsx";
import type { UvSeite } from "./Tarifstellen.tsx";

type Person = UvSeite["mitarbeiter"][number];

const prozent = (anteil: number) => formatDecimal(anteil).replace(/,00$/, "");
/** Prozent mit höchstens zwei Nachkommastellen als Hundertstel; null, wenn es keine Zahl von 0 bis 100 ist */
function anteilLesen(text: string): number | null {
  const m = /^(\d{1,3})(?:,(\d{1,2}))?$/.exec(text.trim() || "0");
  const wert = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
  return wert !== null && wert <= 10_000 ? wert : null;
}

function PersonDialog({ data, person, onClose }: { data: UvSeite; person: Person; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveZuordnungFn);
  const loeschen = useServerFn(loescheZuordnungFn);
  const stundenSpeichern = useServerFn(saveUvStundenFn);
  const { busy, notice, run } = useAction();
  const stellen = data.tarifstellen.filter((t) => data.imJahr.includes(t.id));
  const letzte = person.zuordnungen.at(-1);
  const [ab, setAb] = useState(letzte?.ab.slice(0, 7) ?? `${data.jahr}-01`);
  const [texte, setTexte] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (letzte?.anteile ?? (stellen.length > 0 ? [{ tarifstelle: stellen[0]!.id, anteil: 10_000 }] : [])).map((a) => [a.tarifstelle, prozent(a.anteil)]),
    ),
  );
  const [stunden, setStunden] = useState(person.stunden === null ? "" : String(person.stunden / 100));
  const mitWahl = stellen.length > 1;
  const anteile = stellen.map((t) => ({ tarifstelle: t.id, anteil: anteilLesen(texte[t.id] ?? "") }));
  const summe = anteile.reduce((s, a) => s + (a.anteil ?? 0), 0);
  const pruefung = useSubmitCheck({
    anteile: mitWahl && (anteile.some((a) => a.anteil === null) || summe !== 10_000) ? `Zusammen müssen es 100 % sein, es sind ${prozent(summe)} %.` : null,
    stunden: /^\d{0,4}$/.test(stunden.trim()) ? null : "Trag ganze Stunden ein, oder lass das Feld leer.",
  });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      if (mitWahl) {
        await speichern({
          data: { employeeId: person.id, ab, anteile: anteile.flatMap((a) => (a.anteil ? [{ tarifstelle: a.tarifstelle, anteil: a.anteil }] : [])) },
        });
      }
      await stundenSpeichern({ data: { employeeId: person.id, jahr: data.jahr, stunden: stunden.trim() ? Number(stunden) : null } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }
  return (
    <FormDialog open title={person.name} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        {mitWahl && (
          <>
            <Field label="Aufteilung gilt ab" hint="Frühere Monate behalten ihre Aufteilung">
              {(control) => <MonthPicker {...control} value={ab} onChange={setAb} />}
            </Field>
            {stellen.map((t, i) => (
              <Field key={t.id} label={`${uvBezeichnung(t)}, Anteil in Prozent`} error={i === stellen.length - 1 ? pruefung.error("anteile") : undefined}>
                {(control) => (
                  <input
                    {...control}
                    value={texte[t.id] ?? ""}
                    onChange={(e) => setTexte({ ...texte, [t.id]: e.target.value })}
                    placeholder="0"
                    inputMode="decimal"
                    autoComplete="off"
                  />
                )}
              </Field>
            ))}
          </>
        )}
        <Field
          label={`Geleistete Stunden ${data.jahr}`}
          hint="Nur mit eigenen Aufzeichnungen. Leer rechnet OpenBuch mit der vereinbarten Arbeitszeit ohne Feiertage und Urlaub"
          error={pruefung.error("stunden")}
        >
          {(control) => <input {...control} value={stunden} onChange={(e) => setStunden(e.target.value)} inputMode="numeric" autoComplete="off" />}
        </Field>
        {person.zuordnungen.length > 1 && (
          <ul className="lohn-verlauf">
            {person.zuordnungen.map((z) => (
              <li key={z.id}>
                <span className="small">
                  ab {formatMonthLabel(z.ab.slice(0, 7))}: {aufteilung(data, z.anteile)}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await loeschen({ data: z.id });
                      await router.invalidate({ sync: true });
                      onClose();
                    })
                  }
                >
                  Löschen<span className="visually-hidden">: Aufteilung ab {formatMonthLabel(z.ab.slice(0, 7))}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

const aufteilung = (data: UvSeite, anteile: Person["zuordnungen"][number]["anteile"]) =>
  anteile
    .map((a) => {
      const t = data.tarifstellen.find((x) => x.id === a.tarifstelle);
      return `${t ? uvBezeichnung(t) : "unbekannt"}${a.anteil === 10_000 ? "" : ` ${prozent(a.anteil)} %`}`;
    })
    .join(", ");

function PersonZeile({ data, person, onOeffnen }: { data: UvSeite; person: Person; onOeffnen: () => void }) {
  const mehrere = data.imJahr.length > 1;
  const jetzt = person.zuordnungen.filter((z) => z.ab <= `${data.jahr}-12-01`).at(-1);
  return (
    <li>
      <div>
        <strong>{person.name}</strong>
        {mehrere && (
          <p className="small">
            {jetzt ? (
              aufteilung(data, jetzt.anteile)
            ) : (
              <Status tone="warn" emphasis="notice">
                Gefahrtarifstelle fehlt
              </Status>
            )}
          </p>
        )}
        <p className="small muted">
          {person.teile.length === 0
            ? person.abgerechnet
              ? "Noch keine Werte"
              : `${data.jahr} noch nicht abgerechnet`
            : person.teile
                .map((t) => `${person.teile.length > 1 ? `${t.tarifstelle}: ` : ""}${t.euro.toLocaleString("de-DE")} €, ${t.stunden ?? "?"} Stunden`)
                .join(" · ")}
          {person.stunden !== null && ", Stunden aufgezeichnet"}
          {person.offen.length > 0 && `. Offen: ${person.offen.map((m) => monatsname(data.jahr, m).split(" ")[0]).join(", ")}`}
        </p>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onOeffnen}>
        Ändern<span className="visually-hidden">: {person.name}</span>
      </button>
    </li>
  );
}

export function Personen({ data }: { data: UvSeite }) {
  const [offen, setOffen] = useState<Person | null>(null);
  return (
    <section className="card stack" aria-labelledby="personen-heading">
      <h2 id="personen-heading" style={{ margin: 0 }}>
        Personen {data.jahr}
      </h2>
      {data.mitarbeiter.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          {data.jahr} war niemand versichert beschäftigt.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {data.mitarbeiter.map((p) => (
            <PersonZeile key={p.id} data={data} person={p} onOeffnen={() => setOffen(p)} />
          ))}
        </ul>
      )}
      {offen && <PersonDialog key={offen.id} data={data} person={offen} onClose={() => setOffen(null)} />}
    </section>
  );
}
