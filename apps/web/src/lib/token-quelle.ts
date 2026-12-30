/** Statt einer externen Quelle am Token: Seine Rechte der Quelle gelten für alle Rechnungen und Lieferscheine, auch die von Hand angelegten */
export const ALLE_QUELLEN = "*";

/** Darf ein Token mit dieser Quelle an einen Beleg mit jener externen Quelle? */
export const quellePasst = (tokenQuelle: string, belegQuelle: string | null): boolean => tokenQuelle === ALLE_QUELLEN || tokenQuelle === belegQuelle;
