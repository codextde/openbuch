import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { deleteAbgelaufeneMails } from "../../server/functions/openbuch-mail.ts";

const mails = (anzahl: number) => (anzahl === 1 ? "einer gesendeten E-Mail" : `${anzahl.toLocaleString("de-DE")} gesendeten E-Mails`);

/** Karte in den Einstellungen, sobald Kopien gesendeter E-Mails ihre Aufbewahrungsfrist hinter sich haben. Gelöscht wird nur von Hand */
export function AbgelaufeneMailsCard({ stand }: { stand: { anzahl: number; bis: number } | null }) {
  const router = useRouter();
  const loeschen = useServerFn(deleteAbgelaufeneMails);
  const [offen, setOffen] = useState(false);
  const { busy, notice, run } = useAction();
  if (!stand && !notice) return null;
  return (
    <section className="card" aria-labelledby="abgelaufene-mails-heading">
      <h2 id="abgelaufene-mails-heading">Alte E-Mails</h2>
      <NoticeBanner notice={notice} />
      {stand && (
        <>
          <p style={{ margin: 0 }}>
            Bei {mails(stand.anzahl)} aus der Zeit bis Ende {stand.bis} ist die Aufbewahrungsfrist von sechs Jahren vorbei. Text und Anhänge kannst du löschen;
            wann welche E-Mail an wen ging, bleibt im Protokoll.
          </p>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setOffen(true)}>
              Text und Anhänge löschen …
            </button>
          </div>
          <ConfirmDialog
            open={offen}
            title="Alte E-Mails löschen?"
            confirmLabel="Endgültig löschen"
            danger
            onClose={() => setOffen(false)}
            onConfirm={() =>
              void run(async () => {
                const anzahl = await loeschen({ data: { bis: stand.bis } });
                await router.invalidate();
                return { tone: "ok", text: `Text und Anhänge von ${mails(anzahl)} gelöscht.` };
              })
            }
          >
            <p>
              OpenBuch löscht Text und Anhänge von {mails(stand.anzahl)} bis Ende {stand.bis}. Das lässt sich nicht rückgängig machen.
            </p>
            <p>
              Behalte sie, solange sie für eine Steuer noch wichtig sind, etwa während einer Betriebsprüfung oder eines Einspruchs (§ 147 Abs. 3 AO), oder
              solange ein Streit mit dem Kunden offen ist.
            </p>
          </ConfirmDialog>
        </>
      )}
    </section>
  );
}
