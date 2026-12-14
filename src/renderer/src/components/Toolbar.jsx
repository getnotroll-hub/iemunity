import React from 'react'
import { usePersisted } from '../hooks/usePersisted'

// Bar alat graf + laras sasaran — dipecahkan daripada App.jsx. Toolbar dikumpul ikut fungsi
// (dulu 25+ kawalan sebaris, dipotong max-height 30vh + scroll dalaman).
export default function Toolbar({
  t, targets, customTargets, selectedTarget, setSelectedTarget, target, targetAdj, setTargetAdj,
  smoothing, setSmoothing, normalize, setNormalize, normFreq, setNormFreq, normDb, setNormDb,
  showLabels, setShowLabels, inspector, setInspector, showBands, setShowBands, showBounds, setShowBounds,
  unitVariance, setUnitVariance, diffOn, setDiffOn, xDomain, setXDomain, yDomain, setYDomain, cycleYScale,
  recolor, exportPng, makeEqCard, setShowHelp, sidebarCollapsed, onToggleSidebar
}) {
  const [more, setMore] = usePersisted('toolbarMore', false)
  // Target adj yang sedang aktif tak boleh tersorok — kalau tidak, sasaran nampak "salah" tanpa sebab
  const adjusted = Object.values(targetAdj).some((v) => v !== 0)
  return (
    <>
      <div className="toolbar" role="toolbar" aria-label="Graph controls">
        <div className="tb-group">
          <label className="tb-field">
            <span className="tb-label">{t('Target')}</span>
            <select value={selectedTarget} onChange={(e) => setSelectedTarget(e.target.value)}>
              <option value="">{t('None')}</option>
              {Object.values(targets).map((tg) => <option key={tg.name} value={tg.name}>{tg.name}</option>)}
              {Object.values(customTargets).map((tg) => <option key={`c_${tg.name}`} value={`custom:${tg.name}`}>🎯 {tg.name}</option>)}
            </select>
          </label>
        </div>

        <div className="tb-group">
          <label className="chk"><input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} /> {t('Normalize')}</label>
          <label className="tb-inline" title="Frequency to align curves at">
            {t('at')} <input type="number" step="100" min="20" max="20000" value={normFreq} disabled={!normalize} onChange={(e) => setNormFreq(+e.target.value)} aria-label="Normalize frequency (Hz)" /> Hz
          </label>
          <label className="tb-inline" title="Level every curve is aligned to at that frequency">
            {t('to')} <input type="number" step="1" value={normDb} disabled={!normalize} onChange={(e) => setNormDb(+e.target.value)} aria-label="Normalize level (dB)" /> dB
          </label>
        </div>

        <div className="tb-group" role="group" aria-label="View range">
          <div className="seg">
            <button onClick={() => setXDomain([20, 20000])} className={xDomain[0] <= 20 && xDomain[1] >= 20000 ? 'on' : ''}>{t('Full')}</button>
            <button onClick={() => setXDomain([20, 300])}>Bass</button>
            <button onClick={() => setXDomain([200, 3000])}>{t('Mids')}</button>
            <button onClick={() => setXDomain([2000, 20000])}>Treble</button>
          </div>
          <button onClick={cycleYScale} title="Cycle vertical range">Y ±{Math.round((yDomain[1] - yDomain[0]) / 2)} dB</button>
          <button onClick={() => { setXDomain([20, 20000]); setYDomain([-15, 15]) }} title="Reset zoom and pan">{t('Reset view')}</button>
        </div>

        <div className="tb-group tb-right">
          <button onClick={() => setMore(!more)} aria-expanded={more} aria-controls="toolbar-more" title="Smoothing, overlays, export and more">{more ? `${t('Less')} ▴` : `${t('More')} ▾`}</button>
          <button onClick={onToggleSidebar} title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}>{sidebarCollapsed ? `☰ ${t('Sidebar')}` : `✕ ${t('Sidebar')}`}</button>
        </div>
      </div>

      {/* disembunyikan dengan `hidden`, bukan dibuang: pintasan dan ujian masih jumpa butangnya */}
      <div id="toolbar-more" className="toolbar toolbar-more" role="group" aria-label="More graph controls" hidden={!more}>
        <div className="tb-group">
          <label className="tb-field">
            <span className="tb-label">{t('Smoothing')} {smoothing === 0 ? t('off') : `${smoothing.toFixed(2)} oct`}</span>
            <input type="range" min="0" max="0.67" step="0.01" value={smoothing} onChange={(e) => setSmoothing(parseFloat(e.target.value))} aria-label="Smoothing amount" />
          </label>
          <div className="seg seg-sm" role="group" aria-label="Smoothing presets">
            {[[0, t('Off')], [0.08, '1/12'], [0.17, '1/6'], [0.33, '1/3']].map(([v, label]) => (
              <button key={label} className={Math.abs(smoothing - v) < 0.005 ? 'on' : ''} aria-pressed={Math.abs(smoothing - v) < 0.005} onClick={() => setSmoothing(v)} title={v ? `${label} octave smoothing` : 'No smoothing'}>{label}</button>
            ))}
          </div>
        </div>

        <div className="tb-group tb-chips" role="group" aria-label="Overlays">
          <label className="chip"><input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> {t('Labels')}</label>
          <label className="chip"><input type="checkbox" checked={inspector} onChange={(e) => setInspector(e.target.checked)} /> {t('Inspector')}</label>
          <label className="chip"><input type="checkbox" checked={showBands} onChange={(e) => setShowBands(e.target.checked)} /> {t('Bands')}</label>
          <label className="chip" title="±3→5 dB band around the target (needs a target)"><input type="checkbox" checked={showBounds} onChange={(e) => setShowBounds(e.target.checked)} /> {t('Pref bounds')}</label>
          <label className="chip" title="±2 dB typical unit-to-unit variance"><input type="checkbox" checked={unitVariance} onChange={(e) => setUnitVariance(e.target.checked)} /> {t('Unit variance')}</label>
          <label className="chip" title="Difference between the first two visible curves"><input type="checkbox" checked={diffOn} onChange={(e) => setDiffOn(e.target.checked)} /> {t('A−B diff')}</label>
        </div>

        <div className="tb-group">
          <button onClick={recolor} title="Shuffle curve colours">🎨 {t('Recolor')}</button>
          <button onClick={exportPng} title="Export graph as PNG (S)">📷 PNG</button>
          <button onClick={() => makeEqCard('copy')} title="Copy a shareable EQ card to the clipboard">🖼 {t('Copy EQ card')}</button>
          <button onClick={() => makeEqCard('save')} title="Save the EQ card as PNG">⬇ {t('Card')}</button>
          <button onClick={() => setShowHelp(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">?</button>
        </div>
      </div>

      {target && (more || adjusted) && (
        <div className="controls targetadj">
          <span>Target adj:</span>
          <label>Tilt<input type="range" min="-0.5" max="0.5" step="0.05" value={targetAdj.tilt} onChange={(e) => setTargetAdj({ ...targetAdj, tilt: +e.target.value })} /><span className="val">{targetAdj.tilt.toFixed(2)}</span></label>
          <label>Ear<input type="range" min="-6" max="6" step="0.5" value={targetAdj.earGain} onChange={(e) => setTargetAdj({ ...targetAdj, earGain: +e.target.value })} /><span className="val">{targetAdj.earGain.toFixed(1)}</span></label>
          <label>Bass<input type="range" min="-10" max="10" step="0.5" value={targetAdj.bass} onChange={(e) => setTargetAdj({ ...targetAdj, bass: +e.target.value })} /><span className="val">{targetAdj.bass.toFixed(1)}</span></label>
          <label>Treble<input type="range" min="-10" max="10" step="0.5" value={targetAdj.treble} onChange={(e) => setTargetAdj({ ...targetAdj, treble: +e.target.value })} /><span className="val">{targetAdj.treble.toFixed(1)}</span></label>
          <button onClick={() => setTargetAdj({ tilt: 0, earGain: 0, bass: 0, treble: 0 })}>Remove adj</button>
        </div>
      )}
    </>
  )
}
