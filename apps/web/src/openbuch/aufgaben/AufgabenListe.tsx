import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { TagList } from "../../components/TagList.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { entferneAufgabe, hakeAufgabeAb } from "../../server/functions/kontaktpflege.ts";
import type { Aufgabe } from "../../server/modules/kontaktpflege/index.ts";
import { PfadLink } from "../PfadLink.tsx";
import { useRecht } from "../rechte/use-recht.tsx";
import { KommentarDialog } from "../verlauf/Kommentare.tsx";
import { AufgabeDialog } from "./AufgabeDialog.tsx";
import { faelligText } from "./faellig.ts";

interface AufgabenListeProps {
  aufgaben: readonly Aufgabe[];
  heute: string;
  /** Wo die Liste schon zu einem Kontakt oder Beleg gehört, steht er nicht in jeder Zeile */
  ohne?: "kontakt" | "beleg";
  /** Ohne Angabe lädt die Seite neu */
  onGeaendert?: () => Promise<unknown>;
}

type Offen = { art: "aendern" | "loeschen" | "kommentare"; aufgabe: Aufgabe } | null;

/** Aufgaben zum Abhaken; ein Klick auf den Titel öffnet sie zum Ändern */
export function AufgabenListe({ aufgaben, heute, ohne, onGeaendert }: AufgabenListeProps) {
  const router = useRouter();
  const neuLaden = onGeaendert ?? (() => router.invalidate({ sync: true }));
  const { busy, notice, setNotice, run } = useAction();
  const hakeAb = useServerFn(hakeAufgabeAb);
  const entferne = useServerFn(entferneAufgabe);
  const [offen, setOffen] = useState<Offen>(null);
  const zu = () => setOffen(null);

  function umschalten(aufgabe: Aufgabe) {
    const erledigt = aufgabe.erledigtAt === null;
    void run(async () => {
      await hakeAb({ data: { id: aufgabe.id, erledigt } });
      await neuLaden();
    }).then((ok) => ok && setNotice({ tone: "ok", text: `„${aufgabe.titel}“ ist ${erledigt ? "erledigt" : "wieder offen"}.`, ruhig: true }));
  }
  function loeschen({ id, titel }: Aufgabe) {
    void run(async () => {
      await entferne({ data: { id } });
      await neuLaden();
    }).then((ok) => ok && setNotice({ tone: "ok", text: `„${titel}“ gelöscht.`, fokus: true }));
  }

  return (
    <div>
      <NoticeBanner notice={notice} />
      <ul className="aufgaben">
        {aufgaben.map((aufgabe) => (
          <Zeile
            key={aufgabe.id}
            aufgabe={aufgabe}
            heute={heute}
            ohne={ohne}
            busy={busy}
            onUmschalten={() => umschalten(aufgabe)}
            onOeffnen={(art) => setOffen({ art, aufgabe })}
          />
        ))}
      </ul>
      {offen?.art === "aendern" && <AufgabeDialog key={offen.aufgabe.id} aufgabe={offen.aufgabe} onClose={zu} onGespeichert={neuLaden} />}
      {offen?.art === "kommentare" && (
        <KommentarDialog bezug={{ art: "aufgabe", id: offen.aufgabe.id }} titel={offen.aufgabe.titel} onClose={zu} onGeaendert={neuLaden} />
      )}
      <ConfirmDialog
        open={offen?.art === "loeschen"}
        title={`Aufgabe „${offen?.aufgabe.titel ?? ""}“ löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() => offen && loeschen(offen.aufgabe)}
        onClose={zu}
      >
        <p>Kommentare und Tags daran gehen mit. Ist sie erledigt, hak sie besser ab: Dann steht sie weiter in der Zeitleiste des Kontakts.</p>
      </ConfirmDialog>
    </div>
  );
}

interface ZeileProps {
  aufgabe: Aufgabe;
  heute: string;
  ohne: AufgabenListeProps["ohne"];
  busy: boolean;
  onUmschalten: () => void;
  onOeffnen: (art: NonNullable<Offen>["art"]) => void;
}

function Zeile({ aufgabe, heute, ohne, busy, onUmschalten, onOeffnen }: ZeileProps) {
  const { titel, text, faelligAm, erledigtAt, erledigtVonName, zustaendigName, zustaendigGesperrt, kontakt, contactId, beleg, tags, kommentare } = aufgabe;
  const punkte: ActionMenuItem[] = [
    { key: "aendern", label: "Ändern", onSelect: () => onOeffnen("aendern") },
    { key: "kommentare", label: kommentare > 0 ? `Kommentare (${kommentare})` : "Kommentieren", onSelect: () => onOeffnen("kommentare") },
    { key: "loeschen", label: "Löschen", danger: true, trenner: true, onSelect: () => onOeffnen("loeschen") },
  ];
  const kontakte = useRecht("kontakte", "lesen");
  const ueberfaellig = erledigtAt === null && faelligAm !== null && faelligAm < heute;
  return (
    <li className={erledigtAt ? "aufgabe erledigt" : "aufgabe"}>
      {/* Die Fläche ist das ganze Quadrat vor dem Titel, am Handy 44px */}
      <label className="aufgabe-haken">
        <input type="checkbox" checked={erledigtAt !== null} disabled={busy} onChange={onUmschalten} aria-label={`${titel} erledigt`} />
      </label>
      <div className="aufgabe-inhalt">
        <button type="button" className="aufgabe-titel" onClick={() => onOeffnen("aendern")}>
          {titel}
        </button>
        {text && <p className="aufgabe-text small">{text}</p>}
        <p className="aufgabe-angaben small muted">
          {erledigtAt ? (
            <span>{`Erledigt ${formatDateTime(erledigtAt)}${erledigtVonName ? ` von ${erledigtVonName}` : ""}`}</span>
          ) : (
            faelligAm && <span className={ueberfaellig ? "aufgabe-ueberfaellig" : undefined}>{faelligText(faelligAm, heute)}</span>
          )}
          {!erledigtAt && zustaendigName && <span>{zustaendigGesperrt ? `${zustaendigName} (gesperrt)` : zustaendigName}</span>}
          {ohne === undefined &&
            contactId &&
            (kontakte ? (
              <Link to="/kontakte/$id" params={{ id: contactId }}>
                {kontakt}
              </Link>
            ) : (
              <span>{kontakt}</span>
            ))}
          {ohne !== "beleg" && beleg && <PfadLink pfad={beleg.pfad}>{beleg.titel}</PfadLink>}
          {kommentare > 0 && (
            <button type="button" className="zeitleiste-kommentare" onClick={() => onOeffnen("kommentare")}>
              <Icon name="comment" size={14} />
              {kommentare === 1 ? "1 Kommentar" : `${kommentare} Kommentare`}
            </button>
          )}
        </p>
        <TagList tags={tags} />
      </div>
      <MoreActionsMenu label={`Aktionen zu ${titel}`} items={punkte} ghost schwebend />
    </li>
  );
}
