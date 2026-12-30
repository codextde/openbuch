import { formatEuro, GESELLSCHAFTER_ROLLEN, isKommanditgesellschaft, isPersonengesellschaft } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { formatDate } from "../../lib/format.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { EinlageDialog } from "../../openbuch/gesellschafter/EinlageDialog.tsx";
import { type Gesellschafter, GesellschafterDialog, neuerGesellschafter } from "../../openbuch/gesellschafter/GesellschafterDialog.tsx";
import { GesellschafterKopf } from "../../openbuch/gesellschafter/Kopf.tsx";
import { getGesellschafter } from "../../server/functions/gesellschafter.ts";
import styles from "../../styles/auswertungen.css?url";

/* Gesellschafter einer Personengesellschaft: wer beteiligt ist, wie er haftet und was er einzulegen hat */

export const Route = createFileRoute("/_app/gesellschafter")({
  loader: () => getGesellschafter(),
  head: () => ({ meta: [{ title: tabTitel("Gesellschafter") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: GesellschafterPage,
});

type Dialog = { art: "person"; neu: boolean; wer: Gesellschafter } | { art: "einlage"; wer: Gesellschafter };

function GesellschafterPage() {
  const { rechtsform, gesellschafter, heute } = Route.useLoaderData();
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const neuLaden = () => router.invalidate({ sync: true });
  const schliessen = () => setDialog(null);
  const anlegen = () => setDialog({ art: "person", neu: true, wer: neuerGesellschafter(rechtsform, gesellschafter) });

  if (!isPersonengesellschaft(rechtsform))
    return (
      <>
        <GesellschafterKopf />
        <section className="card stack">
          <h2>Nur für Personengesellschaften</h2>
          <p>
            Kapitalkonten je Gesellschafter gibt es in GbR, PartG, OHG, KG und GmbH & Co. KG. Die Rechtsform steht in den{" "}
            <Link to="/einstellungen" search={{ bereich: "firma" }}>
              Firmendaten
            </Link>
            .
          </p>
        </section>
      </>
    );
  const hinweis = fehlende(rechtsform, gesellschafter);
  return (
    <>
      <GesellschafterKopf>
        {gesellschafter.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={anlegen}>
            <Icon name="plus" size={16} />
            Neuer Gesellschafter
          </button>
        )}
      </GesellschafterKopf>
      {hinweis && gesellschafter.length > 0 && <div className="banner">{hinweis}</div>}
      {gesellschafter.length === 0 ? (
        <section className="card stack">
          <h2>Noch keine Gesellschafter</h2>
          <p>Trag alle ein, die an der Gesellschaft beteiligt sind. Einlagen, Entnahmen und Gewinn stehen danach je Person.</p>
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={anlegen}>
              <Icon name="plus" size={16} />
              Ersten Gesellschafter eintragen
            </button>
          </div>
        </section>
      ) : (
        <Liste rechtsform={rechtsform} gesellschafter={gesellschafter} onDialog={setDialog} />
      )}
      {dialog?.art === "person" && (
        <GesellschafterDialog vorgabe={dialog.wer} neu={dialog.neu} rechtsform={rechtsform} onClose={schliessen} onDone={neuLaden} />
      )}
      {dialog?.art === "einlage" && <EinlageDialog gesellschafter={dialog.wer} heute={heute} onClose={schliessen} onDone={neuLaden} />}
    </>
  );
}

/** Was für eine vollständige Gesellschaft noch fehlt (§ 705 BGB, §§ 105, 161 HGB) */
function fehlende(rechtsform: Parameters<typeof isPersonengesellschaft>[0], gesellschafter: readonly Gesellschafter[]): string | null {
  const aktive = gesellschafter.filter((g) => g.leftOn === null);
  if (aktive.length < 2) return "Eine Personengesellschaft hat mindestens zwei Gesellschafter. Trag die übrigen ein.";
  if (isKommanditgesellschaft(rechtsform) && !aktive.some((g) => g.role === "teilhafter")) return "Eine KG hat mindestens einen Kommanditisten (§ 161 HGB).";
  if (!aktive.some((g) => g.role === "vollhafter")) return "Mindestens ein Gesellschafter haftet persönlich (§ 161 HGB).";
  if (rechtsform === "gmbh_co_kg" && aktive.some((g) => g.role === "vollhafter" && g.person === "natuerlich"))
    return "Haftet auch eine natürliche Person, ist die Gesellschaft eine KG und braucht keinen Jahresabschluss nach § 264a HGB. Prüfe die Rechtsform in den Firmendaten.";
  return null;
}

function Liste({
  rechtsform,
  gesellschafter,
  onDialog,
}: {
  rechtsform: Parameters<typeof isPersonengesellschaft>[0];
  gesellschafter: readonly Gesellschafter[];
  onDialog: (dialog: Dialog) => void;
}) {
  const kg = isKommanditgesellschaft(rechtsform);
  return (
    <section className="card" aria-label="Gesellschafter">
      <ScrollTable className="report-table">
        <thead>
          <tr>
            <th scope="col">Nr.</th>
            <th scope="col">Name</th>
            {kg && <th scope="col">Haftung</th>}
            <th scope="col">Beteiligt</th>
            <th scope="col" className="num">
              Vereinbarte Einlage
            </th>
            {kg && (
              <th scope="col" className="num">
                Haftsumme
              </th>
            )}
            <th scope="col">
              <span className="visually-hidden">Aktionen</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {gesellschafter.map((g) => {
            const einlage = g.einlagen.at(-1);
            return (
              <tr key={g.number}>
                <td>{g.number}</td>
                <th scope="row">
                  {g.name}
                  {g.receivesNotices && <div className="small muted">Bekommt die Bescheide</div>}
                </th>
                {kg && <td>{GESELLSCHAFTER_ROLLEN[g.role]}</td>}
                <td>{zeitraum(g)}</td>
                <td className="num">{einlage ? formatEuro(einlage.agreed) : "–"}</td>
                {kg && <td className="num">{einlage?.liability != null ? formatEuro(einlage.liability) : "–"}</td>}
                <td className="num">
                  <div className="actions" style={{ justifyContent: "flex-end" }}>
                    <button type="button" className="btn btn-sm" onClick={() => onDialog({ art: "einlage", wer: g })} aria-label={`Einlage von ${g.name}`}>
                      Einlage
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onDialog({ art: "person", neu: false, wer: g })}
                      aria-label={`${g.name} bearbeiten`}
                    >
                      Bearbeiten
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>
    </section>
  );
}

const zeitraum = (g: Gesellschafter): string => (g.leftOn ? `bis ${formatDate(g.leftOn)}` : g.enteredOn ? `seit ${formatDate(g.enteredOn)}` : "–");
