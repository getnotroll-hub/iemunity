import React from 'react'

// Bekas ber-border untuk satu feature: bar tajuk (+ tindakan di kanan) dan badan. Dipakai di semua tab supaya setiap feature
// kelihatan sebagai blok sendiri (dulu hanya tajuk kecil dan kandungan rata, jadi bahagian berlanggar satu sama lain).
export default function Card({ title, actions, className = '', children }) {
  return (
    <section className={`card ${className}`.trim()}>
      {(title || actions) && (
        <header className="card-head">
          {title && <h2 className="card-title">{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  )
}
