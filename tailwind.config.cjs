// Tailwind se compila al construir el sitio (antes se usaba cdn.tailwindcss.com, que pesa ~400 KB
// y arma los estilos en el navegador). Misma versión 3.4 y misma configuración por defecto.
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{astro,html,js,ts}', './public/js/**/*.js'],
  theme: { extend: {} },
  plugins: [],
};
