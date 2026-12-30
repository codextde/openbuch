import { tabTitel } from "../../../lib/tab-titel.ts";
import { discountLabel, formatDuration, formatEuro, kontaktBankverbindungen } from "@haben/core";
import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { RechtLink, useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { z } from "zod/mini";
import { ContactFilesCard } from "../../../components/ContactFilesCard.tsx";
import { ContactForm } from "../../../components/ContactForm.tsx";
import { ContactHistory } from "../../../components/ContactHistory.tsx";
import { ContactPersonsCard } from "../../../components/ContactPersonsCard.tsx";
import { DeleteContactButton } from "../../../components/DeleteContactButton.tsx";
import { KontaktBankverbindungenCard } from "../../../components/KontaktBankverbindungenCard.tsx";
import { LieferanschriftenCard } from "../../../components/LieferanschriftenCard.tsx";
import { MandateCard } from "../../../components/MandateCard.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { NumberingCard } from "../../../components/NumberingCard.tsx";
import { TagList } from "../../../components/TagList.tsx";
import { TrimmedList } from "../../../components/TrimmedList.tsx";
import { UstIdBestaetigungCard } from "../../../components/UstIdBestaetigungCard.tsx";
import { WeiterberechnungenAbrechnen } from "../../../components/WeiterberechnungenAbrechnen.tsx";
import { formatDateTime } from "../../../lib/format.ts";
import { ERSTES_JAHR, LETZTES_JAHR } from "../../../lib/jahre.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useBereichAktiv } from "../../../lib/use-bereich.ts";
import { rechargeAmounts } from "../../../lib/weiterberechnung.ts";
import { getArticleDiscounts } from "../../../server/functions/articles.ts";
import { getBankverbindungAuswahl } from "../../../server/functions/bankverbindungen.ts";
import { getMarkenprofilAuswahl } from "../../../server/functions/markenprofile.ts";
import { getKontaktBelegvorgaben } from "../../../server/functions/openbuch-zahlungsbedingungen.ts";
import { getKontaktVorgaben } from "../../../server/functions/company.ts";
import { archiveContact, getContactDetail, getContactHistory } from "../../../server/functions/contacts.ts";
import { getContactFiles } from "../../../server/functions/contact-files.ts";
import { getContactPersons } from "../../../server/functions/contact-persons.ts";
import { getCustomerNumbering } from "../../../server/functions/invoices.ts";
import { getContactServiceSummary } from "../../../server/functions/leistungen.ts";
import { getMandates } from "../../../server/functions/mandate.ts";
import { getUstIdBestaetigungen } from "../../../server/functions/ustid-bestaetigung.ts";
import { getOpenRecharges } from "../../../server/functions/weiterberechnung.ts";
import chartStyles from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/kontakte.css?url";
import { KontaktHinweise } from "../../../components/kontakte/KontaktHinweise.tsx";
import { KontaktVorschlaege } from "../../../components/kontakte/KontaktVorschlaege.tsx";
import { getKontaktVorschlaege } from "../../../server/functions/kontakt-vorschlaege.ts";
import { holeKontaktHinweise } from "../../../server/functions/kontakte-liste.ts";
import { KontaktZahlen } from "../../../components/kontakte/KontaktZahlen.tsx";
import { holeKontaktKennzahlen } from "../../../server/functions/kontaktkonto.ts";
import { getAdressmail } from "../../../server/functions/openbuch-rechnungsadresse.ts";
import { holeKontaktpflege } from "../../../server/functions/kontaktpflege.ts";
import { KontaktKurz } from "../../../openbuch/verlauf/KontaktKurz.tsx";
import { Ablageflaeche } from "../../../openbuch/unterlagen/Ablageflaeche.tsx";
import { KontaktVerlauf, NOTIZEN_ANKER } from "../../../openbuch/verlauf/KontaktVerlauf.tsx";

export const Route = createFileRoute("/_app/kontakte/$id")({
  validateSearch: z.object({
    /** Jahr der Listen unter „Umsatz und Rechnungen“ und „Ausgaben und Belege“; ohne das neueste mit Einträgen */
    jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
    /** Gerade angelegt: USt-IdNr. beim BZSt bestätigen, wenn fällig (#1385) */
    bestaetigen: z.optional(z.boolean()),
  }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr }),
  loader: async ({ params, deps }) => {
    const [
      detail,
      mandates,
      personen,
      unterlagen,
      history,
      ustid,
      kreise,
      service,
      bankverbindungen,
      rabatte,
      vorgaben,
      markenprofile,
      recharges,
      belegvorgaben,
      hinweise,
      kennzahlen,
      pflege,
      vorschlaege,
      adressmail,
    ] = await Promise.all([
      getContactDetail({ data: params.id }),
      getMandates({ data: params.id }),
      getContactPersons({ data: params.id }),
      getContactFiles({ data: params.id }),
      getContactHistory({ data: { id: params.id, year: deps.jahr } }),
      getUstIdBestaetigungen({ data: params.id }),
      getCustomerNumbering({ data: { contactId: params.id } }),
      getContactServiceSummary({ data: params.id }),
      getBankverbindungAuswahl(),
      getArticleDiscounts({ data: params.id }),
      getKontaktVorgaben(),
      getMarkenprofilAuswahl(),
      getOpenRecharges({ data: params.id }),
      getKontaktBelegvorgaben({ data: params.id }),
      holeKontaktHinweise({ data: params.id }),
      holeKontaktKennzahlen({ data: params.id }),
      holeKontaktpflege({ data: params.id }),
      getKontaktVorschlaege({ data: params.id }),
      getAdressmail(),
    ]);
    return {
      ...detail,
      ...mandates,
      ...personen,
      ...unterlagen,
      history,
      ustid,
      kreise,
      service,
      bankverbindungen,
      rabatte,
      ...vorgaben,
      markenprofile,
      recharges,
      belegvorgaben,
      hinweise,
      kennzahlen,
      pflege,
      vorschlaege,
      adressmail,
    };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData?.contact.name ?? "Kontakt") }],
    // Säulen je Jahr nutzen Achsen, Farben und Tooltip der Auswertungen
    links: [
      { rel: "stylesheet", href: chartStyles },
      { rel: "stylesheet", href: styles },
    ],
  }),
  component: ContactPage,
});

