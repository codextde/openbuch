import type { ArticleKind, TaxTreatment } from "@haben/core";

/*
 * Bei Kunden im Ausland entscheidet, ob Ware geliefert oder eine Leistung erbracht wird: Eine Lieferung an ein Unternehmen in einem
 * anderen EU-Land ist steuerfrei (§ 4 Nr. 1 Buchst. b, § 6a UStG), bei einer sonstigen Leistung liegt der Ort beim Kunden (§ 3a Abs. 2
 * UStG). Ebenso Ausfuhr (§ 4 Nr. 1 Buchst. a, § 6 UStG) und Leistung im Drittland.
 */
const PAARE = [
  { produkt: "ig_lieferung", dienstleistung: "reverse_charge" },
  { produkt: "ausfuhr", dienstleistung: "drittland" },
] as const satisfies Record<ArticleKind, TaxTreatment>[];

interface Position {
  articleId?: string | null | undefined;
  description: string;
}

/**
 * Die Behandlung, die zur Art der Artikel passt, wenn der Beleg die andere hat; sonst null. Nur ein Vorschlag, und nur, wenn jede
 * beschriebene Position aus einem Artikel derselben Art kommt: Bei freien oder gemischten Positionen weiß das nur, wer schreibt.
 */
export function behandlungNachArt(
  treatment: TaxTreatment,
  lines: readonly Position[],
  articles: readonly { id: string; kind?: ArticleKind | undefined }[],
): { art: ArticleKind; behandlung: TaxTreatment } | null {
  const paar = PAARE.find((p) => p.produkt === treatment || p.dienstleistung === treatment);
  const beschrieben = lines.filter((line) => line.articleId || line.description.trim());
  if (!paar || beschrieben.length === 0) return null;
  const arten = new Set(beschrieben.map((line) => articles.find((a) => a.id === line.articleId)?.kind));
  const [art] = arten;
  return arten.size === 1 && art && paar[art] !== treatment ? { art, behandlung: paar[art] } : null;
}
