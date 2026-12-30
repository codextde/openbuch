import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { Field } from "../../../components/Field.tsx";
import { type ElstamDaten, type ElstamPerson, merkmaleText } from "../../../components/lohn-steuer/elstam.ts";
import { ElstamDialog, type ElstamDialogArt } from "../../../components/lohn-steuer/ElstamDialog.tsx";
import { ElstamTestlauf } from "../../../components/lohn-steuer/ElstamTestlauf.tsx";
import { MoreActionsMenu } from "../../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Status, type StatusLook } from "../../../components/Status.tsx";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { nachPruefung } from "../../../lib/felder-pruefen.ts";
import { formatDate } from "../../../lib/format.ts";
import { formatMonthLabel } from "../../../lib/month-picker.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { elstamMonatFn, elstamVorgangLoeschenFn, getElstam } from "../../../server/functions/lohn-steuer.ts";

/* Lohn › Steuermerkmale: ELStAM an- und abmelden, abrufen und jeden Monat abfragen (docs/lohn-elstam.md) */

export const Route = createFileRoute("/_app/lohn/elstam")({
  loader: () => getElstam(),
  head: () => ({ meta: [{ title: tabTitel("Steuermerkmale (ELStAM)") }] }),
  component: ElstamPage,
});

const LOOK: Record<ElstamPerson["status"], StatusLook> = {
  "nicht-noetig": { text: "Nicht nötig", tone: "neutral" },
  "ohne-id": { text: "Steuer-ID fehlt", tone: "warn", emphasis: "notice" },
  offen: { text: "Anzumelden", tone: "warn", emphasis: "notice" },
  angemeldet: { text: "Angemeldet", tone: "ok" },
  abzumelden: { text: "Abzumelden", tone: "warn", emphasis: "notice" },
  abgemeldet: { text: "Abgemeldet", tone: "neutral" },
};

const HAUPTAKTION: Record<ElstamPerson["status"], ElstamDialogArt | null> = {
  "nicht-noetig": null,
  "ohne-id": null,
  offen: "anmeldung",
  angemeldet: "abruf",
  abzumelden: "abmeldung",
  abgemeldet: null,
};
const AKTION: Record<ElstamDialogArt, string> = { anmeldung: "Anmelden", abruf: "Merkmale eintragen", abmeldung: "Abmelden" };

function auskunft(p: ElstamPerson): string {
  const letzterAbruf = p.verlauf.find((v) => v.art === "abruf");
  if (p.status === "nicht-noetig") return p.austritt ? "Nicht mehr beschäftigt" : "Minijob mit Pauschsteuer";
  if (p.status === "ohne-id") return "Bis sie da ist, gilt das Ersatzverfahren aus den Stammdaten";
  if (p.status === "offen") return `Bis ${formatDate(p.frist)}, sonst gelten die Merkmale erst ab dem Tag der Anmeldung`;
  if (p.status === "abzumelden") return p.austritt ? `Beschäftigt bis ${formatDate(p.austritt)}` : "Wird jetzt pauschal versteuert";
  const merkmale = merkmaleText(p.werte);
  return letzterAbruf ? `${merkmale}; abgerufen am ${formatDate(letzterAbruf.datum)}` : `${merkmale}; noch kein Abruf eingetragen`;
}

