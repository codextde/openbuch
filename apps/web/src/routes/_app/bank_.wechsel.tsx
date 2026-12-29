import { Link, createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";
import { WechselFormular } from "../../components/bankkonto/WechselFormular.tsx";
import { WechselPartner } from "../../components/bankkonto/WechselPartner.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate, groupedIban } from "../../lib/format.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { getBankwechsel, undoBankwechselFn } from "../../server/functions/bankwechsel.ts";
import styles from "../../styles/bankkonto.css?url";

/* Ein Konto bekommt eine neue IBAN und behält seine Umsätze; dazu die Liste, wer davon wissen muss (bankwechsel.ts) */

export const Route = createFileRoute("/_app/bank_/wechsel")({
  validateSearch: z.object({ konto: z.uuid().optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ konto: search.konto }),
  loader: async ({ deps }) => {
    const stand = await getBankwechsel({ data: deps.konto ?? null });
    if (!stand) throw notFound();
    return stand;
  },
  head: () => ({ meta: [{ title: tabTitel("Bank wechseln") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: BankwechselPage,
});

type Stand = NonNullable<Awaited<ReturnType<typeof getBankwechsel>>>;

function BankwechselPage() {
  const stand = Route.useLoaderData();
  const router = useRouter();
  const [nochmal, setNochmal] = useState(false);
  const neuLaden = () => {
    setNochmal(false);
    return router.invalidate({ sync: true });
  };
  const { konto, frueher, partner } = stand;
  const [letzter] = frueher;
  const formular = <WechselFormular konto={konto} aufRechnungen={stand.aufRechnungen} heute={stand.heute} onDone={neuLaden} />;
  const offen = partner.filter((p) => !p.erledigt).length;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            {menueGruppe("/bank")} ›{" "}
            <Link to="/bank" search={{ konto: konto.id }}>
              {konto.name}
            </Link>
          </div>
          <h1>Bank wechseln</h1>
        </div>
      </div>
      <section className="card stack" aria-labelledby="wechsel-iban">
        <h2 id="wechsel-iban">{letzter ? "Neue IBAN gilt" : "Neue IBAN eintragen"}</h2>
        <p style={{ margin: 0 }}>
          {letzter ? "Seither" : "Bisher"}: <span className="mono">{groupedIban(konto.iban)}</span>
        </p>
        {letzter ? (
          <>
            <Frueher stand={stand} onDone={neuLaden} />
            <EinklappAbschnitt id="wechsel-nochmal" titel="Noch einmal wechseln" offen={nochmal} onOffen={setNochmal}>
              {formular}
            </EinklappAbschnitt>
          </>
        ) : (
          <>
            <Einleitung />
            {formular}
          </>
        )}
      </section>
      {partner.length > 0 && (
        <section className="card stack" aria-labelledby="wechsel-wem">
          <h2 id="wechsel-wem">Wer die neue IBAN braucht</h2>
          <p className="small muted" style={{ margin: 0 }}>
            {letzter
              ? offen === 0
                ? "Alle wissen Bescheid."
                : `Noch ${offen} von ${partner.length}. Die Liste kommt aus den Umsätzen der letzten 13 Monate, OpenBuch verschickt nichts selbst.`
              : "Aus den Umsätzen der letzten 13 Monate. Mit der neuen IBAN kommen E-Mail und Brief dazu."}
          </p>
          <WechselPartner stand={stand} onDone={neuLaden} />
        </section>
      )}
    </>
  );
}

const Einleitung = () => (
  <p className="small muted" style={{ margin: 0 }}>
    Das Konto behält Umsätze, Zuordnungen und Sachkonto. Dateien und Abrufe der alten Bank laufen weiter, bis du das Konto bei der neuen verbindest. Liegt eine
    Zeit lang auf beiden Konten Geld, leg das neue lieber als eigenes Konto an und buche den Rest um.
  </p>
);

function Frueher({ stand: { konto, frueher }, onDone }: { stand: Stand; onDone: () => Promise<unknown> }) {
  const zuruecknehmen = useServerFn(undoBankwechselFn);
  const { busy, notice, run } = useAction();
  const [fragt, setFragt] = useState(false);
  return (
    <>
      <ul className="wechsel-frueher small muted">
        {frueher.map((f) => (
          <li key={f.iban}>
            <span className="mono">{groupedIban(f.iban)}</span> bis {formatDate(f.bis)}
          </li>
        ))}
      </ul>
      <p className="small" style={{ margin: 0 }}>
        Rufst du das Konto automatisch ab, verbinde es jetzt bei der neuen Bank unter{" "}
        <Link to="/einstellungen" search={{ bereich: "bank" }}>
          Einstellungen › Bank
        </Link>
        . OpenBuch erkennt es an der IBAN und überspringt schon vorhandene Umsätze.
      </p>
      <NoticeBanner notice={notice} />
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setFragt(true)}>
          Wechsel zurücknehmen
        </button>
      </div>
      <ConfirmDialog
        open={fragt}
        title="Wechsel zurücknehmen?"
        confirmLabel="Zurücknehmen"
        onClose={() => setFragt(false)}
        onConfirm={() => {
          setFragt(false);
          void run(async () => {
            await zuruecknehmen({ data: konto.id });
            await onDone();
          }, "Es gilt wieder die vorige IBAN. Prüfe Bank und BIC in den Firmendaten.");
        }}
      >
        Das Konto trägt dann wieder die IBAN {groupedIban(frueher[0]!.iban)}. Umsätze bleiben.
      </ConfirmDialog>
    </>
  );
}
