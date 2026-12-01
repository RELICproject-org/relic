// Identifier normalization: turns the many ways people type the same thing into one canonical form,
// so "(813) 555-0142", "813.555.0142" and "+1 813 555 0142" are recognized as the same phone.
(function (root) {
  'use strict';

  var KINDS = ['phone', 'email', 'username', 'address', 'url', 'plate', 'text'];

  function collapse(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  // US-first phone handling -> E.164 (+15555550123). Non-US numbers must be typed with a leading "+".
  function phone(raw) {
    var s = collapse(raw);
    var digits = s.replace(/\D/g, '');
    var e164 = null;
    if (/^\+/.test(s) && digits.length >= 8 && digits.length <= 15) e164 = '+' + digits;
    else if (digits.length === 10) e164 = '+1' + digits;
    else if (digits.length === 11 && digits[0] === '1') e164 = '+' + digits;
    if (!e164) return { normalized: digits, display: s, valid: false, note: 'Not a recognizable phone number (US numbers need 10 digits; others start with +).' };
    var display = e164;
    if (/^\+1\d{10}$/.test(e164)) display = '+1 (' + e164.slice(2, 5) + ') ' + e164.slice(5, 8) + '-' + e164.slice(8);
    return { normalized: e164, display: display, valid: true };
  }

  function email(raw) {
    var s = collapse(raw).toLowerCase();
    return { normalized: s, display: s, valid: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s), note: 'That does not look like an email address.' };
  }

  function username(raw) {
    var s = collapse(raw).replace(/^@+/, '');
    return { normalized: s.toLowerCase(), display: '@' + s, valid: s.length > 0 };
  }

  var SUFFIX = {
    STREET: 'ST', AVENUE: 'AVE', BOULEVARD: 'BLVD', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT',
    HIGHWAY: 'HWY', PARKWAY: 'PKWY', PLACE: 'PL', CIRCLE: 'CIR', TERRACE: 'TER', TRAIL: 'TRL',
    SUITE: 'STE', APARTMENT: 'APT', BUILDING: 'BLDG', UNIT: 'UNIT', FLOOR: 'FL',
    NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW'
  };
  var STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');

  // Best-effort US address parsing into components. Never rejects input: unparseable parts stay in `street`.
  function address(raw) {
    var s = collapse(raw);
    var up = s.toUpperCase().replace(/[.#]/g, ' ').replace(/\s+/g, ' ').trim();
    var words = up.split(/(\s|,)/).map(function (w) { return SUFFIX[w] || w; }).join('');
    var parts = words.split(',').map(function (p) { return p.trim(); }).filter(Boolean);
    var c = { street_number: '', street: '', unit: '', city: '', state: '', zip: '' };
    var last = parts.length ? parts[parts.length - 1] : '';
    var m = last.match(/^(?:(.*?)\s+)?([A-Z]{2})(?:\s+(\d{5})(?:-\d{4})?)?$/);
    if (m && STATES.indexOf(m[2]) >= 0 && parts.length >= 2) {
      c.state = m[2]; c.zip = m[3] || '';
      if (m[1]) c.city = m[1]; else { parts.pop(); c.city = parts.length > 1 ? parts.pop() : ''; parts.push(''); }
      parts.pop();
    }
    var line = parts.filter(Boolean);
    if (line.length) {
      var first = line.shift();
      var u = first.match(/^(.*?)\s+((?:STE|APT|UNIT|BLDG|FL)\s+\S+)$/);
      if (u) { first = u[1]; c.unit = u[2]; }
      var n = first.match(/^(\d+[A-Z]?)\s+(.*)$/);
      if (n) { c.street_number = n[1]; c.street = n[2]; } else c.street = first;
      line.forEach(function (p) { if (/^(STE|APT|UNIT|BLDG|FL)\b/.test(p)) c.unit = p; else if (!c.city) c.city = p; else c.street += ' ' + p; });
    }
    var normalized = [c.street_number, c.street, c.unit, c.city, c.state, c.zip].filter(Boolean).join(' ');
    return { normalized: normalized || up, display: s, components: c, valid: s.length > 0 };
  }

  function url(raw) {
    var s = collapse(raw);
    var m = s.match(/^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/?#]+)([^?#]*)(\?[^#]*)?/i);
    if (!m) return { normalized: s.toLowerCase(), display: s, valid: s.length > 0 };
    var host = m[2].toLowerCase().replace(/^www\./, '');
    var path = (m[3] || '').replace(/\/+$/, '');
    return { normalized: host + path + (m[4] || ''), display: s, valid: host.indexOf('.') > 0 };
  }

  function plate(raw) {
    var s = collapse(raw).toUpperCase();
    return { normalized: s.replace(/[^A-Z0-9]/g, ''), display: s, valid: /[A-Z0-9]/.test(s) };
  }

  function text(raw) {
    var s = collapse(raw);
    return { normalized: s.toLowerCase(), display: s, valid: s.length > 0 };
  }

  var FN = { phone: phone, email: email, username: username, address: address, url: url, plate: plate, text: text };

  function normalize(kind, raw) {
    var f = FN[kind];
    if (!f) throw new Error('Unknown identifier kind: ' + kind);
    return f(raw);
  }

  // Guess what someone typed, to pre-select a type in Quick Capture. Only a suggestion.
  function detectKind(raw) {
    var s = collapse(raw);
    if (!s) return null;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'email';
    if (/^@\w/.test(s)) return 'username';
    if (/^(https?:\/\/|www\.)/i.test(s)) return 'url';
    var digits = s.replace(/\D/g, '');
    if (/^[+()\d\s.-]+$/.test(s) && digits.length >= 10 && digits.length <= 15) return 'phone';
    if (/^\d+\s+\S+/.test(s) && /,/.test(s)) return 'address';
    return null;
  }

  // Ad-text fingerprinting: strip formatting noise so reposted ads with tiny changes still match.
  function adText(raw) {
    return collapse(raw).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  var api = { KINDS: KINDS, normalize: normalize, detectKind: detectKind, adText: adText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RELIC = root.RELIC || {}; root.RELIC.normalize = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
