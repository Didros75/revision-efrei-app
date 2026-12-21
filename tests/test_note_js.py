"""Calculs des tableaux et des graphiques d'une note (app/app.js), exécutés avec Node."""
import re
import shutil
import subprocess
import unittest
from pathlib import Path

JS = (Path(__file__).parent.parent / "app" / "app.js").read_text(encoding="utf-8")
ESSAIS = r"""
const A = require('assert'), leve = (f, m) => A.throws(f, m);
// tableau 2 x 2 : l'écriture suit sa case, ou part avec elle
const av = leTableau(10, 10, [100, 100], [40, 40], false), t = { p: [[130, 70, .5]] }, b = [130, 70, 130, 70];
A.deepStrictEqual(encreTableau(av, leTableau(10, 10, [150, 100], [40, 60], false), t, b), { p: [[180, 70, .5]] }.p ? Object.assign({}, t, { p: [[180, 70, .5]] }) : 0);
A.deepStrictEqual(encreTableau(av, leTableau(10, 10, [100, 100, 100], [40, 40], false), t, b, i => i + 1).p, [[230, 70, .5]]);
A.strictEqual(encreTableau(av, leTableau(10, 10, [100], [40, 40], false), t, b, i => i === 1 ? -1 : i), null);
// stylo noir : blanc sur papier sombre seulement, les autres couleurs ne bougent pas
A.deepStrictEqual(['blanc', 'creme', 'sombre', undefined].map(p => encreSur('#1d1d1f', p)), ['#1d1d1f', '#1d1d1f', '#ffffff', '#1d1d1f']); A.strictEqual(encreSur('#d12f2f', 'sombre'), '#d12f2f');
A.deepStrictEqual([encreSur('creme', 'sombre'), encreSur('sombre', 'blanc')], ['#ffffff', '#1d1d1f']);  // anciens traits
// équations
const f = s => lireEquation(s).f, imp = s => lireEquation(s).imp;
A.strictEqual(f('y = 2x + 1')(3), 7); A.strictEqual(f('f(x) = x² − 0,5')(2), 3.5); A.strictEqual(f('|x| + √4')(-3), 5); A.strictEqual(f('3')(9), 3);
A.ok(Math.abs(f('x sin(x)')(2) - 2 * Math.sin(2)) < 1e-12); A.ok(Math.abs(f('exp(x)')(1) - Math.E) < 1e-12);
A.strictEqual(imp('x² + y² = 4')(2, 0), 0); A.strictEqual(imp('x = 2')(3, 9), 1); A.strictEqual(imp('y = xy')(2, 3), -3);
A.deepStrictEqual(lireEquation('A(1,5 ; −2)'), { pt: [1.5, -2], nom: 'A' }); A.deepStrictEqual(lireEquation('(1, 2)'), { pt: [1, 2], nom: '' });
['y =', 'z + 1', '2 = 3 = 4', 'alert(1)', 'y = (x'].forEach(s => leve(() => lireEquation(s)));
// bornes et pas
A.deepStrictEqual(lireAxe('x', '0', '1', ''), [0, 1, 0.1, 0]);
A.deepStrictEqual(lireAxe('x', '−2π', '2π', 'π/2').map(v => +v.toFixed(3)), [-6.283, 6.283, 1.571, 1]);
try { lireAxe('x', '0', '10000', '0,5'); A.fail(); } catch (e) { A.match(e.message, /trop de graduations/); A.strictEqual(e.pas, 200); }
lireAxe('x', '0', '10000', '200');
[['1', '0', '1'], ['0', '1', '0'], ['0', '1', '-1'], ['a', '1', '1'], ['0', 'x', '1'], ['0', '1/0', '1']].forEach(a => leve(() => lireAxe('x', ...a)));
A.deepStrictEqual([graduation(3 * Math.PI / 2, 1), graduation(-Math.PI, 1), graduation(0.1 * 3), graduation(-2), graduation(0)], ['3π/2', '−π', '0,3', '−2', '0']);
// relecture du fichier : tableaux et graphiques gardés, objets abîmés laissés de côté
const plan = { x: [0, 1, 1, 0], y: [0, 1, 1, 0], eq: [{ t: 'y = x', c: '#000' }] }, ici = { x: 1, y: 1, l: 100, h: 100 }, garde = o => objetValide(JSON.parse(JSON.stringify(Object.assign({}, ici, o))));
A.ok(objetValide(JSON.parse(JSON.stringify(av))) && garde({ plan }) && garde({ img: 'a'.repeat(40) + '.png' }));
A.ok(![null, av.tab].some(objetValide) && !garde({}) && !garde({ tab: { c: [], l: [1] } }) && !garde({ plan: Object.assign({}, plan, { x: [0, 1, 1e-9, 0] }) }) && !garde({ img: '../x' }));
// pages du PDF : on coupe au-dessus de ce qui tomberait au milieu, de proche en proche ; plus grand qu'une page : coupé quand même
A.deepStrictEqual(coupesPages([[10, 20]], 100, 100, 98), [0]); A.deepStrictEqual(coupesPages([], 250, 100, 98), [0, 100, 198]);
A.deepStrictEqual(coupesPages([[90, 130], [80, 91]], 150, 100, 98), [0, 80]); A.deepStrictEqual(coupesPages([[50, 300]], 300, 100, 98), [0, 100, 198, 296]);
A.deepStrictEqual(coupesPages([[20, 60], [59, 110]], 110, 100, 98), [0, 100]);  // sinon page presque vide
A.deepStrictEqual(blocsTableau(leTableau(0, 50, [10], [20, 30], false), 100), [[49, 101]]);
A.deepStrictEqual(blocsTableau(leTableau(0, 50, [10], [40, 40], false), 100), [[49, 90], [90, 131]]);
// cercle de rayon 2 : tous les segments à 2 du centre ; 1/x = y ne trace pas la droite x = 0
const s = segmentsCourbe(imp('x^2 + y^2 = 4'), [-3, 3], [-3, 3], 100, 100);
A.ok(s.length > 100 && s.every(q => Math.abs(Math.hypot(q[0], q[1]) - 2) < .01));
A.ok(segmentsCourbe(imp('1/x - y = 0'), [-3.01, 3], [-3, 3], 100, 100).every(q => Math.abs(q[0]) > .2));
// réponse de l'IA : texte + ajouts ramenés dans le passage ; types, couleurs et positions douteux refusés ; jamais de suppression
const cad = { x: 100, y: 200, l: 400, h: 100 };
const ia = actionsIA('Voilà.\n```actions\n' + JSON.stringify({ objets: [
  { type: 'entourer', zone: [0, 0, .5, .5], couleur: '#198a4a' }, { type: 'souligner', zone: [0, 0, 1, 2], couleur: 'red;x' },
  { type: 'fleche', de: [0, 0], a: [1, 1] }, { type: 'texte', md: 'Bis', couleur: '#1f5fd1' }, { type: 'supprimer', id: 1 }, { type: 'entourer', zone: ['a', 0, 1, 1] },
  { type: 'graphe', x: [-3, 3], y: [-2, 8], eq: ['y = x^2 - 1', 'A(1;0)'] }, { type: 'graphe', x: [3, -3], y: [0, 1], eq: ['y = x'] }] }) + '\n```', cad);
A.strictEqual(ia.md, 'Voilà.'); A.deepStrictEqual(ia.textes, [{ md: 'Bis', c: '#1f5fd1' }]);
A.strictEqual(ia.traits.length, 3); A.strictEqual(ia.traits[0].c, '#198a4a'); A.strictEqual(ia.traits[1].c, '#d12f2f');
A.ok(ia.traits.every(t => t.f && t.p.every(q => q[0] >= 90 && q[0] <= 510 && q[1] >= 190 && q[1] <= 310)));
A.deepStrictEqual(ia.traits[1].p.map(q => q.slice(0, 2)), [[100, 303], [500, 303]]);  // position hors image ramenée au bord
A.strictEqual(ia.plans.length, 1); A.ok(objetValide({ plan: ia.plans[0], x: 0, y: 0, l: 360, h: 270 }));
A.deepStrictEqual(actionsIA('Juste du texte', cad), { md: 'Juste du texte', textes: [], traits: [], plans: [], couleurs: [] });
A.strictEqual(actionsIA('Texte\n```actions\n{pas du json\n```', cad).md, 'Texte');
// surligner, recolorer (copies, rien d'effacé), texte posé, formules « $… $ » réparées
const ia2 = actionsIA('Total : $64 - 2 = $ 62, et $ x $.\n```actions\n' + JSON.stringify({ objets: [{ type: 'surligner', zone: [0, 0, .5, .2] }, { type: 'recolorer', zone: [0, 0, .5, .5], couleur: '#d12f2f' },
  { type: 'texte', md: 'ici', pos: [1.2, .1] }, { type: 'texte', md: 'loin', pos: [9, 9] }] }) + '\n```', cad);
A.strictEqual(ia2.md, 'Total : $64 - 2 =$ 62, et $x$.');
A.deepStrictEqual(ia2.traits[0], { o: 'surligneur', c: '#ffe14d', e: 24, p: [[100, 210, .5], [300, 210, .5]] });
A.deepStrictEqual(ia2.textes.map(t => t.pos), [[580, 210], [740, 360]]);
const mien = { c: '#1d1d1f', e: 2, p: [[110, 210, .5], [150, 220, .5]] }, ailleurs = { c: '#1d1d1f', e: 2, p: [[450, 290, .5]] }, apres = recolorerIA([mien, ailleurs], ia2.couleurs);
// flèche courbe de l'IA : un seul trait, qui finit par sa pointe
const fl = actionsIA('```actions\n' + JSON.stringify({ objets: [{ type: 'fleche', de: [0, 1], a: [1, 1], par: [.5, 0] }] }) + '\n```', cad).traits[0];
A.ok(fl.f && fl.p.length === 28); A.deepStrictEqual(fl.p[fl.p.length - 2].slice(0, 2), [500, 300]); A.ok(fl.p[12][1] < 260);
A.strictEqual(apres[0].c, '#d12f2f'); A.strictEqual(mien.c, '#1d1d1f'); A.strictEqual(apres[1], ailleurs); A.strictEqual(apres.length, 2);
"""


