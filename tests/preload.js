#!/usr/bin/env node
// Faster start (#667): every module js/main.js reaches by a static import gets a <link rel="modulepreload"> in
// web/index.html, so the phone asks for all of them at once instead of one import level after another.
// `node tests/preload.js` writes the list between the two marker lines; the pre-commit hook runs it and adds
// index.html, and run.js fails when the list is stale. A dynamic import() (marked, loaded on first use) stays out.
const fs = require('fs'), path = require('path');

const START = '<!-- modulepreload (#667): written by tests/preload.js, do not edit -->', END = '<!-- /modulepreload -->';

// the static import graph from main.js, in the order a browser meets the files (depth first, as written)
function modules(web) {
  const seen = [], visit = f => {
    if (seen.includes(f)) return;
    seen.push(f);
    const src = fs.readFileSync(path.join(web, 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(/^\s*(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?['"]\.\/([\w.-]+\.js)['"]/gm)) visit(m[1]);
  };
  visit('main.js');
  return seen;
}

function block(web) {
  return [START, ...modules(web).map(f => `<link rel="modulepreload" href="js/${f}">`), END].join('\n');
}

// index.html with the list made fresh; the block goes right before </head> the first time
function fresh(web) {
  const file = path.join(web, 'index.html'), html = fs.readFileSync(file, 'utf8'), b = block(web);
  const i = html.indexOf(START), j = html.indexOf(END);
  return i >= 0 && j > i ? html.slice(0, i) + b + html.slice(j + END.length) : html.replace('</head>', `${b}\n</head>`);
}

const stale = web => fresh(web) !== fs.readFileSync(path.join(web, 'index.html'), 'utf8');

module.exports = { modules, fresh, stale };

if (require.main === module) {
  const web = path.resolve(process.env.BOARD_WEB || path.join(__dirname, '..', 'web')), file = path.join(web, 'index.html');
  if (stale(web)) { fs.writeFileSync(file, fresh(web)); console.log('preload: web/index.html updated'); }
}
