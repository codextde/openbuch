// Seite über die Annahme eines Angebots, A4 hoch: Erklärung, Angaben, beauftragte Positionen, Unterschrift. Alle Texte kommen
// fertig formatiert als JSON über sys.inputs.data; die Unterschrift als Linienzüge mit Anteilen zwischen 0 und 1.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 10pt, fill: ink, lang: d.lang, number-type: "lining")
#set par(leading: 0.65em)
#set page(
  paper: "a4",
  margin: (top: 25mm, bottom: 24mm, left: 25mm, right: 20mm),
  footer: text(size: 7.5pt, fill: muted, [#d.docTitle #linebreak() #d.hash]),
)

#titel-h1[#semibold(text(size: 1.75em, d.title))]
#v(4mm)
#text(size: 1.1em, d.statement)
#v(4mm)
#table(
  columns: (42mm, 1fr),
  stroke: (x: none, top: none, bottom: 0.4pt + rule),
  inset: (x: 0pt, y: 2.2mm),
  ..d.rows.map(r => (text(fill: muted, r.label), r.value)).flatten(),
)

#if d.items.len() > 0 [
  #v(6mm)
  #semibold(d.itemsTitle)
  #v(1mm)
  #table(
    columns: (12mm, 1fr, auto),
    align: (left, left, right),
    stroke: (x: none, top: none, bottom: 0.4pt + rule),
    inset: (x: 0pt, y: 1.8mm),
    ..d.items.map(i => (text(fill: muted, i.number), i.text, i.amount)).flatten(),
    ..d.totals.map(s => ([], semibold(s.label), semibold(s.amount))).flatten(),
  )
]

#if d.earlyStart != none [
  #v(5mm)
  #d.earlyStart
]

#if d.signature != none {
  let breite = 80mm
  let hoehe = breite * d.signature.ratio
  v(8mm)
  block(breakable: false, {
    block(width: breite, height: hoehe, {
      for strich in d.signature.strokes {
        let punkte = strich.map(p => (p.at(0) * breite, p.at(1) * hoehe))
        if punkte.len() == 1 {
          place(dx: punkte.at(0).at(0) - 0.5pt, dy: punkte.at(0).at(1) - 0.5pt, circle(radius: 0.5pt, fill: ink))
        } else {
          place(curve(
            stroke: (paint: ink, thickness: 1.1pt, cap: "round", join: "round"),
            curve.move(punkte.at(0)),
            ..punkte.slice(1).map(p => curve.line(p)),
          ))
        }
      }
    })
    line(length: breite, stroke: 0.6pt + ink)
    text(size: 0.85em, fill: muted, d.signature.label)
  })
}
