import { MS } from './lang/ms'
import { ID } from './lang/id'
import { ZH } from './lang/zh'

// i18n ringan. Kunci = teks Inggeris tepat seperti dalam UI.
// Dua laluan:
//  1) t('Teks')   — dipanggil terus dalam JSX untuk shell (tab, toolbar…) — kekal seperti dulu.
//  2) penterjemah DOM (installDomTranslator) — menterjemah teks/atribut (title, placeholder, aria-label) SEMUA panel dan mesej
//     status secara automatik berdasarkan kamus yang sama, termasuk corak mesej dinamik ("Added: X"). Teks tanpa terjemahan
//     kekal Inggeris.
// Setiap pek bahasa: { exact: { 'English': 'Terjemahan' }, patterns: [[RegExp, 'templat dengan $1']] }.
const PACKS = { ms: MS, id: ID, zh: ZH }
export const LANGS = [['en', 'English'], ['ms', 'Bahasa Melayu'], ['id', 'Bahasa Indonesia'], ['zh', '中文（简体）']]
export const HTML_LANG = { en: 'en', ms: 'ms', id: 'id', zh: 'zh-CN' }

// Terjemah satu rentetan: padanan tepat → tanpa simbol awalan (emoji/ikon) dan tanda baca hujung → corak dinamik.
export function translateString(lang, s) {
  const pack = PACKS[lang]
  if (!pack || typeof s !== 'string') return s
  const lead = s.match(/^\s*/)[0]
  const trail = s.match(/\s*$/)[0]
  const core = s.trim()
  if (!core) return s
  const hit = lookup(pack, core)
  return hit == null ? s : lead + hit + trail
}

function lookup(pack, core) {
  if (pack.exact[core] !== undefined) return pack.exact[core]
  // buang simbol/emoji awalan dan "…"/":"/"." hujung: "🔌 Connect USB (HID)" → "Connect USB (HID)"
  const m = core.match(/^([^\p{L}\p{N}(]*)(.*?)([\s….:：]*)$/su)
  if (m && m[2] && (m[1] || m[3])) {
    const inner = pack.exact[m[2]]
    if (inner !== undefined) return m[1] + inner + m[3]
  }
  for (const [re, tpl] of pack.patterns || []) {
    const r = core.match(re)
    if (r) return core.replace(re, tpl)
  }
  return null
}

export function makeT(lang) {
  const pack = PACKS[lang]
  return (s) => (pack && pack.exact[s]) || s
}

const ATTRS = ['title', 'placeholder', 'aria-label']
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'KBD', 'PRE'])

// Pasang penterjemah DOM untuk `lang`. Mengembalikan fungsi pembersih yang MEMULIHKAN teks Inggeris asal (tukar bahasa tanpa muat semula).
export function installDomTranslator(lang, root = document.body) {
  if (!PACKS[lang] || !root) return () => {}
  const textOrig = new Map() // Text node → [asalInggeris, hasilTerjemah]
  const attrOrig = new Map() // Element → { attr: [asal, hasil] }

  const skipped = (el) => !el || SKIP.has(el.tagName) || !!(el.closest && el.closest('[data-no-translate]'))

  const doText = (node) => {
    if (skipped(node.parentElement)) return
    const cur = node.nodeValue
    const prev = textOrig.get(node)
    if (prev && prev[1] === cur) return // nilai ini hasil kita sendiri
    const out = translateString(lang, cur)
    if (out !== cur) {
      textOrig.set(node, [cur, out])
      node.nodeValue = out
    } else if (prev) {
      textOrig.delete(node) // React menulis teks baharu yang tiada terjemahan
    }
  }
  const doAttrs = (el) => {
    if (skipped(el)) return
    for (const a of ATTRS) {
      const cur = el.getAttribute(a)
      if (cur == null) continue
      const rec = attrOrig.get(el)
      const prev = rec && rec[a]
      if (prev && prev[1] === cur) continue
      const out = translateString(lang, cur)
      if (out !== cur) {
        const next = rec || {}
        next[a] = [cur, out]
        attrOrig.set(el, next)
        el.setAttribute(a, out)
      } else if (prev) {
        delete rec[a]
      }
    }
  }
  const walk = (node) => {
    if (node.nodeType === 3) { doText(node); return }
    if (node.nodeType !== 1) return
    if (skipped(node)) return
    doAttrs(node)
    // FILTER_REJECT membuang keseluruhan subpokok (script/style/code/…, atau [data-no-translate])
    const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (n.nodeType === 1 && (SKIP.has(n.tagName) || n.hasAttribute('data-no-translate')) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    })
    let n = tw.nextNode()
    while (n) {
      if (n.nodeType === 3) doText(n)
      else doAttrs(n)
      n = tw.nextNode()
    }
  }

  let pending = []
  let scheduled = false
  const flush = () => {
    scheduled = false
    const batch = pending
    pending = []
    obs.disconnect() // elak mutasi kita sendiri mencetuskan gelung
    try {
      for (const m of batch) {
        if (m.type === 'childList') m.addedNodes.forEach(walk)
        else if (m.type === 'characterData') doText(m.target)
        else if (m.type === 'attributes') doAttrs(m.target)
      }
    } finally {
      obs.observe(root, OPTS)
    }
  }
  const OPTS = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS }
  const obs = new MutationObserver((muts) => {
    pending.push(...muts)
    if (!scheduled) { scheduled = true; queueMicrotask(flush) }
  })

  obs.disconnect()
  try { walk(root) } finally { obs.observe(root, OPTS) }

  return () => {
    obs.disconnect()
    for (const [node, [orig, out]] of textOrig) if (node.isConnected && node.nodeValue === out) node.nodeValue = orig
    for (const [el, rec] of attrOrig) {
      if (!el.isConnected) continue
      for (const a of Object.keys(rec)) if (el.getAttribute(a) === rec[a][1]) el.setAttribute(a, rec[a][0])
    }
    textOrig.clear()
    attrOrig.clear()
  }
}
