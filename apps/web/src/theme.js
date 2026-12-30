// Dimuat di <head> agar tidak berkedip terang saat membuka dalam mode gelap.
(() => {
  let t = null;
  try { t = localStorage.getItem('projectdesk_theme'); } catch {}
  if (t !== 'dark' && t !== 'light') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
})();
