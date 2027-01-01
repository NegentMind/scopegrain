/* global localStorage, window, document */
// Theme boot script: applies the stored choice (or the system preference
// when it is «system») before first paint so the shell never flashes the
// wrong theme. Dark is the product default.
//
// It lives in viewer/public/ so Vite copies it verbatim to dist/ and
// index.html loads it as a same-origin classic script: that runs before
// the module bundle without an inline <script>, keeping the server's
// strict CSP (`script-src 'self'`) free of console violations.
// Mirrors initialTheme() in viewer/src/lib/theme.ts; theme-boot.test.ts
// pins both implementations to the same decisions.
(function () {
  var theme = 'dark';
  try {
    var stored = localStorage.getItem('scopegrain-viewer-theme');
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      theme = stored;
    }
  } catch {
    // storage unavailable: keep the product default
  }
  if (theme === 'system') {
    theme =
      !window.matchMedia
        || window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  }
  if (theme === 'dark') document.documentElement.classList.add('dark');
})();
