import type { ComponentProps } from "react";
import { type FormState, RecurringPreview } from "../../components/RecurringFormParts.tsx";

type Vorschau = ComponentProps<typeof RecurringPreview>;

interface Props extends Pick<Vorschau, "parsed" | "taxNote"> {
  v: FormState;
  termin: Pick<Vorschau, "period"> | null;
  grossPrices: boolean;
}

/** Zeitraum und Beträge der nächsten Rechnung, neben dem Formular */
export function NaechsterTermin({ v, termin, grossPrices, parsed, taxNote }: Props) {
  if (!termin) return null;
  return (
    <RecurringPreview
      nextDate={v.nextDate}
      period={termin.period}
      amountLabel={grossPrices ? "Brutto" : "Netto"}
      parsed={parsed}
      taxTreatment={v.taxTreatment}
      taxNote={taxNote}
    />
  );
}
