// Etiketten für Anlagen (24 je Blatt, 70 × 37 mm): links der QR-Code, rechts Inventarnummer, Bezeichnung und Firma. Alle
// Texte kommen fertig formatiert als JSON über sys.inputs.data. Ohne Linien: Der Bogen ist schon gestanzt.

#let d = json(bytes(sys.inputs.data))
#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 8pt, fill: ink, lang: "de", region: "de", hyphenate: true)
#set par(leading: 0.45em, spacing: 0.6em)
#set page(paper: "a4", margin: 0mm)

#let etikett(e) = box(width: 70mm, height: 37mm, inset: (x: 5mm, y: 5mm), clip: true, grid(
  columns: (24mm, 1fr),
  column-gutter: 3mm,
  align: (horizon, horizon),
  image(bytes(e.qr), format: "svg", width: 24mm, alt: e.qrText),
  {
    if e.nummer != none { block(semibold(text(size: 11pt, e.nummer))) }
    block(height: auto, clip: true, e.name)
    if e.zusatz != "" { block(text(size: 7pt, fill: muted, e.zusatz)) }
    block(text(size: 7pt, fill: muted, d.firma))
  },
))

#for (i, blatt) in d.etiketten.chunks(24).enumerate() {
  if i > 0 { pagebreak() }
  // 8 Reihen zu 37 mm füllen das Blatt bis auf 1 mm
  v(0.5mm)
  grid(columns: (70mm,) * 3, rows: 37mm, ..blatt.map(etikett))
}
