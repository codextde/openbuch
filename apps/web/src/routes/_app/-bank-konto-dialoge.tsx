import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { GesamtstandDialog } from "../../components/bankkonto/GesamtstandDialog.tsx";
import { KONTEN_OHNE_BANK } from "../../server/db/openbuch/konten-ohne-geld.ts";
import { BuchhaltungAbDialog } from "./-bank-ausblenden.tsx";
import type { Data } from "./-bank-daten.ts";
import { EinzahlenDialog } from "./-bank-einzahlen.tsx";
import { ImporteDialog } from "./-bank-importe.tsx";
import { useVonHand } from "./-bank-von-hand.tsx";

/** Aktionen am Konto mit eigenem Dialog: Umsatz von Hand, importierte Dateien, Beginn der Buchhaltung; Einzahlen und Gesamtstand; dazu der Weg zu den Regeln und Töpfen */
export function useKontoDialoge(data: Data) {
  const navigate = useNavigate({ from: "/bank" });
  const { vonHand, eintragenDialog } = useVonHand(data);
  const [importeFuer, setImporteFuer] = useState<string | null>(null);
  const [beginnFuer, setBeginnFuer] = useState<string | null>(null);
  const [einzahlenAuf, setEinzahlenAuf] = useState<string | null>(null);
  const [gesamtstand, setGesamtstand] = useState(false);
  const einzahlKonto = data.accounts.find((a) => a.id === einzahlenAuf);
  const konto = data.accounts.find((a) => a.id === importeFuer);
  const beginnKonto = data.accounts.find((a) => a.id === beginnFuer);
  return {
    vonHand,
    mehr: {
      zuRegeln: () => void navigate({ to: "/bank/regeln" }),
      zuToepfen: () => void navigate({ to: "/bank/toepfe" }),
      importe: setImporteFuer,
      beginn: setBeginnFuer,
      einzahlen: setEinzahlenAuf,
      mitIban: new Set(data.accounts.filter((a) => a.iban && !a.closedOn).map((a) => a.id)),
      gesamtstand: () => setGesamtstand(true),
    },
    dialoge: (
      <>
        {eintragenDialog}
        {einzahlKonto?.iban && <EinzahlenDialog konto={{ ...einzahlKonto, iban: einzahlKonto.iban }} onClose={() => setEinzahlenAuf(null)} />}
        {gesamtstand && <GesamtstandDialog konten={data.accounts.filter((a) => !KONTEN_OHNE_BANK.includes(a.id))} onClose={() => setGesamtstand(false)} />}
        {beginnKonto && <BuchhaltungAbDialog konto={beginnKonto} onClose={() => setBeginnFuer(null)} />}
        {konto && <ImporteDialog konto={konto} onClose={() => setImporteFuer(null)} />}
      </>
    ),
  };
}
