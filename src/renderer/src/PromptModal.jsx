import React, { useState, useEffect, useRef } from 'react'

// Replacement untuk window.prompt() yang diblok dalam Electron
export default function PromptModal({ title, placeholder, defaultValue = '', onSubmit, onCancel }) {
  const [val, setVal] = useState(defaultValue)
  const inputRef = useRef(null)
  const titleId = 'prompt-modal-title'

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus()
      inputRef.current.select()
    }
  }, [])

  const submit = () => {
    if (val.trim()) onSubmit(val.trim())
    else onCancel()
  }

  // Escape & Tab trap pada dialog (dulu Escape hanya berfungsi bila fokus dalam input)
  const onDialogKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onCancel(); return }
    if (e.key !== 'Tab') return
    const f = e.currentTarget.querySelectorAll('input, button')
    if (!f.length) return
    const first = f[0]
    const last = f[f.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()} onKeyDown={onDialogKey}>
        <p className="modal-title" id={titleId}>{title}</p>
        <input
          ref={inputRef}
          type="text"
          value={val}
          placeholder={placeholder}
          aria-labelledby={titleId}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
        />
        <div className="modal-actions">
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={submit} disabled={!val.trim()}>OK</button>
        </div>
      </div>
    </div>
  )
}
