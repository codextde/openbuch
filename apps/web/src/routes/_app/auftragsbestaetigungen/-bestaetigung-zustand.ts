import { type Belegbedingung, type Discount, discountInput, documentDiscountProblem, fixedRate, parseDiscount, type PriceMode } from "@haben/core";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useRef, useState } from "react";
import type { ContactChoice } from "../../../components/ContactCombobox.tsx";
import { newLine } from "../../../components/RecurringLines.tsx";
import { useAbschnitte } from "../../../components/use-abschnitte.ts";
import { ohnePreise, parseLine, positionenFehler, toLineState } from "../../../lib/editor-lines.ts";
import { ERSTES_DATUM, LETZTES_DATUM } from "../../../lib/jahre.ts";
import { titelProblem } from "../../../lib/belegtitel.ts";
import { newRequestId } from "../../../lib/request-id.ts";
import { useAction } from "../../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../../lib/use-submit-check.ts";
import type { getAuftragEntwurf } from "../../../server/functions/auftrag-entwuerfe.ts";
import { finalizeOrderConfirmation, type getNewOrderConfirmation } from "../../../server/functions/order-confirmations.ts";
import type { Bestaetigungsvorlage } from "../../../server/modules/rechnungen/index.ts";
import { angabenFuerKunden, OHNE_VORGABEN, preisartFuer } from "../../../openbuch/belegangaben/vorgaben.ts";
import { useUnsaved } from "../lieferscheine/-ungespeichert.ts";
import { useQuoteSelection } from "./-bestaetigung-angebot.tsx";
import { CONFIRMATION_ABSCHNITT_ID, CONFIRMATION_FELDER, CONFIRMATION_FORM_ID } from "./-bestaetigung-karten.tsx";

type Vorschlag = NonNullable<Awaited<ReturnType<typeof getAuftragEntwurf>>>;
export type NewConfirmation = Awaited<ReturnType<typeof getNewOrderConfirmation>> & {
  vorschlag?: Vorschlag | null;
  vorschlagErledigt?: boolean;
  kopie?: Bestaetigungsvorlage | null;
};

function gesamtrabatt(text: string | null, parsed: readonly ReturnType<typeof parseLine>[]): { discount: Discount | null; discountIssue: string | null } {
  const discount = text === null ? null : parseDiscount(text);
  if (discount === "ungültig") return { discount: null, discountIssue: "Rabatt muss ein Prozentsatz bis 100 % oder ein Betrag sein." };
  const problem = documentDiscountProblem(
    parsed.filter((line) => line.valid),
    discount,
  );
  return { discount, discountIssue: problem && `${problem}.` };
}

/** Felder der direkten Bestätigung, leer oder aus einem Vorschlag oder einer Kopie; beim Formular zum Angebot bleiben sie ungenutzt */
function useDirectFields({ direct, vorschlag: entwurf, kopie }: NewConfirmation) {
  const vorschlag = entwurf?.eingabe;
  const vorgaben = direct?.vorgaben ?? OHNE_VORGABEN;
  const [contactId, setContact] = useState(() => vorschlag?.contactId ?? direct?.contacts.find((contact) => contact.id === kopie?.contactId)?.id ?? "");
  /** undefined = nicht angefasst, dann gilt die Vorgabe des Kunden, wie auf dem Server */
  const [gewaehlteBedingung, setPaymentTerm] = useState<Belegbedingung | null | undefined>(kopie?.paymentTerm);
  const [newName, setNewName] = useState<string | null>(null);
  const [newContact, setNewContact] = useState<ContactChoice | null>(null);
  const [serviceFrom, setServiceFrom] = useState(vorschlag?.serviceFrom ?? "");
  const [serviceTo, setServiceTo] = useState(vorschlag?.serviceTo ?? "");
  const [dateKind, setDateKind] = useState(vorschlag?.dateKind ?? kopie?.dateKind ?? null);
  const [orderNumber, setOrderNumber] = useState(vorschlag?.buyerOrderReference ?? "");
  const [priceMode, setPriceMode] = useState<PriceMode>(() => vorschlag?.priceMode ?? kopie?.priceMode ?? preisartFuer(vorgaben, null));
  const [intro, setIntro] = useState(vorschlag?.intro ?? direct?.texts.kopf ?? "");
  const [note, setNote] = useState(vorschlag?.note ?? direct?.texts.fuss ?? "");
  const [lines, setLines] = useState(() => (vorschlag ?? kopie)?.lines.map(toLineState) ?? [newLine(undefined)]);
  /** Gesamtrabatt der Kopie; null = keiner */
  const [discountText, setDiscountText] = useState(() => (kopie?.discount ? discountInput(kopie.discount) : null));
  const steuer = kopie?.steuer ?? null;
  const special = steuer ? fixedRate(steuer.taxTreatment) === 0 : (direct?.kleinunternehmer ?? false);
  const parsed = lines.map((line) => parseLine(special ? { ...line, taxRate: 0 } : line));
  const rabatt = gesamtrabatt(discountText, parsed);
  const contacts = direct?.contacts ?? [];
  const allContacts = newContact && !contacts.some((contact) => contact.id === newContact.id) ? [...contacts, newContact] : contacts;
  const vorgabe = angabenFuerKunden(
    vorgaben,
    contactId,
    contacts.find((contact) => contact.id === contactId),
  ).paymentTerm;
  const setContactId = (id: string) => {
    if (ohnePreise(lines) && priceMode === preisartFuer(vorgaben, contactId)) setPriceMode(preisartFuer(vorgaben, id));
    setContact(id);
  };
  return {
    contactId,
    setContactId,
    paymentTerm: gewaehlteBedingung === undefined ? vorgabe : gewaehlteBedingung,
    gewaehlteBedingung,
    setPaymentTerm,
    newName,
    setNewName,
    setNewContact,
    allContacts,
    serviceFrom,
    setServiceFrom,
    serviceTo,
    setServiceTo,
    dateKind,
    setDateKind,
    orderNumber,
    setOrderNumber,
    priceMode,
    setPriceMode,
    intro,
    setIntro,
    note,
    setNote,
    lines,
    setLines,
    special,
    steuer,
    parsed,
    ...rabatt,
    discountText,
    setDiscountText,
  };
}

