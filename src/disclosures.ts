export type PublicDisclosure = {
  title: string
  date: string
  publisher: string
  url: string
  summary: string
  aliases: string[]
  contextUrl?: string
}

// Curated public disclosures can exist without an NVD record. Add entries only
// after checking the linked source; aliases are search terms, not attribution.
const disclosures: PublicDisclosure[] = [
  {
    title: 'CBSE On-Screen Marking portal: researcher disclosure',
    date: '2026-05-22',
    publisher: 'ni5arga',
    url: 'https://ni5arga.com/blog/posts/hacking-cbse/',
    summary: 'Nisarga Adhikary reported security issues in the OSM portal. CBSE disputed claims about compromise of its live evaluation system.',
    aliases: ['cbse', 'cbse.gov.in', 'central board of secondary education', 'on-screen marking', 'osm', 'onmark', 'nisarga', 'ni5arga'],
    contextUrl: 'https://www.business-standard.com/education/news/nisarga-adhikary-19-year-old-student-exposed-flaws-in-cbse-s-on-screen-marking-portal-126052700577_1.html',
  },
]

function normalize(value: string) {
  return value.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0].replace(/[\s_-]+/g, ' ')
}

export function findDisclosures(query: string): PublicDisclosure[] {
  const term = normalize(query)
  if (term.length < 2) return []
  return disclosures.filter((entry) => entry.aliases.some((alias) => {
    const name = normalize(alias)
    return name === term || (term.length >= 3 && name.includes(term)) || (name.length >= 3 && term.startsWith(`${name}.`))
  }))
}
