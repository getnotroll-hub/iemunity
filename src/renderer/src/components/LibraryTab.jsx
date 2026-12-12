import React from 'react'
import Card from './Card'
import Collection from '../Collection'
import ProfilesPanel from './ProfilesPanel'
import RigCompPanel from './RigCompPanel'
import SettingsPanel from './SettingsPanel'
import CustomSquigSites from './CustomSquigSites'
import { LANGS } from '../i18n'

// Tab "Library" — dipecahkan daripada App.jsx. Semua state/tindakan dihantar melalui satu objek `c` (konteks) supaya
// tak ada 60 prop berasingan; komponen ini tak memegang state sendiri kecuali borang kecil dalam sub-panel.
// Setiap feature = satu <Card> ber-border.
export default function LibraryTab({ c }) {
  const { t, updater, db } = c
  const { updateInfo, updateProgress, checking, appInfo } = updater
  return (
    <div className="section">
      <Card title={t('Appearance')}>
        <div className="row">
          <select value={c.theme} onChange={(e) => c.setTheme(e.target.value)} aria-label="Theme">
            <option value="dark">🌙 Dark</option>
            <option value="light">☀️ Light</option>
          </select>
          <select value={c.accent} onChange={(e) => c.setAccent(e.target.value)} aria-label="Accent colour">
            <option value="cyan">Cyan</option>
            <option value="purple">Purple</option>
            <option value="green">Green</option>
            <option value="orange">Orange</option>
            <option value="pink">Pink</option>
          </select>
        </div>
      </Card>

      <Card title={t('Language')}>
        <select value={c.lang} onChange={(e) => c.setLang(e.target.value)} aria-label="Language" data-no-translate style={{ width: '100%' }}>
          {LANGS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </Card>

      <Card title={t('App settings')}>
        <SettingsPanel appInfo={appInfo} />
      </Card>

      <Card title={t('Import')}>
        <button onClick={c.handleImportFile}>Import file (CSV/JSON)…</button>
        <div className="row">
          <input type="text" placeholder="URL to CSV/JSON or squig.link share" value={c.url} onChange={(e) => c.setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') c.handleImportUrl() }} aria-label="Import URL" />
          <button onClick={c.handleImportUrl}>Fetch</button>
        </div>
        <p className="hint">CSV: "freq,db" per line. Multi-column &amp; JSON supported. Or paste a squig.link share link (…squig.link/?share=…) to load a friend's whole graph.</p>
      </Card>

      <Card title={t('Share / Preset')}>
        <div className="row">
          <button onClick={c.shareState}>Save state…</button>
          <button onClick={c.loadShareState}>Load state…</button>
        </div>
      </Card>

      <Card title={t('EQ applies to')}>
        <select value={c.eqForCurve} onChange={(e) => c.switchEqTarget(e.target.value)} aria-label="EQ applies to" style={{ width: '100%' }}>
          <option value="">— none —</option>
          {c.curves.map((x) => <option key={x.id || x.name} value={x.name}>{x.name}</option>)}
        </select>
      </Card>

      <Card title={t('Share & Export')}>
        <div className="row">
          <button onClick={c.shareLink}>🔗 Share link/file</button>
          <button onClick={c.importShareLink}>Import share</button>
          <button onClick={c.exportCsv}>Export CSV</button>
        </div>
      </Card>

      <Card title={t('Custom Target')}>
        <div className="row">
          <button onClick={c.saveCurveAsTarget}>＋ Target from first curve</button>
        </div>
        {Object.keys(c.customTargets).length > 0 && (
          <ul className="quick-list" data-no-translate>
            {Object.values(c.customTargets).map((tg) => (
              <li key={tg.name}>
                <button className="model-btn">
                  <span className="mname">🎯 {tg.name} ({tg.points.length} pts)</span>
                  <span className="rm" onClick={() => c.deleteCustomTarget(tg.name)}>×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="hint">Custom targets appear in the Target &amp; AutoEQ dropdowns instantly.</p>
        {c.targetEdit ? (
          <div className="target-editor">
            <label className="field-label">Target name
              <input type="text" value={c.targetEdit.name} onChange={(e) => c.setTargetEdit({ ...c.targetEdit, name: e.target.value })} aria-label="Target name" />
            </label>
            <p className="hint">Drag the squares on the graph up/down, or focus one and press ↑ ↓ (Shift = 2 dB). The dashed line is the result.</p>
            <div className="row">
              <button className="primary" onClick={c.saveTargetEdit}>Save target</button>
              <button onClick={() => c.setTargetEdit(null)}>Cancel</button>
              <button onClick={() => c.setTargetEdit({ ...c.targetEdit, pts: c.targetEdit.pts.map(([f]) => [f, 0]) })}>Flatten</button>
              <button onClick={() => c.setTargetEdit({ ...c.targetEdit, pts: c.targetEdit.origin.map((p) => [...p]) })}>Reset</button>
            </div>
          </div>
        ) : (
          <div className="row"><button onClick={c.startTargetEdit}>✏ Edit target on graph…</button></div>
        )}
      </Card>

      <Card title={t('Rig compensation')}>
        <RigCompPanel curves={c.curves} rigComp={c.rigComp} onSave={c.setRigComp} onClear={() => c.setRigComp(null)} />
      </Card>

      <Card title={t('My Collection')}>
        <Collection
          collection={c.collection}
          curves={c.curves}
          onAdd={c.addModel}
          onRemove={c.toggleCollection}
          onUpdate={c.updateCollectionItem}
          onAddFromGraph={(name) => { const x = c.curves.find((k) => k.name === name); if (x) c.toggleCollection(x) }}
        />
      </Card>

      <Card title={t('Workspaces')}>
        <div className="row">
          <button onClick={c.saveWorkspace}>💾 Save workspace</button>
        </div>
        {Object.keys(c.workspaces).length > 0 && (
          <ul className="quick-list" data-no-translate>
            {Object.entries(c.workspaces).map(([name, ws]) => (
              <li key={name}>
                <button className="model-btn" onClick={() => c.loadWorkspace(name)} title={new Date(ws.savedAt).toLocaleDateString()}>
                  <span className="mname">📦 {name}</span>
                  <span className="rm" onClick={(e) => { e.stopPropagation(); c.deleteWorkspace(name) }}>×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t('Profiles (auto-switch)')}>
        <ProfilesPanel {...c.profilesProps} />
      </Card>

      <Card title={t('Report')}>
        <div className="row">
          <button onClick={() => c.makeReport(false)}>🖼 PNG report</button>
          <button onClick={() => c.makeReport(true)}>📄 PDF report</button>
        </div>
        <p className="hint">One page: graph, band levels, fit scores and your EQ — handy for forum posts.</p>
      </Card>

      <Card title={t('Backup')}>
        <div className="row">
          <button onClick={c.exportLibrary}>⬇ Back up library…</button>
          <button onClick={c.importLibrary}>⬆ Restore…</button>
        </div>
        <p className="hint">Favorites, collection, presets, profiles, targets, workspaces and settings in one file.</p>
      </Card>

      <Card title={t('App Update')}>
        <div className="row">
          <button disabled={checking} onClick={updater.checkUpdate}>{checking ? 'Checking…' : '🔄 Check for updates'}</button>
          {updateInfo?.available && !updateInfo.portable && <button className="primary" onClick={updater.downloadUpdate}>⬇ Download v{updateInfo.latest}</button>}
          {updateInfo?.available && updateInfo.portable && <button className="primary" onClick={updater.openReleases}>⬇ Open download page (v{updateInfo.latest})</button>}
          {updateProgress && <span className="hint">{updateProgress.percent?.toFixed(0)}% ({updateProgress.mb} MB)</span>}
        </div>
        {updateInfo?.available && !updateInfo.portable && (
          <div className="row">
            <button onClick={updater.installUpdate}>⚡ Install &amp; restart</button>
          </div>
        )}
        {updateInfo?.available && updateInfo.notes && <p className="hint">{updateInfo.notes}</p>}
        {updateInfo?.available && updateInfo.portable && <p className="hint">This is the portable build, which cannot update itself. Download the new zip (or the installer) and replace this folder; your data is kept.</p>}
      </Card>

      <Card title={t('Database cache')}>
        {db.cacheInfo && (
          <p className="hint">
            {db.cacheInfo.books} phone books · {db.cacheInfo.measurements} measurements · {db.cacheInfo.mb} MB
          </p>
        )}
        <div className="row">
          <button className="primary" disabled={db.refreshing} onClick={db.refreshDatabase}>{db.refreshing ? 'Refreshing…' : '🔄 Refresh database (online)'}</button>
          <button onClick={db.clearMeasurementCache}>Clear measurement cache</button>
        </div>
        <p className="hint">Refresh re-fetches crinacle + squig.link phone books (new IEM/models). Measurement cache only re-downloads when a model is opened again.</p>
      </Card>

      <Card title={t('Extra measurement sites')}>
        <CustomSquigSites onChanged={db.reloadIndex} />
      </Card>

      <Card title={t('Favorites & Recents')}>
        {c.favorites.length > 0 && (
          <>
            <p className="mini-label">★ Favorites</p>
            <ul className="quick-list" data-no-translate>
              {c.favorites.map((m) => (
                <li key={m.name + m.rig + (m.source || '')}>
                  <button className="model-btn" onClick={() => c.addModel(m)}>
                    <span className="mname">{m.name}</span>
                    <span className="rm" onClick={(e) => { e.stopPropagation(); c.toggleFav(m) }}>×</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {c.recents.length > 0 && (
          <>
            <p className="mini-label">🕙 Recent</p>
            <ul className="quick-list" data-no-translate>
              {c.recents.map((m) => (
                <li key={m.name + m.rig + (m.source || '')}>
                  <button className="model-btn" onClick={() => c.addModel(m)}>
                    <span className="mname">{m.name}</span>
                    <span className="fav-star" onClick={(e) => { e.stopPropagation(); c.toggleFav(m) }} title="Toggle favorite">{c.isFav(m) ? '★' : '☆'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {c.favorites.length === 0 && c.recents.length === 0 && <p className="hint">Add IEMs from the database — they appear here.</p>}
      </Card>

      <Card title={t('EQ Presets')}>
        <div className="row">
          <button onClick={c.saveEqPreset}>💾 Save preset</button>
        </div>
        {Object.entries(c.eqPresets).map(([cn, ps]) => (
          <div key={cn}>
            <p className="mini-label">{cn}</p>
            <ul className="quick-list" data-no-translate>
              {ps.map((p) => (
                <li key={p.name}>
                  <button className="model-btn" onClick={() => c.loadEqPreset(cn, p)}>
                    <span className="mname">{p.name} ({p.filters.length}F)</span>
                    <span className="rm" onClick={(e) => { e.stopPropagation(); c.deleteEqPreset(cn, p.name) }}>×</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Card>
    </div>
  )
}