type DirectFields = ReturnType<typeof useDirectFields>;

export function directInput(fields: DirectFields, issueDate: string) {
  return {
    contactId: fields.contactId,
    issueDate,
    serviceFrom: fields.serviceFrom || null,
    serviceTo: fields.serviceTo || null,
    dateKind: fields.dateKind,
    buyerOrderReference: fields.orderNumber,
    priceMode: fields.priceMode,
    ...(fields.steuer ?? {}),
    discount: fields.discount,
    intro: fields.intro,
    note: fields.note,
    // confirmationPosition gibt es nur an Rechnungszeilen (#2828), Bilder nur an Angebotszeilen (#3342); das Schema der Bestätigung ist streng
    lines: fields.parsed.map(
      ({ valid: _valid, kind: _kind, discountError: _error, confirmationPosition: _position, imageSha256: _bild, hideImage: _ohneBild, ...line }) => line,
    ),
  };
}

/** Zustand des Formulars, direkt oder zum Angebot; eigene Datei, damit der Start ihn nicht mitlädt (scripts/startcode) */
export function useConfirmation(data: NewConfirmation) {
  const navigate = useNavigate();
  const finalize = useServerFn(finalizeOrderConfirmation);
  const { busy, notice, run: runAction } = useAction();
  const { direct, quote } = data;
  const abschnitte = useAbschnitte({ ids: CONFIRMATION_ABSCHNITT_ID, felder: CONFIRMATION_FELDER, formId: CONFIRMATION_FORM_ID, busy, runAction });
  // Nach dem Neuladen der Kundenauswahl bleibt der Schlüssel für einen erneuten Schreibversuch gleich.
  // Aus einem Vorschlag bekommt die Bestätigung dessen ID, daran erkennt ihn der Server als erledigt.
  const requestId = useRef<string | null>(data.vorschlag?.id ?? null);
  const fields = useDirectFields(data);
  const selection = useQuoteSelection(quote);
  const [issueDate, setIssueDate] = useState(data.vorschlag?.eingabe.issueDate ?? data.issueDate);
  const [title, setTitle] = useState(data.vorschlag?.eingabe.title ?? data.kopie?.title ?? "");
  const [confirming, setConfirming] = useState(false);
  // Nur die Eingaben: Was der Server liefert, etwa die Kundenauswahl, ändert sich auch ohne Zutun
  const { contactId, serviceFrom, serviceTo, dateKind, orderNumber, priceMode, intro, note, lines, discountText } = fields;
  const direkt = [contactId, serviceFrom, serviceTo, dateKind, orderNumber, priceMode, intro, note, lines, discountText];
  const { changed } = useUnsaved([issueDate, title, direkt, selection.quantities, selection.orderNumber], busy);
  // Aus dem Angebot frühestens am Tag der Annahme, wie der Server prüft
  const minDate = quote?.decidedOn ?? ERSTES_DATUM;
  const fehler: Record<string, string | null> = {
    contact: direct && !contactId ? "Kunde fehlt." : null,
    date: datumFehler(issueDate, minDate, LETZTES_DATUM),
    title: titelProblem("auftragsbestaetigung", title),
    serviceTo: serviceFrom && serviceTo && serviceFrom > serviceTo ? "Leistung bis darf nicht vor Leistung von liegen." : null,
    ...(direct ? { ...positionenFehler(lines), discount: fields.discountIssue } : selection.errors),
  };
  const check = useSubmitCheck<string>(fehler);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    abschnitte.vorPruefung(fehler);
    if (check.check()) setConfirming(true);
  }

  function save() {
    const input = { ...(quote ? { quoteId: quote.id, issueDate, ...selection.input() } : directInput(fields, issueDate)), title };
    void abschnitte.run(async () => {
      requestId.current ??= newRequestId();
      const confirmation = await finalize({
        data: { requestId: requestId.current, input, selection: quote?.selection, paymentTerm: quote ? undefined : fields.gewaehlteBedingung },
      });
      // Festgeschrieben, `geaendert` ist hier noch wahr (VerlassenNachfragen)
      await navigate({ to: "/auftragsbestaetigungen", search: { suche: confirmation.number }, ignoreBlocker: true });
    });
  }

  return {
    ...fields,
    selection,
    busy,
    notice,
    geaendert: changed,
    direct,
    quote,
    kopie: data.kopie ?? null,
    issueDate,
    setIssueDate,
    title,
    setTitle,
    minDate,
    check,
    submit,
    save,
    confirming,
    setConfirming,
    abschnitt: abschnitte.abschnitt,
  };
}

export type ConfirmationFormState = ReturnType<typeof useConfirmation>;
