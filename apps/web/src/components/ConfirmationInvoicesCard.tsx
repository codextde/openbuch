import { formatCurrency, formatQuantity } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AbschlagFormular } from "../openbuch/rechnungen/AbschlagFormular.tsx";
import { useAction } from "../lib/use-action.ts";
import {
  abschlagZurBestaetigung,
  type getOrderConfirmationDetail,
  invoiceFromConfirmation,
  schlussrechnungZurBestaetigung,
} from "../server/functions/order-confirmations.ts";
import { MoreActionsMenu } from "./MoreActionsMenu.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { QuotePlan } from "./QuotePlan.tsx";
import { BillingStatus } from "./QuoteStatus.tsx";

interface Line {
  position: number;
  description: string;
  unit: string;
  confirmed: number;
  delivered: number;
  invoiced: number;
  invoicedInDrafts: number;
}

interface Invoice {
  id: string;
  number: string | null;
  status: "draft" | "final";
  variant: "abschlag" | "schluss" | null;
}

type Abrechnung = Awaited<ReturnType<typeof getOrderConfirmationDetail>>["abrechnung"];

const NAME = { abschlag: "Abschlagsrechnung", schluss: "Schlussrechnung", normal: "Rechnung" };

/** Noch zu berechnen je Position: bis zur bestätigten bzw. gelieferten Menge, abzüglich Rechnungen und Entwürfen */
const rest = (line: Line, upTo: number) => upTo - line.invoiced - line.invoicedInDrafts;

/**
 * Rechnungen zur Auftragsbestätigung (#2828): eine neue schlägt je Position vor, was noch nicht berechnet ist, wahlweise nur
 * das Gelieferte; die Mengen ändert man danach im Entwurf. Mehr berechnet als bestätigt ist ein Hinweis, keine Sperre.
 * Statt dessen geht es in Abschlägen mit Schlussrechnung, nach dem Zahlungsplan des Angebots oder mit eigener Höhe.
 */
