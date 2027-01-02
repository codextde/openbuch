import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { RefObject } from "react";
import { Icon } from "../../components/Icon.tsx";
import { RechtLink } from "../rechte/use-recht.tsx";
import type { Kassenartikel } from "./daten.ts";
import { sucheArtikel } from "./eingabe.ts";

const TREFFER = 24;

interface Props {
  artikel: readonly Kassenartikel[];
  suche: string;
  onSuche: (text: string) => void;
  /** Enter im Suchfeld, auch vom Scanner */
  onEnter: () => void;
  onArtikel: (artikel: Kassenartikel) => void;
  menge: number;
  feld: RefObject<HTMLInputElement | null>;
}

/** Suchfeld und Tasten der Artikel; was im Feld steht, zeigt statt der Tasten die Treffer */
export function Artikelwand({ artikel, suche, onSuche, onEnter, onArtikel, menge, feld }: Props) {
  const text = suche.replace(/^\d{1,4}\s*[*×x]\s*/i, "");
  const treffer = text.trim() ? sucheArtikel(artikel, text, TREFFER) : null;
  const tasten = treffer ?? artikel.filter((a) => a.taste !== null).toSorted((a, b) => a.taste! - b.taste!);
  return (
    <>
      <form
        className="lk-suche"
        role="search"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onEnter();
        }}
      >
        <Icon name="search" />
        <input
          ref={feld}
          type="text"
          inputMode="search"
          enterKeyHint="enter"
          autoComplete="off"
          spellCheck={false}
          aria-label="Artikel suchen oder scannen"
          placeholder="Artikel suchen oder scannen"
          value={suche}
          onChange={(event) => onSuche(event.target.value)}
        />
        {menge > 1 && <strong className="lk-menge">{menge} ×</strong>}
      </form>
      {tasten.length > 0 ? (
        <ul className="lk-tasten" aria-label={treffer ? "Treffer" : "Artikel"}>
          {tasten.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => onArtikel(a)}>
                <span>{a.text}</span>
                <strong>{formatEuro(a.preis)}</strong>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lk-leer" role="status">
          {treffer ? (
            `Kein Artikel zu „${text.trim()}“. Mit „Freier Betrag“ geht es ohne Artikel.`
          ) : (
            <>
              Hier stehen die Artikel, sobald es welche mit einem Preis gibt. Bis dahin verkaufst du über „Freier Betrag“.{" "}
              <RechtLink to="/artikel">Zu den Artikeln</RechtLink>
            </>
          )}
        </p>
      )}
    </>
  );
}

export const ZurUebersicht = () => (
  <Link to="/ladenkasse" className="lk-knopf" aria-label="Zur Übersicht der Ladenkasse">
    <Icon name="close" />
  </Link>
);
