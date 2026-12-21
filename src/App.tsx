import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent, ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { findDisclosures } from './disclosures'
import './App.css'

type NvdCve = {
  id: string
  sourceIdentifier?: string
  published: string
  lastModified: string
  vulnStatus?: string
  descriptions?: { lang: string; value: string }[]
  metrics?: Record<string, { cvssData: { version: string; baseScore: number; baseSeverity: string; vectorString?: string }; type?: string }[]>
  weaknesses?: { description?: { lang: string; value: string }[] }[]
  configurations?: { nodes?: { cpeMatch?: { criteria: string; vulnerable: boolean; versionStartIncluding?: string; versionEndExcluding?: string; versionEndIncluding?: string }[]; children?: { cpeMatch?: { criteria: string; vulnerable: boolean; versionStartIncluding?: string; versionEndExcluding?: string; versionEndIncluding?: string }[] }[] }[] }[]
  affected?: { affectedData?: { vendor?: string; product?: string; versions?: { version?: string; lessThan?: string; status?: string }[] }[] }[]
  references?: { url: string; tags?: string[] }[]
}

type Product = { vendor: string; name: string; versions: string[] }
type ReproductionSource = { url: string; host: string; kind: 'PoC reference' | 'Advisory' }
type Recent = { id: string; description: string; date: string }
type SearchResult = { cve: NvdCve }
type NewsArticle = { url: string; title: string; seendate: string; domain: string; language?: string }
type UbuntuPackage = { name: string; statuses?: { release_codename: string; status: string; description?: string; pocket?: string }[] }
type UbuntuCve = { id: string; status?: string; priority?: string; cvss3?: number; updated_at?: string; ubuntu_description?: string; notices_ids?: string[]; packages?: UbuntuPackage[] }
type ExternalDatabase = { name: string; detail: string; url: string }

const HISTORY_KEY = 'cve-atlas-history-v1'
const THEME_KEY = 'cve-atlas-theme-v1'
const EXAMPLE_CVE = 'CVE-2021-44228'
const API_ROOT = 'https://services.nvd.nist.gov/rest/json/cves/2.0'
const UBUNTU_API_ROOT = 'https://ubuntu.com/security/cves'

type Theme = 'light' | 'dark'
function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch { /* Use the system preference when storage is unavailable. */ }
  return 'dark'
}

function Icon({ name, size = 18 }: { name: 'search' | 'arrow' | 'external' | 'copy' | 'shield' | 'clock' | 'close' | 'refresh' | 'sun' | 'moon'; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const }
  const paths: Record<string, ReactNode> = {
    search: <><circle cx="10.8" cy="10.8" r="6.7"/><path d="m16 16 4.2 4.2"/></>,
    arrow: <><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></>,
    external: <><path d="M14 4h6v6"/><path d="m20 4-9 9"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></>,
    shield: <><path d="M12 3 20 6v5c0 5.2-3.4 8.4-8 10-4.6-1.6-8-4.8-8-10V6l8-3Z"/><path d="m9 12 2 2 4-4"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    close: <><path d="m6 6 12 12M18 6 6 18"/></>,
    refresh: <><path d="M20 7v5h-5"/><path d="M4.9 9A7.5 7.5 0 0 1 18 6l2 6M4 17v-5h5"/><path d="M19.1 15A7.5 7.5 0 0 1 6 18l-2-6"/></>,
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></>,
    moon: <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z"/>,
  }
  return <svg {...common}>{paths[name]}</svg>
}

function readHistory(): Recent[] {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') as Recent[] } catch { return [] }
}

function formatDate(value?: string) {
  if (!value) return 'Not provided'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date)
}

function formatNewsDate(value?: string) {
  const compactDate = value?.match(/^(\d{4})(\d{2})(\d{2})/)
  return compactDate ? formatDate(`${compactDate[1]}-${compactDate[2]}-${compactDate[3]}`) : formatDate(value)
}

function getDescription(cve?: NvdCve) {
  return cve?.descriptions?.find((item) => item.lang === 'en')?.value || cve?.descriptions?.[0]?.value || 'No description is available in this record.'
}

function metricFor(cve: NvdCve) {
  const preference = ['cvssMetricV40', 'cvssMetricV31', 'cvssMetricV30', 'cvssMetricV2']
  for (const key of preference) {
    const metric = cve.metrics?.[key]?.[0]
    if (metric) return metric.cvssData
  }
  return undefined
}

function productsFor(cve: NvdCve): Product[] {
  const items = new Map<string, Product>()
  for (const affected of cve.affected || []) {
    for (const product of affected.affectedData || []) {
      if (!product.product) continue
      const key = `${product.vendor || ''}|${product.product}`
      const current = items.get(key) || { vendor: product.vendor || 'Vendor not listed', name: product.product, versions: [] }
      for (const version of product.versions || []) {
        if (version.status && version.status !== 'affected') continue
        const range = version.lessThan ? `${version.version || 'Earlier versions'} to < ${version.lessThan}` : version.version
        if (range && !current.versions.includes(range)) current.versions.push(range)
      }
      items.set(key, current)
    }
  }
  const nodes = cve.configurations?.flatMap((group) => group.nodes || []) || []
  const cpes = nodes.flatMap((node) => [...(node.cpeMatch || []), ...(node.children || []).flatMap((child) => child.cpeMatch || [])])
  for (const match of cpes) {
    if (!match.vulnerable) continue
    const parts = match.criteria.split(':')
    const vendor = (parts[3] || 'unknown').replaceAll('_', ' ')
    const name = (parts[4] || 'Product not listed').replaceAll('_', ' ')
    const key = `${vendor}|${name}`
    const current = items.get(key) || { vendor, name, versions: [] }
    const version = parts[5]
    const lower = match.versionStartIncluding
    const upper = match.versionEndExcluding ? `< ${match.versionEndExcluding}` : match.versionEndIncluding ? `≤ ${match.versionEndIncluding}` : ''
    const range = lower || upper ? `${lower || 'Earlier versions'}${upper ? ` to ${upper}` : ' and later'}` : (version !== '*' ? version : '')
    if (range && !current.versions.includes(range)) current.versions.push(range)
    items.set(key, current)
  }
  return [...items.values()].slice(0, 30)
}

