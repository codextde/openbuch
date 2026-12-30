import { amountError, formatDecimal, kalenderjahr, parseEuro, tageText, URLAUBSVERFALL, type Urlaubsjahr } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { copyText } from "../../lib/zwischenablage.ts";
import { saveUrlaubBuchungFn, urlaubAbgeltenFn } from "../../server/functions/lohn-abwesenheiten.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import type { Stand } from "./AbwesenheitDialog.tsx";

/* Dialoge am Urlaubskonto: Resturlaub und Korrektur, Hinweis auf den Verfall, Auszahlung beim Austritt */

/** „12,5“ als Zehnteltage; null, wenn es keine Zahl mit höchstens einer Nachkommastelle ist */
export function tageLesen(text: string): number | null {
  return /^-?\d{1,3}(,\d)?$/.test(text.trim()) ? Math.round(Number(text.trim().replace(",", ".")) * 10) : null;
}

function useSpeichern(onClose: () => void) {
  const router = useRouter();
  const { busy, notice, setNotice, run } = useAction();
  const senden = (work: () => Promise<unknown>) =>
    void run(async () => {
      await work();
      await router.invalidate({ sync: true });
      onClose();
    });
  return { busy, notice, setNotice, senden };
}

function Rahmen(props: {
  titel: string;
  speichern: string;
  dialog: ReturnType<typeof useSpeichern>;
  form: (element: HTMLElement | null) => void;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { busy, notice } = props.dialog;
  return (
    <FormDialog open title={props.titel} onClose={props.onClose} gesperrt={busy}>
      <form
        ref={props.form}
        noValidate
        className="stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          props.onSubmit();
        }}
      >
        {props.children}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={props.onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {props.speichern}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

export interface Buchungsvorgabe {
  jahr: number;
  art: "anfangsbestand" | "korrektur";
  tage: string;
  notiz: string;
}

export function BuchungDialog({ stand, vorgabe, onClose }: { stand: Stand; vorgabe: Buchungsvorgabe; onClose: () => void }) {
  const speichern = useServerFn(saveUrlaubBuchungFn);
  const dialog = useSpeichern(onClose);
  const [w, setW] = useState(vorgabe);
  const set = (teil: Partial<Buchungsvorgabe>) => setW((alt) => ({ ...alt, ...teil }));
  const tage = tageLesen(w.tage);
  const bestand = w.art === "anfangsbestand";
  const jahr = kalenderjahr(stand.heute);
  const jahre = [jahr + 1, jahr, jahr - 1, jahr - 2].filter((j) => j >= kalenderjahr(stand.person.eintritt));
  const pruefung = useSubmitCheck({
    tage:
      tage === null || tage === 0 || (bestand && tage < 0)
        ? bestand
          ? "Trag die Tage ein, etwa 4 oder 4,5."
          : "Trag die Tage ein, zum Abziehen mit Minus: -2."
        : null,
    notiz: !bestand && w.notiz.trim() === "" ? "Nenn den Grund." : null,
  });
  return (
    <Rahmen
      titel="Urlaubskonto anpassen"
      speichern="Speichern"
      dialog={dialog}
      form={pruefung.form}
      onClose={onClose}
      onSubmit={() => {
        if (pruefung.check())
          dialog.senden(() => speichern({ data: { employeeId: stand.person.id, jahr: w.jahr, art: w.art, tage: tage!, datum: stand.heute, notiz: w.notiz } }));
      }}
    >
      <Field
        label="Was"
        hint={
          bestand
            ? "Gilt statt dem Rest, den OpenBuch aus dem Jahr davor errechnet"
            : "Etwa Sonderurlaub laut Vertrag, Zusatzurlaub bei Schwerbehinderung (§ 208 SGB IX) oder eine Kürzung"
        }
      >
        {(control) => (
          <select {...control} value={w.art} onChange={(e) => set({ art: e.target.value as Buchungsvorgabe["art"] })}>
            <option value="anfangsbestand">Resturlaub aus dem Vorjahr</option>
            <option value="korrektur">Tage dazu oder weg</option>
          </select>
        )}
      </Field>
      <div className="form-row cols-2">
        <Field label={bestand ? "Zu Beginn des Jahres" : "Jahr"}>
          {(control) => (
            <select {...control} value={w.jahr} onChange={(e) => set({ jahr: Number(e.target.value) })}>
              {[...new Set([w.jahr, ...jahre])]
                .toSorted((a, b) => b - a)
                .map((j) => (
                  <option key={j} value={j}>
                    {j}
                  </option>
                ))}
            </select>
          )}
        </Field>
        <Field label="Tage" error={pruefung.error("tage")}>
          {(control) => <input {...control} value={w.tage} onChange={(e) => set({ tage: e.target.value })} autoComplete="off" />}
        </Field>
      </div>
      <Field label={bestand ? "Notiz (optional)" : "Grund"} error={pruefung.error("notiz")}>
        {(control) => <input {...control} value={w.notiz} onChange={(e) => set({ notiz: e.target.value })} maxLength={200} autoComplete="off" />}
      </Field>
    </Rahmen>
  );
}

/** Text, mit dem die Firma zum Urlaub auffordert; ohne ihn verfällt nichts (BAG 9 AZR 423/16) */
export function hinweisText(name: string, z: Urlaubsjahr, verfall: Stand["verfall"]): string {
  const ende = URLAUBSVERFALL[verfall].tag(z.jahr);
  return [
    `Hallo ${name},`,
    "",
    `du hast für ${z.jahr} noch ${tageText(z.rest - z.geplant)} Tage Urlaub. Bitte nimm sie bis zum 31. Dezember ${z.jahr} und stimm die Tage rechtzeitig mit uns ab.`,
    ...(ende
      ? [
          "",
          `Urlaub, den du bis zum ${formatDate(ende)} nicht nimmst, obwohl du es könntest, verfällt ersatzlos. Das gilt auch für Resturlaub aus früheren Jahren. Warst du am Stichtag krank, verfällt er später.`,
        ]
      : []),
  ].join("\n");
}

export function HinweisDialog({ stand, zeile, onClose }: { stand: Stand; zeile: Urlaubsjahr; onClose: () => void }) {
  const speichern = useServerFn(saveUrlaubBuchungFn);
  const dialog = useSpeichern(onClose);
  const [datum, setDatum] = useState(stand.heute);
  const [text, setText] = useState(() => hinweisText(stand.person.name.split(" ")[0]!, zeile, stand.verfall));
  const pruefung = useSubmitCheck({ datum: datum ? (kalenderjahr(datum) === zeile.jahr ? null : `Der Tag muss in ${zeile.jahr} liegen.`) : "Wähle den Tag." });
  return (
    <Rahmen
      titel={`Auf Resturlaub ${zeile.jahr} hinweisen`}
      speichern="Als gesendet vermerken"
      dialog={dialog}
      form={pruefung.form}
      onClose={onClose}
      onSubmit={() => {
        if (pruefung.check()) dialog.senden(() => speichern({ data: { employeeId: stand.person.id, jahr: zeile.jahr, art: "hinweis", datum } }));
      }}
    >
      <p className="small muted" style={{ margin: 0 }}>
        Schick der Person diesen Text, am besten so, dass du den Empfang belegen kannst. Ohne Hinweis verfällt kein Urlaub, auch nicht in den Jahren danach.
      </p>
      <Field label="Text">{(control) => <textarea {...control} rows={8} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
      <div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={async () =>
            dialog.setNotice(
              (await copyText(text)) ? { tone: "ok", text: "Text kopiert." } : { tone: "danger", text: "Kopieren ging nicht; markier den Text von Hand." },
            )
          }
        >
          Text kopieren
        </button>
      </div>
      <Field label="Gesendet am" error={pruefung.error("datum")}>
        {(control) => <DatumFeld {...control} value={datum} max={stand.heute} onChange={setDatum} required />}
      </Field>
    </Rahmen>
  );
}

export function AbgeltungDialog({ stand, onClose }: { stand: Stand; onClose: () => void }) {
  const a = stand.abgeltung!;
  const speichern = useServerFn(urlaubAbgeltenFn);
  const dialog = useSpeichern(onClose);
  const vorschlag = (zehntel: number | null) => (a.jeTag !== null && zehntel ? formatDecimal(Math.round((a.jeTag * zehntel) / 10)) : "");
  const [tage, setTage] = useState(tageText(a.tage));
  const [betrag, setBetrag] = useState(vorschlag(a.tage));
  const [monat, setMonat] = useState(a.monat);
  const [zehntel, cent] = [tageLesen(tage), parseEuro(betrag)];
  const pruefung = useSubmitCheck({
    tage: zehntel === null || zehntel <= 0 || zehntel > a.tage ? `Trag höchstens ${tageText(a.tage)} Tage ein.` : null,
    betrag: cent ? null : amountError("den Betrag"),
  });
  return (
    <Rahmen
      titel="Resturlaub auszahlen"
      speichern="Als Bezug eintragen"
      dialog={dialog}
      form={pruefung.form}
      onClose={onClose}
      onSubmit={() => {
        if (pruefung.check()) dialog.senden(() => speichern({ data: { employeeId: stand.person.id, tage: zehntel!, betrag: cent!, monat } }));
      }}
    >
      <p className="small muted" style={{ margin: 0 }}>
        {a.jeTag === null
          ? "Für einen Vorschlag fehlt die Arbeitszeit in den Stammdaten."
          : `Vorschlag: ${formatDecimal(a.jeTag)} € je Tag, das Gehalt der letzten 13 Wochen durch die Arbeitstage (§ 11 BUrlG). Regelmäßige Zulagen und Provisionen rechnest du dazu, Überstunden nicht.`}
      </p>
      <div className="form-row cols-2">
        <Field label="Tage" error={pruefung.error("tage")}>
          {(control) => (
            <input
              {...control}
              value={tage}
              onChange={(e) => {
                setTage(e.target.value);
                if (betrag === vorschlag(tageLesen(tage))) setBetrag(vorschlag(tageLesen(e.target.value)));
              }}
              inputMode="decimal"
              autoComplete="off"
            />
          )}
        </Field>
        <Field label="Betrag in Euro" error={pruefung.error("betrag")}>
          {(control) => <input {...control} value={betrag} onChange={(e) => setBetrag(e.target.value)} inputMode="decimal" autoComplete="off" />}
        </Field>
      </div>
      <Field label="Mit dem Lohn für" hint="Ist der letzte Monat schon festgeschrieben, nimm den nächsten">
        {(control) => <MonthPicker {...control} value={monat} min={a.monat} onChange={setMonat} />}
      </Field>
    </Rahmen>
  );
}