export function ConfirmationInvoicesCard({
  confirmationId,
  lines,
  invoices,
  abrechnung,
  canCreate,
  blocked,
}: {
  confirmationId: string;
  lines: Line[];
  invoices: Invoice[];
  abrechnung: Abrechnung;
  canCreate: boolean;
  /** Grund, warum hier keine Rechnung entsteht (das Angebot wird am Angebot abgerechnet); null = keiner */
  blocked: string | null;
}) {
  const navigate = useNavigate();
  const create = useServerFn(invoiceFromConfirmation);
  const createAbschlag = useServerFn(abschlagZurBestaetigung);
  const createSchluss = useServerFn(schlussrechnungZurBestaetigung);
  const { busy, notice, run } = useAction();
  const [eigenerAbschlag, setEigenerAbschlag] = useState(false);
  const oeffnen = (anlegen: () => Promise<{ id: string }>) =>
    run(async () => {
      const invoice = await anlegen();
      await navigate({ to: "/rechnungen/$id", params: { id: invoice.id } });
    });
  const onCreate = (scope: "offen" | "geliefert") => oeffnen(() => create({ data: { id: confirmationId, scope } }));
  const onAbschlag = (wahl: Parameters<typeof createAbschlag>[0]["data"]["wahl"]) => oeffnen(() => createAbschlag({ data: { id: confirmationId, wahl } }));
  const onSchluss = () => oeffnen(() => createSchluss({ data: confirmationId }));
  const { plan, abschlaege, abschlagMoeglich, schlussMoeglich, currency, taxed } = abrechnung;
  const berechnet = abschlaege.reduce((summe, abschlag) => summe + abschlag.gross, 0);
  const canBill = canCreate && !blocked && abschlagMoeglich;
  const open = lines.some((line) => rest(line, line.confirmed) > 0);
  const delivered = lines.some((line) => rest(line, Math.min(line.delivered, line.confirmed)) > 0);
  const over = lines.filter((line) => line.invoiced + line.invoicedInDrafts > line.confirmed);
  return (
    <>
      {plan && (abschlagMoeglich || abschlaege.length > 0) && (
        <QuotePlan
          plan={plan}
          currency={currency}
          taxed={taxed}
          canBill={canBill}
          canSchluss={schlussMoeglich}
          busy={busy}
          onAbschlag={(planRow) => void onAbschlag({ planRow })}
          onSchluss={() => void onSchluss()}
        />
      )}
      <section className="card" aria-labelledby="invoices-heading">
        <h2 id="invoices-heading">Rechnungen</h2>
        <NoticeBanner notice={notice} />
        {over.map((line) => (
          <p key={line.position} className="banner">
            {line.description}: {formatQuantity(line.invoiced + line.invoicedInDrafts)} {line.unit} berechnet, bestätigt sind {formatQuantity(line.confirmed)}{" "}
            {line.unit}.
          </p>
        ))}
        {invoices.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            Noch keine Rechnung. Eine neue übernimmt die Positionen mit der Menge, die noch nicht berechnet ist.
          </p>
        ) : (
          invoices.map((invoice) => (
            <div key={invoice.id} className="history-row">
              <Link to="/rechnungen/$id" params={{ id: invoice.id }}>
                {NAME[invoice.variant ?? "normal"]} {invoice.number ?? "(Entwurf)"}
              </Link>
              <BillingStatus cancelled={false} final={invoice.status === "final"} />
            </div>
          ))
        )}
        {berechnet > 0 && !plan && (
          <p className="small muted" style={{ margin: 0 }}>
            In Abschlägen berechnet: <span className="amount">{formatCurrency(berechnet, currency)}</span> von{" "}
            <span className="amount">{formatCurrency(abrechnung.gesamt, currency)}</span>
          </p>
        )}
        {/* Geht es nicht oder ist alles berechnet, fehlt der Knopf, und der Satz steht an seiner Stelle (DESIGN.md, Gesperrte Knöpfe) */}
        {canCreate &&
          (blocked ? (
            <p className="small muted">{blocked}</p>
          ) : eigenerAbschlag ? (
            <AbschlagFormular
              offen={abrechnung.gesamt - berechnet}
              currency={currency}
              betragsart={taxed ? abrechnung.priceMode : ""}
              busy={busy}
              onCreate={(share) => void onAbschlag({ share })}
              onCancel={() => setEigenerAbschlag(false)}
            />
          ) : abschlaege.length > 0 && abschlagMoeglich ? (
            <div className="actions">
              {schlussMoeglich && (
                <button type="button" className="btn" onClick={() => void onSchluss()} disabled={busy}>
                  Schlussrechnung erstellen
                </button>
              )}
              <button type="button" className="btn" onClick={() => setEigenerAbschlag(true)} disabled={busy}>
                Weiterer Abschlag
              </button>
            </div>
          ) : open ? (
            <div className="actions">
              <div className="split-btn">
                <button type="button" className="btn" onClick={() => void onCreate("offen")} disabled={busy}>
                  Rechnung erstellen
                </button>
                <MoreActionsMenu
                  label="Weitere Arten der Rechnung"
                  icon="chevron-down"
                  items={[
                    {
                      key: "geliefert",
                      label: "Nur Geliefertes berechnen",
                      disabled: busy || !delivered,
                      hinweis: delivered ? undefined : "Nichts geliefert, das noch nicht berechnet ist",
                      onSelect: () => void onCreate("geliefert"),
                    },
                    {
                      key: "abschlag",
                      label: "Abschlagsrechnung",
                      disabled: busy || !abschlagMoeglich,
                      hinweis: abschlagMoeglich ? undefined : "Es gibt schon eine Rechnung über Positionen",
                      onSelect: () => setEigenerAbschlag(true),
                    },
                  ]}
                />
              </div>
            </div>
          ) : (
            <p className="small muted">Alle Positionen stehen schon auf Rechnungen.</p>
          ))}
      </section>
    </>
  );
}
