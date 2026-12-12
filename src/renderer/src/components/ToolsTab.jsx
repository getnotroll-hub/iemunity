import React from 'react'
import { UniversalEqPanel, CrossoverSim, HearingTest, ApoExport, ApoApply, ExportProfiles } from '../Tools'
import { FindSimilar, RankByTarget, BlindTest, UnitVarianceCompare } from '../FeaturePanels'
import { AmpCalc } from '../Stats'
import EqCompare from './EqCompare'

// Tab "Tools" — dipecahkan daripada App.jsx. `c` = objek konteks dari App.
export default function ToolsTab({ c }) {
  const { t } = c
  const visible = c.curves.filter((x) => !x.hidden)
  return (
    <div className="tools-panel">
      <h3>Universal EQ (squig.link / AutoEq / Wavelet format)</h3>
      <UniversalEqPanel filters={c.eqFilters} preamp={c.eqPreamp} onFiltersFromDevice={(f, p) => c.onFiltersChange(f, p, undefined, null, { absolutePreamp: true })} />
      <h3>{t('Compare EQ')}</h3>
      <EqCompare sources={c.compareSources} current={c.currentEq} />
      <h3>{t('Equalizer APO — PC-wide EQ')}</h3>
      <p className="hint">Export config.txt for Equalizer APO (free Windows EQ). All PC audio (Spotify, YouTube, games) follows your EQ — no dongle needed.</p>
      <ApoApply filters={c.eqFilters} preamp={c.eqPreamp} />
      <ApoExport filters={c.eqFilters} preamp={c.eqPreamp} />
      <h3>{t('Export for your player')}</h3>
      <p className="hint">One click for Poweramp, Wavelet, JamesDSP, Equalizer APO / Peace, squig.link and JSON.</p>
      <ExportProfiles filters={c.eqFilters} preamp={c.eqPreamp} curveName={c.eqCurve ? c.eqCurve.name : 'EQ'} />
      <h3>{t('Find Similar IEMs')}</h3>
      <p className="hint">Scan database for IEMs with closest FR shape to the selected curve.</p>
      <FindSimilar curve={c.eqCurve || visible[0]} models={c.models} onLoad={c.addModel} />
      <h3>{t('Rank the database by target')}</h3>
      <p className="hint">Scores sampled models against the selected target (including the Target adj sliders) and lists the closest matches.</p>
      <RankByTarget models={c.models} target={c.rankTarget} targetName={c.selectedTarget.replace(/^custom:/, '')} onLoad={c.addModel} collection={c.collection} favorites={c.favorites} />
      <h3>{t('Blind A/B Test')}</h3>
      <BlindTest
        curves={visible}
        blind={c.blind}
        setBlind={c.setBlind}
        hasEq={c.eqFilters.some((f) => f.enabled !== false)}
        onGoEq={() => c.setActiveTab('eq')}
        setMaskNames={c.setMaskNames}
      />
      <UnitVarianceCompare curves={visible} />
      <CrossoverSim curves={visible} onResult={c.onCrossoverResult} />
      {c.curves.some((x) => x.rig === 'sim') && (
        <div className="row" style={{ marginTop: 6 }}>
          <button className="primary" onClick={c.saveSim}>💾 Save sim curve</button>
          <span className="hint" style={{ margin: 0 }}>Name it &amp; add back anytime</span>
        </div>
      )}
      {c.savedSims.length > 0 && (
        <>
          <p className="mini-label" style={{ marginTop: 10 }}>Saved sims</p>
          <ul className="quick-list" data-no-translate>
            {c.savedSims.map((s) => (
              <li key={s.name}>
                <button className="model-btn" onClick={() => c.loadSim(s)} title={`${s.points.length} points`}>
                  <span className="mname">🔀 {s.name}</span>
                  <span className="rm" onClick={(e) => { e.stopPropagation(); c.deleteSim(s.name) }}>×</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <HearingTest onProfileSave={c.onHearingSave} />
      {c.hearingProfile && (
        <p className="hint">
          Hearing profile: {Object.entries(c.hearingProfile).map(([f, lv]) => `${f >= 1000 ? f / 1000 + 'k' : f}Hz:${['normal', 'mild', 'moderate', 'severe', 'N/A'][lv] || lv}`).join(' · ')}
        </p>
      )}
      <AmpCalc curves={visible} />
    </div>
  )
}
