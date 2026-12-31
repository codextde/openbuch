import { formatEuro, type skontoOffer } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { groupedIban } from "../../components/SepaDatei.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import type { Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { UmhaengenKnopf } from "../bank/SchonGebucht.tsx";
import { useIstInhaber, useRecht } from "../rechte/use-recht.tsx";
import { zeilenName } from "./art.ts";
import { BelegLink } from "./BelegLink.tsx";
import { VerschiedenKnopf } from "./VerschiedenKnopf.tsx";

const IBAN_QUELLE: Record<NonNullable<NonNullable<Zahlungszeile["beleg"]>["ibanSource"]>, string> = {
  kontakt: "aus dem Kontakt",
  "e-rechnung": "aus der E-Rechnung",
  girocode: "aus dem GiroCode",
  ki: "vom Beleg gelesen",
  eingegeben: "von Hand eingetragen",
};

export function ZahlungZeile(props: {
  zeile: Zahlungszeile;
  gewaehlt: boolean;
  onWahl: (an: boolean) => void;
  skonto: boolean;
  onSkonto: (an: boolean) => void;
  angebot: ReturnType<typeof skontoOffer>;
  betrag: number;
  onBearbeiten: () => void;
  onVorlage: () => void;
  onGirocode: () => void;
  onErledigt: () => void;
  onLoeschen: () => void;
}) {
  const { zeile: z, angebot } = props;
  const label = zeilenName(z);
  return (
    <div className="table-row transfer-cols zahlung-cols">
      <div>
        <input
          type="checkbox"
          className="row-check"
          checked={props.gewaehlt && z.problem === null}
          disabled={z.problem !== null}
          onChange={(e) => props.onWahl(e.target.checked)}
          aria-label={`${label} überweisen`}
        />
      </div>
      <div className="small muted">{z.faellig ? formatDate(z.faellig) : z.beleg?.documentDate ? formatDate(z.beleg.documentDate) : "–"}</div>
      <div className="zahlung-wer">
        <BelegLink id={z.beleg?.documentId}>{z.titel}</BelegLink>
        <span className="small muted ellipsis">{z.untertitel}</span>
        {z.art === "steuer" && <span className="small">Empfänger: {z.empfaenger}</span>}
        {z.beleg && z.empfaenger !== z.titel && <span className="small">Empfänger: {z.empfaenger}</span>}
        {z.vonKonto && <span className="small muted">vom Konto {z.vonKonto.name}</span>}
        {z.notiz && <span className="small muted">Notiz: {z.notiz}</span>}
        {z.lohn && z.art === "frei" && <span className="small muted">Gehört zum Lohn, nur mit diesem Recht zu sehen</span>}
        {z.beleg && !z.beleg.gebucht && <span className="small muted">Beleg noch nicht gebucht</span>}
        {z.beleg?.letzte && (
          <span className="small muted">
            Überweisung erzeugt am {formatDateTime(z.beleg.letzte.erzeugtAm)} ({formatEuro(z.beleg.letzte.betrag)})
          </span>
        )}
        {angebot && (
          <label className="checkbox">
            <input type="checkbox" checked={props.skonto} disabled={z.problem !== null} onChange={(e) => props.onSkonto(e.target.checked)} />
            <span className="small">
              {(angebot.term.percent / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 })} % Skonto bis {formatDate(angebot.until)} abziehen (
              {formatEuro(angebot.amount)})
            </span>
          </label>
        )}
      </div>
      <Zielkonto zeile={z} label={label} />
      <div className="num">
        {formatEuro(props.betrag)}
        {z.beleg && props.betrag !== z.beleg.offen && (
          <span className="small muted" style={{ display: "block" }}>
            {props.skonto ? "statt" : "von"} {formatEuro(z.beleg.offen)}
          </span>
        )}
      </div>
      <div className="zahlung-menue">
        <Zeilenmenue {...props} label={label} />
      </div>
    </div>
  );
}

