import { describe, expect, it } from "vitest";
import { DEFAULT_MAIL_TEMPLATES, MAIL_PLACEHOLDERS, MAIL_TEMPLATE_KINDS, type MailTemplateKind } from "../mail-templates.ts";
import { placeholderNames } from "../placeholders.ts";
import { mailAnrede } from "./mail-anrede.ts";
import { textZuVorlage } from "./text-zu-vorlage.ts";

const frau = { anrede: "Frau", titel: "Dr.", vorname: "Erika", nachname: "Muster" };

describe("mailAnrede", () => {
  it("nimmt die Person am Beleg vor dem Kunden", () => {
    expect(mailAnrede({ anrede: "Hallo Team", ansprechpartner: { person: frau } })).toEqual({
      anrede: "Sehr geehrte Frau Dr. Muster",
      vorname: "Erika",
      nachname: "Muster",
    });
  });

  it("nimmt die hinterlegte Anrede vor der aus dem Namen", () => {
    expect(mailAnrede({ anrede: "Liebe Frau Muster", person: frau }).anrede).toBe("Liebe Frau Muster");
  });

  it("nennt einer Person ohne Anrede nicht die des Kunden", () => {
    expect(mailAnrede({ anrede: "Sehr geehrte Damen und Herren der Muster GmbH", ansprechpartner: {} })).toEqual({
      anrede: "Guten Tag",
      vorname: "",
      nachname: "",
    });
  });

  it("fällt je Sprache auf die neutrale Anrede zurück", () => {
    expect(mailAnrede(null).anrede).toBe("Guten Tag");
    expect(mailAnrede(null, "en").anrede).toBe("Dear Sir or Madam");
    expect(mailAnrede({ person: frau }, "en").anrede).toBe("Dear Dr. Muster");
  });
});

describe("Standardtexte", () => {
  it("nennen nur Platzhalter, die ihre Art kennt, und beginnen mit der Anrede", () => {
    for (const kind of Object.keys(MAIL_TEMPLATE_KINDS) as MailTemplateKind[]) {
      const { group } = MAIL_TEMPLATE_KINDS[kind];
      for (const vorlage of Object.values(DEFAULT_MAIL_TEMPLATES[group])) {
        expect(vorlage.body.startsWith("{anrede},\n"), kind).toBe(true);
        for (const name of placeholderNames(`${vorlage.subject} ${vorlage.body}`))
          expect(Object.keys(MAIL_PLACEHOLDERS[group]), `${kind} ${name}`).toContain(name);
      }
    }
  });
});

describe("textZuVorlage", () => {
  const vorlage = { subject: "{art} {nummer} von {firma}", body: "{anrede},\n\nanbei {art} {nummer} über {betrag}.\n\nGruß\n{firma}" };
  const werte = { art: "Rechnung", nummer: "RE-2026-0007", betrag: "119,00 €", anrede: "Guten Tag", firma: "Muster GmbH", marke: "Muster GmbH", anzahl: "2" };
  const eingesetzt = {
    subject: "Rechnung RE-2026-0007 von Muster GmbH",
    body: "Guten Tag,\n\nanbei Rechnung RE-2026-0007 über 119,00 €.\n\nGruß\nMuster GmbH",
  };

  it("gibt den unveränderten Text als Vorlage zurück", () => {
    expect(textZuVorlage(eingesetzt, vorlage, eingesetzt, werte)).toEqual(vorlage);
  });

  it("ersetzt in geänderten und neuen Zeilen nur die Werte des Belegs", () => {
    const body = "Guten Tag,\n\ndie Rechnung RE-2026-0007 (2 Seiten) über 119,00 € liegt bei.\nIhr Team der Muster GmbH\n\nGruß\nMuster GmbH";
    expect(textZuVorlage({ subject: "Ihre Rechnung RE-2026-0007", body }, vorlage, eingesetzt, werte)).toEqual({
      subject: "Ihre Rechnung {nummer}",
      body: "{anrede},\n\ndie Rechnung {nummer} (2 Seiten) über {betrag} liegt bei.\nIhr Team der {firma}\n\nGruß\n{firma}",
    });
  });

  it("lässt Werte mitten im Wort und {kundenlink} stehen", () => {
    const text = { subject: "Betrifft XRE-2026-0007", body: "{kundenlink} für RE-2026-00071" };
    expect(textZuVorlage(text, vorlage, eingesetzt, werte)).toEqual(text);
  });

  it("setzt den längsten Wert zuerst ein", () => {
    const lang = { zahlbar: ", zahlbar bis zum 14.01.2027", faellig: "14.01.2027" };
    expect(textZuVorlage({ subject: "x", body: "Betrag, zahlbar bis zum 14.01.2027. Also am 14.01.2027." }, vorlage, eingesetzt, lang).body).toBe(
      "Betrag{zahlbar}. Also am {faellig}.",
    );
  });
});
