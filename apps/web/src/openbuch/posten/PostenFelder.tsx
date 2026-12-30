import { formatEuro, type PostenTeil } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import type { PostenZurWahl } from "../../server/modules/posten/index.ts";

/** Sonstiger Posten eines Bankumsatzes (packages/core/src/openbuch/posten.ts) */
export interface PostenWahl {
  postenId: string;
  teil: PostenTeil;
}

export const POSTEN_OPTION = { value: "posten", label: "Reisekosten eines Mitarbeiters" } as const;

/** Steht nur zur Wahl, wenn es einen offenen Posten gibt */
export const postenOption = (posten: readonly PostenZurWahl[]) => (posten.length > 0 ? [POSTEN_OPTION] : []);

type Umsatz = { amount: number; purpose: string };

/** Der Posten, den der Verwendungszweck nennt, etwa „Reisekosten RK-2026-0001“ */
export const genannterPosten = (posten: readonly PostenZurWahl[], { amount, purpose }: Umsatz): PostenZurWahl | undefined =>
  posten.find((p) => Math.sign(p.bestand) === -Math.sign(amount) && purpose.toLowerCase().includes(p.bezeichnung.toLowerCase()));

/** Vorbelegung: der genannte Posten, sonst einer über genau diesen Betrag, sonst der erste */
export function postenWahlFuer(posten: readonly PostenZurWahl[], tx: Umsatz): PostenWahl {
  const passend = genannterPosten(posten, tx) ?? posten.find((p) => p.bestand === -tx.amount) ?? posten[0];
  return { postenId: passend?.id ?? "", teil: "kapital" };
}

export function PostenFelder({ posten, value, onChange }: { posten: readonly PostenZurWahl[]; value: PostenWahl; onChange: (wahl: PostenWahl) => void }) {
  return (
    <Field label="Posten">
      {(control) => (
        <select {...control} value={value.postenId} onChange={(e) => onChange({ postenId: e.target.value, teil: "kapital" })}>
          {posten.map((p) => (
            <option key={p.id} value={p.id}>
              {[p.bezeichnung, p.partner, `offen ${formatEuro(Math.abs(p.bestand))}`].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