function uniqueReferenceHosts(cve: NvdCve) {
  const hosts = new Set<string>()
  for (const reference of cve.references || []) {
    try { hosts.add(new URL(reference.url).hostname.replace(/^www\./, '')) } catch { /* Ignore malformed source links. */ }
  }
  return [...hosts].slice(0, 8)
}

function externalDatabasesFor(id: string): ExternalDatabase[] {
  return [
    { name: 'CERT-In vulnerability notes', detail: 'Official archive of vulnerability notes by year', url: 'https://www.cert-in.org.in/s2cMainServlet?pageid=VLNLIST' },
    { name: 'CERT-In advisories', detail: 'Official archive of security advisories by year', url: 'https://www.cert-in.org.in/s2cMainServlet?pageid=PUBADVLIST' },
    { name: 'CISA Known Exploited Vulnerabilities', detail: 'Check CISA’s catalog for this CVE', url: `https://www.cisa.gov/known-exploited-vulnerabilities-catalog?field_cve=${encodeURIComponent(id)}` },
    { name: 'OSV vulnerability record', detail: 'Open-source ecosystem advisories and affected packages', url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}` },
    { name: 'CVE Program record', detail: 'Official CVE record and its references', url: `https://www.cve.org/CVERecord?id=${encodeURIComponent(id)}` },
  ]
}