function ContactPage() {
  const {
    contact,
    files,
    persons,
    today,
    pflege,
    tags,
    allTags,
    history,
    bankverbindungen,
    markenprofile,
    kleinunternehmer,
    firmenZahlungsziel,
    belegvorgaben,
    hinweise,
    kennzahlen,
    vorschlaege,
    adressmail,
  } = Route.useLoaderData();
  const { bestaetigen } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const { busy, notice, setNotice, run } = useAction();
  // Gerade gespeichert; das Formular entsteht danach mit dem neuen Stand neu (key) und zeigt die Meldung von hier
  const [saved, setSaved] = useState(false);
  // Nur das eigene Speichern baut das Formular neu auf, nicht jede neue Version: Speichert eine Karte daneben (Bankverbindungen,
  // Lieferanschriften, Archivieren), bleibt Getipptes stehen
  const [formStand, setFormStand] = useState(0);
  // Nach dem Anlegen (Suchparameter) oder Speichern einmal beim BZSt nachfragen
  const [pruefen, setPruefen] = useState(false);
  // Den Suchparameter gleich nehmen, solange die Seite den Kontakt zeigt; später träfe die Navigation die Seite, auf der man dann ist
  useEffect(() => {
    if (!bestaetigen) return;
    setPruefen(true);
    void navigate({ search: (s) => ({ ...s, bestaetigen: undefined }), replace: true });
  }, [bestaetigen, navigate]);
  return (
    <>
      <ContactHead busy={busy} run={run} setNotice={setNotice} />
      <NoticeBanner notice={notice} />
      <KontaktVorschlaege vorschlaege={vorschlaege} onUebernommen={() => setFormStand((n) => n + 1)} />
      <KontaktHinweise id={contact.id} {...hinweise} />
      <KontaktKurz kontakt={contact} personen={persons} adressmail={contact.isSupplier ? adressmail : null} />
      <KontaktZahlen zahlen={kennzahlen} />
      <Ablageflaeche contactId={contact.id} heute={today} onGeaendert={() => router.invalidate({ sync: true })}>
        <div className="grid-main">
          <section className="card" id={NOTIZEN_ANKER} aria-labelledby="verlauf-heading">
            <h2 id="verlauf-heading">Verlauf</h2>
            <KontaktVerlauf key={contact.id} kontakt={contact} pflege={pflege} onGeaendert={() => router.invalidate({ sync: true })} />
          </section>
          <div className="stack">
            <ContactPersonsCard contactId={contact.id} persons={persons} />
            <ContactFilesCard key={contact.id} contactId={contact.id} files={files} today={today} />
          </div>
        </div>
      </Ablageflaeche>
      <h2 className="kontakt-angaben" id="angaben">
        Angaben
      </h2>
      <div className="grid-main">
        <ContactForm
          key={`${contact.id}-${formStand}`}
          contact={contact}
          saved={saved}
          bankverbindungen={bankverbindungen}
          markenprofile={markenprofile}
          kleinunternehmer={kleinunternehmer}
          firmenZahlungsziel={firmenZahlungsziel}
          belegvorgaben={belegvorgaben}
          tags={{ options: allTags, initial: tags.map((tag) => tag.name) }}
          bankInKarte
          onUpdated={() => {
            setSaved(true);
            setPruefen(true);
            setFormStand((n) => n + 1);
          }}
        />
        <ContactCards nachSpeichern={pruefen} onNachSpeichernErledigt={() => setPruefen(false)} />
      </div>
      <ContactHistory contactId={contact.id} isCustomer={contact.isCustomer} isSupplier={contact.isSupplier} history={history} />
    </>
  );
}

