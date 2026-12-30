import { type ReactNode, useState } from "react";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { InvoiceStatus } from "../../components/InvoiceStatus.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { QuoteStatus } from "../../components/QuoteStatus.tsx";
import { Status } from "../../components/Status.tsx";
import { TagList } from "../../components/TagList.tsx";
import { formatDate, formatTime } from "../../lib/format.ts";
import { PfadLink } from "../PfadLink.tsx";
import { useIstInhaber, useRecht } from "../rechte/use-recht.tsx";
import type { EintragArt, VerlaufEintrag, VerlaufStatus } from "../../server/modules/kontaktpflege/index.ts";

const SYMBOL: Record<EintragArt, IconName> = {
  angebot: "quote",
  auftragsbestaetigung: "order-confirmation",
  lieferschein: "delivery-note",
  rechnung: "invoice",
  mahnung: "alert",
  beleg: "receipt",
  archiv: "archive",
  zahlung: "bank",
  ueberweisung: "transfer",
  ausbuchung: "ledger",
  mail: "mail",
  portal: "monitor",
  notiz: "pencil",
  unterlage: "bookmark",
  aufgabe: "task",
  kommentar: "comment",
};

/** Bei diesen ist der Zeitpunkt die Auskunft; ein Beleg trägt nur sein Datum */
const MIT_UHRZEIT: ReadonlySet<EintragArt> = new Set(["mail", "portal", "notiz", "aufgabe", "kommentar"]);

export type EintragAktion = "aendern" | "loeschen" | "kommentare" | "tags" | "aufgabe" | "oeffnen";

interface VerlaufZeileProps {
  eintrag: VerlaufEintrag;
  /** Zugang, der hinsieht: Seinen Kommentar kann er ändern */
  ich: string;
  onAktion: (aktion: EintragAktion) => void;
}

/** Ein Eintrag: Symbol, was war, wann und von wem; rechts Betrag und Status, am Ende das Menü */
export function VerlaufZeile({ eintrag, ich, onAktion }: VerlaufZeileProps) {
  const { art, titel, detail, text, person, betrag, status, tags, tag, zeit, dateien, kommentare, geaendert } = eintrag;
  const wann = MIT_UHRZEIT.has(art) ? `${formatDate(tag)}, ${formatTime(zeit)}` : formatDate(tag);
  const punkte = menue(eintrag, { ich, notizen: useRecht("kontakte"), inhaber: useIstInhaber() }, onAktion);
  return (
    <li className="zeitleiste-zeile">
      <span className="zeitleiste-symbol">
        <Icon name={SYMBOL[art]} size={16} />
      </span>
      <div className="zeitleiste-inhalt">
        <p className="zeitleiste-titel">
          <Ziel eintrag={eintrag}>{titel}</Ziel>
        </p>
        {text && <LangerText text={text} />}
        <p className="zeitleiste-angaben small muted">
          <span>{wann}</span>
          {person && <span>{person}</span>}
          {detail && <span>{detail}</span>}
          {geaendert && <span>geändert</span>}
          {kommentare > 0 && (
            <button type="button" className="zeitleiste-kommentare" onClick={() => onAktion("kommentare")}>
              <Icon name="comment" size={14} />
              {kommentare === 1 ? "1 Kommentar" : `${kommentare} Kommentare`}
            </button>
          )}
        </p>
        {dateien.length > 0 && (
          <ul className="zeitleiste-dateien small" aria-label="Anhänge">
            {dateien.map(({ name, pfad }, i) => (
              // Zwei Anhänge können gleich heißen
              <li key={`${i}:${name}`}>{pfad ? <NewTabLink href={pfad}>{name}</NewTabLink> : <span className="muted">{name}</span>}</li>
            ))}
          </ul>
        )}
        <TagList tags={tags} />
      </div>
      {(betrag || status) && (
        <div className="zeitleiste-stand">
          {betrag && <span className="num">{betrag}</span>}
          {status && <EintragStatus status={status} />}
        </div>
      )}
      {punkte.length > 0 && <MoreActionsMenu label={`Aktionen: ${titel}, ${wann}`} items={punkte} ghost schwebend />}
    </li>
  );
}

function menue(
  eintrag: VerlaufEintrag,
  { ich, notizen, inhaber }: { ich: string; notizen: boolean; inhaber: boolean },
  onAktion: (aktion: EintragAktion) => void,
): ActionMenuItem[] {
  const { art, kommentierbar, taggbar, von, pfad, kommentare } = eintrag;
  const punkt = (key: EintragAktion, label: string, mehr: Partial<ActionMenuItem> = {}): ActionMenuItem => ({
    key,
    label,
    onSelect: () => onAktion(key),
    ...mehr,
  });
  const eigenes = art === "notiz" ? notizen : art === "kommentar" && von === ich;
  return [
    ...(eigenes ? [punkt("aendern", "Ändern")] : []),
    ...(art === "aufgabe" ? [punkt("oeffnen", "Wieder öffnen")] : []),
    ...(kommentierbar ? [punkt("kommentare", kommentare > 0 ? `Kommentare (${kommentare})` : "Kommentieren")] : []),
    ...(kommentierbar && art !== "aufgabe" && art !== "unterlage" ? [punkt("aufgabe", "Aufgabe dazu")] : []),
    ...(taggbar ? [punkt("tags", "Tags")] : []),
    ...(art === "unterlage" && pfad ? [{ key: "laden", label: "Herunterladen", href: `${pfad}?download` }] : []),
    ...((art === "notiz" && notizen) || (art === "kommentar" && (eigenes || inhaber)) ? [punkt("loeschen", "Löschen", { danger: true, trenner: true })] : []),
  ];
}

function Ziel({ eintrag: { pfad, art }, children }: { eintrag: VerlaufEintrag; children: ReactNode }) {
  if (!pfad) return children;
  return art === "unterlage" ? <NewTabLink href={pfad}>{children}</NewTabLink> : <PfadLink pfad={pfad}>{children}</PfadLink>;
}

function EintragStatus({ status }: { status: VerlaufStatus }) {
  if (status.art === "rechnung") return <InvoiceStatus invoice={status.rechnung} />;
  if (status.art === "angebot") return <QuoteStatus quote={status.angebot} />;
  return (
    <Status tone={status.ton} draft={status.entwurf ?? false}>
      {status.wort}
    </Status>
  );
}

/** So viele Zeichen zeigt ein Text, bevor „Mehr“ den Rest holt; eine übernommene Notiz kann seitenlang sein */
const KURZ = 400;

function LangerText({ text }: { text: string }) {
  const [ganz, setGanz] = useState(false);
  const lang = text.length > KURZ + 80;
  return (
    <p className="zeitleiste-text">
      {lang && !ganz ? `${text.slice(0, KURZ).trimEnd()}… ` : `${text} `}
      {lang && (
        <button type="button" className="link-button" aria-expanded={ganz} onClick={() => setGanz(!ganz)}>
          {ganz ? "Weniger" : "Mehr"}
        </button>
      )}
    </p>
  );
}
