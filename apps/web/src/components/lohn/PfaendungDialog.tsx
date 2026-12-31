import { germanDay, PFAENDUNG_ARTEN, type PfaendungArt } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import type { PfaendungStand } from "../../server/modules/lohn/index.ts";
import { loeschePfaendungFn, savePfaendungFn } from "../../server/functions/lohn-vertraege.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { ibanAnzeige, IbanInput } from "../IbanInput.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { mitErklaerung, pfaendungLesen, type PfaendungTexte, pfaendungTexte, ZUGESTELLT } from "./pfaendung.ts";

const HINWEIS: Record<PfaendungArt, string> = {
  pfaendung: "Der pfändbare Teil folgt aus der Tabelle zu § 850c ZPO.",
  unterhalt: "Unterhalt geht über die Tabelle hinaus; der Person bleibt, was im Beschluss steht, aber nie mehr als nach der Tabelle (§ 850d ZPO).",
  abtretung: "Es gelten dieselben Grenzen wie bei einer Pfändung (§ 400 BGB). Prüf, ob der Arbeitsvertrag die Abtretung ausschließt.",
  insolvenz:
    "Der pfändbare Teil geht an die Insolvenzverwaltung. Frühere Pfändungen greifen dann in der Regel nicht mehr (§§ 88, 89 und 91 InsO); bei ihnen trägst du den letzten Lohn ein.",
};

