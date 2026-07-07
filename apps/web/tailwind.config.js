/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,ts}'],
  theme: {
    extend: {
      colors: {
        ink: '#101418',
        accent: '#0f766e'
      }
    }
  },
  plugins: []
}
