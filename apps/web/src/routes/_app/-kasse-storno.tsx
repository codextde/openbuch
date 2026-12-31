import {
  type BareinnahmeAngabe,
  type CashBooking,
  amountError,
  cashEntryLabel,
  formatDecimal,
  formatEuro,
  istKassenArt,
  kleinunternehmerImMonat,
  parseEuro,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { BareinnahmeFelder, bareinnahmeWahl } from "../../components/BareinnahmeFelder.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { GbrPartnerSelect } from "../../components/GbrPartnerSelect.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { errorMessage, formatDate } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import type { getCashBook } from "../../server/functions/cash.ts";
import { aendereKassenzeileFn, storniereBarzahlungFn, storniereKassenzeileFn, storniereTageseinnahmeFn } from "../../server/functions/kasse.ts";
import type { BankKostenwahl } from "./-bank-kostenstellen.tsx";
import type { Kassenzeile } from "./-kasse-filter.ts";
import { KasseKostenstellen } from "./-kasse-kostenstellen.tsx";

/* Kassenzeile stornieren oder ändern: Gebuchtes bleibt stehen, dazu kommen Gegenzeile und, beim Ändern, eine neue Zeile */

type Data = Awaited<ReturnType<typeof getCashBook>>;

const GRUENDE = ["Betrag vertippt", "Falsches Datum", "Falsche Art", "Doppelt eingetragen"];

const ganzerTag = (z: Kassenzeile) => z.tageseinnahmeId !== null;

/** Beleg und Übernahme storniert man woanders, eine Gegenzeile gar nicht */
export const zeileStornierbar = (z: Kassenzeile) => (z.kind !== "beleg" || z.belegzahlungId !== null) && z.kind !== "import" && !z.reversesId && !z.reversed;

export const zeileAenderbar = (z: Kassenzeile) =>
  zeileStornierbar(z) && !ganzerTag(z) && !["beleg", "rechnung", "trinkgeld", "lohn", "posten"].includes(z.kind);

/** Der Tag der Gegenzeile: heute oder, solange er nicht gemeldet ist, der Tag der falschen Zeile */
function StornoTag({
  zeile,
  today,
  am,
  onChange,
}: {
  zeile: Kassenzeile;
  today: string;
  am: "heute" | "ursprung";
  onChange: (am: "heute" | "ursprung") => void;
}) {
  if (zeile.date === today) return null;
  return (
    <Field label="Gegenzeile am" hint="Am Tag der Zeile geht nur, solange der Zeitraum nicht gemeldet ist.">
      {(control) => (
        <select {...control} value={am} onChange={(e) => onChange(e.target.value as "heute" | "ursprung")}>
          <option value="heute">Heute, {formatDate(today)}</option>
          <option value="ursprung">Tag der Zeile, {formatDate(zeile.date)}</option>
        </select>
      )}
    </Field>
  );
}

function GrundFeld({ value, onChange, pflicht = false }: { value: string; onChange: (grund: string) => void; pflicht?: boolean }) {
  const liste = useId();
  return (
    <Field label={pflicht ? "Grund" : "Grund (optional)"} hint="Steht im Kassenbuch an der Gegenzeile.">
      {(control) => (
        <>
          <input {...control} required={pflicht} maxLength={200} list={liste} value={value} onChange={(e) => onChange(e.target.value)} />
          <datalist id={liste}>
            {GRUENDE.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </>
      )}
    </Field>
  );
}

export function StornoDialog({ zeile, data, onClose, onNotice }: { zeile: Kassenzeile; data: Data; onClose: () => void; onNotice: (n: Notice) => void }) {
  const router = useRouter();
  const storniere = useServerFn(storniereKassenzeileFn);
  const storniereTag = useServerFn(storniereTageseinnahmeFn);
  const storniereZahlung = useServerFn(storniereBarzahlungFn);
  const [grund, setGrund] = useState("");
  const [am, setAm] = useState<"heute" | "ursprung">("heute");
  const tag = ganzerTag(zeile);
  const zumTag = tag ? data.entries.filter((e) => e.tageseinnahmeId === zeile.tageseinnahmeId && !e.reversesId) : [];

  async function ausfuehren(): Promise<string> {
    if (tag) {
      const { nummern } = await storniereTag({ data: { id: zeile.tageseinnahmeId!, grund, am } });
      return `Tageseinnahme storniert mit Nr. ${nummern[0]} bis ${nummern.at(-1)}.`;
    }
    if (zeile.belegzahlungId) {
      await storniereZahlung({ data: zeile.id });
      return "Zahlung storniert, der Beleg ist wieder offen.";
    }
    return `Storniert mit Nr. ${(await storniere({ data: { id: zeile.id, grund, am } })).number}.`;
  }

  async function bestaetigt() {
    try {
      const text = await ausfuehren();
      await router.invalidate();
      onNotice({ tone: "ok", text });
    } catch (error) {
      onNotice({ tone: "danger", text: errorMessage(error) });
    }
  }
  const summe = tag ? zumTag.reduce((s, e) => s + e.amount, 0) : zeile.amount;
  return (
    <ConfirmDialog
      open
      title={tag ? "Tageseinnahme stornieren?" : "Eintrag in der Kasse stornieren?"}
      facts={[
        { label: "Nummer", value: tag ? zumTag.map((e) => e.number).join(", ") : String(zeile.number) },
        { label: "Text", value: zeile.text },
        { label: "Betrag", value: `${summe > 0 ? "+" : ""}${formatEuro(summe)}`, strong: true },
      ]}
      confirmLabel="Stornieren"
      danger
      onConfirm={() => void bestaetigt()}
      onClose={onClose}
    >
      <p>
        {tag
          ? "OpenBuch schreibt zu jeder Zeile des Tages eine Gegenzeile mit neuer Nummer und bucht gegen. Die Z-Nummer ist danach wieder frei."
          : zeile.belegzahlungId
            ? "OpenBuch schreibt eine Gegenzeile mit neuer Nummer und heutigem Datum und bucht gegen. Der Beleg ist danach wieder offen."
            : "OpenBuch schreibt eine Gegenzeile mit neuer Nummer und bucht gegen."}
      </p>
      {!zeile.belegzahlungId && <GrundFeld value={grund} onChange={setGrund} />}
      {!zeile.belegzahlungId && <StornoTag zeile={zeile} today={data.today} am={am} onChange={setAm} />}
    </ConfirmDialog>
  );
}

type Neu = Parameters<typeof aendereKassenzeileFn>[0]["data"]["neu"];

export function AendernDialog({ zeile, data, onClose, onNotice }: { zeile: Kassenzeile; data: Data; onClose: () => void; onNotice: (n: Notice) => void }) {
  const router = useRouter();
  const aendere = useServerFn(aendereKassenzeileFn);
  const { busy, notice, run } = useAction();
  const [date, setDate] = useState(zeile.date);
  const [betrag, setBetrag] = useState(formatDecimal(Math.abs(zeile.amount)));
  const [text, setText] = useState(zeile.text);
  const [grund, setGrund] = useState("");
  const [am, setAm] = useState<"heute" | "ursprung">("heute");
  const [steuer, setSteuer] = useState<BareinnahmeAngabe | null>(
    zeile.taxTreatment ? { behandlung: zeile.taxTreatment, steuersatz: zeile.taxRate ?? 0, oss: zeile.oss } : null,
  );
  const [kosten, setKosten] = useState<BankKostenwahl>({});
  const amount = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({ betrag: amount !== null && amount > 0 ? null : amountError("einen Betrag über 0") }, { feldregeln: true });
  const einnahme = zeile.kind === "einnahme";
  const mitPartner = data.gbrPartners && (zeile.kind === "einlage" || zeile.kind === "entnahme");
  const angabe = bareinnahmeWahl(steuer, kleinunternehmerImMonat(data.kleinunternehmer, date || data.today), data.mitSphaeren, data.mitZielland);

  function neueZeile(partnerNumber: number | undefined): Neu {
    const gemeinsam = { date, amount: amount!, text };
    if (einnahme) return { art: "einnahme", ...gemeinsam, steuer: angabe, ...kosten };
    if (istKassenArt(zeile.kind)) return { art: "eroeffnung", ...gemeinsam };
    return { art: "bewegung", kind: zeile.kind as CashBooking, ...gemeinsam, partnerNumber };
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const partner = Number(new FormData(event.currentTarget).get("partnerNumber")) || undefined;
    void run(async () => {
      const { storno, neu } = await aendere({ data: { storno: { id: zeile.id, grund, am }, neu: neueZeile(partner) } });
      await router.invalidate();
      onClose();
      onNotice({ tone: "ok", text: `Nr. ${zeile.number} geändert: storniert mit Nr. ${storno}, neu als Nr. ${neu}.` });
    });
  }

  return (
    <FormDialog open title={`Nr. ${zeile.number} ändern`} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p style={{ marginBottom: 0 }}>
          {cashEntryLabel(zeile.kind, data.rechtsform)}. Gebuchtes bleibt stehen: OpenBuch storniert Nr. {zeile.number} und trägt die Zeile mit neuer Nummer
          ein.
        </p>
        <div className="form-row">
          <Field label="Datum">{(control) => <DatumFeld {...control} value={date} onChange={setDate} max={data.today} required />}</Field>
          <Field label="Betrag (€)" error={error("betrag")}>
            {(control) => <input {...control} inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
          </Field>
        </div>
        <Field label={einnahme ? "Notiz" : "Text"}>
          {(control) => <input {...control} maxLength={300} required={einnahme} value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        {mitPartner && <GbrPartnerSelect partners={data.gbrPartners!} />}
        {einnahme && (
          <BareinnahmeFelder
            kleinunternehmer={kleinunternehmerImMonat(data.kleinunternehmer, date || data.today)}
            mitSphaeren={data.mitSphaeren}
            mitZielland={data.mitZielland}
            tag={date}
            value={angabe}
            onChange={setSteuer}
          />
        )}
        {einnahme && <KasseKostenstellen art="einnahme" kostenstellen={data.kostenstellen} wert={kosten} onChange={setKosten} />}
        {einnahme && data.kostenstellen.length > 0 && (
          <p className="small muted" style={{ margin: 0 }}>
            Kostenstellen wählst du neu, die der alten Zeile gelten nur für sie.
          </p>
        )}
        <GrundFeld pflicht value={grund} onChange={setGrund} />
        <StornoTag zeile={zeile} today={data.today} am={am} onChange={setAm} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Stornieren und neu eintragen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
