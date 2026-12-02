import { Children, createContext, memo, useContext, useId, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileReference, webLink, type WorkspaceReference } from '../../../shared/transcript-links'
import { CopyCodexText } from './desktop'

type LinkActions = {
  onFile: (reference: WorkspaceReference) => void
  onWeb: (url: string) => void
}
const Links = createContext<(LinkActions & { inLink?: boolean }) | null>(null)
const plugins = [remarkGfm]
const fileTokens = /Workspace file: ("(?:[^"\\]|\\.)+")|(?:^|[\s(])([\w.@~+/-]+(?::\d+(?::\d+)?|#L\d+))(?=$|[\s).,;!?])/giu

function FileLink({ reference, children }: { reference: WorkspaceReference; children: ReactNode }) {
  const actions = useContext(Links)
  return <button type="button" className="transcript-link" onClick={() => actions?.onFile(reference)}>{children}</button>
}

function ReferenceText({ children }: { children: ReactNode }) {
  return Children.map(children, (child) => typeof child === 'string' ? <TextWithLinks text={child} /> : child)
}

function TextWithLinks({ text }: { text: string }) {
  if (useContext(Links)?.inLink) return text
  const parts: ReactNode[] = []
  let start = 0
  for (const match of text.matchAll(fileTokens)) {
    const token = match[1] ?? match[2]
    const index = match.index + match[0].lastIndexOf(token)
    let target = token
    if (match[1]) {
      try { target = JSON.parse(token) as string } catch { continue }
    }
    const reference = fileReference(target, match[1] ? 'link' : 'code')
    if (!reference) continue
    parts.push(text.slice(start, index), <FileLink key={index} reference={reference}>{token}</FileLink>)
    start = index + token.length
  }
  return parts.length ? [...parts, text.slice(start)] : text
}

const components: Components = {
  a: function TranscriptLink({ href, children }) {
    const actions = useContext(Links)
    const label = <Links.Provider value={actions && { ...actions, inLink: true }}>{children}</Links.Provider>
    if (!href) return label
    if (href.startsWith('#')) return <a href={href} onClick={(event) => {
      event.preventDefault()
      const container = event.currentTarget.closest('.transcript-markdown')
      container?.querySelector('#' + CSS.escape(href.slice(1)))?.scrollIntoView({ block: 'nearest' })
    }}>{label}</a>
    const url = webLink(href)
    if (url) return <a href={url} onClick={(event) => {
      event.preventDefault()
      actions?.onWeb(url)
    }}>{label}</a>
    const reference = fileReference(href, 'link')
    return reference ? <FileLink reference={reference}>{label}</FileLink> : label
  },
  code: function InlineCode({ children }) {
    const blocked = useContext(Links)?.inLink
    const reference = !blocked && typeof children === 'string' ? fileReference(children, 'code') : null
    return <code>{reference ? <FileLink reference={reference}>{children}</FileLink> : children}</code>
  },
  pre: function CodeBlock({ node, children }) {
    const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code')
    if (code?.type !== 'element') return <pre>{children}</pre>
    const text = code.children.flatMap((child) => child.type === 'text' ? [child.value] : []).join('').replace(/\n$/u, '')
    const classes = code.properties.className
    const tag = Array.isArray(classes) ? classes.find((value) => typeof value === 'string' && value.startsWith('language-')) : null
    return <div className="transcript-code">
      <header data-search-ignore>
        <span>{typeof tag === 'string' ? tag.slice('language-'.length) : 'Code'}</span>
        <CopyCodexText text={text} label="Copy code" success="Copied." />
      </header>
      <pre><code>{text}</code></pre>
    </div>
  },
  p: ({ children }) => <p><ReferenceText>{children}</ReferenceText></p>,
  li: ({ children, className }) => <li className={className}><ReferenceText>{children}</ReferenceText></li>,
  td: ({ children, style }) => <td style={style}><ReferenceText>{children}</ReferenceText></td>,
  img: ({ alt }) => <span>{alt || 'Image'}</span>
}

export const TranscriptMarkdown = memo(function TranscriptMarkdown({ text, onFile, onWeb }: LinkActions & { text: string }) {
  const anchorPrefix = useId()
  return <Links.Provider value={{ onFile, onWeb }}>
    <div className="transcript-markdown" data-search-content>
      <Markdown remarkPlugins={plugins} remarkRehypeOptions={{ clobberPrefix: 'transcript-' + anchorPrefix + '-' }}
        components={components} skipHtml
        urlTransform={(url, attribute) => attribute === 'href' &&
          (url.startsWith('#') || webLink(url) || fileReference(url, 'link')) ? url : ''}>
        {text}
      </Markdown>
    </div>
  </Links.Provider>
})
