import { berlinDateHour, berlinInstant } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { ContactCombobox } from "../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { TagCombobox } from "../../components/TagCombobox.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { useAction } from "../../lib/use-action.ts";
import { holeAufgabenFormular, speichereAufgabe } from "../../server/functions/kontaktpflege.ts";
import type { Aufgabe } from "../../server/modules/kontaktpflege/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { type Bezug, MAX_AUFGABE_TEXT, MAX_AUFGABE_TITEL } from "../verlauf/arten.ts";
import { ERINNERUNG_STUNDE, ERINNERUNGEN, type ErinnerungKey, erinnerungAm, erinnerungKey, type Zeitpunkt } from "./faellig.ts";

type Auswahl = Awaited<ReturnType<typeof holeAufgabenFormular>>;

/** Womit eine neue Aufgabe beginnt, je nachdem, wo sie entsteht */
export interface AufgabenVorgabe {
  titel?: string;
  kontakt?: { id: string; name: string };
  beleg?: Bezug & { titel: string };
  faelligAm?: string;
}

interface AufgabeDialogProps {
  /** null = neu */
  aufgabe: Aufgabe | null;
  vorgabe?: AufgabenVorgabe;
  onClose: () => void;
  /** Nach dem Speichern; der Dialog ist noch offen und schließt, wenn die Seite den neuen Stand hat */
  onGespeichert: () => Promise<unknown>;
}

const STUNDEN = Array.from({ length: 24 }, (_, stunde) => ({ value: String(stunde), label: `${stunde} Uhr` }));
const NIEMAND = "";

const zeitpunktVon = (at: Date | null): Zeitpunkt | null => at && berlinDateHour(new Date(at));

function start(aufgabe: Aufgabe | null, vorgabe: AufgabenVorgabe) {
  const erinnern = zeitpunktVon(aufgabe?.erinnernAt ?? null);
  const faelligAm = aufgabe ? (aufgabe.faelligAm ?? "") : (vorgabe.faelligAm ?? "");
  return {
    titel: aufgabe?.titel ?? vorgabe.titel ?? "",
    text: aufgabe?.text ?? "",
    faelligAm,
    erinnern: erinnerungKey(erinnern, faelligAm || null),
    eigene: erinnern ?? { date: faelligAm, hour: ERINNERUNG_STUNDE },
    zustaendig: aufgabe ? (aufgabe.zustaendig ?? NIEMAND) : null,
    contactId: aufgabe?.contactId ?? vorgabe.kontakt?.id ?? "",
    tags: aufgabe?.tags.map((tag) => tag.name) ?? [],
  };
}
type Stand = ReturnType<typeof start>;

/** Wie siehtKontakte im Modul: Namen von Kontakten kennt auch, wer verkauft, Belege erfasst oder die Bank führt */
function useSiehtKontakte(): boolean {
  const [kontakte, verkauf, belege, bank] = [
    useRecht("kontakte", "lesen"),
    useRecht("verkauf", "lesen"),
    useRecht("belege", "lesen"),
    useRecht("bank", "lesen"),
  ];
  return kontakte || verkauf || belege || bank;
}

