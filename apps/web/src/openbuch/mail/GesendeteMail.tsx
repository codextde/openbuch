import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { errorMessage, formatSize } from "../../lib/format.ts";
import { getGesendeteMail } from "../../server/functions/openbuch-mail.ts";

type Mail = Awaited<ReturnType<typeof getGesendeteMail>>;

/** „Ansehen“ im Verlauf: Text und Anhänge der E-Mail, wie sie hinausging */
export function GesendeteMailAnsehen({ id, subject }: { id: string; subject: string }) {
  const laden = useServerFn(getGesendeteMail);
  const [mail, setMail] = useState<Mail | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const oeffnen = () => {
    setFehler(null);
    laden({ data: { id } })
      .then(setMail)
      .catch((error: unknown) => setFehler(errorMessage(error)));
  };
  return (
    <>
      <button type="button" className="link-button" onClick={oeffnen} aria-label={`E-Mail „${subject}“ ansehen`}>
        Ansehen
      </button>
      {fehler && (
        <span className="small" role="alert" style={{ display: "block" }}>
          {fehler}
        </span>
      )}
      <FormDialog open={mail !== null} title={subject} onClose={() => setMail(null)}>
        {mail && <Inhalt mail={mail} id={id} onClose={() => setMail(null)} />}
      </FormDialog>
    </>
  );
}

function Inhalt({ mail, id, onClose }: { mail: Mail; id: string; onClose: () => void }) {
  return (
    <div className="form-dialog-message" style={{ overflow: "auto", overflowWrap: "anywhere", paddingTop: 0 }}>
      <p className="small muted" style={{ margin: 0 }}>
        An {mail.recipient}
        {mail.cc && `, Kopie an ${mail.cc}`}
      </p>
      <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{mail.body}</p>
      {mail.dateien.length > 0 && (
        <ul className="stack" aria-label="Anhänge" style={{ gap: 8, listStyle: "none", margin: 0, padding: 0 }}>
          {mail.dateien.map((d) => (
            <li key={d.position}>
              <NewTabLink href={`/api/gesendet/${id}/${d.position}`}>{d.filename}</NewTabLink> <span className="small muted">({formatSize(d.size)})</span>
            </li>
          ))}
        </ul>
      )}
      {mail.verborgen > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          {mail.verborgen === 1 ? "Eine Unterlage" : `${mail.verborgen} Unterlagen`} vom Kontakt des Kunden siehst du nur mit dem Recht „Kontakte und Artikel“.
        </p>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>
          Schließen
        </button>
      </div>
    </div>
  );
}
