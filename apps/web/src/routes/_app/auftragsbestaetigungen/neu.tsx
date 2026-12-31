import { tabTitel } from "../../../lib/tab-titel.ts";
import { computeInvoiceTotals, formatCurrency, TAX_TREATMENTS } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { z } from "zod/mini";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { savedAsChoice } from "../../../components/ContactCombobox.tsx";
import { AssistantDraftBanner } from "../../../components/InvoiceEditorHead.tsx";
import { NewContactDialog } from "../../../components/NewContactDialog.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { VerlassenNachfragen } from "../../../components/VerlassenNachfragen.tsx";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { useFokusNachSperre } from "../../../lib/use-fokus-nach-sperre.ts";
import { getAuftragEntwurf } from "../../../server/functions/auftrag-entwuerfe.ts";
import { getNewOrderConfirmation } from "../../../server/functions/order-confirmations.ts";
import { getBestaetigungsvorlage } from "../../../server/functions/openbuch-ablage.ts";
import { formKey, QuotePositions } from "./-bestaetigung-angebot.tsx";
import { CONFIRMATION_FORM_ID, ConfirmationAbschnitte, ConfirmationDetails, ConfirmationLines } from "./-bestaetigung-karten.tsx";
import { type NewConfirmation, useConfirmation } from "./-bestaetigung-zustand.ts";

export const Route = createFileRoute("/_app/auftragsbestaetigungen/neu")({
  validateSearch: z.object({ angebot: z.optional(z.uuid()), kopie: z.optional(z.uuid()), vorschlag: z.optional(z.uuid()) }),
  loaderDeps: ({ search }) => ({
    angebot: search.angebot,
    vorschlag: search.angebot ? undefined : search.vorschlag,
    kopie: search.angebot || search.vorschlag ? undefined : search.kopie,
  }),
  loader: async ({ deps }) => {
    const [neu, vorschlag, kopie] = await Promise.all([
      getNewOrderConfirmation({ data: deps.angebot ?? null }),
      deps.vorschlag ? getAuftragEntwurf({ data: deps.vorschlag }) : null,
      deps.kopie ? getBestaetigungsvorlage({ data: deps.kopie }) : null,
    ]);
    return { ...neu, vorschlag, vorschlagErledigt: deps.vorschlag !== undefined && !vorschlag, kopie };
  },
  head: () => ({ meta: [{ title: tabTitel("Neue Auftragsbestätigung") }] }),
  component: OrderConfirmationPage,
});

function OrderConfirmationPage() {
  const data = Route.useLoaderData();
  return <ConfirmationForm key={data.quote ? formKey(data.quote) : (data.vorschlag?.id ?? data.kopie?.number ?? "direkt")} data={data} />;
}

function ConfirmationForm({ data }: { data: NewConfirmation }) {
  const form = useConfirmation(data);
  const { busy, quote, direct, check, notice } = form;
  useFokusNachSperre(busy);
  const buyer = quote?.customer ?? form.allContacts.find((contact) => contact.id === form.contactId)?.name ?? "";
  const total = quote ? (form.selection.gross ?? 0) : computeInvoiceTotals(form.parsed, form.priceMode, form.discount).gross;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auftragsbestaetigungen")}</div>
          <h1>Neue Auftragsbestätigung</h1>
        </div>
        {/* Wie im Rechnungseditor oben statt unter dem Formular (DESIGN.md, Beleg-Editoren) */}
        <div className="actions editor-actions">
          {quote ? (
            <Link to="/angebote/$id" params={{ id: quote.id }} className="btn">
              Abbrechen
            </Link>
          ) : (
            <Link to="/auftragsbestaetigungen" className="btn">
              Abbrechen
            </Link>
          )}
          <button type="submit" form={CONFIRMATION_FORM_ID} className="btn btn-primary" disabled={busy}>
            Festschreiben
          </button>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      {form.kopie && (
        <p className="small muted" style={{ margin: 0 }}>
          Kopie von {form.kopie.number}: Kunde, Positionen und Preise sind übernommen, Leistungszeit und Bestellnummer nicht. Einleitung und Hinweis sind deine
          Standardtexte.
          {form.kopie.steuer && ` Umsatzsteuer wie dort: ${TAX_TREATMENTS[form.kopie.steuer.taxTreatment].kurz}.`}
        </p>
      )}
      {data.vorschlag && <AssistantDraftBanner assistant={data.vorschlag.assistent} />}
      {data.vorschlagErledigt && (
        <div className="banner banner-info" role="status">
          Der Vorschlag des KI-Assistenten ist schon festgeschrieben oder verworfen.
        </div>
      )}
      <VerlassenNachfragen geaendert={form.geaendert} />
      <form ref={check.form} id={CONFIRMATION_FORM_ID} className="stack" onSubmit={form.submit} noValidate>
        <fieldset className="stack fieldset-plain" disabled={busy}>
          <ConfirmationDetails form={form} />
          {quote && <QuotePositions quote={quote} selection={form.selection} error={check.error} />}
          {direct && <ConfirmationLines form={form} direct={direct} />}
          <ConfirmationAbschnitte form={form} />
        </fieldset>
      </form>
      <ConfirmDialog
        open={form.confirming}
        title="Auftragsbestätigung festschreiben?"
        confirmLabel="Festschreiben"
        onClose={() => form.setConfirming(false)}
        onConfirm={form.save}
        facts={[
          { label: "Kunde", value: buyer },
          { label: "Brutto", value: formatCurrency(total, quote?.currency ?? "EUR"), strong: true },
        ]}
      >
        {quote && quote.existing.length > 0 && (
          <div className="banner banner-warn" role="status">
            Zu diesem Angebot gibt es schon die Auftragsbestätigung{quote.existing.length > 1 ? "en" : ""}{" "}
            {quote.existing.map((confirmation) => confirmation.number).join(", ")}. Festschreiben legt eine weitere an. Ersetzt sie eine frühere, rechne nur
            eine von beiden ab.
          </div>
        )}
        <p>Haben vergibt eine Bestätigungsnummer und speichert das PDF dauerhaft.</p>
      </ConfirmDialog>
      <NewContactDialog
        rolle="kunde"
        name={form.newName}
        onClose={() => form.setNewName(null)}
        onPickExisting={form.setContactId}
        onSaved={(contact) => {
          form.setNewContact(savedAsChoice(contact));
          form.setContactId(contact.id, contact);
        }}
      />
    </>
  );
}
