import React from 'react'
import Card from './Card'
import { UniversalEqPanel, CrossoverSim, HearingTest, ApoExport, ApoApply, ExportProfiles } from '../Tools'
import { FindSimilar, RankByTarget, BlindTest, UnitVarianceCompare } from '../FeaturePanels'
import { AmpCalc } from '../Stats'
import EqCompare from './EqCompare'
import AverageCurves from './AverageCurves'

// Tab "Tools" — dipecahkan daripada App.jsx. `c` = objek konteks dari App. Setiap alat = satu <Card> ber-border.
export default function ToolsTab({ c }) {
  const { t } = c
  const visible = c.curves.filter((x) => !x.hidden)
  return (
    <div className="tools-panel">
      <Card title="Universal EQ (squig.link / AutoEq / Wavelet format)">
        <UniversalEqPanel filters={c.eqFilters} preamp={c.eqPreamp} onFiltersFromDevice={(f, p) => c.onFiltersChange(f, p, undefined, null, { absolutePreamp: true })} />
      </Card>

      <Card title={t('Compare EQ')}>
        <EqCompare sources={c.compareSources} current={c.currentEq} />
      </Card>

      <Card title={t('Equalizer APO — PC-wide EQ')}>
        <p className="hint">Export config.txt for Equalizer APO (free Windows EQ). All PC audio (Spotify, YouTube, games) follows your EQ — no dongle needed.</p>
        <ApoApply filters={c.eqFilters} preamp={c.eqPreamp} />
        <ApoExport filters={c.eqFilters} preamp={c.eqPreamp} />
      </Card>

      <Card title={t('Export for your player')}>
        <p className="hint">One click for Poweramp, Wavelet, JamesDSP, Equalizer APO / Peace, squig.link and JSON.</p>
        <ExportProfiles filters={c.eqFilters} preamp={c.eqPreamp} curveName={c.eqCurve ? c.eqCurve.name : 'EQ'} />
      </Card>

      <Card title={t('Find Similar IEMs')}>
        <p className="hint">Scan database for IEMs with closest FR shape to the selected curve.</p>
        <FindSimilar curve={c.eqCurve || visible[0]} models={c.models} onLoad={c.addModel} />
      </Card>

      <Card title={t('Rank the database by target')}>
        <p className="hint">Scores sampled models against the selected target (including the Target adj sliders) and lists the closest matches.</p>
        <RankByTarget targetKey={c.selectedTarget} baseTargetPoints={c.baseTargetPoints} models={c.models} target={c.rankTarget} targetName={c.selectedTarget.replace(/^custom:/, '')} onLoad={c.addModel} collection={c.collection} favorites={c.favorites} />
      </Card>

      <Card title={t('Blind A/B Test')}>
        <BlindTest
          curves={visible}
          blind={c.blind}
          setBlind={c.setBlind}
          hasEq={c.eqFilters.some((f) => f.enabled !== false)}
          onGoEq={() => c.setActiveTab('eq')}
          setMaskNames={c.setMaskNames}
        />
      </Card>

      <Card title={t('Unit Variance Compare')}>
        <UnitVarianceCompare curves={visible} />
      </Card>

      <Card title={t('Average measurements')}>
        <AverageCurves curves={visible} onAdd={c.addModel} />
      </Card>

      <Card title={t('Crossover Simulation')}>
        <CrossoverSim curves={visible} onResult={c.onCrossoverResult} />
        {c.curves.some((x) => x.rig === 'sim') && (
          <div className="row">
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
      </Card>

      <Card title={t('Hearing Test')}>
        <HearingTest onProfileSave={c.onHearingSave} ears={c.hearingEars} onEarsChange={c.setHearingEars} onBalance={c.onHearingBalance} />
        {c.hearingProfile && (
          <p className="hint">
            Hearing profile: {Object.entries(c.hearingProfile).map(([f, lv]) => `${f >= 1000 ? f / 1000 + 'k' : f}Hz:${['normal', 'mild', 'moderate', 'severe', 'N/A'][lv] || lv}`).join(' · ')}
          </p>
        )}
      </Card>

      <Card title={t('Amp Power Calculator')}>
        <AmpCalc curves={visible} />
      </Card>
    </div>
  )
}
