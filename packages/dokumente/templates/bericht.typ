// Eine Auswertung als Tabelle: Kopf, je Tabelle Überschrift und Zeilen, am Ende die Hinweise. Alle Texte und Beträge kommen
// fertig formatiert als JSON über sys.inputs.data, hier wird nichts berechnet.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 8pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.5em, spacing: 0.8em)
#set page(
  paper: "a4",
  flipped: d.quer,
  margin: (top: 15mm, bottom: 15mm, left: 15mm, right: 15mm),
  footer: context {
    set text(size: 0.85em, fill: muted)
    grid(
      columns: (1fr, auto),
      [#d.erstellt · #d.title],
      [Seite #counter(page).display() von #counter(page).final().first()],
    )
  },
)

#show heading.where(level: 2): it => block(above: 1.8em, below: 0.8em, semibold(text(size: 1.3em, it.body)))

#titel-h1[#semibold(text(size: 1.75em, d.title))]

#v(1mm)
#table(
  columns: (auto, 1fr, auto, 1fr),
  stroke: (x, y) => (bottom: 0.4pt + rule),
  inset: (x: 0.6em, y: 0.5em),
  ..d.kopf.map(k => (text(fill: muted, k.label), k.wert)).flatten(),
  ..if calc.odd(d.kopf.len()) { ([], []) } else { () },
)

// Gruppen und Summen halbfett, Unterzeilen eingerückt und blass; nur ungewöhnlich lange Texte brechen über die Seite um
#let zellen(z) = z.zellen.enumerate().map(((i, t)) => {
  let inhalt = if z.art == "gruppe" or z.art == "summe" { semibold(t) } else if z.art == "unter" { text(fill: muted, if i == 0 { h(1em) + t } else { t }) } else { t }
  table.cell(breakable: t.clusters().len() > 300, inhalt)
})
#let linie(zeilen, y) = {
  let art = if y == 0 { none } else { zeilen.at(y - 1).art }
  if y == 0 { (bottom: 0.6pt + ink) } else if art == "summe" { (top: 0.6pt + ink, bottom: 0.4pt + rule) } else { (bottom: 0.4pt + rule) }
}

#for t in d.tabellen [
  #if t.titel != none { heading(level: 2, outlined: false, t.titel) } else { v(2mm) }
  #if t.leer != none { text(fill: muted, t.leer) } else {
    table(
      // Feste Breiten: Bei tausenden Zeilen müsste Typst sonst jede Zelle für die Spaltenbreite vermessen
      columns: t.spalten.map(s => if s.breite == none { 1fr } else { s.breite * 1em }),
      align: (x, y) => if t.spalten.at(x).rechts { right + top } else { left + top },
      stroke: (x, y) => linie(t.zeilen, y),
      inset: (x: 0.5em, y: 0.45em),
      table.header(..t.spalten.map(s => text(fill: muted, s.titel))),
      ..t.zeilen.map(zellen).flatten(),
    )
  }
]

#if d.hinweise.len() > 0 {
  v(2mm)
  for h in d.hinweise { block(text(fill: muted, h)) }
}

#if d.unterschriften.len() > 0 {
  v(18mm)
  block(breakable: false, width: 100%, grid(
    columns: (1fr,) * d.unterschriften.len(),
    gutter: 8mm,
    ..d.unterschriften.map(s => block(width: 100%, stroke: (top: 0.6pt + ink), inset: (top: 2mm), text(fill: muted, s))),
  ))
}