function App() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  const themeTimer = useRef<number | undefined>(undefined)
  const themeTransitionGeneration = useRef(0)
  const [input, setInput] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('site') || params.get('cve')?.toUpperCase() || ''
  })
  const [cve, setCve] = useState<NvdCve>()
  const [history, setHistory] = useState<Recent[]>(readHistory)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [status, setStatus] = useState('Ready to search')
  const [searchMode, setSearchMode] = useState<'cve' | 'site'>(() => new URLSearchParams(window.location.search).has('site') ? 'site' : 'cve')
  const [siteResults, setSiteResults] = useState<SearchResult[]>([])
  const [newsResults, setNewsResults] = useState<NewsArticle[]>([])
  const [newsUnavailable, setNewsUnavailable] = useState(false)
  const [siteTotal, setSiteTotal] = useState(0)
  const [siteNvdUnavailable, setSiteNvdUnavailable] = useState(false)
  const [siteQuery, setSiteQuery] = useState('')
  const [ubuntuRecord, setUbuntuRecord] = useState<UbuntuCve>()
  const [ubuntuLoading, setUbuntuLoading] = useState(false)
  const [ubuntuUnavailable, setUbuntuUnavailable] = useState(false)
  const [productFilter, setProductFilter] = useState('')
  const [productsExpanded, setProductsExpanded] = useState(false)
  const [activeVendor, setActiveVendor] = useState('All vendors')
  const ubuntuRequest = useRef<AbortController | null>(null)
  const lookupGeneration = useRef(0)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111210' : '#ffffff')
    try { localStorage.setItem(THEME_KEY, theme) } catch { /* Theme still applies for this session. */ }
  }, [theme])

  useEffect(() => {
    document.documentElement.dataset.mood = 'lilac'
    try { localStorage.removeItem('petalpatch-color-mood-v1') } catch { /* Keep the fixed lilac palette for this session. */ }
  }, [])

  const lookup = useCallback(async (rawId: string) => {
    const generation = ++lookupGeneration.current
    const id = rawId.trim().toUpperCase()
    ubuntuRequest.current?.abort()
    ubuntuRequest.current = null
    setUbuntuRecord(undefined)
    setUbuntuLoading(false)
    setUbuntuUnavailable(false)
    setSearchMode('cve')
    setSiteResults([])
    setSiteTotal(0)
    setSiteNvdUnavailable(false)
    setNewsResults([])
    setCve(undefined)
    setProductFilter('')
    setProductsExpanded(false)
    setActiveVendor('All vendors')
    if (!/^CVE-\d{4}-\d{4,}$/.test(id)) {
      setError('Enter a CVE ID in the format CVE-2024-12345.')
      return
    }
    setLoading(true)
    setError('')
    setStatus('Retrieving source record')
    setInput(id)
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 15000)
    try {
      const response = await fetch(`${API_ROOT}?cveId=${encodeURIComponent(id)}`, { signal: controller.signal })
      if (response.status === 429) throw new Error('NVD is receiving too many requests right now. Wait a moment, then try again.')
      if (!response.ok) throw new Error(`NVD returned an error (${response.status}). Try again shortly.`)
      const data = await response.json() as { vulnerabilities?: { cve: NvdCve }[] }
      const record = data.vulnerabilities?.[0]?.cve
      if (!record) throw new Error(`No public NVD record was found for ${id}. Check the ID or try again later.`)
      if (generation !== lookupGeneration.current) return
      setCve(record)
      const ubuntuController = new AbortController()
      ubuntuRequest.current = ubuntuController
      setUbuntuLoading(true)
      const ubuntuTimeout = window.setTimeout(() => ubuntuController.abort(), 10000)
      void fetch(`/api/ubuntu/cves/${encodeURIComponent(record.id)}.json`, { signal: ubuntuController.signal })
        .then(async (ubuntuResponse) => {
          if (!ubuntuResponse.ok) throw new Error(`Ubuntu returned ${ubuntuResponse.status}`)
          return await ubuntuResponse.json() as UbuntuCve
        })
        .then((ubuntuData) => {
          if (!ubuntuController.signal.aborted && ubuntuData.id === record.id) setUbuntuRecord(ubuntuData)
          else if (!ubuntuController.signal.aborted) setUbuntuUnavailable(true)
        })
        .catch(() => { if (ubuntuRequest.current === ubuntuController) setUbuntuUnavailable(true) })
        .finally(() => {
          window.clearTimeout(ubuntuTimeout)
          if (ubuntuRequest.current === ubuntuController) setUbuntuLoading(false)
        })
      setStatus('Record retrieved')
      const nextHistory = [{ id: record.id, description: getDescription(record), date: record.published }, ...readHistory().filter((item) => item.id !== record.id)].slice(0, 7)
      setHistory(nextHistory)
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory)) } catch { /* Lookup still works when storage is unavailable. */ }
      const params = new URLSearchParams(window.location.search)
      params.delete('site')
      params.set('cve', record.id)
      window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`)
    } catch (cause) {
      if (generation !== lookupGeneration.current) return
      const message = cause instanceof Error && cause.name === 'AbortError'
        ? 'NVD did not respond in time. Check your connection and retry.'
        : cause instanceof Error ? cause.message : 'Something went wrong while retrieving this CVE.'
      setError(message)
      setStatus('Source unavailable')
    } finally {
      window.clearTimeout(timeout)
      if (generation === lookupGeneration.current) setLoading(false)
    }
  }, [])

  const searchSite = useCallback(async (rawQuery: string) => {
    lookupGeneration.current += 1
    ubuntuRequest.current?.abort()
    ubuntuRequest.current = null
    setUbuntuRecord(undefined)
    setUbuntuLoading(false)
    setUbuntuUnavailable(false)
    const query = rawQuery.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '')
    if (query.length < 2) {
      setError('Enter a site name or domain with at least 2 characters.')
      return
    }
    setInput(query)
    setSiteQuery(query)
    setCve(undefined)
    setSiteResults([])
    setSiteTotal(0)
    setSiteNvdUnavailable(false)
    setNewsResults([])
    setNewsUnavailable(false)
    setLoading(true)
    setError('')
    setStatus('Searching public references')
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 20000)
    try {
      const nvdParams = new URLSearchParams({ keywordSearch: query, resultsPerPage: '1' })
      const coverageQuery = `"${query.replaceAll('"', '')}" (vulnerability OR vulnerabilities OR "security flaw" OR breach OR CVE)`
      const newsParams = new URLSearchParams({ query: coverageQuery, mode: 'ArtList', format: 'json', maxrecords: '10', sort: 'HybridRel' })
      const startDate = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000)
      const endDate = new Date()
      const compactDate = (date: Date) => `${date.getUTCFullYear()}${(date.getUTCMonth() + 1).toString().padStart(2, '0')}${date.getUTCDate().toString().padStart(2, '0')}`
      newsParams.set('startdatetime', `${compactDate(startDate)}000000`)
      newsParams.set('enddatetime', `${compactDate(endDate)}235959`)
      const [nvdOutcome, newsOutcome] = await Promise.allSettled([
        fetch(`${API_ROOT}?${nvdParams.toString()}`, { signal: controller.signal }),
        fetch(`/api/news?${newsParams.toString()}`, { signal: controller.signal }),
      ])
      try {
        if (nvdOutcome.status !== 'fulfilled' || !nvdOutcome.value.ok) throw new Error('NVD unavailable')
        const countData = await nvdOutcome.value.json() as { totalResults?: number }
        const total = countData.totalResults || 0
        setSiteTotal(total)
        if (total > 0) {
          const latestParams = new URLSearchParams(nvdParams)
          latestParams.set('resultsPerPage', '20')
          latestParams.set('startIndex', Math.max(0, total - 20).toString())
          const latestResponse = await fetch(`${API_ROOT}?${latestParams}`, { signal: controller.signal })
          if (!latestResponse.ok) throw new Error('NVD unavailable')
          const latestData = await latestResponse.json() as { vulnerabilities?: SearchResult[] }
          setSiteResults((latestData.vulnerabilities || []).sort((a, b) => b.cve.published.localeCompare(a.cve.published)))
        }
      } catch { setSiteNvdUnavailable(true) }
      if (newsOutcome.status === 'fulfilled' && newsOutcome.value.ok) {
        try {
          const newsData = await newsOutcome.value.json() as { articles?: NewsArticle[] }
          setNewsResults(newsData.articles || [])
        } catch {
          setNewsUnavailable(true)
        }
      } else {
        setNewsUnavailable(true)
      }
      setStatus('Search complete')
      const paramsInUrl = new URLSearchParams(window.location.search)
      paramsInUrl.delete('cve')
      paramsInUrl.set('site', query)
      window.history.replaceState(null, '', `${window.location.pathname}?${paramsInUrl.toString()}`)
    } catch (cause) {
      const message = cause instanceof Error && cause.name === 'AbortError'
        ? 'NVD did not respond in time. Check your connection and retry.'
        : cause instanceof Error ? cause.message : 'Something went wrong while searching public references.'
      setError(message)
      setStatus('Source unavailable')
    } finally {
      window.clearTimeout(timeout)
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has('site')) void searchSite(params.get('site') || '')
    else if (params.has('cve')) void lookup(params.get('cve') || '')
  }, [])

  const score = useMemo(() => cve ? metricFor(cve) : undefined, [cve])
  const products = useMemo(() => cve ? productsFor(cve) : [], [cve])
  const productGroups = useMemo(() => {
    const query = productFilter.trim().toLowerCase()
    return products
      .filter((product) => !query || `${product.vendor} ${product.name} ${product.versions.join(' ')}`.toLowerCase().includes(query))
      .sort((a, b) => a.vendor.localeCompare(b.vendor) || a.name.localeCompare(b.name))
  }, [products, productFilter])
  const productVendorCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const product of products) counts.set(product.vendor, (counts.get(product.vendor) || 0) + 1)
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [products])
  const visibleProducts = useMemo(() => activeVendor === 'All vendors' ? productGroups : productGroups.filter((product) => product.vendor === activeVendor), [activeVendor, productGroups])
  const weaknesses = useMemo(() => [...new Set((cve?.weaknesses || []).flatMap((item) => (item.description || []).filter((entry) => entry.lang === 'en').map((entry) => entry.value)))], [cve])
  const referenceHosts = useMemo(() => cve ? uniqueReferenceHosts(cve) : [], [cve])
  const reproductionSources = useMemo<ReproductionSource[]>(() => (cve?.references || []).flatMap((reference) => {
    const tags = reference.tags || []
    const hasExploitTag = tags.some((tag) => tag.toLowerCase() === 'exploit')
    const hasAdvisoryTag = tags.some((tag) => ['vendor advisory', 'third party advisory'].includes(tag.toLowerCase()))
    if (!hasExploitTag && !hasAdvisoryTag) return []
    const kind: ReproductionSource['kind'] = hasExploitTag ? 'PoC reference' : 'Advisory'
    let host = reference.url
    try { host = new URL(reference.url).hostname.replace(/^www\./, '') } catch { /* Keep the source URL readable if it is not a valid URL. */ }
    return [{ url: reference.url, host, kind }]
  }).slice(0, 5), [cve])
  const externalDatabases = useMemo(() => cve ? externalDatabasesFor(cve.id) : [], [cve?.id])
  const disclosureQuery = siteQuery ? `"${siteQuery}" (vulnerability OR "security flaw" OR breach OR CVE)` : ''
  const disclosures = useMemo(() => findDisclosures(siteQuery), [siteQuery])
  const googleDisclosureUrl = disclosureQuery ? `https://www.google.com/search?q=${encodeURIComponent(disclosureQuery)}` : ''
  const bingDisclosureUrl = disclosureQuery ? `https://www.bing.com/search?q=${encodeURIComponent(disclosureQuery)}` : ''

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (searchMode === 'site') void searchSite(input)
    else void lookup(input)
  }

  const copyId = async () => {
    if (!cve) return
    try {
      await navigator.clipboard.writeText(cve.id)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch { setError('Clipboard access is unavailable in this browser.') }
  }

  const copySearchLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopiedLink(true)
      window.setTimeout(() => setCopiedLink(false), 1500)
    } catch { setError('Could not copy the link. Copy it from the address bar instead.') }
  }

  const clearHistory = () => {
    try { localStorage.removeItem(HISTORY_KEY) } catch { /* The visible list still clears for this session. */ }
    setHistory([])
  }

  const switchTheme = (event: MouseEvent<HTMLButtonElement>) => {
    const root = document.documentElement
    const toggleButton = event.currentTarget
    const button = event.currentTarget.getBoundingClientRect()
    const nextTheme = root.dataset.theme === 'dark' ? 'light' : 'dark'
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const transitionDocument = document as Document & { startViewTransition?: (callback: () => void) => { finished: Promise<void> } }
    const generation = ++themeTransitionGeneration.current
    root.style.setProperty('--theme-origin-x', `${button.left + button.width / 2}px`)
    root.style.setProperty('--theme-origin-y', `${button.top + button.height / 2}px`)
    root.classList.remove('theme-bloom')
    void root.offsetWidth
    root.classList.add('theme-bloom')
    toggleButton.classList.remove('is-switching')
    if (!prefersReducedMotion) {
      void toggleButton.offsetWidth
      toggleButton.classList.add('is-switching')
    }
    window.clearTimeout(themeTimer.current)
    const finishTransition = () => {
      if (generation !== themeTransitionGeneration.current) return
      window.clearTimeout(themeTimer.current)
      root.classList.remove('theme-bloom')
      toggleButton.classList.remove('is-switching')
    }
    themeTimer.current = window.setTimeout(finishTransition, 760)
    if (!prefersReducedMotion && transitionDocument.startViewTransition) {
      const transition = transitionDocument.startViewTransition(() => {
        root.dataset.theme = nextTheme
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', nextTheme === 'dark' ? '#111210' : '#ffffff')
        flushSync(() => setTheme(nextTheme))
      })
      void transition.finished.then(finishTransition, finishTransition)
    } else {
      setTheme(nextTheme)
    }
  }

  return (
    <div className="app-shell">
      <aside className="history-rail" aria-label="Recent CVE lookups">
        <a className="brand" href="/" aria-label="PetalPatch home">
          <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 28 28" fill="none"><path d="M14 13.6C8.7 13.2 7.2 8.4 9.4 6.1c2.5-2.5 5.7.2 4.6 7.5Z"/><path d="M14.4 14C14 8.7 18.8 7.2 21.1 9.4c2.5 2.5-.2 5.7-7.5 4.6Z"/><path d="M14 14.4c5.3-.4 6.8 4.4 4.6 6.7-2.5 2.5-5.7-.2-4.6-7.5Z"/><path d="M13.6 14c.4 5.3-4.4 6.8-6.7 4.6-2.5-2.5.2-5.7 7.5-4.6Z"/><circle cx="14" cy="14" r="1.5"/></svg></span>
          <span className="brand-name">Petal<b>Patch</b></span>
        </a>
        <div className="rail-section">
          <div className="rail-heading"><span>Recent lookups</span><span className="rail-count">{history.length.toString().padStart(2, '0')}</span></div>
          {history.length ? <div className="history-list">
            {history.map((item, index) => <button className={`history-item ${cve?.id === item.id ? 'selected' : ''}`} key={item.id} onClick={() => { setInput(item.id); void lookup(item.id) }}>
              <span className={`history-line line-${index % 4}`} />
              <span className="history-copy"><b>{item.id}</b><small>{item.description.slice(0, 60)}{item.description.length > 60 ? '…' : ''}</small></span>
            </button>)}
          </div> : <p className="history-empty">Your lookups appear here on this device.</p>}
          {!!history.length && <button className="clear-history" onClick={clearHistory}>Clear history</button>}
        </div>
        <div className="rail-bottom"><span className="rail-live"><i /> NVD public data</span><span className="rail-version">PETALPATCH / CVE</span></div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div className="breadcrumbs"><span>Research</span><span className="crumb-slash">/</span><span className="crumb-current">{searchMode === 'site' ? 'Site search' : 'CVE lookup'}</span></div>
          <div className="topbar-actions"><div className="topbar-status"><span className={`status-mark ${loading ? 'is-loading' : error ? 'is-error' : 'is-ready'}`} />{status}</div><button className="theme-toggle" type="button" onClick={switchTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={15} /><span>{theme === 'dark' ? 'Light' : 'Dark'}</span><span className="theme-flower" aria-hidden="true"><svg viewBox="0 0 28 28" fill="none"><path d="M14 13.6C8.7 13.2 7.2 8.4 9.4 6.1c2.5-2.5 5.7.2 4.6 7.5Z"/><path d="M14.4 14C14 8.7 18.8 7.2 21.1 9.4c2.5 2.5-.2 5.7-7.5 4.6Z"/><path d="M14 14.4c5.3-.4 6.8 4.4 4.6 6.7-2.5 2.5-5.7-.2-4.6-7.5Z"/><path d="M13.6 14c.4 5.3-4.4 6.8-6.7 4.6-2.5-2.5.2-5.7 7.5-4.6Z"/><circle cx="14" cy="14" r="1.5"/></svg></span></button></div>
        </header>

        <section className="search-zone" aria-labelledby="page-title">
          <div className="search-heading">
            <div className="heading-copy"><h1 id="page-title">{searchMode === 'site' ? 'Search by site.' : 'Find a CVE.'}</h1></div>
            <p>{searchMode === 'site' ? <>Find CVE records that mention a site or product.<br />A mention does not confirm it was found there.</> : <>Look up the record. Follow its sources.<br />Know what the record leaves out.</>}</p>
          </div>
          <div className="search-modes" role="group" aria-label="Search type">
            <button type="button" className={searchMode === 'cve' ? 'active' : ''} onClick={() => { setSearchMode('cve'); setError(''); setSiteResults([]); setInput(cve?.id || '') }}>CVE ID</button>
            <button type="button" className={searchMode === 'site' ? 'active' : ''} onClick={() => { setSearchMode('site'); setError(''); setCve(undefined); setInput(siteQuery) }}>Site or product</button>
          </div>
          <form className="search-form" onSubmit={submit}>
            <label className="search-input-wrap" htmlFor="cve-search"><Icon name="search" size={19} /><span className="sr-only">{searchMode === 'site' ? 'Site name, product, or domain' : 'CVE identifier'}</span><input id="cve-search" value={input} onChange={(event) => setInput(event.target.value)} placeholder={searchMode === 'site' ? 'example.com or product name' : 'CVE-2024-12345'} autoComplete="off" spellCheck={false} /></label>
            {input && <button className="clear-input" type="button" aria-label="Clear search" onClick={() => setInput('')}><Icon name="close" size={17} /></button>}
            <button className="search-button" type="submit" disabled={loading}><span>{loading ? 'Searching' : searchMode === 'site' ? 'Search site' : 'Search CVE'}</span><Icon name={loading ? 'refresh' : 'arrow'} size={17} /></button>
          </form>
          <div className="search-meta"><span>{searchMode === 'site' ? 'Try' : 'Example'}</span><button type="button" onClick={() => searchMode === 'site' ? (setInput('wordpress.org'), void searchSite('wordpress.org')) : (setInput(EXAMPLE_CVE), void lookup(EXAMPLE_CVE))}>{searchMode === 'site' ? 'wordpress.org' : EXAMPLE_CVE} <Icon name="arrow" size={13} /></button><span className="meta-divider" /><span>Source: NIST National Vulnerability Database</span></div>
        </section>

        {error && <div className="error-banner" role="alert"><span className="error-glyph">!</span><span>{error}</span><button type="button" onClick={() => searchMode === 'site' ? void searchSite(input) : void lookup(input)}>Try again</button></div>}

        {loading && !cve && searchMode === 'cve' && <section className="loading-state" aria-live="polite"><div className="loading-rail"><span /></div><p>Opening the source record…</p></section>}
        {loading && searchMode === 'site' && <section className="loading-state" aria-live="polite"><div className="loading-rail"><span /></div><p>Searching NVD for matching CVE records…</p></section>}

        {searchMode === 'site' && !loading && !error && <section className="site-results" aria-live="polite">
          <div className="site-results-heading"><div><h2>{siteQuery ? `Results for “${siteQuery}”` : 'Search a site or product'}</h2></div>{siteQuery && <span className="site-total">{siteTotal.toLocaleString()} public records</span>}</div>
          {!!disclosures.length && <div className="coverage-section disclosure-section"><div className="site-results-heading coverage-heading"><h2>Public disclosures</h2><span className="site-total">Curated sources</span></div><p className="match-disclaimer">Researcher reports may not have a CVE ID. Claims and responses are attributed to their sources.</p>{disclosures.map((entry) => <div className="disclosure-entry" key={entry.url}><a className="news-result-row" href={entry.url} target="_blank" rel="noreferrer"><span className="result-main"><b>{entry.title}</b><span>{entry.publisher} · {formatDate(entry.date)} · Researcher report</span></span><Icon name="external" size={15} /></a><p className="section-empty">{entry.summary}</p>{entry.contextUrl && <a className="all-references" href={entry.contextUrl} target="_blank" rel="noreferrer">Read independent coverage <Icon name="external" size={13} /></a>}</div>)}</div>}
          {siteQuery && <p className="match-disclaimer">NVD records mention your search term in searchable content. They do not prove the vulnerability was discovered, attempted, or exploited on that domain.</p>}
          {siteQuery && siteResults.length === 0 && <div className="no-match-note"><p>{siteNvdUnavailable ? <b>NVD is temporarily unavailable.</b> : <b>No NVD CVE records matched this term.</b>} Website disclosures may be published without a CVE ID or indexed elsewhere.</p><div className="web-search-links"><span>Search public reporting</span><a href={googleDisclosureUrl} target="_blank" rel="noreferrer">Google <Icon name="external" size={13} /></a><a href={bingDisclosureUrl} target="_blank" rel="noreferrer">Bing <Icon name="external" size={13} /></a></div></div>}
          {siteResults.map(({ cve: record }) => {
            const recordScore = metricFor(record)
            return <button className="site-result-row" key={record.id} onClick={() => { setInput(record.id); void lookup(record.id) }}>
              <span className="result-main"><b>{record.id}</b><span>{getDescription(record)}</span></span>
              <span className="result-meta"><small>{formatDate(record.published)}</small>{recordScore && <b className={`severity severity-${recordScore.baseSeverity.toLowerCase()}`}>{recordScore.baseSeverity} · {recordScore.baseScore.toFixed(1)}</b>}<Icon name="arrow" size={16} /></span>
            </button>
          })}
          {siteTotal > siteResults.length && <p className="result-cap">Showing the newest {siteResults.length} matches from {siteTotal.toLocaleString()}. Refine the term for a narrower search.</p>}
          {siteQuery && <div className="coverage-section"><div className="site-results-heading coverage-heading"><div><h2>Public reporting</h2></div><span className="site-total">GDELT · Past 6 months</span></div><p className="match-disclaimer">News articles can describe disclosures without a CVE ID. Coverage is a lead for research, not validation of the claims.</p>{newsUnavailable && <p className="section-empty">The news index is temporarily unavailable. Search the wider web below.</p>}{!newsUnavailable && newsResults.length === 0 && <p className="section-empty">No matching news coverage found in this index.</p>}{newsResults.map((article) => <a className="news-result-row" key={article.url} href={article.url} target="_blank" rel="noreferrer"><span className="result-main"><b>{article.title}</b><span>{article.domain} · {formatNewsDate(article.seendate)}</span></span><Icon name="external" size={15} /></a>)}{siteResults.length > 0 && <div className="web-search-links"><span>Search wider coverage</span><a href={googleDisclosureUrl} target="_blank" rel="noreferrer">Google <Icon name="external" size={13} /></a><a href={bingDisclosureUrl} target="_blank" rel="noreferrer">Bing <Icon name="external" size={13} /></a></div>}</div>}
        </section>}

        {!loading && !cve && !error && searchMode === 'cve' && <section className="empty-report"><div className="empty-index">— — —</div><h2>Start with a CVE ID</h2><p>Enter an identifier above to open its public record and supporting references.</p></section>}

        {cve && <article className="report" aria-label={`Report for ${cve.id}`}>
          <div className="report-main">
            <div className="report-title-row"><div className="report-identity"><h2>{cve.id}</h2>{score && <span className={`severity-stamp severity-${score.baseSeverity.toLowerCase()}`}><span className="stamp-label">CVSS {score.version}</span>{score.baseSeverity} <b>{score.baseScore.toFixed(1)}</b></span>}{cve.vulnStatus && <span className="record-state">{cve.vulnStatus}</span>}</div><div className="report-actions"><button className="icon-button" title={copied ? 'Copied' : 'Copy CVE ID'} aria-label={copied ? 'Copied CVE ID' : 'Copy CVE ID'} onClick={copyId}><Icon name="copy" size={17} /><span>{copied ? 'Copied' : 'Copy ID'}</span></button><button className="icon-button" title={copiedLink ? 'Copied search link' : 'Copy search link'} aria-label={copiedLink ? 'Copied search link' : 'Copy search link'} onClick={copySearchLink}><Icon name="copy" size={17} /><span>{copiedLink ? 'Link copied' : 'Copy link'}</span></button><a className="source-link" href={`https://nvd.nist.gov/vuln/detail/${cve.id}`} target="_blank" rel="noreferrer">Open NVD <Icon name="external" size={15} /></a></div></div>
            <p className="description">{getDescription(cve)}</p>
            <div className="data-rail" aria-label="CVE summary">
              <div className="data-point"><span className="data-label">PUBLISHED</span><b>{formatDate(cve.published)}</b></div>
              <div className="data-point"><span className="data-label">REPORTING SOURCE</span><b>{cve.sourceIdentifier || 'Not provided'}</b><small>Source listed in the record</small></div>
              <div className="data-point"><span className="data-label">LAST UPDATED</span><b>{formatDate(cve.lastModified)}</b></div>
              <div className="data-point"><span className="data-label">ASSESSMENT</span><b>{score ? `${score.baseSeverity} · ${score.baseScore.toFixed(1)}` : 'Not assessed'}</b><small>{score ? `CVSS ${score.version}` : 'No NVD score available'}</small></div>
            </div>

            <section className="report-section ubuntu-section" aria-label="Ubuntu security information">
              <div className="section-title"><span className="section-rail rail-blue" /><h3>Ubuntu Security</h3><span className="ubuntu-preview-label">Public API · preview</span><a className="ubuntu-record-link" href={`${UBUNTU_API_ROOT}/${encodeURIComponent(cve.id)}`} target="_blank" rel="noreferrer">Open record <Icon name="external" size={13} /></a></div>
              {ubuntuLoading && <p className="section-empty" aria-live="polite">Checking Ubuntu’s package tracker…</p>}
              {ubuntuUnavailable && <p className="section-empty">Ubuntu’s tracker did not return a record just now. <a href={`${UBUNTU_API_ROOT}/${encodeURIComponent(cve.id)}`} target="_blank" rel="noreferrer">Try the Ubuntu record directly</a>.</p>}
              {ubuntuRecord && <>
                <p className="ubuntu-note">Ubuntu tracks package impact and fixes separately from NVD. Statuses below apply to Ubuntu releases and packages; this overview shows up to five packages and eight release entries per package.</p>
                <div className="ubuntu-facts"><span><small>TRACKER STATUS</small><b>{ubuntuRecord.status || 'Not provided'}</b></span><span><small>UBUNTU PRIORITY</small><b>{ubuntuRecord.priority || 'Not provided'}</b></span>{typeof ubuntuRecord.cvss3 === 'number' && <span><small>UBUNTU CVSS 3</small><b>{ubuntuRecord.cvss3.toFixed(1)}</b></span>}{ubuntuRecord.updated_at && <span><small>TRACKER UPDATED</small><b>{formatDate(ubuntuRecord.updated_at)}</b></span>}</div>
                {ubuntuRecord.packages?.length ? <div className="ubuntu-packages">{ubuntuRecord.packages.slice(0, 5).map((pkg) => <div className="ubuntu-package" key={pkg.name}><b>{pkg.name}</b><div>{(pkg.statuses || []).slice(0, 8).map((status) => <span className="ubuntu-status" key={`${pkg.name}-${status.release_codename}`}><strong>{status.release_codename}</strong>{status.status.replaceAll('-', ' ')}{status.description && <small>{status.description}</small>}</span>)}</div></div>)}</div> : <p className="section-empty">Ubuntu has no package-level statuses listed for this CVE.</p>}
                {!!ubuntuRecord.notices_ids?.length && <div className="ubuntu-notices"><span>Ubuntu security notices</span>{ubuntuRecord.notices_ids.slice(0, 4).map((notice) => <a key={notice} href={`https://ubuntu.com/security/notices/${encodeURIComponent(notice)}`} target="_blank" rel="noreferrer">{notice} <Icon name="external" size={12} /></a>)}</div>}
              </>}
              <small className="ubuntu-api-note">Ubuntu labels this JSON API as work in progress; verify time-sensitive package status on its official record.</small>
            </section>

            <section className="report-section affected-section">
              <div className="section-title"><span className="section-rail" /><h3>Affected products</h3><span className="section-count">{products.length.toString().padStart(2, '0')}</span></div>
              {products.length ? <>
                <div className="product-index-bar"><span>{productFilter ? `${productGroups.length} matching products` : `${products.length} products · ${productVendorCounts.length} vendors`}</span><label className="product-filter"><Icon name="search" size={14} /><span className="sr-only">Filter affected products</span><input value={productFilter} onChange={(event) => { setProductFilter(event.target.value); setActiveVendor('All vendors'); setProductsExpanded(false) }} placeholder="Find a product or vendor" /></label></div>
                {productGroups.length ? <>
                  <nav className="vendor-rail" aria-label="Filter affected products by vendor">
                    <button className="vendor-filter" type="button" aria-pressed={activeVendor === 'All vendors'} onClick={() => { setActiveVendor('All vendors'); setProductsExpanded(false) }}><span>All vendors</span><small>{productFilter ? productGroups.length : products.length}</small></button>
                    {productVendorCounts.map(([vendor, count]) => <button className="vendor-filter" type="button" key={vendor} aria-pressed={activeVendor === vendor} onClick={() => { setActiveVendor(vendor); setProductsExpanded(false) }}><span>{vendor}</span><small>{productFilter ? productGroups.filter((product) => product.vendor === vendor).length : count}</small></button>)}
                  </nav>
                  {visibleProducts.length ? <>
                    <div className="product-catalog">{visibleProducts.slice(0, productsExpanded ? visibleProducts.length : 4).map((product) => <div className="product-entry" key={`${product.vendor}-${product.name}`}><div className="product-entry-heading"><b>{product.name}</b><span>{product.vendor}</span></div><div className="product-entry-versions">{product.versions.length ? <>{product.versions.slice(0, 2).join(' · ')}{product.versions.length > 2 && <span className="version-extra"> +{product.versions.length - 2} more</span>}</> : 'Version details not listed'}</div></div>)}</div>
                    {visibleProducts.length > 4 && <button className={`product-expand${productsExpanded ? ' is-expanded' : ''}`} type="button" onClick={() => setProductsExpanded((expanded) => !expanded)}>{productsExpanded ? 'Show fewer products' : `Show all ${visibleProducts.length} ${activeVendor === 'All vendors' ? 'products' : `from ${activeVendor}`}`}<Icon name="arrow" size={14} /></button>}
                  </> : <p className="section-empty">No products match “{productFilter}” for this vendor.</p>}
                </> : <p className="section-empty">No products match “{productFilter}”.</p>}
              </> : <p className="section-empty">No affected product details are listed in this NVD record.</p>}
            </section>

            <section className="report-section reproduction-section">
              <div className="section-title"><span className="section-rail" /><h3>Reproduce in a lab</h3><span className="repro-source-count">{reproductionSources.length ? `${reproductionSources.length} sourced links` : 'source-led'}</span></div>
              <p className="reproduction-note">Use a disposable, isolated environment and a listed affected version. Follow the setup and verification steps in a source below; never test a public or third-party system.</p>
              <div className="reproduction-steps" aria-label="Safe lab workflow"><span><b>01</b> Match product and version</span><span><b>02</b> Isolate a disposable lab</span><span><b>03</b> Verify using the source guide</span></div>
              {reproductionSources.length ? <div className="reproduction-sources" aria-label="NVD-tagged reproduction sources">{reproductionSources.map((source) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer"><span><b>{source.kind}</b><small>{source.host}</small></span><Icon name="external" size={13} /></a>)}</div> : <p className="section-empty">NVD has no exploit or advisory-tagged reference for this CVE. <a href={`https://nvd.nist.gov/vuln/detail/${cve.id}`} target="_blank" rel="noreferrer">Review the full source record</a>.</p>}
              <small className="reproduction-caveat">References are tagged by NVD; PetalPatch does not validate proof-of-concept code.</small>
            </section>

            <section className="report-section">
              <div className="section-title"><span className="section-rail rail-blue" /><h3>Weakness classification</h3></div>
              {weaknesses.length ? <div className="tag-list">{weaknesses.map((weakness) => <span className="weakness-tag" key={weakness}>{weakness.startsWith('CWE-') ? weakness : `CWE · ${weakness}`}</span>)}</div> : <p className="section-empty">No weakness classification is provided.</p>}
            </section>
          </div>

          <aside className="report-side">
            <section className="side-block domain-block">
              <div className="side-label"><span className="side-line" /> DISCOVERY DOMAIN</div>
              <div className="unknown-state"><span className="unknown-mark">?</span><p>Not stated in<br />this CVE record</p></div>
              <small className="side-note">A CVE may describe an affected product without naming the website or domain where it was discovered or tested.</small>
            </section>
            <section className="side-block database-block">
              <div className="side-label"><span className="side-line side-line-muted" /> MORE PUBLIC SOURCES</div>
              <div className="database-list">{externalDatabases.map((source) => <a className="database-link" key={source.name} href={source.url} target="_blank" rel="noreferrer"><span><b>{source.name}</b><small>{source.detail}</small></span><Icon name="external" size={13} /></a>)}</div>
              <small className="side-note">These sources have separate coverage and may not contain a matching entry.</small>
            </section>
            <section className="side-block">
              <div className="side-label"><span className="side-line side-line-muted" /> REFERENCE DOMAINS <span className="ref-count">{referenceHosts.length.toString().padStart(2, '0')}</span></div>
              {referenceHosts.length ? <ul className="domain-list">{referenceHosts.map((host) => <li key={host}><span className="domain-tick" />{host}</li>)}</ul> : <p className="side-empty">No reference links listed.</p>}
              <small className="side-note">These are domains linked as references, not confirmed discovery or attack locations.</small>
            </section>
            <section className="side-block references-block">
              <div className="side-label"><span className="side-line side-line-dim" /> SOURCE REFERENCES <span className="ref-count">{(cve.references || []).length.toString().padStart(2, '0')}</span></div>
              {(cve.references || []).slice(0, 6).map((reference, index) => <a className="reference-link" href={reference.url} target="_blank" rel="noreferrer" key={`${reference.url}-${index}`}><span>{(reference.tags || []).find((tag) => tag !== 'Third Party Advisory') || 'Reference'}</span><Icon name="external" size={13} /></a>)}
              {!(cve.references || []).length && <p className="side-empty">No references listed.</p>}
              {(cve.references || []).length > 6 && <a className="all-references" href={`https://nvd.nist.gov/vuln/detail/${cve.id}`} target="_blank" rel="noreferrer">View all {cve.references?.length} references <Icon name="arrow" size={13} /></a>}
            </section>
          </aside>
        </article>}

        <footer className="page-footer"><div><Icon name="shield" size={15} /><span>Public source data. Verify before acting.</span></div><span>Record fields reflect what NVD provides; missing details stay unfilled.<span className="footer-credit">Made by <a href="https://github.com/ashyyhere" target="_blank" rel="noreferrer">ashyyhere</a> with &lt;3</span></span></footer>
      </main>
    </div>
  )
}

export default App
