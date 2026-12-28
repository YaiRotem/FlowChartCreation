'use strict';
window.__fccAppScript = true;
/* =====================================================================
   FlowChartCreation — standalone diagram studio
   Sections: config · i18n · utils · storage · validation · editor ·
             render · view · export · files · network · review · UI · tests · app
   ===================================================================== */
const APP_VERSION = '__APP_VERSION__',
  BUILD_DATE = '__BUILD_DATE__',
  MERMAID_VERSION = '__MERMAID_VERSION__',
  JSPDF_VERSION = '__JSPDF_VERSION__';
const LS_PREFIX = 'fcc.v2.';
const LIMITS = {
  codeChars: 200000,
  nameChars: 80,
  projectBytes: 50e6, // a backup of a whole library can be large
  maxDim: 16000,
  maxArea: 120e6,
  history: 20,
  snapshotGapMs: 120000
};
const THEMES = ['dark', 'default', 'forest', 'neutral'];
const BGS = ['dark', 'light', 'transparent'];
const BG_COLOR = { dark: '#0f172a', light: '#ffffff', transparent: null };
const PDF_MODES = ['fit', 'a4', 'a3', 'a4tiles'];
const FONT_STACK = '"Segoe UI", system-ui, -apple-system, "Noto Sans Hebrew", "Arial Hebrew", Arial, sans-serif';
const HEB_RE = /[֐-׿יִ-ﭏ]/;
const ID_RE = /^[a-z0-9-]{1,64}$/;
