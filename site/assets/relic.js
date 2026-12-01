// RELIC landing page: tap/Enter to toggle the redaction bars on touch and keyboard.
// No network, no storage, no tracking.
(function () {
  var t = document.getElementById('hero-title');
  if (!t) return;
  function toggle() { t.classList.toggle('revealed'); }
  t.addEventListener('click', toggle);
  t.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  });
})();
