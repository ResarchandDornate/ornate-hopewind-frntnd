// Display size (UI zoom) — for TVs and wall screens.
//
// A TV browser reports a small CSS viewport (960–1280px) at a 2–3x pixel
// ratio, so the app renders its tablet layout blown up to fill the panel:
// one or two columns of huge cards. Zooming the root back down gives the
// desktop layout instead. Viewport-height utilities divide by --app-zoom so
// full-height chrome (sidebar, modals) still fills the screen when zoomed.

export const SCALE_STORAGE_KEY = "krishnabox.display-scale";

export const SCALE_OPTIONS = [
  { value: "auto", label: "Auto" },
  { value: "1", label: "100%" },
  { value: "0.9", label: "90%" },
  { value: "0.8", label: "80%" },
  { value: "0.67", label: "67%" },
];

const VALID = SCALE_OPTIONS.map((o) => o.value);
const TV_UA = "SMART-TV|SmartTV|Tizen|Web0S|webOS|BRAVIA|Android TV|AndroidTV|GoogleTV|AFT[A-Z]|CrKey|HbbTV|NetCast|Roku";
const TV_SCALE = 0.67;

// Shared by the pre-paint script and React, so it lives as source text
// (a function's toString() would not survive minification).
// Auto steps the whole UI down as the screen widens, so a big monitor or TV
// gets a compact, denser layout instead of the laptop layout blown up.
// innerWidth is the viewport and is NOT affected by CSS zoom, so re-running
// this on resize can never feed back on itself.
const AUTO_STEPS = [
  [2560, 0.67],
  [1920, 0.8],
  [1680, 0.85],
  [1440, 0.9],
];

const APPLY_SRC = `function applyScale(pref){var tv=new RegExp(${JSON.stringify(
  TV_UA
)},"i").test(navigator.userAgent);var z;if(pref==="auto"||!pref){if(tv){z=${TV_SCALE};}else{z=1;var w=window.innerWidth,s=${JSON.stringify(
  AUTO_STEPS
)};for(var i=0;i<s.length;i++){if(w>=s[i][0]){z=s[i][1];break;}}}}else{z=parseFloat(pref)||1;}var e=document.documentElement;e.style.zoom=z===1?"":String(z);e.style.setProperty("--app-zoom",String(z));return z;}`;

// Blocking <head> script: reads ?scale=80 (or 0.8 / auto) from the URL and
// remembers it — the easy way to set it on a TV with only a remote — then
// applies the stored preference before first paint.
export const SCALE_INIT_SCRIPT = `(function(){try{${APPLY_SRC};var k=${JSON.stringify(
  SCALE_STORAGE_KEY
)};var v=${JSON.stringify(VALID)};var q=new URLSearchParams(location.search).get("scale");if(q){if(q!=="auto"){var n=parseFloat(q);if(n>2)n=n/100;q=String(Math.round(n*100)/100);}if(v.indexOf(q)>=0)localStorage.setItem(k,q);}var p=localStorage.getItem(k);if(v.indexOf(p)<0)p="auto";applyScale(p);var t;window.addEventListener("resize",function(){clearTimeout(t);t=setTimeout(function(){var c=localStorage.getItem(k);if(v.indexOf(c)<0||c==="auto")applyScale("auto");},150);});}catch(e){}})();`;

export function getScalePreference() {
  try {
    const p = window.localStorage.getItem(SCALE_STORAGE_KEY);
    return VALID.includes(p) ? p : "auto";
  } catch {
    return "auto";
  }
}

export function setScalePreference(pref) {
  if (!VALID.includes(pref)) return;
  try {
    window.localStorage.setItem(SCALE_STORAGE_KEY, pref);
  } catch {
    // storage blocked — still apply for this page view
  }
  // eslint-disable-next-line no-new-func
  new Function("pref", `${APPLY_SRC}; return applyScale(pref);`)(pref);
  // Charts size themselves from the container; nudge them to re-measure.
  window.dispatchEvent(new Event("resize"));
}
