// Freshness: how old is a fact, and is a case going stale? Computed at render time from captured_at,
// never stored, so it is always current.
(function (root) {
  'use strict';
  var HOUR = 3600 * 1000, DAY = 24 * HOUR;

  // "Today" for anything under 24 hours old (including small clock skew into the future), else "Nd".
  function ageLabel(ts, now) {
    var ms = now - ts;
    if (ms < DAY) return 'Today';
    return Math.floor(ms / DAY) + 'd';
  }

  function ageHours(ts, now) { return Math.max(0, (now - ts) / HOUR); }

  // Case freshness state for the case list:
  //   fresh    (green) open/pending, newest fact within the threshold, not yet referred
  //   stale    (amber) open/pending, newest fact older than the threshold
  //   referred (grey)  status referral_sent
  //   closed   (grey)  status closed
  function caseState(c, now, thresholdHours) {
    if (c.status === 'closed') return { state: 'closed', label: 'Closed', tone: 'grey' };
    if (c.status === 'referral_sent') {
      var when = c.last_referred_at ? ageLabel(c.last_referred_at, now) : null;
      return { state: 'referred', tone: 'grey',
        label: 'Referred' + (when ? ' · ' + (when === 'Today' ? 'today' : when + ' ago') : '') };
    }
    var newest = c.newest_observation_at || c.created_at;
    var hrs = ageHours(newest, now);
    if (hrs > thresholdHours) return { state: 'stale', label: 'Stale · newest fact ' + ageLabel(newest, now) + ' old', tone: 'amber' };
    return { state: 'fresh', label: c.newest_observation_at ? 'Fresh · newest fact ' + ageLabel(newest, now).toLowerCase() : 'New case', tone: 'green' };
  }

  var api = { ageLabel: ageLabel, ageHours: ageHours, caseState: caseState, HOUR: HOUR, DAY: DAY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RELIC = root.RELIC || {}; root.RELIC.freshness = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
