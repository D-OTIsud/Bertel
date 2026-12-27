// Required Chromium journeys. Keep this inventory independent of test discovery.
// Review title changes together with the corresponding behavioral assertions.
export const requiredCases = {
  "demo-smoke.spec.ts": [
    "loads the demo explorer surface"
  ],
  "explorer-map-preview.spec.ts": [
    "links sustained result hover and selection to the actual map popup",
    "keeps the popup tip six pixels from the visible glyph above and below with reduced motion",
    "returns keyboard focus to the map when a temporary cluster marker exits"
  ],
  "filter-convergence.spec.ts": [
    "Dashboard status, period and both reset entries agree",
    "Dashboard transfers published,draft to Explorer without its period",
    "Dashboard transfers published to Explorer without its period",
    "Dashboard transfers draft to Explorer without its period",
    "Dashboard transfers published,draft (explicit) to Explorer without its period",
    "a capacity is remembered in multi-type, restored in mono-type and excluded from the bridge",
    "Dashboard header search opens Explorer filtered on the entered text"
  ],
  "local-draft-export.spec.ts": [
    "a failed local draft write can export and recover the latest edits",
    "a refused localStorage getter still lets the demo editor export current input",
    "a refused localStorage and sessionStorage getter still lets the demo editor export current input"
  ],
  "map-runtime.spec.ts": [
    "the installed map renders and zooms with WebGL2",
    "the installed map renders and zooms with WebGL1 fallback"
  ],
  "mobile-shell.spec.ts": [
    "Explorer : le main egale la largeur d'ecran (+/-2px) a 320px",
    "Explorer : le main egale la largeur d'ecran (+/-2px) a 390px",
    "Explorer : le main egale la largeur d'ecran (+/-2px) a 767px",
    "CRM : le main egale la largeur d'ecran (+/-2px) a 390px",
    "Aide, Tableau de bord et CRM restent dans le viewport à 320px",
    "Aide, Tableau de bord et CRM restent dans le viewport à 375px",
    "CRM s'hydrate sur accès direct et rechargement",
    "Explorer : le main egale largeur - rail (88px) au seuil bureau 768px",
    "la navigation mobile ouvre Notifications puis Profil sans laisser deux tiroirs empilés",
    "aucun désaccord d'hydratation au chargement ni après restauration des références",
    "les commandes carte ne se chevauchent pas en mode « Liste et carte » à 1181px",
    "les commandes carte ne se chevauchent pas en mode « Liste et carte » à 1280px"
  ],
  "object-editor.spec.ts": [
    "full-page editor renders edit-flat shell and split-pane layout",
    "aperçu fiche opens drawer without leaving edit route",
    "an addressless fiche keeps its commune and GPS fields",
    "the commercial name error focuses the missing field from both correction actions",
    "editor navigation and keyboard scrolling match the cards for HOTRUN0000000001",
    "editor navigation and keyboard scrolling match the cards for RESRUN0000000002",
    "editor navigation and keyboard scrolling match the cards for ITIRUN000000003"
  ],
  "pdf-runtime.spec.ts": [
    "the real browser PDF rasterizer uses the shipped worker and returns page pixels"
  ],
  "create-object-location.spec.ts": [
    "08.3 type focus 1280px",
    "08.3 type focus 390px",
    "08.3 type focus 320px",
    "08.3 type focus 640px",
    "08.3 type focus 1280px forced colors",
    "08.4 create label remains legible across all seven archetypes",
    "creation requires an address and derives the commune from a postal code",
    "a shared postal code requires a commune selection and the dialog fits a narrow viewport"
  ],
  "type-routing.spec.ts": [
    "creation routes to RES",
    "creation routes to ITI",
    "creation routes to FMA",
    "creation routes to ASC",
    "creation routes to LOI",
    "creation routes to PCU",
    "creation routes to PNA",
    "creation routes to PSV",
    "creation routes to SPU",
    "creation routes to PRD",
    "creation routes to VIL",
    "creation routes to COM",
    "creation routes to ACT",
    "creation routes to HOT",
    "creation routes to HLO",
    "creation routes to HPA",
    "creation routes to CAMP",
    "creation routes to RVA",
    "ORG is excluded from object creation"
  ]
};