function Personen({ data, onDialog }: { data: ElstamDaten; onDialog: (person: ElstamPerson, art: ElstamDialogArt) => void }) {
  const darf = useRecht("lohn");
  return (
    <section className="card stack" aria-labelledby="elstam-personen">
      <h2 id="elstam-personen" style={{ margin: 0 }}>
        Mitarbeiter
      </h2>
      {data.personen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch keine Mitarbeiter.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {data.personen.map((p) => {
            const aktion = HAUPTAKTION[p.status];
            const weitere = (["anmeldung", "abruf", "abmeldung"] as const).filter(
              (a) => a !== aktion && p.steuerId && (a === "abruf" || (a === "anmeldung" ? p.status === "abgemeldet" : p.status === "angemeldet")),
            );
            return (
              <li key={p.id} className="elstam-person">
                <div>
                  <Link to="/lohn/mitarbeiter/$id" params={{ id: p.id }}>
                    <strong>{p.name}</strong>
                  </Link>
                  <p className="small muted">{auskunft(p)}</p>
                </div>
                <div className="actions">
                  <Status {...LOOK[p.status]}>{LOOK[p.status].text}</Status>
                  {darf && aktion && (
                    <button type="button" className="btn btn-sm" onClick={() => onDialog(p, aktion)}>
                      {AKTION[aktion]}
                      <span className="visually-hidden">: {p.name}</span>
                    </button>
                  )}
                  {darf && weitere.length > 0 && p.status !== "nicht-noetig" && (
                    <MoreActionsMenu
                      label={`Weitere Aktionen für ${p.name}`}
                      items={weitere.map((a) => ({ key: a, label: AKTION[a], onSelect: () => onDialog(p, a) }))}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Monatsabfrage({ data }: { data: ElstamDaten }) {
  const router = useRouter();
  const vermerken = useServerFn(elstamMonatFn);
  const darf = useRecht("lohn");
  const { busy, notice, run } = useAction();
  const [datum, setDatum] = useState(data.heute);
  const laufend = data.monate.find((m) => m.monat === data.laufend);
  const monat = formatMonthLabel(data.laufend);
  function absenden(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await vermerken({ data: { monat: data.laufend, datum } });
      await router.invalidate({ sync: true });
    }, `Abfrage für ${monat} vermerkt.`);
  }
  return (
    <section className="card stack" aria-labelledby="elstam-monat">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
        <h2 id="elstam-monat" style={{ margin: 0 }}>
          Änderungen für {monat}
        </h2>
        <Status tone={laufend ? "ok" : "warn"} {...(laufend ? { detail: formatDate(laufend.datum) } : { emphasis: "notice" as const })} inline>
          {laufend ? "Abgefragt" : "Offen"}
        </Status>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Heirat, Kind oder ein neuer Freibetrag ändern die Merkmale. Die Firma muss die Änderungen jeden Monat abrufen und anwenden (§ 39e Abs. 5 Satz 3 EStG).
        Öffne in Mein ELSTER die Änderungsliste des Monats und trag geänderte Merkmale unten bei der Person ein.
      </p>
      {!laufend && darf && (
        <form noValidate className="actions" style={{ alignItems: "end" }} onSubmit={nachPruefung(absenden)} aria-label={`Abfrage für ${monat}`}>
          <Field label="Abgefragt am">
            {(control) => <DatumFeld {...control} value={datum} min={`${data.laufend}-01`} max={data.heute} onChange={setDatum} required />}
          </Field>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Als abgefragt vermerken
          </button>
        </form>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}

const VORGANG = { anmeldung: "Angemeldet", abruf: "Merkmale eingetragen", abmeldung: "Abgemeldet", monatsabfrage: "Änderungen abgefragt" } as const;

function Verlauf({ data }: { data: ElstamDaten }) {
  const router = useRouter();
  const loeschen = useServerFn(elstamVorgangLoeschenFn);
  const darf = useRecht("lohn");
  const { notice, run, busy } = useAction();
  const [fragen, setFragen] = useState<string | null>(null);
  const zeilen = [
    ...data.monate.map((m) => ({ id: m.id, datum: m.datum, titel: VORGANG.monatsabfrage, text: formatMonthLabel(m.monat) })),
    ...data.personen.flatMap((p) =>
      p.verlauf.map((v) => ({
        id: v.id,
        datum: v.datum,
        titel: `${VORGANG[v.art]}: ${p.name}`,
        text:
          v.art === "abruf"
            ? `ab ${formatMonthLabel(v.gueltigAb.slice(0, 7))}${v.angaben.werte ? `: ${merkmaleText(v.angaben.werte)}` : ""}`
            : `${v.art === "anmeldung" ? `als ${v.angaben.hauptarbeitgeber ? "Haupt" : "Neben"}arbeitgeber ab` : "zum"} ${formatDate(v.gueltigAb)}`,
      })),
    ),
  ].sort((a, b) => b.datum.localeCompare(a.datum));
  if (zeilen.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="elstam-verlauf">
      <h2 id="elstam-verlauf" style={{ margin: 0 }}>
        Verlauf
      </h2>
      <NoticeBanner notice={notice} />
      <ul className="lohn-verlauf">
        {zeilen.map((z) => (
          <li key={z.id}>
            <div>
              <strong>{z.titel}</strong>
              <p className="small muted">
                {formatDate(z.datum)}, {z.text}
              </p>
            </div>
            {darf && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setFragen(z.id)}>
                Entfernen
                <span className="visually-hidden">
                  : {z.titel}, {formatDate(z.datum)}
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={fragen !== null}
        title="Eintrag entfernen?"
        confirmLabel="Entfernen"
        danger
        onConfirm={() =>
          void run(async () => {
            await loeschen({ data: { id: fragen! } });
            await router.invalidate({ sync: true });
          }, "Eintrag entfernt.")
        }
        onClose={() => setFragen(null)}
      >
        <p>In Mein ELSTER ändert das nichts. Übernommene Merkmale bleiben in den Lohndaten; du änderst sie bei der Person.</p>
      </ConfirmDialog>
    </section>
  );
}

function ElstamPage() {
  const data = Route.useLoaderData();
  const [dialog, setDialog] = useState<{ person: ElstamPerson; art: ElstamDialogArt } | null>(null);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Steuermerkmale
          </div>
          <h1>Steuermerkmale (ELStAM)</h1>
        </div>
      </div>
      <div className="stack">
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Steuerklasse, Kinderfreibeträge, Kirchensteuer und Freibeträge kommen vom Finanzamt. OpenBuch ruft sie nicht selbst ab: Du meldest deine Leute in Mein
          ELSTER an und überträgst die Werte. Hier steht, was dafür einzutragen ist und was noch fehlt.
        </p>
        <Monatsabfrage data={data} />
        <Personen data={data} onDialog={(person, art) => setDialog({ person, art })} />
        <Verlauf data={data} />
        <ElstamTestlauf data={data} />
      </div>
      {dialog && <ElstamDialog key={`${dialog.person.id}-${dialog.art}`} {...dialog} daten={data} onClose={() => setDialog(null)} />}
    </>
  );
}
