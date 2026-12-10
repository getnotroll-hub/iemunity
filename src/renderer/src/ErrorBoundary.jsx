import React from 'react'

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('App crash:', error, info)
  }

  // Padam session sahaja dulu tak cukup bila punca crash ialah data lain (workspace/favorit rosak) — beri pilihan
  // kosongkan semua data setempat. Tetapan tema/accent dikekalkan.
  resetAll = () => {
    const keep = { theme: localStorage.getItem('theme'), accent: localStorage.getItem('accent') }
    localStorage.clear()
    Object.entries(keep).forEach(([k, v]) => v && localStorage.setItem(k, v))
    window.location.reload()
  }

  render() {
    if (this.state.error) {
      const btn = { padding: '10px 18px', background: '#2a2f38', color: '#4fc3f7', border: '1px solid #4fc3f7', borderRadius: 6, cursor: 'pointer', font: 'inherit' }
      return (
        <div role="alert" style={{ padding: 40, color: '#e57373', background: '#0f1114', minHeight: '100vh', fontFamily: 'monospace' }}>
          <h2 style={{ color: '#ffd54f' }}>Something went wrong</h2>
          <p style={{ color: '#a2a8b3', fontFamily: 'Segoe UI, system-ui, sans-serif', maxWidth: 560, lineHeight: 1.5 }}>
            The interface hit an unexpected error. Your saved data is untouched unless you pick a reset option below.
          </p>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{String(this.state.error && (this.state.error.stack || this.state.error))}</pre>
          <div style={{ display: 'flex', gap: 10, marginTop: 20, flexWrap: 'wrap' }}>
            <button style={btn} onClick={() => window.location.reload()}>Reload app</button>
            <button style={btn} onClick={() => { this.setState({ error: null }); localStorage.removeItem('session') }}>
              Reset session (clears graph curves)
            </button>
            <button style={{ ...btn, color: '#e57373', borderColor: '#e57373' }} onClick={() => { if (window.confirm('Delete ALL saved data (favorites, presets, workspaces, targets)? This cannot be undone.')) this.resetAll() }}>
              Reset all saved data…
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
