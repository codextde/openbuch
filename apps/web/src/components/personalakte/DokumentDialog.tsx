import { AKTE_ARTEN, type AkteArt } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { errorMessage } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { dokumentAblegenFn, dokumentAendernFn } from "../../server/functions/personalakte.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";
import { ART_GRUPPEN, type Dokument, type Stand, zeitFuer } from "./akte.ts";

export interface Vorgabe {
  dokument: Dokument | null;
  person: string;
  art: AkteArt;
}

const HINWEIS = {
  arbeitsvertrag: "Tag der Unterschrift",
  rv_befreiung: "Tag, an dem der Antrag bei dir eingegangen ist. Er gehört nach § 8 Abs. 2 Nr. 4a BVV zur Akte",
  krankmeldung: "Erster Tag der Krankheit. Eine Diagnose gehört nicht in die Akte",
} as Partial<Record<AkteArt, string>>;

/** Legt die Dateien nacheinander ab; was nicht ging, kommt mit dem Grund zurück */
async function ablegen(dateien: readonly File[], senden: (form: FormData) => Promise<unknown>, angaben: Record<string, string>) {
  const fehler: { datei: File; grund: string }[] = [];
  for (const datei of dateien) {
    const form = new FormData();
    for (const [key, wert] of Object.entries(angaben)) form.set(key, wert);
    form.set("file", datei);
    await senden(form).catch((error: unknown) => fehler.push({ datei, grund: errorMessage(error) }));
  }
  return fehler;
}

/** Dokumente ablegen, mehrere auf einmal, oder Art und Zeit eines Dokuments ändern */
export function DokumentDialog({ stand, vorgabe, onClose, onFertig }: { stand: Stand; vorgabe: Vorgabe; onClose: () => void; onFertig: (n: Notice) => void }) {
  const router = useRouter();
  const [senden, aendern] = [useServerFn(dokumentAblegenFn), useServerFn(dokumentAendernFn)];
  const { busy, notice, setNotice, run } = useAction();
  const alt = vorgabe.dokument;
  const [person, setPerson] = useState(alt?.employeeId ?? vorgabe.person);
  const [art, setArt] = useState<AkteArt>(alt?.art ?? vorgabe.art);
  const [zeit, setZeit] = useState(alt?.zeit ?? zeitFuer(vorgabe.art, "", stand.heute));
  const [bezeichnung, setBezeichnung] = useState(alt?.bezeichnung ?? "");
  const [grund, setGrund] = useState("");
  const anders = alt !== null && (alt.art !== art || alt.zeit !== zeit);
  const [dateien, setDateien] = useState<File[]>([]);
  const form = AKTE_ARTEN[art].zeit;
  const pruefung = useSubmitCheck({
    datei: alt || dateien.length > 0 ? null : "Wähl mindestens eine Datei.",
    person: person ? null : "Wähl die Person.",
    zeit: form === "jahr" ? (/^\d{4}$/.test(zeit) ? null : "Trag das Jahr mit vier Ziffern ein.") : zeit ? null : "Wähl die Zeit.",
    bezeichnung: art === "sonstiges" && bezeichnung.trim() === "" ? "Sag kurz, was es ist." : null,
  });

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      if (alt) {
        await aendern({ data: { id: alt.id!, art, zeit, bezeichnung, grund: anders ? grund : "" } });
        await router.invalidate({ sync: true });
        onFertig({ tone: "ok", text: "Dokument geändert." });
        return onClose();
      }
      const fehler = await ablegen(dateien, (data) => senden({ data }), { employeeId: person, art, zeit, bezeichnung });
      await router.invalidate({ sync: true });
      const fertig = dateien.length - fehler.length;
      if (fehler.length === 0) {
        onFertig({ tone: "ok", text: fertig === 1 ? "Dokument abgelegt." : `${fertig} Dokumente abgelegt.` });
        return onClose();
      }
      setDateien(fehler.map((f) => f.datei));
      setNotice({
        tone: "danger",
        text: `${fertig > 0 ? `${fertig} abgelegt. ` : ""}Nicht abgelegt: ${fehler.map((f) => (f.grund.includes(f.datei.name) ? f.grund : `${f.datei.name}: ${f.grund}`)).join(" ")}`,
      });
    });
  }

  return (
    <FormDialog open title={alt ? "Dokument ändern" : "Dokumente ablegen"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        {!alt && (
          <Field
            label="Dateien"
            hint={"PDF oder Bild (JPEG, PNG, WebP, HEIC), je höchstens 20\u00a0MB. Mehrere bekommen dieselben Angaben"}
            error={pruefung.error("datei")}
          >
            {(control) => (
              <FilePicker
                {...control}
                multiple
                accept="application/pdf,image/jpeg,image/png,image/webp,image/heic"
                disabled={busy}
                onChange={(e) => setDateien([...(e.target.files ?? [])])}
                onAblegen={setDateien}
              />
            )}
          </Field>
        )}
        {!alt && (
          <Field label="Person" error={pruefung.error("person")}>
            {(control) => (
              <Select
                {...control}
                value={person}
                options={[...(person ? [] : [{ value: "", label: "Bitte wählen" }]), ...stand.personen.map((p) => ({ value: p.id, label: p.name }))]}
                onChange={setPerson}
              />
            )}
          </Field>
        )}
        <Field label="Art">
          {(control) => (
            <Select
              {...control}
              value={art}
              groups={ART_GRUPPEN}
              onChange={(neu) => {
                setArt(neu as AkteArt);
                setZeit(zeitFuer(neu as AkteArt, zeit, stand.heute));
              }}
            />
          )}
        </Field>
        <Field label={{ tag: "Datum", monat: "Monat", jahr: "Jahr" }[form]} hint={HINWEIS[art]} error={pruefung.error("zeit")}>
          {(control) =>
            form === "tag" ? (
              <DatumFeld {...control} value={zeit} onChange={setZeit} required />
            ) : form === "monat" ? (
              <MonthPicker {...control} value={zeit} onChange={setZeit} />
            ) : (
              <input {...control} value={zeit} onChange={(e) => setZeit(e.target.value.trim())} inputMode="numeric" maxLength={4} autoComplete="off" />
            )
          }
        </Field>
        <Field label={art === "sonstiges" ? "Bezeichnung" : "Bezeichnung (optional)"} error={pruefung.error("bezeichnung")}>
          {(control) => <input {...control} value={bezeichnung} onChange={(e) => setBezeichnung(e.target.value)} maxLength={200} autoComplete="off" />}
        </Field>
        {anders && (
          <Field
            label="Warum war es falsch abgelegt? (optional)"
            hint="Ohne Grund bleibt das Dokument so lange, wie es bisher musste, wenn das länger ist. Der Grund steht im Änderungsprotokoll"
          >
            {(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={200} autoComplete="off" />}
          </Field>
        )}
        {alt && (
          <p className="small muted" style={{ margin: 0 }}>
            Aufbewahrung {alt.frist.bis ? "" : "noch offen: "}
            {alt.frist.grund}
          </p>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {alt ? "Speichern" : busy ? "Wird abgelegt …" : "Ablegen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
