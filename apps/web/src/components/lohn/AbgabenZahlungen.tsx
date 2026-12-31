import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { meldungMitFokus } from "../../lib/fokus-woanders.ts";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { createAbgabenTransferFn, type getLohnAbgaben } from "../../server/functions/lohn-zahlungen.ts";
import type { getLohnTransfer } from "../../server/functions/sepa.ts";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { groupedIban, KontoUndDatum, ladeUeberweisung } from "../SepaDatei.tsx";
import { Zahlungsauswahl } from "./Zahlungsauswahl.tsx";

/* Beiträge an die Krankenkassen, Lohnsteuer an das Finanzamt und Zahlungen an Dritte: Fälligkeit, SEPA-Datei und die Zahlungsliste des Monats */

type Abgabe = Awaited<ReturnType<typeof getLohnAbgaben>>[number];
type Accounts = Awaited<ReturnType<typeof getLohnTransfer>>["accounts"];

const waehlbar = (a: Abgabe) => a.problem === null && !a.lastschrift;

function Konto({ abgabe: a }: { abgabe: Abgabe }) {
  if (a.lastschrift && !a.guthaben) return <span>Lastschrift, wird abgebucht</span>;
  if (!a.problem) return <span className="mono">{groupedIban(a.iban)}</span>;
  return (
    <span style={{ color: a.guthaben ? "var(--muted)" : "var(--danger-ink)" }}>
      {a.problem}
      {!a.guthaben && (
        <>
          {" "}
          {a.person ? (
            <Link to="/lohn/mitarbeiter/$id" params={{ id: a.person }}>
              Zur Person
            </Link>
          ) : a.art === "beitrag" && !a.problem.includes("Einstellungen") ? (
            <Link to="/lohn/krankenkassen">Zu den Krankenkassen</Link>
          ) : (
            <Link to="/einstellungen" search={{ bereich: "lohn" }}>
              Zu den Einstellungen
            </Link>
          )}
        </>
      )}
    </span>
  );
}

function Zeile(props: { abgabe: Abgabe; mitKonto: boolean; selected: boolean; onSelect: (on: boolean) => void }) {
  const { abgabe: a } = props;
  const hinweise = useId();
  const letzte = a.ueberweisungen[0];
  const frei = props.mitKonto && waehlbar(a);
  return (
    <div className="table-row transfer-cols">
      <div>
        <input
          type="checkbox"
          className="row-check"
          checked={props.selected && frei}
          disabled={!frei}
          onChange={(e) => props.onSelect(e.target.checked)}
          aria-label={`${a.wofuer} an ${a.empfaenger} überweisen`}
          aria-describedby={hinweise}
        />
      </div>
      <div className="small muted">{formatDate(a.faellig)}</div>
      <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <span>{a.empfaenger}</span>
        <span className="small">
          {a.wofuer}
          <span className="nur-handy">, fällig am {formatDate(a.faellig)}</span>
        </span>
        <div id={hinweise} className="small muted">
          {a.hinweise.join(" ")}
        </div>
        {letzte && (
          <>
            <span className="small" style={{ color: "var(--warn-ink)" }}>
              Überweisung erzeugt am {formatDateTime(letzte.createdAt)} ({formatEuro(letzte.amount)})
              {a.vorbereitet || a.guthaben ? "" : `; offen sind noch ${formatEuro(a.offen)}`}
            </span>
            <a
              className="small"
              style={{ alignSelf: "flex-start", minHeight: 24 }}
              href={`/api/ueberweisung/${letzte.transferId}`}
              download
              aria-label={`Datei herunterladen für ${a.empfaenger}`}
            >
              Datei herunterladen
            </a>
          </>
        )}
      </div>
      <div className="small" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <Konto abgabe={a} />
      </div>
      <div className="num">{formatEuro(a.offen)}</div>
    </div>
  );
}

