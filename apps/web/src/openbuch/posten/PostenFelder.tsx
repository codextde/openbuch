import { entgeltName, formatEuro, mitZinsen, postenBewegungFehler, type PostenTeil } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import type { PostenZurWahl } from "../../server/modules/posten/index.ts";

/** Sonstiger Posten eines Bankumsatzes (packages/core/src/openbuch/posten.ts) */
export interface PostenWahl {
  postenId: string;
  teil: PostenTeil;
}

const nurReisen = (posten: readonly PostenZurWahl[]) => posten.every((p) => p.art === "reisekosten");

/** Steht nur zur Wahl, wenn es einen offenen Posten gibt */
export const postenOption = (posten: readonly PostenZurWahl[]) =>
  posten.length > 0
    ? [{ value: "posten", label: nurReisen(posten) ? "Reisekosten eines Mitarbeiters" : "Kaution, Darlehen oder anderer Posten" } as const]
    : [];

type Umsatz = { amount: number; purpose: string };

const nennt = (p: PostenZurWahl, { purpose }: Umsatz) => purpose.toLowerCase().includes(p.bezeichnung.toLowerCase());

/** Eine schon ausgezahlte Reise: Zuordnen lässt sich nur noch Geld, das von der Bank zurückkommt */
const bezahlteReise = (p: PostenZurWahl) => p.art === "reisekosten" && p.bestand === 0;

/** Die Posten, die zum Umsatz passen können; eine bezahlte Reise nur, wenn ihre Überweisung zurückgekommen sein kann */
export const postenFuer = (posten: readonly PostenZurWahl[], tx: Umsatz): PostenZurWahl[] =>
  posten.filter((p) => !bezahlteReise(p) || tx.amount === p.ausgezahlt || (tx.amount > 0 && tx.amount < p.ausgezahlt && nennt(p, tx)));

/** Der Posten, den der Verwendungszweck nennt, etwa „Reisekosten RK-2026-0001“ */
export const genannterPosten = (posten: readonly PostenZurWahl[], tx: Umsatz): PostenZurWahl | undefined =>
  posten.find((p) => (bezahlteReise(p) ? tx.amount > 0 : Math.sign(p.bestand) === -Math.sign(tx.amount)) && nennt(p, tx));

const passt = (p: PostenZurWahl, amount: number) => postenBewegungFehler(p.art, "kapital", amount, p.bestand, p.ausgezahlt) === null;

/** Vorbelegung: der genannte Posten, sonst einer über genau diesen Betrag, sonst der erste, der ihn aufnimmt */
export function postenWahlFuer(posten: readonly PostenZurWahl[], tx: Umsatz): PostenWahl {
  const passend =
    genannterPosten(posten, tx) ??
    posten.find((p) => p.bestand === -tx.amount) ??
    posten.find((p) => p.bestand === 0 && p.betrag === Math.abs(tx.amount) && passt(p, tx.amount)) ??
    posten.find((p) => passt(p, tx.amount)) ??
    posten[0];
  return { postenId: passend?.id ?? "", teil: "kapital" };
}

const stand = (p: PostenZurWahl) => (bezahlteReise(p) ? "ausgezahlt" : p.bestand === 0 ? "noch nichts gebucht" : `offen ${formatEuro(Math.abs(p.bestand))}`);

export function PostenFelder({ posten, value, onChange }: { posten: readonly PostenZurWahl[]; value: PostenWahl; onChange: (wahl: PostenWahl) => void }) {
  const gewaehlt = posten.find((p) => p.id === value.postenId);
  return (
    <>
      <Field label="Posten">
        {(control) => (
          <select {...control} value={value.postenId} onChange={(e) => onChange({ postenId: e.target.value, teil: "kapital" })}>
            {posten.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.bezeichnung, p.partner, stand(p)].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        )}
      </Field>
      {gewaehlt && mitZinsen(gewaehlt.art) && (
        <Field label="Wofür">
          {(control) => (
            <select {...control} value={value.teil} onChange={(e) => onChange({ ...value, teil: e.target.value as PostenTeil })}>
              <option value="kapital">Auszahlung oder Rückzahlung</option>
              <option value="zins">{entgeltName(gewaehlt.art)}</option>
            </select>
          )}
        </Field>
      )}
    </>
  );
}