/** Seitenkopf: Name, Tags und was man vom Kontakt aus tut */
function ContactHead({ busy, run, setNotice }: Pick<ReturnType<typeof useAction>, "busy" | "run" | "setNotice">) {
  const { contact, deletable, offeneRechnungen, uebersichtVerschickt, tags, service, recharges } = Route.useLoaderData();
  const [abrechnen, setAbrechnen] = useState(false);
  const router = useRouter();
  const archive = useServerFn(archiveContact);
  const schreiben = useBereichAktiv("rechnungserstellung");
  const zeiteintraege = useBereichAktiv("/leistungen");
  const verkauf = useRecht("verkauf");
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">
          <Link to="/kontakte">Kontakte</Link>
        </div>
        <h1>{contact.name}</h1>
        <TagList tags={tags} />
      </div>
      <div className="actions">
        {/* Zeiteinträge bei Kunden und bei jedem Kontakt mit Einträgen (#1557); offene führen gleich zum Stand „offen“ */}
        {zeiteintraege && (contact.isCustomer || service.entries > 0) && (
          <Link to="/leistungen" search={{ kunde: contact.id, stand: service.openMinutes > 0 ? "offen" : undefined }} className="btn">
            Zeiteinträge{service.openMinutes > 0 && ` · ${formatDuration(service.openMinutes)} offen`}
          </Link>
        )}
        {/* Offene Weiterberechnungen aus Belegen (#1519), zum Abrechnen in einem Rechnungsentwurf */}
        {schreiben && verkauf && recharges.length > 0 && (
          <button type="button" className="btn" onClick={() => setAbrechnen(true)}>
            Weiterberechnungen · {formatEuro(rechargeAmounts(recharges))} offen
          </button>
        )}
        {(offeneRechnungen || uebersichtVerschickt) && !contact.systemkontakt && (
          <RechtLink to="/kontakte/$id/offene-rechnungen" params={{ id: contact.id }} className="btn">
            {offeneRechnungen ? "Offene Rechnungen senden" : "Gesendete Übersichten"}
          </RechtLink>
        )}
        {(contact.isCustomer || contact.isSupplier) && (
          <Link to="/kontakte/$id/konto" params={{ id: contact.id }} className="btn">
            {contact.isCustomer ? "Kundenkonto" : "Lieferantenkonto"}
          </Link>
        )}
        {schreiben && (
          <RechtLink to="/rechnungen/neu" search={contact.isCustomer && !contact.archivedAt ? { kunde: contact.id } : {}} className="btn">
            Rechnung schreiben
          </RechtLink>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await archive({ data: { id: contact.id, archived: !contact.archivedAt } });
              await router.invalidate();
            })
          }
        >
          {contact.archivedAt ? "Wiederherstellen" : "Archivieren"}
        </button>
        {deletable && <DeleteContactButton contact={contact} busy={busy} run={run} setNotice={setNotice} />}
      </div>
      {abrechnen && <WeiterberechnungenAbrechnen contact={contact} onClose={() => setAbrechnen(false)} />}
    </div>
  );
}

