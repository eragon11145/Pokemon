// Loads Cloudflare Web Analytics (cookie-free) when a token is set in statdle-config.js. Does nothing otherwise.
(function () {
  var t = window.CF_ANALYTICS_TOKEN;
  if (!t) return;
  var s = document.createElement('script');
  s.defer = true;
  s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  s.setAttribute('data-cf-beacon', JSON.stringify({ token: t }));
  document.head.appendChild(s);
})();
