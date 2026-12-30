import type { LookupOptions } from 'node:dns'
import { Resolver } from 'node:dns/promises'
import { type LookupFunction, isIP } from 'node:net'
import { type IncomingMessage, get as http } from 'node:http'
import { get as https } from 'node:https'
import ipaddr from 'ipaddr.js'
import { parseHTML } from 'linkedom'
import { Readability } from '@mozilla/readability'

const maxBytes = 2_000_000
const resolver = new Resolver({ timeout: 2000, tries: 1 })
type Page = { redirect: string } | { html: string }
type Get = (url: URL, address: string, signal: AbortSignal) => Promise<Page>

// Never let the HTTP client resolve the host a second time, including on redirects.
const get: Get = (url: URL, address: string, signal: AbortSignal) =>
  new Promise((resolve: (page: Page) => void, reject: (reason?: unknown) => void) => {
    const request = url.protocol === 'https:' ? https : http
    request(
      url,
      {
        signal,
        agent: false,
        family: 4,
        lookup: (_host: string, _options: LookupOptions, done: Parameters<LookupFunction>[2]) =>
          done(null, address, 4),
        headers: {
          Accept: 'text/html',
          'Accept-Encoding': 'identity',
          'User-Agent': 'Mneme article reader',
        },
      },
      (res: IncomingMessage) => {
        const status = res.statusCode || 0
        const type = res.headers['content-type'] || ''
        const location = res.headers.location
        res.on('error', reject)
        if ([301, 302, 303, 307, 308].includes(status) && location) {
          resolve({ redirect: location })
          res.destroy()
          return
        }
        if (
          status !== 200 ||
          !/^text\/html(?:;|$)/i.test(type) ||
          Number(res.headers['content-length']) > maxBytes ||
          (res.headers['content-encoding'] || 'identity') !== 'identity'
        ) {
          reject(Error('Article unavailable'))
          res.destroy()
          return
        }
        const chunks: Buffer[] = []
        let length = 0
        res.on('data', (chunk: Buffer) => {
          length += chunk.length
          if (length > maxBytes) res.destroy(Error('Article too large'))
          else chunks.push(chunk)
        })
        res.on('end', () => {
          try {
            const encoding = /charset=["']?([a-z0-9_-]+)/i.exec(type)?.[1] || 'utf-8'
            resolve({ html: new TextDecoder(encoding).decode(Buffer.concat(chunks)) })
          } catch {
            reject(Error('Unsupported article encoding'))
          }
        })
      },
    ).on('error', reject)
  })

export async function article(
  link: string,
  transport: Get = get,
  resolve: (host: string) => Promise<string[]> = (host: string) => resolver.resolve4(host),
  guard: () => Promise<void> = async () => {},
) {
  let url = new URL(link)
  const signal = AbortSignal.timeout(10000)
  for (let hops = 0; hops <= 3; hops++) {
    const host = url.hostname.replace(/\.$/, '')
    if (
      url.href.length > 4096 ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.port ||
      url.username ||
      url.password ||
      !host.includes('.') ||
      isIP(host) ||
      /(?:^|\.)(?:local|localhost|internal|home|lan|onion)$/i.test(host)
    )
      throw Error('Unsafe article URL')
    await guard()
    const addresses = await resolve(host)
    if (
      !addresses.length ||
      !addresses.every((a: string) => isIP(a) === 4 && ipaddr.parse(a).range() === 'unicast')
    )
      throw Error('Unsafe article address')
    await guard()
    signal.throwIfAborted()
    const result = await transport(url, addresses[0], signal)
    if ('redirect' in result) {
      const next = new URL(result.redirect, url)
      if (url.protocol === 'https:' && next.protocol !== 'https:') throw Error('Unsafe redirect')
      url = next
      continue
    }
    return readArticle(result.html, url)
  }
  throw Error('Too many redirects')
}

function readArticle(html: string, url: URL) {
  const { document } = parseHTML(html)
  document
    .querySelectorAll('base, iframe, form, nav, footer, aside, [hidden]')
    .forEach((el: Element) => el.remove())
  const date = document.querySelector('meta[property="article:published_time"]')?.getAttribute('content')
  const author = document.querySelector('meta[name="author"]')?.getAttribute('content')
  Object.defineProperty(document, 'baseURI', { value: url.href })
  Object.defineProperty(document, 'documentURI', { value: url.href })
  const data = new Readability(document, {
    maxElemsToParse: 20000,
    serializer: (node: Node) => {
      const root = node as Element
      root.querySelectorAll('br').forEach((el: Element) => el.replaceWith('\n'))
      root.querySelectorAll('td,th').forEach((el: Element) => el.append('\t'))
      root
        .querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,pre,tr,div')
        .forEach((el: Element) => el.append('\n\n'))
      return root.textContent || ''
    },
  }).parse()
  const text = data?.content?.replace(/\n\s*\n/g, '\n\n').trim()
  if (!text || text.length < 100) throw Error('No readable article')
  return {
    title: (data?.title || url.hostname).slice(0, 500),
    url: url.href,
    author: (data?.byline || author)?.slice(0, 500),
    published: (data?.publishedTime || date)?.slice(0, 200),
    text,
  }
}
