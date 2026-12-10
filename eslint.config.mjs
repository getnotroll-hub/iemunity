// Linter minimal: tangkap pengecam tak ditakrif (cth. import tertinggal → crash masa jalan) dan JSX tak ditakrif.
// Sengaja bukan set peraturan gaya penuh — hanya kelas bug yang tak ditangkap oleh build.
import react from 'eslint-plugin-react'
import globals from 'globals'

export default [
  { linterOptions: { reportUnusedDisableDirectives: "off" } },
  { ignores: ['out/**', 'dist/**', 'node_modules/**'] },
  {
    files: ['src/renderer/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': { rules: { 'exhaustive-deps': { create: () => ({}) } } } }, // stub: komen eslint-disable sedia ada merujuk peraturan ini
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser }
    },
    rules: { 'no-undef': 'error', 'react/jsx-no-undef': 'error', 'react/jsx-uses-vars': 'error', 'react/jsx-uses-react': 'error', 'no-dupe-keys': 'error', 'no-unreachable': 'error' }
  },
  {
    files: ['src/main/**/*.js', 'src/preload/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
    rules: { 'no-undef': 'error', 'no-dupe-keys': 'error', 'no-unreachable': 'error' }
  },
  {
    files: ['test/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
    rules: { 'no-undef': 'error' }
  }
]
