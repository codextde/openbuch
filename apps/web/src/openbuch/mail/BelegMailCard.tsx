import { useRouter } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { MailVerlauf } from "../../components/MailVerlauf.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { SendMailForm } from "../../components/SendMail.tsx";
import { useVertrieb } from "../../lib/use-rolle.tsx";
import type { Notice } from "../../lib/use-action.ts";
import type { mailsForBeleg } from "../../server/modules/rechnungen/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";

type Art = "bestaetigung" | "lieferschein" | "rechnungsentwurf" | "angebotsentwurf";

/** Ohne Kunden gibt es kein PDF und keinen Empfänger */
export const ohneKunden = ({ contactId }: { contactId: string | null }) =>
  contactId ? undefined : "Mit gewähltem Kunden kannst du den gespeicherten Entwurf vorab zur Durchsicht senden.";

const TEXT: Record<Art, { knopf: string; verlauf: string; hinweis?: string }> = {
  bestaetigung: { knopf: "Auftragsbestätigung senden", verlauf: "Auftragsbestätigung" },
  lieferschein: { knopf: "Lieferschein senden", verlauf: "Lieferschein" },
  rechnungsentwurf: {
    knopf: "Entwurf senden",
    verlauf: "Entwurf",
    hinweis: "Der Kunde bekommt den gespeicherten Stand als PDF mit dem Vermerk „ENTWURF“, ohne E-Rechnung. Die Rechnung bleibt ein Entwurf.",
  },
  angebotsentwurf: {
    knopf: "Entwurf senden",
    verlauf: "Entwurf",
    hinweis: "Der Kunde bekommt den gespeicherten Stand als PDF mit dem Vermerk „ENTWURF“. Das Angebot bleibt ein Entwurf.",
  },
};

/** „Per E-Mail“ an Auftragsbestätigung und Lieferschein und am Entwurf von Rechnung und Angebot: Verlauf und Versandformular */
export function BelegMailCard({
  art,
  id,
  mails,
  gesperrt,
}: {
  art: Art;
  id: string;
  mails: Awaited<ReturnType<typeof mailsForBeleg>>;
  /** Warum sich der Beleg gerade nicht senden lässt */
  gesperrt?: string | undefined;
}) {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const text = TEXT[art];
  // Wie der Server (rechte/versand.ts): den Entwurf einer Rechnung sendet, wer Rechnungen verschickt
  const [verkauf, abschliessen, vertrieb] = [useRecht("verkauf"), useRecht("festschreiben"), useVertrieb()];
  const darfSenden = art === "rechnungsentwurf" ? abschliessen : verkauf || (vertrieb && art === "angebotsentwurf");
  const zu = () => setOffen(false);
  return (
    <section className="card" aria-labelledby="beleg-mail-heading">
      <h2 id="beleg-mail-heading">Per E-Mail</h2>
      <MailVerlauf mails={mails} titel={() => text.verlauf} />
      <NoticeBanner notice={notice} />
      {text.hinweis && !gesperrt && darfSenden && (
        <p className="small muted" style={{ margin: 0 }}>
          {text.hinweis}
        </p>
      )}
      {!darfSenden ? null : gesperrt ? (
        <p className="small muted" style={{ margin: 0 }}>
          {gesperrt}
        </p>
      ) : offen ? (
        // Wie am Angebot: ohne key entstünde das Formular neu, sobald der Verlauf darüber eine Zeile mehr hat
        <Fragment key="mail">
          <SendMailForm
            kind={art}
            id={id}
            onDone={async (message) => {
              await router.invalidate({ sync: true });
              zu();
              setNotice({ tone: "ok", text: message, fokus: true });
            }}
            onCancel={zu}
          />
        </Fragment>
      ) : (
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setNotice(null);
              setOffen(true);
            }}
          >
            {mails.some((m) => m.ok) ? "Erneut senden" : text.knopf}
          </button>
        </div>
      )}
    </section>
  );
}
