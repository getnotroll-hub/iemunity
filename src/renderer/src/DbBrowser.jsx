import React, { useState, useMemo } from 'react'

// Multi-word fuzzy: setiap word mesti match (substring atau subsequence) nama.
// "red lion" match "TANGZU WAN ER II RED LION"; "waner red" juga match.
function wordsOf(query) {
  return query.toLowerCase().split(/\s+/).filter(Boolean)
}

function wordMatch(word, text) {
  if (text.includes(word)) return 2
  // fuzzy subsequence fallback (e.g. "simgot ea5" -> "ea500")
  let qi = 0
  for (let i = 0; i < text.length && qi < word.length; i++) {
    if (text[i] === word[qi]) qi++
  }
  return qi === word.length ? 1 : 0
}

function matchScore(query, text) {
  const t = text.toLowerCase()
  const words = wordsOf(query)
  if (!words.length) return 1
  let score = 0
  for (const w of words) {
    const m = wordMatch(w, t)
    if (!m) return 0
    score += m
  }
  // bonus: exact substring of full query
  if (t.includes(query.toLowerCase())) score += 10
  return score
}

const LIMIT = 400

export default function DbBrowser({ models, onAdd, isFav, toggleFav, loading }) {
  const [tab, setTab] = useState('brands')
  const [brand, setBrand] = useState('')
  const [search, setSearch] = useState('')
  const [rigFilter, setRigFilter] = useState('all')

  const rigs = useMemo(() => {
    const s = new Set(models.map((m) => m.rig))
    return ['all', ...[...s].sort()]
  }, [models])

  const brands = useMemo(() => {
    const counts = new Map()
    for (const m of models) {
      if (rigFilter !== 'all' && m.rig !== rigFilter) continue
      const b = m.brand || '—'
      counts.set(b, (counts.get(b) || 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [models, rigFilter])

  // model results — dipaparkan bila user search (di mana-mana tab)
  const searchResults = useMemo(() => {
    if (!wordsOf(search).length) return null
    let list = models
    if (rigFilter !== 'all') list = list.filter((m) => m.rig === rigFilter)
    return list
      .map((m) => ({ m, s: matchScore(search, `${m.brand || ''} ${m.name}`) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
  }, [models, search, rigFilter])

  const allFiltered = useMemo(() => {
    if (searchResults) return searchResults.map((x) => x.m)
    let list = models
    if (rigFilter !== 'all') list = list.filter((m) => m.rig === rigFilter)
    if (brand) list = list.filter((m) => (m.brand || '—') === brand)
    return [...list].sort((a, b) => a.name.localeCompare(b.name))
  }, [models, brand, searchResults, rigFilter])
  const filteredModels = allFiltered.slice(0, LIMIT)

  const rigLabel = (r) => {
    if (r === 'Bruel & Kjaer 4620' || r === '5128-ish') return '5128'
    if (r === 'GRAS 43AG-7') return 'GRAS'
    if (r === 'EARS + 711') return 'EARS+711'
    if (r === 'HMS II.3') return 'HMS'
    if (r === 'Headphone.com') return 'HP.com'
    return r || '—'
  }

  const searching = !!searchResults
  const showModelList = tab === 'models' || searching

  return (
    <div className="dbbrowser">
      <div className="tabs" role="group" aria-label="Browse by">
        <button className={!showModelList ? 'tab active' : 'tab'} aria-pressed={!showModelList} onClick={() => { setTab('brands'); setSearch(''); setBrand('') }}>Brands</button>
        <button className={showModelList ? 'tab active' : 'tab'} aria-pressed={showModelList} onClick={() => { setTab('models'); setBrand('') }}>All models</button>
      </div>
      {/* SATU input carian sentiasa dipaparkan — dulu ia dibuang & dipasang semula (autoFocus) setiap kali bertukar paparan semasa menaip */}
      <div className="row">
        <div className="search-field">
          <input
            type="text"
            placeholder="Search brand or model…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setSearch('') }}
            aria-label="Search database"
          />
          {search && <button className="search-clear" onClick={() => setSearch('')} aria-label="Clear search" title="Clear (Esc)">×</button>}
        </div>
        <select value={rigFilter} onChange={(e) => setRigFilter(e.target.value)} aria-label="Filter by measurement rig" style={{ flex: '0 0 auto', maxWidth: 130 }}>
          {rigs.map((r) => (
            <option key={r} value={r}>{r === 'all' ? 'All rigs' : r}</option>
          ))}
        </select>
      </div>

      {loading && models.length === 0 && (
        <div aria-busy="true" aria-label="Loading database">
          {[0, 1, 2, 3, 4, 5].map((i) => <div className="skeleton" key={i} />)}
        </div>
      )}
      {!loading && models.length === 0 && (
        <p className="hint">The database is empty. Check your internet connection, then use Library → Refresh database.</p>
      )}

      {models.length > 0 && !showModelList && (
        <>
          <ul className="brand-list" data-no-translate>
            {brands.map(([b, n]) => (
              <li key={b} className={brand === b ? 'sel' : ''}>
                <button className="brand-btn" onClick={() => { setBrand(b); setTab('models') }}>
                  <span>{b}</span> <span className="count">{n}</span>
                </button>
              </li>
            ))}
          </ul>
          {brands.length === 0 && <p className="hint">No brands for this rig.</p>}
        </>
      )}
      {models.length > 0 && showModelList && (
        <>
          {brand && !searching && <button className="back" onClick={() => { setBrand(''); setTab('brands') }}>← All brands · {brand}</button>}
          <p className="hint" aria-live="polite">{allFiltered.length.toLocaleString()} {allFiltered.length === 1 ? 'model' : 'models'}{allFiltered.length > LIMIT ? ` — showing first ${LIMIT}, refine your search` : ''}</p>
          <ul className="model-list" data-no-translate>
            {filteredModels.map((m, i) => (
              <li className="model-row" key={`${m.name}|||${m.rig}|||${m.source || ''}|||${i}`}>
                <button className="model-btn" onClick={() => onAdd(m)} title={m.source ? `Add to graph — ${m.source} (${m.form || 'in-ear'})` : 'Add to graph'}>
                  <span className="mname">{m.name}</span>
                  {m.source && <span className="src-badge" title={`Source: ${m.source}`}>{m.source}</span>}
                  <span className="rig-badge">{rigLabel(m.rig)}</span>
                </button>
                {toggleFav && (
                  <button className="fav-btn" onClick={() => toggleFav(m)} aria-pressed={!!(isFav && isFav(m))} aria-label={`${isFav && isFav(m) ? 'Remove' : 'Add'} ${m.name} ${isFav && isFav(m) ? 'from' : 'to'} favorites`} title="Toggle favorite">
                    {isFav && isFav(m) ? '★' : '☆'}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {filteredModels.length === 0 && <p className="hint">No models match “{search}”.</p>}
        </>
      )}
    </div>
  )
}
