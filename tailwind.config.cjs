// Tailwind se compila al construir el sitio (antes se usaba cdn.tailwindcss.com, que pesa ~400 KB
// y arma los estilos en el navegador). Misma versión 3.4.
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{astro,html,js,ts}', './public/js/**/*.js'],
  theme: {
    extend: {
      // Inter servida desde /fonts (ver src/styles/tailwind.css); "Inter Fallback" evita saltos al cargar
      fontFamily: { sans: ['Inter', 'Inter Fallback', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Arial', 'sans-serif'] },
      // Verdes un tono más oscuros: el texto blanco sobre los botones se lee bien (contraste 5:1)
      colors: { green: { 600: '#15803d', 700: '#166534', 800: '#14532d' } },
    },
  },
  plugins: [],
};
