import React from 'react'

const RIG_LABEL = { 'Bruel & Kjaer 4620': '5128', 'GRAS 43AG-7': 'GRAS', 'EARS + 711': 'EARS+711', '711': '711', '5128-ish': '5128', 'HMS II.3': 'HMS', earbud: 'earbud', Rtings: 'Rtings', Innerfidelity: 'Innerfidelity', 'Headphone.com': 'HP.com' }
export const rigLabel = (r) => RIG_LABEL[r] || r

// Jadual pengurusan lengkung di bawah graf.
export default function CurveTable({ t, curves, maskNames, eqForCurve, setCurveField, changeChannel, togglePin, switchEqTarget, setActiveTab, removeCurve }) {
  return (
    <table className="manage">
      <thead>
        <tr><th scope="col"><span className="sr-only">{t('Colour')}</span></th><th scope="col">{t('Name')}</th><th scope="col">Rig</th><th scope="col">{t('Channel')}</th><th scope="col">{t('Line')}</th><th scope="col">{t('Weight')}</th><th scope="col"><span className="sr-only">{t('Actions')}</span></th></tr>
      </thead>
      <tbody>
        {curves.map((c) => (
          <tr key={c.id || c.name} className={c.name === eqForCurve ? 'eqsel' : ''}>
            <td>
              <input type="color" value={c.color} onChange={(e) => setCurveField(c.id || c.name, 'color', e.target.value)} className="color-input" aria-label={`Colour of ${c.name}`} />
            </td>
            <td className="cname" data-no-translate title={maskNames?.[c.name] || c.name}>
              {maskNames?.[c.name] || c.name}
              {c.eqFilters && c.eqFilters.length > 0 && <span className="eqbadge" title={`${c.eqFilters.length} EQ filters`}>EQ</span>}
            </td>
            <td>{rigLabel(c.rig)}</td>
            <td>
              {(c.channels && (c.channels.L || c.channels.R)) ? (
                <select aria-label={`Channel of ${c.name}`} value={c.channelMode} onChange={(e) => changeChannel(curves.indexOf(c), e.target.value)}>
                  {c.channels.L && <option value="L">L</option>}
                  {c.channels.R && <option value="R">R</option>}
                  {c.channels.L && c.channels.R && <option value="avg">Avg</option>}
                </select>
              ) : '—'}
            </td>
            <td>
              <select aria-label={`Line style of ${c.name}`} value={c.dash} onChange={(e) => setCurveField(c.id || c.name, 'dash', e.target.value)}>
                <option value="solid">Solid</option>
                <option value="dashed">Dashed</option>
                <option value="dotted">Dotted</option>
                <option value="dashdot">Dash-dot</option>
              </select>
            </td>
            <td>
              <select aria-label={`Line weight of ${c.name}`} value={c.weight} onChange={(e) => setCurveField(c.id || c.name, 'weight', +e.target.value)}>
                {[1, 1.5, 2.2, 3, 4].map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </td>
            <td className="actions">
              <button title={c.hidden ? 'Show curve' : 'Hide curve'} aria-label={`${c.hidden ? 'Show' : 'Hide'} ${c.name}`} aria-pressed={!!c.hidden} onClick={() => setCurveField(c.id || c.name, 'hidden', !c.hidden)}>{c.hidden ? '🚫' : '👁'}</button>
              <button title="Pin as baseline" aria-label={`Pin ${c.name} as baseline`} aria-pressed={!!c.pinned} className={c.pinned ? 'pinned' : ''} onClick={() => togglePin(c.id || c.name)}>📌</button>
              <button title="Apply EQ to this curve" aria-label={`Apply EQ to ${c.name}`} className={c.name === eqForCurve ? 'on' : ''} onClick={() => { switchEqTarget(c.name); setActiveTab('eq') }}>🎚</button>
              <button title="Remove curve" aria-label={`Remove ${c.name}`} className="rm-btn" onClick={() => removeCurve(c.id || c.name)}>×</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
