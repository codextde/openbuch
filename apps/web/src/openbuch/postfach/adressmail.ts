/** Mail, mit der ein Lieferant erfährt, wohin er seine Rechnungen schickt */
export function adressmail(adresse: string, firma: string): { betreff: string; text: string } {
  const an = firma ? ` an ${firma}` : "";
  return {
    betreff: `Adresse für Rechnungen${an}`,
    text: [
      "Guten Tag,",
      `bitte schicken Sie Ihre Rechnungen${an} ab sofort an diese Adresse:`,
      adresse,
      "Am besten als PDF oder E-Rechnung (XRechnung, ZUGFeRD) im Anhang.",
      ["Viele Grüße", firma].filter(Boolean).join("\n"),
    ].join("\n\n"),
  };
}

/** Öffnet die Mail im Mailprogramm; Zeilenumbrüche im Text als CRLF (RFC 6068, Abschnitt 5) */
export const mailtoLink = (an: string, { betreff, text }: ReturnType<typeof adressmail>) =>
  `mailto:${encodeURIComponent(an).replaceAll("%40", "@")}?subject=${encodeURIComponent(betreff)}&body=${encodeURIComponent(text.replaceAll("\n", "\r\n"))}`;
