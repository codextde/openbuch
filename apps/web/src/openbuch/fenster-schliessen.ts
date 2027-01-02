const PAUSE_MS = 250;

/** Ein Fenster, das gerade lädt, überhört `close()` manchmal und bliebe offen: bis zu fünf Sekunden lang noch einmal */
export function schliesseFenster(fenster: Pick<Window, "close" | "closed">, weitere = 20): void {
  fenster.close();
  if (fenster.closed === false && weitere > 0) setTimeout(() => schliesseFenster(fenster, weitere - 1), PAUSE_MS);
}
