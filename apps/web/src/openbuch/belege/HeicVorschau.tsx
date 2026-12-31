import { type ComponentProps, useEffect, useState } from "react";
import { Belegansicht } from "../../components/Belegansicht.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";

/** Ob der Browser das Bild selbst zeigt oder der Server es umwandelt; null, wenn beides nicht geht */
async function zeigbar(adressen: string[]): Promise<string | null> {
  for (const src of adressen) {
    const bild = new Image();
    bild.src = src;
    const geht = await bild.decode().then(
      () => true,
      () => false,
    );
    if (geht) return src;
  }
  return null;
}

/** HEIC-Foto vom iPhone: Safari zeigt es selbst, für andere Browser wandelt der Server es in ein JPEG um */
export function HeicVorschau({
  beleg,
  wort,
}: {
  beleg: { id: string; filename: string };
  wort?: Omit<ComponentProps<typeof Belegansicht>, "quelle" | "oeffnen">;
}) {
  const datei = `/api/beleg/${beleg.id}`;
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const abbruch = new AbortController();
    void zeigbar([`/api/beleg/${beleg.id}`, `/api/belegdatei/${beleg.id}?art=beleg&bild`]).then((adresse) => abbruch.signal.aborted || setSrc(adresse));
    return () => abbruch.abort();
  }, [beleg.id]);
  if (src) return <Belegansicht quelle={{ art: "bild", src, alt: `Beleg ${beleg.filename}`, belegId: beleg.id }} oeffnen={datei} {...wort} />;
  return (
    <section className="card" aria-busy={src === undefined}>
      <p className="muted" style={{ margin: 0 }}>
        {src === undefined ? (
          "Lädt …"
        ) : (
          <>
            Dieses HEIC-Foto lässt sich hier nicht anzeigen. <NewTabLink href={datei}>Datei öffnen</NewTabLink>
          </>
        )}
      </p>
    </section>
  );
}