/** Aufgabe anlegen oder ändern, von jeder Seite aus */
export function AufgabeDialog(props: AufgabeDialogProps) {
  const { aufgabe, vorgabe = {}, onClose, onGespeichert } = props;
  const { busy, notice, setNotice, run } = useAction();
  const hole = useServerFn(holeAufgabenFormular);
  const speichere = useServerFn(speichereAufgabe);
  const [auswahl, setAuswahl] = useState<Auswahl | null>(null);
  const [stand, setStand] = useState(() => start(aufgabe, vorgabe));
  // Vom Öffnen: Lädt die Seite dahinter neu, gehört das Formular trotzdem noch zum alten Stand
  const [vorher] = useState(() => aufgabe && { id: aufgabe.id, stand: new Date(aufgabe.stand) });
  const kontakte = useSiehtKontakte();
  const setze = (neu: Partial<Stand>) => setStand((alt) => ({ ...alt, ...neu }));

  useEffect(() => {
    hole()
      .then(setAuswahl)
      .catch(() => setNotice({ tone: "danger", text: "Kontakte, Tags und Zugänge ließen sich nicht laden. Schließ den Dialog und versuch es noch einmal." }));
  }, [hole, setNotice]);

  const beleg = aufgabe ? aufgabe.beleg : (vorgabe.beleg ?? null);
  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const faelligAm = stand.faelligAm || null;
    void run(async () => {
      await speichere({
        data: {
          vorher,
          aufgabe: {
            titel: stand.titel,
            text: stand.text,
            faelligAm,
            erinnern: erinnerungAm(stand.erinnern, faelligAm, stand.eigene),
            zustaendig: (stand.zustaendig ?? auswahl?.ich ?? NIEMAND) || null,
            contactId: stand.contactId || null,
            beleg: beleg && { art: beleg.art, id: beleg.id },
            tags: stand.tags,
          },
        },
      }).catch((error: unknown) => {
        // Lag es an einer fremden Änderung, zeigt die Seite dahinter sie schon, wenn der Dialog zugeht
        void onGespeichert().catch(() => undefined);
        throw error;
      });
      await onGespeichert();
    }).then((ok) => ok && onClose());
  }

  return (
    <FormDialog open title={aufgabe ? "Aufgabe ändern" : "Neue Aufgabe"} onClose={onClose} gesperrt={busy}>
      <form noValidate className="stack" onSubmit={nachPruefung(absenden)}>
        <NoticeBanner notice={notice} />
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <Field label="Aufgabe" hint={beleg ? `Zu ${beleg.titel}` : undefined}>
            {(control) => (
              <input {...control} name="titel" required maxLength={MAX_AUFGABE_TITEL} value={stand.titel} onChange={(e) => setze({ titel: e.target.value })} />
            )}
          </Field>
          <FristFelder stand={stand} setze={setze} />
          <WerUndWozu
            stand={stand}
            setze={setze}
            auswahl={auswahl}
            aufgabe={aufgabe}
            mitKontakt={!beleg && kontakte}
            kontaktName={aufgabe?.kontakt ?? vorgabe.kontakt?.name}
          />
          <Field label="Tags">
            {(control) => <TagCombobox {...control} tags={auswahl?.tags ?? []} value={stand.tags} onChange={(tags) => setze({ tags })} />}
          </Field>
          <Field label="Notiz">
            {(control) => (
              <textarea {...control} name="text" rows={3} maxLength={MAX_AUFGABE_TEXT} value={stand.text} onChange={(e) => setze({ text: e.target.value })} />
            )}
          </Field>
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || (!aufgabe && !auswahl)}>
            {busy ? "Speichere …" : aufgabe ? "Speichern" : "Aufgabe anlegen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

interface FelderProps {
  stand: Stand;
  setze: (neu: Partial<Stand>) => void;
}

function FristFelder({ stand, setze }: FelderProps) {
  const { faelligAm, erinnern, eigene } = stand;
  // Ohne Fälligkeit bleibt nur ein eigener Zeitpunkt; „am Tag davor“ hätte keinen Tag
  const optionen = ERINNERUNGEN.filter((e) => faelligAm !== "" || !("tage" in e)).map(({ key, label }) => ({ value: key, label }));
  function faellig(datum: string) {
    setze({ faelligAm: datum, ...(datum === "" && erinnern !== "eigene" && { erinnern: "keine" as const }) });
  }
  const fehlt = erinnern === "eigene" && eigene.date !== "" && !berlinInstant(eigene.date, eigene.hour);
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Fällig am">{(control) => <DatumFeld {...control} value={faelligAm} onChange={faellig} />}</Field>
        <Field label="Erinnern">
          {(control) => <Select {...control} value={erinnern} options={optionen} onChange={(key) => setze({ erinnern: key as ErinnerungKey })} />}
        </Field>
      </div>
      {erinnern === "eigene" && (
        <div className="form-row cols-2">
          <Field label="Erinnern am">
            {(control) => <DatumFeld {...control} value={eigene.date} onChange={(date) => setze({ eigene: { ...eigene, date } })} required />}
          </Field>
          <Field label="Uhrzeit" error={fehlt ? "Diese Stunde gibt es an dem Tag nicht (Zeitumstellung)." : undefined}>
            {(control) => (
              <Select {...control} value={String(eigene.hour)} options={STUNDEN} onChange={(hour) => setze({ eigene: { ...eigene, hour: Number(hour) } })} />
            )}
          </Field>
        </div>
      )}
    </>
  );
}

/** Zugänge, die Aufgaben bekommen können. Hat sie jemand, der nicht mehr dazugehört, steht er dabei, bis sie jemand anderes nimmt */
function zustaendige(auswahl: Auswahl | null, aufgabe: Aufgabe | null) {
  const personen = auswahl?.personen ?? [];
  const bisher = aufgabe?.zustaendig;
  const weg =
    auswahl && bisher && !personen.some(({ id }) => id === bisher) ? [{ value: bisher, label: `${aufgabe.zustaendigName ?? "Bisher"} (ohne Zugang)` }] : [];
  return [
    ...weg,
    ...personen.map(({ id, name }) => ({ value: id, label: id === auswahl?.ich ? `${name} (du)` : name })),
    { value: NIEMAND, label: "Noch offen" },
  ];
}

function WerUndWozu({
  stand,
  setze,
  auswahl,
  aufgabe,
  mitKontakt,
  kontaktName,
}: FelderProps & { auswahl: Auswahl | null; aufgabe: Aufgabe | null; mitKontakt: boolean; kontaktName: string | null | undefined }) {
  return (
    <>
      <Field label="Zuständig">
        {(control) => (
          <Select
            {...control}
            value={stand.zustaendig ?? auswahl?.ich ?? NIEMAND}
            options={zustaendige(auswahl, aufgabe)}
            onChange={(zustaendig) => setze({ zustaendig })}
          />
        )}
      </Field>
      {mitKontakt && (
        <Field label="Kontakt">
          {(control) => (
            <ContactCombobox
              {...control}
              contacts={auswahl?.kontakte ?? []}
              contactId={stand.contactId}
              rolle="kunde"
              placeholder="Ohne Kontakt"
              noHits={auswahl ? "Kein Kontakt passt." : "Kontakte laden …"}
              storedName={kontaktName ?? undefined}
              onChoose={(contactId) => setze({ contactId })}
            />
          )}
        </Field>
      )}
    </>
  );
}
