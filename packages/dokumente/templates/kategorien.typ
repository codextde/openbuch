// Kategorien und Konten, quer auf A4: je Gruppe eine Überschrift und eine Tabelle. Alle Texte kommen fertig als JSON über
// sys.inputs.data.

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
  flipped: true,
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

#show heading.where(level: 2): it => block(above: 1.6em, below: 0.7em, sticky: true, semibold(text(size: 1.25em, it.body)))

#titel-h1[#semibold(text(size: 1.75em, d.title))
#h(3mm)
#text(fill: muted, d.untertitel)]

#block(text(fill: muted, d.hinweis))

#for g in d.gruppen [
  #heading(level: 2, outlined: false, g.titel)
  #table(
    columns: (13em, 3.6em, 3.6em, 1fr, 14em, 15em),
    align: left + top,
    stroke: (x, y) => if y == 0 { (bottom: 0.6pt + ink) } else { (bottom: 0.4pt + rule) },
    inset: (x: 0.6em, y: 0.5em),
    table.header(..d.spalten.map(s => text(fill: muted, s))),
    ..g.zeilen.map(z => (
      semibold(z.label),
      z.konto,
      text(fill: muted, z.andererKonto),
      [#z.was#if z.nicht != "" [ \ #text(fill: muted, z.nicht)]],
      z.ust,
      z.euer,
    )).flatten(),
  )
]
