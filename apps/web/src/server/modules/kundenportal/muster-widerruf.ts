/*
 * Widerrufsbelehrung und Widerrufsformular nach dem amtlichen Muster (Anlagen 1 und 2 zu Art. 246a § 1 Abs. 2 EGBGB), im Wortlaut.
 * Wer das Muster zutreffend ausgefüllt übermittelt, erfüllt die Pflicht zur Belehrung (Art. 246a § 1 Abs. 2 Satz 2 EGBGB). Welcher
 * Fall passt, entscheidet der Inhaber; der Text lässt sich vor dem Speichern ändern.
 */

export type MusterArt = "dienstleistung" | "waren";

export interface MusterFirma {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
}

const FRISTBEGINN: Record<MusterArt, string> = {
  dienstleistung: "ab dem Tag des Vertragsabschlusses.",
  waren: "ab dem Tag, an dem Sie oder ein von Ihnen benannter Dritter, der nicht der Beförderer ist, die Waren in Besitz genommen haben bzw. hat.",
};

const FOLGEN: Record<MusterArt, string[]> = {
  dienstleistung: [
    "Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht.",
  ],
  waren: [
    "Wir können die Rückzahlung verweigern, bis wir die Waren wieder zurückerhalten haben oder bis Sie den Nachweis erbracht haben, dass Sie die Waren zurückgesandt haben, je nachdem, welches der frühere Zeitpunkt ist.",
    "Sie haben die Waren unverzüglich und in jedem Fall spätestens binnen vierzehn Tagen ab dem Tag, an dem Sie uns über den Widerruf dieses Vertrags unterrichten, an uns zurückzusenden oder zu übergeben. Die Frist ist gewahrt, wenn Sie die Waren vor Ablauf der Frist von vierzehn Tagen absenden.",
    "Sie tragen die unmittelbaren Kosten der Rücksendung der Waren.",
    "Sie müssen für einen etwaigen Wertverlust der Waren nur aufkommen, wenn dieser Wertverlust auf einen zur Prüfung der Beschaffenheit, Eigenschaften und Funktionsweise der Waren nicht notwendigen Umgang mit ihnen zurückzuführen ist.",
  ],
};

export function musterWiderruf(art: MusterArt, firma: MusterFirma): string {
  const anschrift = [firma.name, firma.strasse, `${firma.plz} ${firma.ort}`.trim()].filter(Boolean);
  const kontakt = [...anschrift, firma.telefon && `Telefon ${firma.telefon}`, firma.email && `E-Mail ${firma.email}`].filter(Boolean).join(", ");
  return [
    "Widerrufsrecht",
    "Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen.",
    `Die Widerrufsfrist beträgt vierzehn Tage ${FRISTBEGINN[art]}`,
    `Um Ihr Widerrufsrecht auszuüben, müssen Sie uns (${kontakt}) mittels einer eindeutigen Erklärung (z. B. ein mit der Post versandter Brief oder eine E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist.`,
    "Sie können Ihr Widerrufsrecht auch online unter dem Link ausüben, unter dem Sie unser Angebot angenommen haben, dort über „Vertrag widerrufen“. Wenn Sie diese Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs.",
    "Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.",
    "Folgen des Widerrufs",
    "Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, einschließlich der Lieferkosten (mit Ausnahme der zusätzlichen Kosten, die sich daraus ergeben, dass Sie eine andere Art der Lieferung als die von uns angebotene, günstigste Standardlieferung gewählt haben), unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.",
    ...FOLGEN[art],
    "Muster-Widerrufsformular",
    "(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)",
    [
      `- An ${[...anschrift, firma.email].filter(Boolean).join(", ")}:`,
      "- Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)",
      "- Bestellt am (*)/erhalten am (*)",
      "- Name des/der Verbraucher(s)",
      "- Anschrift des/der Verbraucher(s)",
      "- Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)",
      "- Datum",
    ].join("\n"),
    "(*) Unzutreffendes streichen.",
  ].join("\n\n");
}
