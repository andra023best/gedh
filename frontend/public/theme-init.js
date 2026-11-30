// Тема й мова до першого малювання сторінки (щоб не блимала біла тема). Окремий файл, бо CSP забороняє вбудовані скрипти.
(function () {
  var root = document.documentElement;
  var theme = null;
  var lang = null;
  try {
    theme = localStorage.getItem('datapale.theme');
    lang = localStorage.getItem('datapale.lang');
  } catch {
    /* сховище недоступне — лишаються типові значення */
  }
  if (['light', 'graphite', 'blue'].indexOf(theme) < 0)
    theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'graphite' : 'light';
  root.setAttribute('data-theme', theme);
  if (lang === 'uk' || lang === 'en') root.lang = lang;
})();
