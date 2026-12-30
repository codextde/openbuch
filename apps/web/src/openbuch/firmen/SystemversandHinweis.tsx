import { NewTabLink } from "../../components/NewTabLink.tsx";

/** Für Inhaber ab der zweiten Firma, solange E-Mails zum Zugang nicht jeden erreichen (server/modules/konto/post.ts) */
export function SystemversandHinweis() {
  return (
    <div className="banner banner-info">
      <span>
        Wer in mehreren Firmen arbeitet, bekommt gerade keine E-Mails zu seinem Zugang, auch keinen Link bei „Passwort vergessen?“. Über das Postfach einer
        Firma gehen sie nicht, dort könnten deren Inhaber mitlesen. Dafür braucht die Installation einen eigenen Versand.{" "}
        <NewTabLink href="https://haben.app/installation-konfiguration.html#systemversand">Systemversand einrichten</NewTabLink>
      </span>
    </div>
  );
}
