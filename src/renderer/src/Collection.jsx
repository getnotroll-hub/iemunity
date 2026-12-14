import React, { useMemo, useState } from 'react'
import { suggestTags } from './Stats'

export const PRESET_TAGS = ['Neutral', 'Warm', 'Bassy', 'Bright', 'V-shape', 'Vocal-forward', 'Dark', 'Daily', 'Gym', 'Studio']

function Stars({ value, onChange, label }) {
  return (
    <span className="stars" role="group" aria-label={`Rating for ${label}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          className={n <= value ? 'star on' : 'star'}
          aria-label={`${n} star${n > 1 ? 's' : ''}${n === value ? ' (click to clear)' : ''}`}
          aria-pressed={n <= value}
          onClick={() => onChange(n === value ? 0 : n)}
        >★</button>
      ))}
    </span>
  )
}

// Koleksi peribadi: tag, rating, nota + tapis/isih
export default function Collection({ collection, curves, onAdd, onRemove, onUpdate, onAddFromGraph }) {
  const [q, setQ] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [minRating, setMinRating] = useState(0)
  const [sort, setSort] = useState('added')
  const [customTag, setCustomTag] = useState({})

  const allTags = useMemo(() => {
    const s = new Set(PRESET_TAGS)
    collection.forEach((c) => (c.tags || []).forEach((t) => s.add(t)))
    return [...s]
  }, [collection])

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    let list = collection.filter((c) => {
      const hay = `${c.name} ${(c.tags || []).join(' ')} ${c.note || ''}`.toLowerCase()
      if (words.some((w) => !hay.includes(w))) return false
      if (tagFilter && !(c.tags || []).includes(tagFilter)) return false
      if ((c.rating || 0) < minRating) return false
      return true
    })
    if (sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name))
    else if (sort === 'rating') list = [...list].sort((a, b) => (b.rating || 0) - (a.rating || 0) || a.name.localeCompare(b.name))
    return list
  }, [collection, q, tagFilter, minRating, sort])

  const addTag = (c, tag) => {
    const t = tag.trim().slice(0, 24)
    if (!t || (c.tags || []).includes(t)) return
    onUpdate(c.name, { tags: [...(c.tags || []), t] })
  }

  const available = curves.filter((c) => c.rig !== 'custom' && c.rig !== 'sim' && !collection.some((x) => x.name === (c.dbName || c.name)))

  return (
    <div className="collection">
      {available.length > 0 && (
        <div className="row">
          <select value="" onChange={(e) => { if (e.target.value) onAddFromGraph(e.target.value) }} aria-label="Add a graphed curve to your collection">
            <option value="">＋ Add to collection…</option>
            {available.map((c) => <option key={c.id || c.name} value={c.name}>{c.name}</option>)}
          </select>
        </div>
      )}
      {collection.length === 0 && <p className="hint">Your collection is empty. Add the IEMs you own or want to try, then tag, rate and note them.</p>}
      {collection.length > 1 && (
        <div className="row coll-filters">
          <input type="text" placeholder="Filter by name, tag, note…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter collection" />
          <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} aria-label="Filter by tag">
            <option value="">Any tag</option>
            {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={minRating} onChange={(e) => setMinRating(+e.target.value)} aria-label="Minimum rating">
            <option value={0}>Any rating</option>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}★ and up</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort collection">
            <option value="added">Newest last</option>
            <option value="name">Name</option>
            <option value="rating">Rating</option>
          </select>
        </div>
      )}
      {collection.length > 0 && shown.length === 0 && <p className="hint">No items match the filter.</p>}
      <ul className="quick-list coll-list" data-no-translate>
        {shown.map((c) => {
          const onGraph = curves.find((x) => x.name === c.name)
          return (
            <li key={c.name} className="coll-item">
              <div className="coll-head">
                <button className="model-btn" onClick={() => onAdd(c)} title="Add to graph">
                  <span className="mname">🎧 {c.name}</span>
                </button>
                <Stars value={c.rating || 0} label={c.name} onChange={(r) => onUpdate(c.name, { rating: r })} />
                <button className="fav-btn" onClick={() => onRemove(c)} aria-label={`Remove ${c.name} from collection`} title="Remove from collection">×</button>
              </div>
              <div className="tag-row">
                {(c.tags || []).map((t) => (
                  <span className="tag" key={t}>{t}<button aria-label={`Remove tag ${t}`} onClick={() => onUpdate(c.name, { tags: c.tags.filter((x) => x !== t) })}>×</button></span>
                ))}
                <select className="tag-add" value="" aria-label={`Add tag to ${c.name}`} onChange={(e) => { if (e.target.value) addTag(c, e.target.value) }}>
                  <option value="">＋ tag</option>
                  {allTags.filter((t) => !(c.tags || []).includes(t)).map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <input
                  className="tag-input" type="text" placeholder="custom…" maxLength={24}
                  value={customTag[c.name] || ''}
                  aria-label={`Custom tag for ${c.name}`}
                  onChange={(e) => setCustomTag({ ...customTag, [c.name]: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { addTag(c, customTag[c.name] || ''); setCustomTag({ ...customTag, [c.name]: '' }) } }}
                />
                {onGraph && (
                  <button className="mini-btn" title="Suggest tags from this curve's frequency response" onClick={() => {
                    const found = suggestTags(onGraph.points)
                    const merged = [...new Set([...(c.tags || []), ...found])]
                    onUpdate(c.name, { tags: merged })
                  }}>Auto-tag</button>
                )}
              </div>
              <div className="row">
                <input
                  type="text" placeholder="note… (EQ used, impressions, etc.)" defaultValue={c.note}
                  onBlur={(e) => onUpdate(c.name, { note: e.target.value })}
                  aria-label={`Note for ${c.name}`}
                  className="coll-note"
                />
                <input
                  type="number" min="0" step="1" placeholder="price" defaultValue={Number.isFinite(c.price) ? c.price : ''}
                  onBlur={(e) => { const v = e.target.value.trim(); onUpdate(c.name, { price: v === '' || !Number.isFinite(+v) || +v < 0 ? null : +v }) }}
                  aria-label={`Price of ${c.name}`}
                  title="What you paid or want to pay — used by 'Rank vs target' (My collection only)"
                  style={{ width: 70, flex: 'none' }}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
