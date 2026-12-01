// RELIC domain pack: counter-trafficking.
// Everything between RELIC_PACK( and the final ) must be valid JSON (no comments inside, double quotes only).
// Edit org_name to your organization's name; it appears in the footer of every exported tip.
RELIC_PACK({
  "id": "counter-trafficking",
  "name": "Counter-trafficking",
  "version": "0.1.0",
  "org_name": "",
  "derivative_salt": "relic/counter-trafficking/v1",
  "stale_threshold_hours": 72,
  "default_source_type": "ad",
  "classification_tags": [
    "Illicit massage business",
    "Escort / online ads",
    "Online exploitation",
    "Labor trafficking",
    "Street-based",
    "Other"
  ],
  "entity_types": [
    { "id": "business", "label": "Business / storefront", "identifier": "text" },
    { "id": "llc", "label": "Registered company (LLC/corp)", "identifier": "text" },
    { "id": "ad_listing", "label": "Ad listing (URL)", "identifier": "url" },
    { "id": "review_profile", "label": "Review-site profile", "identifier": "url" }
  ],
  "relation_types": [
    { "id": "advertises_for", "label": "advertises for" },
    { "id": "registered_to", "label": "is registered to" },
    { "id": "located_at", "label": "is located at" },
    { "id": "operates", "label": "operates" },
    { "id": "contact_for", "label": "is a contact number for" }
  ],
  "source_types_extra": [
    { "id": "hotline", "label": "Hotline report" }
  ],
  "quick_check": [
    "Is a source noted for every fact?",
    "Is the information still current?",
    "Have you checked for duplicates?"
  ],
  "tip_footer": "Compiled by {org} volunteers. Law enforcement validates all information independently."
});