function Zielkonto({ zeile: z, label }: { zeile: Zahlungszeile; label: string }) {
  const siehtBank = useRecht("bank", "lesen");
  return (
    <div className="small" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
      {z.problem ? (
        <span style={{ color: "var(--danger-ink)" }}>
          {z.problem}
          {z.beleg?.ibanDecisionNeeded && (
            <>
              {" "}
              <BelegLink id={z.beleg.documentId} label={`${label}: am Beleg entscheiden`}>
                Zum Beleg
              </BelegLink>
            </>
          )}
          {z.beleg?.problemImBankabgleich && siehtBank && (
            <>
              {" "}
              <Link to="/bank">Zum Bankabgleich</Link>
            </>
          )}
        </span>
      ) : (
        <>
          <span className="mono">{groupedIban(z.iban!)}</span>
          {z.beleg && (
            <span className="muted" style={{ display: "block" }}>
              {IBAN_QUELLE[z.beleg.ibanSource ?? "kontakt"]}
              {z.beleg.weitere && ", nicht die bevorzugte"}
            </span>
          )}
        </>
      )}
      {z.hinweise.map((h) => (
        <div key={h.text}>
          <span style={{ display: "block", color: h.ernst ? "var(--danger-ink)" : "var(--warn-ink)" }} role="note">
            {h.text}
          </span>
          <VerschiedenKnopf zeile={z} frage={h.text} />
        </div>
      ))}
      {z.beleg?.umhaengen && <UmhaengenKnopf documentId={z.beleg.documentId} transactionId={z.beleg.umhaengen} />}
    </div>
  );
}

function Zeilenmenue({
  zeile: z,
  label,
  onBearbeiten,
  onVorlage,
  onGirocode,
  onErledigt,
  onLoeschen,
}: {
  zeile: Zahlungszeile;
  label: string;
  onBearbeiten: () => void;
  onVorlage: () => void;
  onGirocode: () => void;
  onErledigt: () => void;
  onLoeschen: () => void;
}) {
  const navigate = useNavigate();
  const inhaber = useIstInhaber();
  const siehtBelege = useRecht("belege", "lesen");
  const alsVorlage: ActionMenuItem = { key: "vorlage", label: "Als Vorlage speichern …", onSelect: onVorlage, disabled: z.iban === null };
  const code: ActionMenuItem = { key: "girocode", label: "GiroCode anzeigen", onSelect: onGirocode, disabled: z.problem !== null };
  const erledigt: ActionMenuItem = { key: "erledigt", label: "Als überwiesen vermerken …", onSelect: onErledigt };
  const punkte: Record<Zahlungszeile["art"], ActionMenuItem[]> = {
    beleg: [
      { key: "betrag", label: "Betrag, Termin und Zweck ändern …", onSelect: onBearbeiten },
      ...(z.beleg && !z.beleg.gebucht ? [code] : []),
      ...(siehtBelege
        ? [{ key: "oeffnen", label: "Beleg öffnen", onSelect: () => void navigate({ to: "/belege/$id", params: { id: z.beleg?.documentId ?? "" } }) }]
        : []),
      ...(z.beleg && !z.beleg.gebucht ? [{ key: "loeschen", label: "Löschen …", danger: true, trenner: true, onSelect: onLoeschen }] : []),
    ],
    frei: [
      { key: "aendern", label: "Ändern …", onSelect: onBearbeiten },
      code,
      // Eine Vorlage sieht jeder, der überweisen darf
      ...(z.lohn ? [] : [alsVorlage]),
      erledigt,
      { key: "loeschen", label: "Löschen …", danger: true, trenner: true, onSelect: onLoeschen },
    ],
    eigen: [
      { key: "aendern", label: "Ändern …", onSelect: onBearbeiten },
      { key: "loeschen", label: "Löschen …", danger: true, trenner: true, onSelect: onLoeschen },
    ],
    lohn: [{ key: "lohn", label: "Lohnabrechnungen öffnen", onSelect: () => void navigate({ to: "/lohn" }) }, erledigt],
    steuer: [
      code,
      alsVorlage,
      erledigt,
      ...(inhaber ? [{ key: "zahlungsweg", label: "Zahlungsweg ändern", onSelect: () => void navigate({ to: "/ueberweisungen/einstellungen" }) }] : []),
    ],
  };
  return <MoreActionsMenu label={`Aktionen für ${label}`} ghost schwebend items={punkte[z.art]} />;
}