export function AbgabenZahlungen(props: { monat: { year: number; month: number; name: string }; abgaben: Abgabe[]; accounts: Accounts; today: string }) {
  const { monat, abgaben, accounts, today } = props;
  const router = useRouter();
  const create = useServerFn(createAbgabenTransferFn);
  const { busy, notice, setNotice, run } = useAction();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [datum, setDatum] = useState<string | null>(null);
  const ueberweist = useRecht("zahlungen");
  if (abgaben.length === 0) return null;

  const frei = abgaben.filter(waehlbar);
  const chosen = frei.filter((a) => selected.has(a.gegenstand));
  // Rechtzeitig für das, was zuerst fällig ist; ohne Auswahl für das erste ohne Datei
  const erste = chosen[0] ?? frei.find((a) => !a.vorbereitet) ?? frei[0];
  const executionDate = datum ?? (erste && erste.ausfuehrenBis > today ? erste.ausfuehrenBis : today);
  const zuSpaet = chosen.find((a) => executionDate > a.ausfuehrenBis);
  const mitDritten = abgaben.some((a) => a.art === "dritte");
  const mitKonto = ueberweist && accounts.length > 0;
  const toggle = (id: string, on: boolean) => setSelected(new Set(on ? [...selected, id] : [...selected].filter((s) => s !== id)));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const bankAccountId = String(new FormData(event.currentTarget).get("account") ?? "");
    const knopf = event.currentTarget.querySelector('button[type="submit"]');
    const created: { file?: { id: string; filename: string; summe: number } } = {};
    const ok = await run(async () => {
      created.file = await create({
        data: {
          ...{ bankAccountId, executionDate, year: monat.year, month: monat.month },
          abgaben: chosen.map(({ gegenstand, iban, offen }) => ({ gegenstand, iban, betrag: offen })),
          trotzdem: chosen.some((a) => a.vorbereitet),
        },
      });
    });
    if (!ok || !created.file) return;
    const { id, filename, summe } = created.file;
    ladeUeberweisung(id, filename);
    setSelected(new Set());
    await router.invalidate();
    setNotice(meldungMitFokus(`${filename} erzeugt: ${chosen.length} Überweisung${chosen.length === 1 ? "" : "en"} über ${formatEuro(summe)}.`, knopf));
  }

  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="abgaben-heading">
      <h2 id="abgaben-heading" style={{ margin: 0 }}>
        {mitDritten ? "Beiträge, Lohnsteuer und Zahlungen an Dritte" : "Beiträge und Lohnsteuer zahlen"}
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Beiträge müssen am Fälligkeitstag bei der Krankenkasse sein, deshalb geht die Überweisung einen Bankarbeitstag vorher raus. Abbuchungen ordnest du im{" "}
        <Link to="/bank">Bankabgleich</Link> als „SV-Beiträge“ oder „Lohnsteuer an das Finanzamt“ zu.
        {mitDritten &&
          " Betriebsrente, Versorgungswerk und gepfändeter Lohn gehören zu „Einbehalte vom Lohn an Dritte“, vermögenswirksame Leistungen zu „Vermögensbildung für Mitarbeiter“."}
      </p>
      {mitKonto && frei.length > 0 && <KontoUndDatum accounts={accounts} today={today} executionDate={executionDate} onExecutionDate={setDatum} />}
      {zuSpaet && (
        <div className="banner" role="note">
          {zuSpaet.wofuer} an {zuSpaet.empfaenger} kommt mit diesem Datum vielleicht erst nach der Fälligkeit am {formatDate(zuSpaet.faellig)} an. Eine
          Echtzeitüberweisung ist am selben Tag da.
        </div>
      )}
      <div className="table">
        <div className="table-row head transfer-cols">
          <div />
          <div>Fällig</div>
          <div>Empfänger</div>
          <div>Konto</div>
          <div className="num">Betrag</div>
        </div>
        {abgaben.map((a) => (
          <Zeile key={a.gegenstand} abgabe={a} mitKonto={mitKonto} selected={selected.has(a.gegenstand)} onSelect={(on) => toggle(a.gegenstand, on)} />
        ))}
      </div>
      {mitKonto && frei.length > 0 && (
        <Zahlungsauswahl
          waehlbar={frei.length}
          neue={frei.filter((a) => !a.vorbereitet).map((a) => a.gegenstand)}
          chosen={chosen.length}
          total={chosen.reduce((s, a) => s + a.offen, 0)}
          busy={busy}
          onSelectAll={(ids) => setSelected(new Set(ids))}
        />
      )}
      <NoticeBanner notice={notice} />
      <p className="small" style={{ margin: 0 }}>
        Zahlungsliste {monat.name} mit allen Löhnen, Beiträgen und Steuern:{" "}
        <NewTabLink href={`/api/lohn/zahlungsliste/${monat.year}/${monat.month}/pdf`}>PDF</NewTabLink>
        {" · "}
        <a href={`/api/lohn/zahlungsliste/${monat.year}/${monat.month}/csv`} download>
          CSV
        </a>
      </p>
    </form>
  );
}