@unittest.skipUnless(shutil.which("node"), "Node absent")
class NoteJs(unittest.TestCase):
    def test_calculs(self):
        code = re.search(r"  var FONCS = .*?(?=  var COUL_COURBES)", JS, re.S)[0] + re.search(r"// <calculs-note>.*?// </calculs-note>", JS, re.S)[0]
        r = subprocess.run(["node", "-"], input=code + ESSAIS, capture_output=True, text=True, encoding="utf-8", timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr[-1500:])

    def test_documents_par_chapitre(self):
        code = re.search(r"  function rangerParChapitre\(.*?\n  }\n", JS, re.S)[0] + r"""
const chap = (id, titre, ...ks) => ({ id, titre, cm: ks.map(k => ({ k })) });
const chaps = [chap('auto:1', 'Chapitre 1', 2), chap('auto:2', 'Chapitre 2', 0, 1), chap('auto:3', 'Chapitre 3', 1), chap('auto:Cours|IPv6|1', 'IPv6', 3)];
const docs = ['b', 'a', 'Chapitre 1', 'IPv6', 'sans texte'].map(titre => ({ titre }));
// ordre des chapitres ; chaque document une seule fois, même sans chapitre
require('assert').deepStrictEqual(rangerParChapitre(chaps, docs, 'cm').map(s => [s.titre, ...s.ks]),
  [['Chapitre 1', 2], ['Chapitre 2', 0], ['Plusieurs chapitres', 1], ['Sans chapitre', 3, 4]]);
"""
        r = subprocess.run(["node", "-"], input=code, capture_output=True, text=True, encoding="utf-8", timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr[-1500:])


if __name__ == "__main__":
    unittest.main()