/** Karten neben dem Formular; nachSpeichern: nach dem Anlegen oder Speichern einmal beim BZSt nachfragen (#1385) */
function ContactCards({ nachSpeichern, onNachSpeichernErledigt }: { nachSpeichern: boolean; onNachSpeichernErledigt: () => void }) {
  const { contact, versions, mandates, today, ustid, kreise, rabatte, ibansMitUeberweisung } = Route.useLoaderData();
  const artikel = useBereichAktiv("/artikel");
  const nummernkreise = useRecht("einstellungen");
  return (
    <div className="stack">
      {/* Abgeschaltet wie vor #1385: ohne Karte, außer es gibt schon Antworten */}
      {(ustid.bestaetigungen.length > 0 || ustid.zustand.art === "bereit" || ustid.zustand.art === "ohne-eigene") && (
        <UstIdBestaetigungCard
          contactId={contact.id}
          ustId={contact.ustId}
          bestaetigungen={ustid.bestaetigungen}
          zustand={ustid.zustand}
          nachSpeichern={nachSpeichern}
          onNachSpeichernErledigt={onNachSpeichernErledigt}
        />
      )}
      {artikel && rabatte.length > 0 && (
        <section className="card stack" aria-label="Artikel mit Rabatt">
          <h2>Artikel mit Rabatt</h2>
          <TrimmedList
            items={rabatte}
            noun="Artikel"
            title="Artikel mit Rabatt"
            renderItem={(a) => (
              <div className="history-row" key={a.id}>
                <Link to="/artikel" search={{ bearbeiten: a.id, archiv: a.archivedAt ? true : undefined }}>
                  {a.number && `${a.number} · `}
                  {a.description}
                  {a.archivedAt && " (archiviert)"}
                </Link>
                <span className="num">
                  {discountLabel(a.discount)}
                  {a.discount.kind === "betrag" && ` ${a.priceIncludesTax ? "brutto" : "netto"} je ${a.unit}`}
                </span>
              </div>
            )}
          />
        </section>
      )}
      <KontaktBankverbindungenCard contact={contact} bankverbindungen={kontaktBankverbindungen(contact)} ibansMitUeberweisung={ibansMitUeberweisung} />
      {contact.isCustomer && <LieferanschriftenCard contactId={contact.id} lieferanschriften={contact.lieferanschriften} />}
      <MandateCard
        contactId={contact.id}
        contactName={contact.name}
        contactIban={contact.iban}
        isCustomer={contact.isCustomer}
        mandates={mandates}
        today={today}
      />
      {/* Zähler je Kunde (#1426): die Karte einer Art steht nur, wenn deren Kreis läuft und der Kontakt eine Kundennummer trägt */}
      {nummernkreise && contact.kundennummer && kreise.invoice && <NumberingCard numbering={kreise.invoice} contactId={contact.id} />}
      {nummernkreise && contact.kundennummer && kreise.quote && <NumberingCard numbering={kreise.quote} contactId={contact.id} />}
      <section className="card" aria-labelledby="versions-heading">
        <h2 id="versions-heading">Versionen</h2>
        <p className="small muted" style={{ margin: 0 }}>
          Änderungen überschreiben nichts. Festgeschriebene Rechnungen behalten die Anschrift, die beim Festschreiben galt.
        </p>
        {versions.map((v) => (
          <div key={v.version} className="history-row">
            <span>Version {v.version}</span>
            <span className="small muted">{formatDateTime(v.createdAt)}</span>
          </div>
        ))}
      </section>
    </div>
  );
}