export function PfaendungDialog({
  person,
  pfaendung,
  andere,
  monat,
  onClose,
}: {
  person: { id: string; name: string };
  pfaendung: PfaendungStand | null;
  /** Übrige Pfändungen der Person; kam eine am selben Tag, entscheidet die Uhrzeit */
  andere: readonly PfaendungStand[];
  monat: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const speichern = useServerFn(savePfaendungFn);
  const loeschen = useServerFn(loeschePfaendungFn);
  const { busy, notice, run } = useAction();
  const [t, setT] = useState(() => pfaendungTexte(pfaendung, monat));
  const set = (teil: Partial<PfaendungTexte>) => setT((alt) => ({ ...alt, ...teil }));
  const { werte, fehler } = pfaendungLesen(t);
  const pruefung = useSubmitCheck(fehler);
  const [offen, setOffen] = useState(t.betrag !== "" || t.iban !== "" || t.zweck !== "" || (t.art !== "unterhalt" && t.freibetrag !== ""));
  const error = pruefung.error;
  const heute = germanDay(new Date());
  const gleicherTag = andere.filter((p) => p.zugestelltAm === t.zugestelltAm).map((p) => p.glaeubiger);
  const danach = (aktion: () => Promise<unknown>) =>
    void run(async () => {
      await aktion();
      await router.invalidate({ sync: true });
      onClose();
    });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (fehler.iban || fehler.betrag || (t.art !== "unterhalt" && fehler.freibetrag)) setOffen(true);
    if (pruefung.check()) danach(() => speichern({ data: { ...werte, id: pfaendung?.id ?? null, employeeId: person.id } }));
  }
  const text = (key: "glaeubiger" | "aktenzeichen" | "forderung" | "freibetrag" | "betrag" | "zweck") => ({
    value: t[key],
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
    autoComplete: "off",
  });

  return (
    <FormDialog open title={pfaendung ? "Pfändung ändern" : "Pfändung"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          {person.name}
        </p>
        <Field label="Art" hint={HINWEIS[t.art]} announceHint>
          {(control) => (
            <select {...control} value={t.art} onChange={(e) => set({ art: e.target.value as PfaendungArt })}>
              {(Object.keys(PFAENDUNG_ARTEN) as PfaendungArt[]).map((art) => (
                <option key={art} value={art}>
                  {PFAENDUNG_ARTEN[art]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="form-row cols-2">
          <Field label={t.art === "insolvenz" ? "Insolvenzverwaltung" : "Gläubiger"} error={error("glaeubiger")}>
            {(control) => <input {...control} {...text("glaeubiger")} maxLength={70} required />}
          </Field>
          <Field label="Aktenzeichen (optional)">{(control) => <input {...control} {...text("aktenzeichen")} maxLength={60} />}</Field>
          <Field label={ZUGESTELLT[t.art]} hint="Bei mehreren zählt, was früher da war" error={error("zugestelltAm")}>
            {(control) => <DatumFeld {...control} value={t.zugestelltAm} max={heute} onChange={(zugestelltAm) => set({ zugestelltAm })} required />}
          </Field>
          {(gleicherTag.length > 0 || t.zugestelltUm !== "") && (
            <Field
              label="Uhrzeit (optional)"
              hint={
                gleicherTag.length > 0
                  ? `Am selben Tag: ${gleicherTag.join(", ")}. Trag sie bei allen ein; sonst gelten sie als gleichzeitig und teilen nach der Höhe ihrer Forderungen (§ 804 Abs. 3 ZPO)`
                  : undefined
              }
            >
              {(control) => <input {...control} type="time" value={t.zugestelltUm} onChange={(e) => set({ zugestelltUm: e.target.value })} />}
            </Field>
          )}
          {mitErklaerung(t.art) && (
            <Field label="Erklärung abgegeben am (optional)" hint="Auf Verlangen binnen zwei Wochen (§ 840 ZPO)" error={error("erklaertAm")}>
              {(control) => <DatumFeld {...control} value={t.erklaertAm} max={heute} onChange={(erklaertAm) => set({ erklaertAm })} />}
            </Field>
          )}
          <Field label="Erster Lohn">{(control) => <MonthPicker {...control} value={t.ab} onChange={(ab) => set({ ab })} />}</Field>
          <Field label="Letzter Lohn (optional)" error={error("bis")}>
            {(control) => <MonthPicker {...control} value={t.bis} onChange={(bis) => set({ bis })} placeholder="Ohne Ende" leeren="Ohne Ende" />}
          </Field>
          <Field label="Forderung in Euro (optional)" hint="Mit Zinsen und Kosten. Ist sie bezahlt, endet der Einbehalt" error={error("forderung")}>
            {(control) => <input {...control} {...text("forderung")} inputMode="decimal" />}
          </Field>
          {t.art === "unterhalt" && (
            <Field
              label="Freibetrag laut Beschluss in Euro"
              hint="Was der Person im Monat bleibt, höchstens so viel wie nach der Tabelle"
              error={error("freibetrag")}
            >
              {(control) => <input {...control} {...text("freibetrag")} inputMode="decimal" required={t.betrag.trim() === ""} />}
            </Field>
          )}
          <Unterhaltspflichten wert={t.unterhaltspflichten} onChange={(unterhaltspflichten) => set({ unterhaltspflichten })} />
        </div>
        <EinklappAbschnitt id="pfaendung-sonderfaelle" titel="Zahlung und Sonderfälle" offen={offen} onOffen={setOffen}>
          <div className="form-row cols-2">
            <Field label="IBAN des Empfängers (optional)" error={error("iban")}>
              {(control) => (
                <IbanInput
                  {...control}
                  value={ibanAnzeige(t.iban)}
                  onChange={(iban) => set({ iban })}
                  className="mono"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </Field>
            <Field label="Verwendungszweck (optional)" hint="Leer lassen für Aktenzeichen, Name und Monat">
              {(control) => <input {...control} {...text("zweck")} maxLength={140} />}
            </Field>
            {t.art !== "unterhalt" && (
              <Field label="Freibetrag laut Gericht in Euro (optional)" hint="Statt der Tabelle (§ 850f ZPO)" error={error("freibetrag")}>
                {(control) => <input {...control} {...text("freibetrag")} inputMode="decimal" />}
              </Field>
            )}
            <Field label="Fester Betrag im Monat in Euro (optional)" hint="Ersetzt die Rechnung, etwa nach einer Einigung" error={error("betrag")}>
              {(control) => <input {...control} {...text("betrag")} inputMode="decimal" />}
            </Field>
          </div>
        </EinklappAbschnitt>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {pfaendung && pfaendung.abrechnungen === 0 && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => danach(() => loeschen({ data: { id: pfaendung.id, employeeId: person.id } }))}
            >
              Löschen
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function Unterhaltspflichten({ wert, onChange }: { wert: number; onChange: (wert: number) => void }) {
  return (
    <Field label="Unterhaltspflichten" hint="Ehe und Kinder, für die die Person tatsächlich Unterhalt leistet">
      {(control) => (
        <select {...control} value={wert} onChange={(e) => onChange(Number(e.target.value))}>
          {["keine", "1 Person", "2 Personen", "3 Personen", "4 Personen", "5 Personen oder mehr"].map((label, n) => (
            <option key={label} value={n}>
              {label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
