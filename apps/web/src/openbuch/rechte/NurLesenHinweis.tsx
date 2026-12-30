import type { Rolle } from "../../lib/rollen.ts";

/** Banner auf Seiten, die der Zugang nur ansehen darf. Seiten mit eigener Leseansicht brauchen ihn nicht */
export function NurLesenHinweis({ user }: { user: { role: Rolle; konto: Rolle; nurLesen: boolean; schwach: boolean } }) {
  if (user.schwach)
    return (
      <div role="note" className="banner banner-info">
        Zum Bearbeiten brauchst du einen Passkey oder eine Authenticator-App. Beides richtest du unter „Mein Zugang“ ein; danach meldest du dich neu an.
      </div>
    );
  if (!user.nurLesen || user.role !== "inhaber") return null;
  return (
    <div role="note" className="banner banner-info">
      Du kannst diese Seite nur ansehen. Änderungen lehnt der Server ab.
    </div>
  );
}
