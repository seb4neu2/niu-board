// The check a build step would do (#445): web/js is plain browser modules, so a name used but not imported only
// fails when its line runs, and a wrong import leaves the page empty. This reads every module and reports:
// a name that is not declared or imported, an import the other file does not export, an import nobody uses,
// and a write to an import (it can only be read: what another module must set lives in S, state.js).
// Needs acorn and eslint-scope: `cd tests && npm install` (once).
const fs = require('fs'), path = require('path');

module.exports = dir => {
  let acorn, escope;
  try { acorn = require('acorn'); escope = require('eslint-scope'); } catch { return { problems: ['names check: acorn and eslint-scope are missing, run: cd tests && npm install'], unknown: [] }; }
  const problems = [], unknown = [], mods = {};
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
    let ast;
    try { ast = acorn.parse(fs.readFileSync(path.join(dir, f), 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', locations: true, ranges: true }); } catch (e) { problems.push(`${f}: ${e.message}`); continue; }
    const scopes = escope.analyze(ast, { ecmaVersion: 2022, sourceType: 'module' }), top = scopes.globalScope.childScopes[0];
    const exports = new Set(), imports = [];
    for (const n of ast.body) {
      if (n.type === 'ImportDeclaration') imports.push({ from: path.basename(n.source.value), names: n.specifiers.map(s => s.imported?.name), line: n.loc.start.line, raw: n.source.value });
      if (n.type === 'ExportNamedDeclaration') {
        for (const s of n.specifiers) exports.add(s.exported.name);
        const d = n.declaration;
        if (d?.id) exports.add(d.id.name);
        for (const v of d?.declarations || []) for (const id of scopes.getDeclaredVariables(v)) exports.add(id.name);
      }
    }
    mods[f] = { exports, imports };
    for (const r of scopes.globalScope.through) unknown.push({ name: r.identifier.name, where: `${f}:${r.identifier.loc.start.line}` });
    for (const v of top.variables) {
      if (v.defs[0]?.type !== 'ImportBinding') continue;
      if (!v.references.length) problems.push(`${f}: imports ${v.name} and never uses it`);
      for (const r of v.references) if (r.isWrite()) problems.push(`${f}:${r.identifier.loc.start.line}: sets ${v.name}, an import (read-only): keep it in S (state.js) or set it in its own module`);
    }
  }
  for (const [f, m] of Object.entries(mods)) for (const i of m.imports) {
    if (!/^\.\/[\w-]+\.js$/.test(i.raw) || !mods[i.from]) { problems.push(`${f}:${i.line}: imports from ${i.raw}, no such module`); continue; }
    for (const n of i.names) if (n && !mods[i.from].exports.has(n)) problems.push(`${f}:${i.line}: ${i.from} does not export ${n}`);
  }
  return { problems, unknown };
};
