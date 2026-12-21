/* MyStudies : appli mono-page. Données : /api/donnees (appli PC, lu en direct) ou, sur le téléphone, la branche « cours » du dépôt privé (data.json). */
(function () {
  'use strict';
  var D = window.DONNEES || { matieres: [], maj: '' };
  // Site du téléphone : l'interface seule est publique, les cours sont dans la branche « cours » du dépôt privé (lus avec le jeton).
  var SITE_PRIVE = !!window.SITE_PRIVE;
  var APPLI_PC = !window.DONNEES && !SITE_PRIVE; // servie par le pont : tout est lu en direct dans le dossier des cours
  var etatIA = { moteur: 'claude', configuree: false };  // qui transcrit les manuscrits (Réglages), lu au démarrage
  var vue = document.getElementById('vue');
  var titre = document.getElementById('titre');
  var retour = document.getElementById('retour');
  var NOM = 'MyStudies';
  var JOURS = [0, 1, 3, 7, 14, 30, 60]; // boîtes de répétition espacée
  var MAITRISE = 3; // une carte revue après 7 jours ou plus est « maîtrisée »
  var CLE = 'revisions-suivi-v1', CLE_QCM = 'revisions-qcm-v1', CLE_REG = 'revisions-reglages-v1', CLE_PLIS = 'revisions-plis-v1';

  // ---------- outils ----------
  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function matiere(id) { return D.matieres.concat(D.archivees || []).filter(function (m) { return m.id === id; })[0]; }
  // « Mes cours archivés » : années, modules, matières ou documents (chemins depuis Cours/, dans Cours/_archives.json).
  function archive(chemin) { return (D.archives || []).some(function (x) { return chemin === x || chemin.indexOf(x + '/') === 0; }); }
  // Dans une matière archivée (elle-même ou son année), ses documents restent visibles quand on l'ouvre.
  function docArchive(m, chemin) { return !!chemin && !archive(m.chemin) && archive(m.chemin + '/' + chemin); }
  function preparerArchives() {
    var tous = D.matieres.concat(D.archivees || []);
    D.archivees = tous.filter(function (m) { return archive(m.chemin); });
    D.matieres = tous.filter(function (m) { return !archive(m.chemin); });
  }
  preparerArchives();
  function aller(h) { location.hash = h; }
  // Le jeton du téléphone est aussi gardé dans un cookie : iOS le copie vers l'icône de l'écran d'accueil (pas le localStorage).
  var CLE_JETON_COOKIE = 'mystudies-jeton-boite';
  function cookieJeton(v) {
    try { document.cookie = CLE_JETON_COOKIE + '=' + encodeURIComponent(v || '') + '; path=/; max-age=' + (v ? 31536000 : 0) + '; SameSite=Strict' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (e) { /* cookies bloqués */ }
  }
  function lire(cle, def) {
    try {
      var v = JSON.parse(localStorage.getItem(cle) || 'null');
      if (!v && cle === CLE_JETON_COOKIE) {
        var c = new RegExp('(?:^|; )' + cle + '=([^;]+)').exec(document.cookie);
        if (c) { v = decodeURIComponent(c[1]); localStorage.setItem(cle, JSON.stringify(v)); }
      }
      return v || def;
    } catch (e) { return def; }
  }
  function ecrire(cle, v) {
    try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ }
    if (cle === CLE_JETON_COOKIE) { cookieJeton(v); bdJeton('ecrire', v); demanderStockageDurable(); }
  }
  // Le jeton est gardé à trois endroits (localStorage, cookie, IndexedDB) : si iOS en vide un, un autre le remet au démarrage (restaurerJeton).
  function bdJeton(op, v) {
    return new Promise(function (ok) {
      try {
        var q = indexedDB.open('mystudies-jeton', 1);
        q.onupgradeneeded = function () { q.result.createObjectStore('kv'); };
        q.onerror = function () { ok(''); };
        q.onsuccess = function () {
          try {
            var s = q.result.transaction('kv', 'readwrite').objectStore('kv');
            if (op === 'ecrire') { if (v) s.put(v, 'jeton'); else s.delete('jeton'); ok(''); }
            else { var r = s.get('jeton'); r.onsuccess = function () { ok(r.result || ''); }; r.onerror = function () { ok(''); }; }
          } catch (e) { ok(''); }
        };
      } catch (e) { ok(''); }
    });
  }
  function demanderStockageDurable() { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* refusé : tant pis */ } }
  function restaurerJeton() {
    if (lire(CLE_JETON_COOKIE, '')) { ecrire(CLE_JETON_COOKIE, lire(CLE_JETON_COOKIE, '')); return Promise.resolve(); }  // présent : on le recopie aux autres endroits
    return bdJeton('lire').then(function (t) { if (t) ecrire(CLE_JETON_COOKIE, t); });
  }
  function jourMs(iso) { var p = String(iso).split('-'); return new Date(+p[0], p[1] - 1, +p[2]).getTime(); }
  // Progression des cartes : _flashcards.json. Sur le téléphone (site public), ce qu'on y a révisé passe devant.
  function lireSuivi() {
    var s = {}, local = APPLI_PC ? {} : lire(CLE, {});
    (D.matieres || []).forEach(function (m) {
      var e = m.etatsCartes || {};
      (m.cartes || []).forEach(function (c) { var x = e[c.idMod]; if (x) s[c.id] = { b: x.boite, due: jourMs(x.prochaine) }; });
    });
    Object.keys(local).forEach(function (k) { s[k] = local[k]; });
    return s;
  }
  function aujourdhui() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function isoJour() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function joursAvant(iso) { var p = iso.split('-'); return Math.round((new Date(+p[0], p[1] - 1, +p[2]).getTime() - aujourdhui()) / 86400000); }
  function dateCourte(iso) { var p = iso.split('-'); return p[2] + '/' + p[1]; }
  function dans(n) { return n === 0 ? "aujourd'hui" : n === 1 ? 'demain' : 'dans ' + n + ' jours'; }
  function estDue(id, s) { var c = s[id]; return !c || c.due <= aujourdhui(); }
  function pluriel(n, mot) { return n + ' ' + mot + (n > 1 ? 's' : ''); }
  function sansAccent(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  function prochain(m) {
    var l = (m.echeances || []).filter(function (e) { return joursAvant(e.date) >= 0; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    return l[0];
  }
  function maitrise(cartes, s) {
    if (!cartes.length) return 0;
    var n = cartes.filter(function (c) { return s[c.id] && s[c.id].b >= MAITRISE; }).length;
    return Math.round(100 * n / cartes.length);
  }

  // ---------- lecteur PDF (PDF.js : marche aussi sur téléphone) ----------
  var PDFJS = 'vendor/';
  var PIXELS_PAGE = 24e6;  // taille maximale d'une page dessinée (environ 100 Mo) : au-delà, un grand zoom remplirait la mémoire
  function racineDefilement(el) {
    for (var x = el.parentElement; x; x = x.parentElement) if (x.classList && x.classList.contains('volet')) return x;
    return null;
  }
  // ---------- Annoter un document (appli PC) : dessins au stylo ou au surligneur par-dessus les pages, gardés à part (_annotations) ----------
  // Coordonnées : la page fait 1000 unités de large, quel que soit le zoom (le calque SVG suit la taille de la page).
  var ANNOT_COULEURS = ['#1d1d1f', '#1f5fd1', '#d12f2f', '#198a4a', '#ffe14d', '#7ee08a', '#ff9ad5'];
  function annoterPdf(boite, cases) {
    var cle = boite.dataset.annot.split('|'), url = '/api/annotations?m=' + encodeURIComponent(cle[0]) + '&doc=' + encodeURIComponent(cle[1]);
    var pages = {}, outil = lire('annot-outil', 'stylo'), couleur = lire('annot-couleur', '#d12f2f'), passe = [], minuterie = 0, trait = null;
    var NS = 'http://www.w3.org/2000/svg';
    function calque(c) {
      var s = c.querySelector(':scope > svg.annot');
      if (s) return s;
      var a = (c.style.aspectRatio || '1 / 1.414').split('/').map(parseFloat);
      s = document.createElementNS(NS, 'svg');
      s.setAttribute('class', 'annot'); s.setAttribute('viewBox', '0 0 1000 ' + Math.round(1000 * a[1] / a[0]));
      c.appendChild(s);
      return s;
    }
    function dessin(t) {
      if (t.o === 'texte') {
        var g = document.createElementNS(NS, 'text');
        g.setAttribute('fill', t.c); g.setAttribute('font-size', t.s);
        t.t.split('\n').forEach(function (l, i) {
          var s = document.createElementNS(NS, 'tspan');
          s.setAttribute('x', t.x + 2); s.setAttribute('y', t.y + 2 + (i + .5) * t.s * 1.35); s.setAttribute('dominant-baseline', 'central');
          s.textContent = l; g.appendChild(s);
        });
        return g;
      }
      var p = document.createElementNS(NS, 'polyline');
      p.setAttribute('points', t.p.map(function (q) { return q[0] + ',' + q[1]; }).join(' '));
      p.setAttribute('stroke', t.c); p.setAttribute('stroke-width', t.e);
      if (t.o === 'surligneur') p.setAttribute('class', 'fluo');
      return p;
    }
    function peindre(n) {
      var s = calque(cases[n - 1]);
      s.innerHTML = '';
      (pages[n] || []).forEach(function (t) { if (!textesCaches.has(t)) s.appendChild(dessin(t)); });
    }
    function enregistrer() {
      clearTimeout(minuterie);
      minuterie = setTimeout(function () {
        posterJson(url, { pages: pages }).catch(function (e) { bandeauClaude('<strong>Annotations pas enregistrées</strong><br>' + esc(e.message), 6000); });
      }, 800);
    }
    fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      pages = j.pages || {};
      Object.keys(pages).forEach(function (n) { if (cases[n - 1]) peindre(+n); });
    }).catch(function () {});
    // Barre flottante en bas : « Annoter », puis les outils
    var barre = document.createElement('div');
    barre.className = 'annot-outils';
    boite.appendChild(barre);
    function majBarre() {
      var on = boite.classList.contains('annote');
      barre.classList.toggle('fermee', !on);
      barre.innerHTML = !on ? '<button class="outil" data-a="on" title="Annoter ce document" aria-label="Annoter ce document">' + noteIc('stylo') + '</button>' :
        [['stylo', 'Stylo'], ['surligneur', 'Surligneur'], ['texte', 'Texte'], ['gomme', 'Gomme']].map(function (x) { return '<button class="outil' + (outil === x[0] ? ' actif' : '') + '" data-o="' + x[0] + '" title="' + x[1] + '" aria-label="' + x[1] + '" aria-pressed="' + (outil === x[0]) + '">' + noteIc(x[0]) + '</button>'; }).join('') +
        '<span class="note-sep"></span>' + ANNOT_COULEURS.map(function (c) { return '<button class="pastille-couleur' + (c === couleur ? ' actif' : '') + '" data-c="' + c + '" style="background:' + c + '" aria-label="Couleur" aria-pressed="' + (c === couleur) + '"></button>'; }).join('') +
        '<span class="note-sep"></span><button class="outil" data-a="annuler" title="Annuler" aria-label="Annuler">' + noteIc('annuler') + '</button><button class="bouton second petit" data-a="off">Terminer</button>';
    }
    majBarre();
    barre.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.a === 'on' || b.dataset.a === 'off') boite.classList.toggle('annote', b.dataset.a === 'on');
      if (b.dataset.o) { outil = b.dataset.o; ecrire('annot-outil', outil); }
      if (b.dataset.c) { couleur = b.dataset.c; ecrire('annot-couleur', couleur); if (outil === 'gomme') outil = 'stylo'; }
      if (b.dataset.a === 'annuler' && passe.length) { var av = passe.pop(); pages[av[0]] = av[1]; peindre(av[0]); enregistrer(); }
      majBarre();
    });
    function point(e, s) { var r = s.getBoundingClientRect(), k = 1000 / r.width; return [Math.round((e.clientX - r.left) * k * 10) / 10, Math.round((e.clientY - r.top) * k * 10) / 10]; }
    function sur(t, q) { return t.o === 'texte' && q[0] >= t.x - 4 && q[0] <= t.x + t.l + 4 && q[1] >= t.y - 4 && q[1] <= t.y + t.h + 4; }
    // Texte tapé sur la page : 16 unités ≈ du 12 pt sur une page A4.
    function ecrireTexte(c, n, q, ancien) {
      var s = calque(c), k = 1000 / s.getBoundingClientRect().width, t = ancien || { o: 'texte', t: '', c: couleur === '#ffe14d' || couleur === '#7ee08a' || couleur === '#ff9ad5' ? '#1d1d1f' : couleur, s: 16, x: q[0], y: Math.max(0, q[1] - 12) };
      var x = t.x, y = t.y;
      var z = zoneTexte(c, t.t, function (dx, dy) { x += dx * k; y += dy * k; placer(); }), ta = z.ta;
      if (ancien) { textesCaches.add(ancien); peindre(n); }
      ta.wrap = 'off'; ta.style.color = t.c;
      function placer() { z.b.style.left = x / k + 'px'; z.b.style.top = y / k + 'px'; ta.style.fontSize = t.s / k + 'px'; }
      function largeur() { ta.style.width = '40px'; ta.style.width = Math.max(120, ta.scrollWidth + 8) + 'px'; z.hauteur(); }
      placer(); largeur(); ta.focus();
      ta.addEventListener('input', largeur);
      ta.onkeydown = function (e) { if (e.key === 'Escape') ta.finir(); };
      ta.onblur = ta.finir = function () {
        if (z.fini) return;
        z.fini = true;  // retirer la zone la fait perdre le curseur : pas deux fois
        var v = ta.value.replace(/\s+$/, ''), l = ta.offsetWidth * k, h = ta.offsetHeight * k;
        z.b.remove();
        if (ancien) textesCaches.delete(ancien);
        if (!(ancien && v === t.t && x === t.x && y === t.y) && (v || ancien)) {
          passe.push([n, (pages[n] || []).slice()]);
          pages[n] = (pages[n] || []).filter(function (a) { return a !== ancien; });
          if (v) pages[n].push({ o: 'texte', t: v, c: t.c, s: t.s, x: Math.round(x), y: Math.round(y), l: Math.round(l), h: Math.round(h), p: [] });
          enregistrer();
        }
        peindre(n);
      };
    }
    function gommer(n, q) {
      var l = pages[n] || [], reste = l.filter(function (t) { return !sur(t, q) && !t.p.some(function (p) { return Math.hypot(p[0] - q[0], p[1] - q[1]) < 14 + t.e / 2; }); });
      if (reste.length !== l.length) { pages[n] = reste; peindre(n); return true; }
    }
    // Stylet et souris dessinent ; le doigt fait toujours défiler (et pincer zoome).
    boite.addEventListener('pointerdown', function (e) {
      var c = e.target.closest && e.target.closest('.pagepdf');
      if (!boite.classList.contains('annote') || !c || e.target.closest('.note-texte-boite') || e.pointerType === 'touch' || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      var n = +c.dataset.n, s = calque(c), q = point(e, s), en = boite.querySelector('.note-texte');
      if (en) { en.finir(); if (outil === 'texte') return; }  // un clic ailleurs termine le texte en cours
      if (outil === 'texte') return ecrireTexte(c, n, q, (pages[n] || []).filter(function (t) { return sur(t, q); }).pop());
      passe.push([n, (pages[n] || []).slice()]);
      if (passe.length > 100) passe.shift();
      try { c.setPointerCapture(e.pointerId); } catch (x) { /* pointeur déjà levé */ }
      if (outil === 'gomme' || (e.buttons & 32)) { trait = { n: n, s: s, gomme: true, id: e.pointerId }; gommer(n, q); return; }
      var t = { o: outil, c: couleur, e: outil === 'surligneur' ? 18 : 2.5, p: [q] };
      trait = { n: n, s: s, t: t, el: s.appendChild(dessin(t)), id: e.pointerId };
    });
    boite.addEventListener('pointermove', function (e) {
      if (!trait || e.pointerId !== trait.id) return;
      var l = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      (l.length ? l : [e]).forEach(function (ev) {
        var q = point(ev, trait.s);
        if (trait.gomme) return gommer(trait.n, q);
        trait.t.p.push(q);
      });
      if (!trait.gomme) trait.el.setAttribute('points', trait.t.p.map(function (q) { return q[0] + ',' + q[1]; }).join(' '));
    });
    function fin(e) {
      if (!trait || e.pointerId !== trait.id) return;
      if (!trait.gomme) (pages[trait.n] = pages[trait.n] || []).push(trait.t);
      trait = null;
      enregistrer();
    }
    boite.addEventListener('pointerup', fin);
    boite.addEventListener('pointercancel', fin);
  }
  function afficherPdf(boite, source, lien, page) {
    if (typeof source === 'string' && /\.docx$/i.test(source)) return afficherWord(boite, source);
    boite.innerHTML = '<p class="info centre">Chargement du PDF…</p>';
    if (SITE_PRIVE && typeof source === 'string' && /^files\//.test(source)) {  // téléphone : le PDF vient du dépôt privé, avec le jeton
      octetsFichier(source).then(function (b) { afficherPdf(boite, b, null, page); })
        .catch(function (e) { boite.innerHTML = '<p class="vide">Impossible de charger ce PDF : ' + esc(e.message) + '</p>'; });
      return;
    }
    if (!window.pdfjsLib) { boite.innerHTML = '<p class="vide">Le lecteur PDF n\'est pas encore chargé (connexion nécessaire la première fois).' + (lien ? ' <a href="' + esc(lien) + '" target="_blank" rel="noopener">Ouvrir le PDF</a>' : '') + '</p>'; return; }
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
    pdfjsLib.getDocument(typeof source === 'string' ? { url: source, disableRange: true, disableStream: true } : { data: source }).promise.then(function (pdf) {
      return pdf.getPage(1).then(function (p1) {
        var v1 = p1.getViewport({ scale: 1 }), ratio = Math.min(window.devicePixelRatio || 1, 2), cases = [], tours = 0, zoom = 1;
        boite.innerHTML = '<div class="pdf-defile"></div><div class="pdf-barre" tabindex="-1" aria-hidden="true" hidden><div></div></div>';
        var cadre = boite.firstChild, barre = boite.lastChild;
        for (var n = 1; n <= pdf.numPages; n++) {
          var c = document.createElement('div');
          c.className = 'pagepdf'; c.dataset.n = n; c.style.aspectRatio = v1.width + ' / ' + v1.height;
          cadre.appendChild(c); cases.push(c);
        }
        if (APPLI_PC && boite.dataset.annot) annoterPdf(boite, cases);
        function dessiner(c) {
          if (c.dataset.fait) return;
          var tour = c.dataset.fait = String(++tours);
          pdf.getPage(+c.dataset.n).then(function (pg) {
            if (c.dataset.fait !== tour) return;  // zoomé encore, ou page déjà loin
            var base = pg.getViewport({ scale: 1 });
            c.style.aspectRatio = base.width + ' / ' + base.height;
            var vp = pg.getViewport({ scale: Math.min((Math.max(280, c.clientWidth) / base.width) * ratio * echelleDe(cadre), Math.sqrt(PIXELS_PAGE / (base.width * base.height))) });
            var cv = document.createElement('canvas'), vieux = c.querySelector('canvas');
            cv.width = vp.width; cv.height = vp.height;
            if (!vieux) c.prepend(cv);
            var peint = pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise.then(function () {
              if (vieux && c.dataset.fait === tour) vieux.replaceWith(cv);  // après un zoom : l'ancienne image reste jusqu'à ce que la nette soit prête
            });
            if (c.querySelector('.textLayer')) return peint;  // le texte suit tout seul la largeur de la page
            // Texte invisible posé sur la page : on peut le sélectionner (clic droit → Demander à l'IA). Rien sur un scan.
            var couche = document.createElement('div');
            couche.className = 'textLayer';
            function echelle() { c.style.setProperty('--scale-factor', c.clientWidth / base.width); }
            echelle();
            new ResizeObserver(echelle).observe(c);
            c.appendChild(couche);
            if (pdfjsLib.renderTextLayer) pdfjsLib.renderTextLayer({ textContentSource: pg.streamTextContent(), container: couche, viewport: pg.getViewport({ scale: c.clientWidth / base.width }), textDivs: [] }).promise.catch(function () {});
            return peint;
          });
        }
        var obs = new IntersectionObserver(function (es) {
          es.forEach(function (e) {
            var c = e.target, cv = c.querySelector('canvas');
            if (e.isIntersecting) dessiner(c);
            else if (zoom > 1 && cv) { cv.remove(); cv.width = 0; c.dataset.fait = ''; }  // page zoomée sortie de l'écran : sa grosse image est rendue
          });
        }, { root: racineDefilement(boite), rootMargin: '900px 0px' });
        cases.forEach(function (c) { obs.observe(c); });
        // Zoom de ce PDF seul : le point sous x, y (pixels de l'écran) reste à sa place, puis les pages sont redessinées nettes.
        var attente = 0;
        function majBarre() {
          barre.hidden = cadre.scrollWidth <= cadre.clientWidth + 1;
          barre.firstChild.style.width = cadre.scrollWidth + 'px';
          barre.scrollLeft = cadre.scrollLeft;
        }
        // PDF seul sur la page : zoomé, il sort de la colonne et va jusqu'aux bords de la fenêtre (ou du panneau Claude).
        function elargir() {
          // Dans un côté de l'écran partagé : jusqu'aux bords de ce côté (sans sa barre de défilement), la séparation ne bouge pas.
          var vol = racineDefilement(boite), l = boite.clientWidth, b = boite.getBoundingClientRect(), ech = echelleDe(boite), appli = document.getElementById('appli');
          var a = (vol || appli).getBoundingClientRect(), gauche = vol ? a.left + vol.clientLeft * ech : a.left;
          var droite = vol ? gauche + vol.clientWidth * ech : a.right - parseFloat(getComputedStyle(appli).paddingRight) * ech;
          var plus = Math.max(0, l * (zoom - 1)), libreG = Math.max(0, (b.left - gauche) / ech), libreD = Math.max(0, (droite - b.right) / ech);
          var g = Math.min(libreG, Math.max(plus / 2, plus - libreD)), d = Math.min(libreD, plus - g);  // un bord atteint : le reste va de l'autre côté
          boite.style.setProperty('--base-pdf', l + 'px');
          boite.style.setProperty('--pdf-g', -g + 'px');
          boite.style.setProperty('--pdf-d', -d + 'px');
        }
        function zoomerPdf(z, x, y) {
          z = Math.min(4, Math.max(.5, z));
          if (z === zoom) return;
          zoom = z;
          var c = cases.filter(function (p) { return p.getBoundingClientRect().bottom >= y; })[0] || cases[cases.length - 1];
          var r = c.getBoundingClientRect(), fx = (x - r.left) / r.width, fy = (y - r.top) / r.height, ech = echelleDe(cadre), volet = racineDefilement(boite);
          cadre.style.setProperty('--zoom-pdf', z);
          elargir();
          r = c.getBoundingClientRect();
          cadre.scrollLeft += (r.left + fx * r.width - x) / ech;
          var dy = r.top + fy * r.height - y;
          if (volet) volet.scrollTop += dy / ech; else window.scrollBy(0, dy);
          majBarre();
          clearTimeout(attente);
          attente = setTimeout(function () { cases.forEach(function (p) { p.dataset.fait = ''; obs.unobserve(p); obs.observe(p); }); }, 200);
        }
        cadre.addEventListener('scroll', function () { barre.scrollLeft = cadre.scrollLeft; }, { passive: true });
        barre.addEventListener('scroll', function () { cadre.scrollLeft = barre.scrollLeft; }, { passive: true });
        var taille = new ResizeObserver(function () {
          if (!boite.contains(cadre) || !boite.isConnected) return taille.disconnect();
          elargir(); majBarre();
        });
        [boite, cadre, document.getElementById('appli')].forEach(function (el) { taille.observe(el); });
        if (APPLI_PC) {
          cadre.addEventListener('wheel', function (e) {
            if (!e.ctrlKey) return;
            e.preventDefault();
            zoomerPdf(zoom * facteurMolette(e), e.clientX, e.clientY);
          }, { passive: false });
          // Écran tactile : pincer à deux doigts zoome le PDF seul (un doigt fait défiler, comme avant).
          var pince = null;
          function ecart(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
          cadre.addEventListener('touchstart', function (e) { pince = e.touches.length === 2 ? { d: ecart(e.touches) || 1, z: zoom } : null; }, { passive: true });
          cadre.addEventListener('touchmove', function (e) {
            if (!pince || e.touches.length !== 2) return;
            e.preventDefault();
            var t = e.touches;
            zoomerPdf(pince.z * ecart(t) / pince.d, (t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
          }, { passive: false });
          cadre.addEventListener('touchend', function (e) { if (e.touches.length < 2) pince = null; });
          cadre.zoomClavier = function (sens) {  // Ctrl + / - / 0, autour du milieu de ce qu'on voit
            var r = (racineDefilement(boite) || document.documentElement).getBoundingClientRect(), h = cadre.getBoundingClientRect();
            var haut = Math.max(0, r.top, h.top), bas = Math.min(window.innerHeight, h.bottom, racineDefilement(boite) ? r.bottom : Infinity);
            zoomerPdf(sens ? zoom * (sens > 0 ? 1.25 : .8) : 1, h.left + h.width / 2, (haut + bas) / 2);
          };
        }
        boite.allerPage = function (n) {
          var cible = cases[Math.min(Math.max(n, 1), cases.length) - 1];
          dessiner(cible);
          var r = racineDefilement(boite);
          if (r) {
            var barre = r.querySelector('.barre-volet');
            r.scrollTop += cible.getBoundingClientRect().top - r.getBoundingClientRect().top - (barre ? barre.offsetHeight : 0) - 4;
          } else cible.scrollIntoView({ block: 'start' });
        };
        if (page) requestAnimationFrame(function () { boite.allerPage(page); });
      });
    }).catch(function () {
      boite.innerHTML = '<p class="vide">Impossible d\'afficher ce PDF ici.' + (lien ? ' <a href="' + esc(lien) + '" target="_blank" rel="noopener">L\'ouvrir</a>' : '') + '</p>';
    });
  }

  // Un cours Word : affiché en texte par mammoth (pas de pages, donc pas de saut à la page N).
  function afficherWord(boite, source) {
    boite.className = 'contenu';
    boite.innerHTML = '<p class="info">Ouverture du document Word…</p>';
    (window.mammoth ? Promise.resolve() : charger('vendor/mammoth.browser.min.js'))
      .then(function () { return SITE_PRIVE ? octetsFichier(source) : fetch(source).then(function (r) { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }); })
      .then(function (b) { return mammoth.convertToHtml({ arrayBuffer: b }); })
      .then(function (r) { boite.innerHTML = r.value || '<p class="vide">Document vide.</p>'; })
      .catch(function () { boite.innerHTML = '<p class="vide">Impossible d’afficher ce document Word. <a href="' + esc(source) + '" download>Le télécharger</a></p>'; });
  }

  // ---------- références « [cours.pdf, p. 12] » : cliquables, ouvrent le cours à la page ----------
  // « p. 12 », « p. 12-14 », « p. 17, 26 » : le lien ouvre la première page citée.
  var RE_REF = /\[([^\[\]<>]{2,160}?),\s*(?:p\.|pp\.|pages?|diapos?|slides?|sections?)\s*(\d+)((?:\s*(?:[-–,]|et)\s*\d+)*)[^\[\]<>]{0,80}\]/gi;  // texte en plus après la page (« et tableau Hofstede ») : ignoré
  function cleNom(t) { return sansAccent(String(t).replace(/&amp;/g, '&')).replace(/\.(pdf|pptx?|docx?)$/, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  function trouverCours(m, nom) {
    var n = cleNom(nom), l = m.cours || [];
    for (var i = 0; i < l.length; i++) if (cleNom(l[i].nom) === n || cleNom(l[i].titre) === n) return i;
    for (var j = 0; j < l.length; j++) { var t = cleNom(l[j].titre); if (n.length > 4 && (t.indexOf(n) === 0 || n.indexOf(t) === 0)) return j; }
    // « Chapter 2 », « chapitre 4 Movies » : le cours dont le nom contient « chapter 2 » (mot entier, pas « chapter 20 »)
    var c = /chap(?:ter|itre)s?\s*(\d+)/.exec(n);
    if (c) {
      var re = new RegExp('(^| )chap(?:ter|itre)s? ' + c[1] + '( |$)');
      for (var k = 0; k < l.length; k++) if (re.test(cleNom(l[k].nom)) ||re.test(cleNom(l[k].titre))) return k;
    }
    return -1;
  }
  function trouverDoc(m, nom) {
    var x = /_extraits[\\\/]([^\\\/]+)[\\\/]/.exec(nom);  // « …/_extraits/008. File…/chapitres/ch01.md » → le document
    if (x) nom = x[1];
    var k = trouverCours(m, nom);
    if (k >= 0) return { g: 'cours', k: k };
    var n = cleNom(nom);
    var ex = (m.exercices || []), mc = (m.mesCours || []);
    for (var i = 0; i < ex.length; i++) if (ex[i].chemin && (cleNom(ex[i].chemin.split('/').pop()) === n || cleNom(ex[i].titre) === n)) return { g: 'exercices', k: i };
    for (var j = 0; j < mc.length; j++) if (mc[j].original && (cleNom(mc[j].chemin.split('/').pop()) === n || cleNom(mc[j].titre) === n)) return { g: 'mesCours', k: j };
    return null;
  }
  // Sans numéro de page (« [EFREI Chapter 6, tableau Hofstede] ») : lien vers le document, ouvert au début, si le premier morceau est un cours connu.
  var RE_REF_SANS_PAGE = /\[([^\[\]<>,]{2,100}),\s*[^\[\]<>]{1,160}\]/g;
  function lierRefs(html, m) {
    html = html.replace(RE_REF, function (tout, nom, page, suite) {
      var d = trouverDoc(m, nom);
      if (!d) return tout;
      // Texte court : « cours p. 26 » (le nom du document est dans l'info-bulle).
      var section = /section/i.test(tout);  // « section 9 » n'est pas un numéro de page : on ouvre le document au début
      var court = { cours: 'cours', exercices: 'exercice', mesCours: 'mon cours' }[d.g] + (section ? ' (section ' + page + ')' : ' p. ' + page + suite.replace(/\s+/g, ' '));
      return '<a class="ref" href="#" data-g="' + d.g + '" data-c="' + d.k + '" data-p="' + (section ? 1 : page) + '" title="' + nom + ' : ouvrir à cette page, à côté">' + court + '</a>';
    });
    return html.replace(RE_REF_SANS_PAGE, function (tout, nom) {
      var d = trouverDoc(m, nom);
      if (!d) return tout;
      return '<a class="ref" href="#" data-g="' + d.g + '" data-c="' + d.k + '" data-p="1" title="' + nom + ' : ouvrir à côté">' + { cours: 'cours', exercices: 'exercice', mesCours: 'mon cours' }[d.g] + '</a>';
    });
  }
  function pagesCitees(m, md, cours) {
    var l = [], r;
    RE_REF.lastIndex = 0;
    while ((r = RE_REF.exec(md || ''))) {
      var k = trouverCours(m, r[1]);
      if (k >= 0 && m.cours[k] === cours && !/section/i.test(r[0]) && l.indexOf(+r[2]) < 0) l.push(+r[2]);
    }
    return l.sort(function (a, b) { return a - b; });
  }
  function premierCoursCite(m, md) {
    RE_REF.lastIndex = 0;
    var r, k;
    while ((r = RE_REF.exec(md || ''))) { k = trouverCours(m, r[1]); if (k >= 0) return m.cours[k]; }
    return null;
  }
  // Écran partagé : la fiche d'un côté, le cours de l'autre (côte à côte sur ordinateur, l'un sous l'autre sur téléphone).
  // Zoom de l'appli vu par un élément : taille à l'écran (souris, getBoundingClientRect) / taille CSS.
  function echelleDe(el) { return el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1; }
  function hauteurScinde() {
    var sc = vue.querySelector('.scinde');
    if (!sc) return;
    // innerHeight ignore le zoom de l'appli (Ctrl + molette), la hauteur posée ici en tient compte : on divise.
    sc.style.height = (window.innerHeight / echelleDe(sc) - document.getElementById('haut').offsetHeight) + 'px';
    if (!sc.querySelector(':scope > .separateur')) {
      var part = lire('revisions-part-' + (etroit() ? 'v' : 'h'), '');
      if (part) sc.style.setProperty('--part', part);
      sc.insertAdjacentHTML('beforeend', '<div class="separateur" role="separator" aria-label="Changer la taille des deux côtés (tirer)" title="Tire pour changer la taille"></div>');
    }
  }
  function etroit() { return window.matchMedia('(max-width: 899px)').matches; }
  // Tirer la poignée du milieu : la part du premier côté est gardée (une pour l'écran large, une pour le téléphone).
  vue.addEventListener('pointerdown', function (e) {
    var h = e.target.closest && e.target.closest('.separateur');
    if (!h) return;
    e.preventDefault();
    var sc = h.parentElement, v = h.classList.contains('sep-h') || etroit();
    h.setPointerCapture(e.pointerId);
    h.classList.add('tire');
    document.body.classList.add('separation-en-cours');
    function bouger(ev) {
      var r = sc.getBoundingClientRect(), f = v ? (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width;
      sc.style.setProperty('--part', Math.round(Math.min(0.8, Math.max(0.2, f)) * 1000) / 10 + '%');
    }
    function fin() {
      h.removeEventListener('pointermove', bouger);
      h.removeEventListener('pointerup', fin);
      h.removeEventListener('pointercancel', fin);
      h.classList.remove('tire');
      document.body.classList.remove('separation-en-cours');
      ecrire(h.dataset.cle || 'revisions-part-' + (v ? 'v' : 'h'), sc.style.getPropertyValue('--part'));
    }
    h.addEventListener('pointermove', bouger);
    h.addEventListener('pointerup', fin);
    h.addEventListener('pointercancel', fin);
  });
  window.addEventListener('resize', hauteurScinde);
  function zone() { return vue.querySelector('.volet.fiche') || vue; }
  function scinder(m, k, page, g) {
    g = g || 'cours';
    var c = (m[g] || [])[k];
    if (!c || !(c.fichier || c.original || c.md)) return;
    var fichierDoc = c.fichier || c.original, cleDoc = g + ':' + k;
    var droite = vue.querySelector('.volet.cours');
    if (!droite) {
      var y = window.scrollY; // lu avant de déplacer la fiche (sinon la page raccourcit et revient en haut)
      var gauche = document.createElement('div');
      gauche.className = 'volet fiche';
      while (vue.firstChild) gauche.appendChild(vue.firstChild);
      droite = document.createElement('div');
      droite.className = 'volet cours';
      var cadre = document.createElement('div');
      cadre.className = 'scinde';
      cadre.appendChild(gauche); cadre.appendChild(droite);
      vue.appendChild(cadre);
      document.body.classList.add('en-scinde');
      window.scrollTo(0, 0);
      hauteurScinde();
      requestAnimationFrame(function () { gauche.scrollTop = y; }); // la fiche reste là où on lisait
    }
    if (droite.dataset.k === cleDoc && droite.querySelector('.pdf') && droite.querySelector('.pdf').allerPage) {
      droite.querySelector('.barre-volet span').textContent = 'p. ' + page;
      droite.querySelector('.pdf').allerPage(+page);
      return;
    }
    droite.dataset.k = cleDoc;
    var fixe = vue.querySelector('.scinde.fixe');
    droite.innerHTML = '<div class="barre-volet"><strong>' + esc(c.titre) + '</strong>' + (fichierDoc ? ' · <span>p. ' + page + '</span>' : '') + '<button class="icone" id="fermer-scinde" aria-label="Fermer" title="' + (fixe ? 'Revenir à mon manuscrit' : 'Fermer') + '">' + (fixe ? '↩' : '✕') + '</button></div>' +
      (fichierDoc ? '<div class="pdf"></div>' : '<article class="contenu">' + (c.genere ? '<p><span class="pastille">générée</span></p>' : '') + lierRefs(rendre(c.md), m) + '</article>');
    if (fichierDoc) afficherPdf(droite.querySelector('.pdf'), fichierDoc, fichierDoc, +page);
    else {  // correction en texte (générée par Claude) : pas de pages, un bouton pour l'imprimer
      droite.querySelector('#fermer-scinde').insertAdjacentHTML('beforebegin', '<button class="icone" id="imprimer-volet" title="Imprimer en PDF" aria-label="Imprimer en PDF">⎙</button>');
      droite.querySelector('#imprimer-volet').onclick = function () { imprimer(droite.querySelector('.contenu')); };
      diagrammes(droite);
    }
    document.getElementById('fermer-scinde').onclick = function () {
      if (vue.querySelector('.scinde.fixe')) return route();
      var g = vue.querySelector('.volet.fiche'), y = g.scrollTop;
      vue.innerHTML = '';
      while (g.firstChild) vue.appendChild(g.firstChild);
      document.body.classList.remove('en-scinde');
      window.scrollTo(0, y);
    };
  }
  vue.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.ref');
    if (!a) return;
    e.preventDefault();
    if (refNote && a.closest('.note-ecran')) return refNote(a);
    var p = morceaux(), m = matiere(p[1]);
    if (!m) return;
    var dr = a.closest('.volet.cours, .volet.cours-bas');
    // Clic dans une correction (à droite de sa feuille) : le cours s'ouvre à droite, sous la correction, au lieu de la remplacer.
    if (dr && (dr.classList.contains('cours-bas') || /^(corrections|formules):/.test(dr.dataset.k || ''))) {
      coursEnBas(m, +a.dataset.c, +a.dataset.p, a.dataset.g || 'cours');
      return a.scrollIntoView({ block: 'nearest' });  // la correction rapetisse : le lien cliqué reste sous les yeux
    }
    scinder(m, +a.dataset.c, +a.dataset.p, a.dataset.g || 'cours');
  });
  function coursEnBas(m, k, page, g) {
    var droite = vue.querySelector('.volet.cours'), c = (m[g] || [])[k];
    var fichierDoc = c && (c.fichier || c.original);
    if (!droite || !c || !(fichierDoc || c.md)) return;
    var pile = droite.parentElement, p = pile.querySelector(':scope > .cours-bas');
    if (p && p.dataset.k === g + ':' + k && fichierDoc && p.querySelector('.pdf').allerPage) {
      p.querySelector('.barre-volet span').textContent = 'p. ' + page;
      p.querySelector('.pdf').allerPage(+page);
      return;
    }
    if (!p) {  // la partie droite se partage en deux : correction en haut, cours en bas, poignée entre les deux
      pile = document.createElement('div');
      pile.className = 'pile-droite';
      pile.style.setProperty('--part', lire('revisions-part-d', '') || '50%');
      var y = droite.scrollTop;  // déplacer la correction remet son défilement à zéro : on garde l'endroit lu
      droite.replaceWith(pile);
      pile.appendChild(droite);
      droite.scrollTop = y;
      pile.insertAdjacentHTML('beforeend', '<div class="separateur sep-h" data-cle="revisions-part-d" role="separator" aria-label="Changer la taille de la correction et du cours (tirer)" title="Tire pour changer la taille"></div>');
      p = document.createElement('div');
      p.className = 'volet cours-bas';
      pile.appendChild(p);
    }
    p.dataset.k = g + ':' + k;
    p.innerHTML = '<div class="barre-volet"><strong>' + esc(c.titre) + '</strong>' + (fichierDoc ? ' · <span>p. ' + page + '</span>' : '') + '<button class="icone" aria-label="Fermer le cours" title="Fermer">✕</button></div>' +
      (fichierDoc ? '<div class="pdf"></div>' : '<article class="contenu">' + lierRefs(rendre(c.md), m) + '</article>');
    if (fichierDoc) afficherPdf(p.querySelector('.pdf'), fichierDoc, fichierDoc, +page); else diagrammes(p);
    p.querySelector('button').onclick = function () { var y = droite.scrollTop; pile.replaceWith(droite); droite.scrollTop = y; };
  }

  // ---------- bouton « Demander à Claude » (appli PC seulement) ----------
  var bClaude = document.getElementById('claude');
  function copier(texte) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(texte).catch(function () { copierVieux(texte); });
    copierVieux(texte);
    return Promise.resolve();
  }
  function copierVieux(texte) {
    var t = document.createElement('textarea');
    t.value = texte; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); } catch (e) { /* rien */ }
    t.remove();
  }
  // Les petits messages en bas à droite s'empilent (jamais l'un devant l'autre).
  function pileMessages() {
    var p = document.getElementById('pile-messages');
    if (!p) { p = document.createElement('div'); p.id = 'pile-messages'; document.body.appendChild(p); }
    return p;
  }
  function bandeauClaude(html, duree) {
    var b = document.getElementById('bandeau-claude');
    if (!b) { b = document.createElement('div'); b.id = 'bandeau-claude'; b.className = 'bandeau flottant'; pileMessages().appendChild(b); }
    b.innerHTML = html;
    clearTimeout(b.minuterie);
    b.minuterie = setTimeout(function () { b.remove(); }, duree);
  }
  if (bClaude) bClaude.addEventListener('click', function (e) { e.preventDefault(); if (APPLI_PC) ouvrirClaude(); else ouvrirTel(); });
  var contexteClaude = { m: null, cours: null, pages: [] };
  function boutonClaude(m, cours, quoi, pages) {
    if (!APPLI_PC) return;
    contexteClaude = { m: m, cours: cours, pages: pages || [] }; bClaude.hidden = false;
  }

  function charger(url) {
    return new Promise(function (ok, ko) {
      var sc = document.createElement('script'); sc.src = url; sc.onload = ok; sc.onerror = ko; document.head.appendChild(sc);
    });
  }

  // ---------- mes fiches déposées (PDF ou Word), gardées sur cet appareil ----------
  function bd() {
    return new Promise(function (ok, ko) {
      var r = indexedDB.open('revision-efrei', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('fiches', { keyPath: 'id' }); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { ko(r.error); };
    });
  }
  function bdFaire(mode, fn) {
    return bd().then(function (db) {
      return new Promise(function (ok, ko) {
        var t = db.transaction('fiches', mode), st = t.objectStore('fiches'), r = fn(st);
        t.oncomplete = function () { ok(r && r.result); };
        t.onerror = function () { ko(t.error); };
      });
    });
  }
  var mesTitres = []; // pour la recherche
  function mesFiches(mid) {
    return bdFaire('readonly', function (st) { return st.getAll(); }).then(function (l) {
      mesTitres = (l || []).map(function (f) { return { mid: f.mid, id: f.id, titre: f.titre }; });
      return (l || []).filter(function (f) { return f.mid === mid; }).sort(function (a, b) { return a.titre.localeCompare(b.titre, 'fr'); });
    }).catch(function () { return []; });
  }
  function ajouterFichiers(m, fichiers, fin) {
    var ok = Array.prototype.filter.call(fichiers, function (f) { return /\.(pdf|docx)$/i.test(f.name); });
    if (!ok.length) { alert('Dépose un fichier PDF ou Word (.docx).'); return; }
    ajouterLocal(m, ok, fin);
  }
  function ajouterLocal(m, ok, fin) {
    Promise.all(ok.map(function (f) {
      return f.arrayBuffer().then(function (buf) {
        return bdFaire('readwrite', function (st) {
          return st.put({ id: 'f' + Date.now() + Math.random().toString(36).slice(2, 6), mid: m.id, titre: f.name.replace(/\.[^.]+$/, ''),
            nom: f.name, type: /\.pdf$/i.test(f.name) ? 'pdf' : 'docx', donnees: buf, ajout: Date.now() });
        });
      });
    })).then(function () { index = null; fin(); }).catch(function () { alert('Impossible d\'enregistrer ce fichier sur cet appareil.'); });
  }
  function zoneDepot(m, fin) {
    var z = document.createElement('label');
    z.className = 'depot';
    z.innerHTML = '<strong>Ajouter une fiche</strong><br>Dépose ici un PDF ou un Word, ou touche pour choisir<input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple hidden>';
    var inp = z.querySelector('input');
    inp.onchange = function () { ajouterFichiers(m, inp.files, fin); };
    z.addEventListener('dragover', function (e) { e.preventDefault(); z.classList.add('survol'); });
    z.addEventListener('dragleave', function () { z.classList.remove('survol'); });
    z.addEventListener('drop', function (e) { e.preventDefault(); z.classList.remove('survol'); ajouterFichiers(m, e.dataTransfer.files, fin); });
    return z;
  }
  function voirMaFiche(m, id) {
    entete('Ma fiche', true);
    vue.innerHTML = '<p class="info centre">Chargement…</p>';
    bdFaire('readonly', function (st) { return st.get(id); }).then(function (f) {
      if (!f) return aller('#/m/' + m.id + '/fiches');
      entete(f.titre, true);
      vue.innerHTML = '<div class="colonne"><p class="info">Ma fiche (' + (f.type === 'pdf' ? 'PDF' : 'Word') + '), gardée sur cet appareil</p>' +
        '<div class="boutons"><button class="bouton second" id="dl">Télécharger</button><button class="bouton danger" id="sup">Supprimer</button></div>' +
        '<div id="doc" class="' + (f.type === 'pdf' ? 'pdf' : 'contenu') + '"></div></div>';
      var boite = document.getElementById('doc');
      if (f.type === 'pdf') afficherPdf(boite, new Uint8Array(f.donnees));
      else {
        boite.innerHTML = '<p class="info">Conversion du Word…</p>';
        (window.mammoth ? Promise.resolve() : charger('vendor/mammoth.browser.min.js'))
          .then(function () { return mammoth.convertToHtml({ arrayBuffer: f.donnees }); })
          .then(function (r) { boite.innerHTML = r.value || '<p class="vide">Document vide.</p>'; })
          .catch(function () { boite.innerHTML = '<p class="vide">Impossible d\'afficher ce Word (connexion nécessaire la première fois).</p>'; });
      }
      document.getElementById('dl').onclick = function () {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([f.donnees]));
        a.download = f.nom; document.body.appendChild(a); a.click(); a.remove();
      };
      document.getElementById('sup').onclick = function () {
        if (!confirm('Supprimer « ' + f.titre + ' » de cet appareil ?')) return;
        bdFaire('readwrite', function (st) { return st.delete(f.id); }).then(function () { index = null; aller('#/m/' + m.id + '/fiches'); });
      };
    });
  }

  // ---------- réglages : taille du texte, couleurs (fond, cases, accent) ----------
  var FONDS = [['#22262d', 'Ardoise'], ['#1b1e24', 'Nuit'], ['#2a2833', 'Prune'], ['#f6f7f9', 'Clair'], ['#f3efe7', 'Papier']];
  var CASES = [['#2c313a', 'Ardoise'], ['#363c48', 'Gris'], ['#1f232a', 'Sombre'], ['#ffffff', 'Blanc'], ['#eef1f5', 'Gris clair']];
  // Thèmes : fond, cases et accent choisis ensemble (contraste du texte vérifié : clair sur sombre, foncé sur clair).
  var THEMES = [
    ['Ardoise', '#22262d', '#2c313a', '#4fc1a6'], ['Nuit marine', '#131b2e', '#1c2740', '#f2c14e'], ['Forêt', '#1b2420', '#25302b', '#8ccf9f'],
    ['Prune', '#241f2b', '#30283a', '#e6a3c8'], ['Graphite', '#17181b', '#222428', '#7aa2ff'],
    ['Clair', '#f5f6f8', '#ffffff', '#2f5fd0'], ['Lavande', '#f3f1fa', '#ffffff', '#6a5acd'], ['Menthe', '#eef5f2', '#ffffff', '#1f7a5c'],
    ['Pêche', '#fbf1ea', '#ffffff', '#c8552d'], ['Ciel', '#edf4fb', '#ffffff', '#2c6db0'], ['Rose', '#fbeff3', '#ffffff', '#b8396f'], ['Sable', '#f6f1e4', '#fffdf7', '#8a6a1f']
  ];
  // Ambiance du fond, style des cartes, effets légers (coupés aussi par « réduire les animations » de Windows) : voir style.css.
  var AMBIANCES = [['uni', 'Uni'], ['pastel', 'Pastel'], ['degrade', 'Dégradé'], ['aurore', 'Aurore']];
  var STYLES_CARTES = [['plat', 'Plat'], ['arrondi', 'Arrondi'], ['contour', 'Contour'], ['verre', 'Verre']];
  var ACCENTS = [['#4fc1a6', 'Vert d’eau'], ['#6fa8ff', 'Bleu'], ['#f2c14e', 'Jaune'], ['#e98a6b', 'Corail'], ['#b39ddb', 'Lilas'], ['#1f4e9c', 'Bleu foncé']];
  // Styles complets (polices, formes, fond) : voir style.css, [data-style]. Choisir un style pose aussi ses couleurs (modifiables ensuite).
  var STYLES = [
    ['classique', 'Classique', '#22262d', '#2c313a', '#4fc1a6', 'inherit'],
    ['cahier', 'Papier + Cahier', '#f4efe4', '#fffdf6', '#22408a', '"Caveat", "Ink Free", "Segoe Print", "Bradley Hand", "Noteworthy", cursive'],
    ['fluent', 'Fluent', '#eef1f6', '#ffffff', '#005fb8', '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif']
  ];
  function reglages() {
    var r = lire(CLE_REG, {}), def = { taille: 1, mode: 'retourner', fond: FONDS[0][0], cases: CASES[0][0], accent: ACCENTS[0][0], ambiance: 'uni', cartes: 'plat', effets: '1', style: 'classique' };
    Object.keys(def).forEach(function (k) { if (!r[k] || (/^(fond|cases|accent)$/.test(k) && !/^#[0-9a-f]{6}$/i.test(r[k]))) r[k] = def[k]; });
    if (!STYLES.some(function (s) { return s[0] === r.style; })) r.style = def.style;
    return r;
  }
  function luminance(hex) {
    var n = parseInt(hex.slice(1), 16);
    var c = [n >> 16, (n >> 8) & 255, n & 255].map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function appliquerReglages() {
    var r = reglages(), h = document.documentElement;
    h.style.setProperty('--echelle', r.taille || 1);
    h.style.setProperty('--papier', r.fond);
    h.style.setProperty('--feuille', r.cases);
    h.style.setProperty('--accent', r.accent);
    h.style.setProperty('--sur-accent', luminance(r.accent) > 0.3 ? '#11181f' : '#ffffff');
    h.setAttribute('data-clair', luminance(r.fond) > 0.4 ? '1' : '0');
    h.setAttribute('data-cases-clair', luminance(r.cases) > 0.4 ? '1' : '0');
    h.setAttribute('data-ambiance', r.ambiance);
    h.setAttribute('data-cartes', r.cartes);
    h.setAttribute('data-effets', r.effets);
    h.setAttribute('data-style', r.style);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = r.fond;
  }
  function changerReglage(cle, v) { var r = reglages(); r[cle] = v; ecrire(CLE_REG, r); appliquerReglages(); }
  appliquerReglages();

  // Formules : mises de côté avant Markdown (sinon les _ et * deviennent de l'italique), puis rendues par KaTeX.
  // Marques des transcriptions écrites DANS une formule : traduites en LaTeX (sinon KaTeX affiche « rouge1/rouge »).
  var COULEURS = { rouge: '#e5484d', bleu: '#3e8ed0', vert: '#30a46c', orange: '#f76b15', violet: '#8e4ec6', couleur: '#e5484d' };
  function marquesTex(tex) {
    return tex
      // Commandes que KaTeX ne connaît pas (écrites par l'IA de transcription) : \rotatebox{180}{\Lsh} = la flèche ↳ ; les autres rotations, retirées ; \hspace{..}, \vspace{..} → espace.
      .replace(/\\rotatebox(?:\[[^\]]*\])?\{[^{}]*\}\{\\Lsh\}/g, '\\text{↳}\\;')
      .replace(/\\rotatebox(?:\[[^\]]*\])?\{[^{}]*\}\{([^{}]*)\}/g, '$1')
      .replace(/\\[hv]space\*?\{[^{}]*\}/g, '\\quad ')
      .replace(/\{(rouge|bleu|vert|orange|violet|couleur)\}([\s\S]*?)\{\/\1\}/g, function (_, c, x) { return '\\textcolor{' + COULEURS[c] + '}{' + x + '}'; })
      .replace(/\{entoure\}([\s\S]*?)\{\/entoure\}/g, function (_, x) { return '\\boxed{' + x + '}'; })
      .replace(/\{souligne\}([\s\S]*?)\{\/souligne\}/g, function (_, x) { return '\\underline{' + x + '}'; })
      .replace(/\{coeur\}/g, '\\textcolor{#e5484d}{\\heartsuit}')
      .replace(/\{fleche(?::[^{}]*)?\}/g, '\\downarrow')
      // bout d'une flèche dessinée (voir dessinerFleches) : le texte de la flèche ne garde que des caractères sûrs
      .replace(/\{(de|vers):(\d+)(?::([^{}]*))?\}([\s\S]*?)\{\/\1\}/g, function (_, s, n, t, x) {
        return '\\htmlData{fl-' + s + '=' + n + (t ? ',fl-txt=' + t.replace(/[^\p{L}\p{N} '’.-]/gu, '').trim() : '') + '}{' + x + '}';
      });
  }
  function formules(md) {
    var morceaux = [];
    function garder(tex, bloc) {
      var html;
      tex = marquesTex(tex);
      try { html = window.katex ? katex.renderToString(tex, { displayMode: bloc, throwOnError: false, trust: function (c) { return c.command === '\\htmlData'; }, strict: false }) : esc(tex); }
      catch (e) { html = esc(tex); }
      morceaux.push(html);
      return '\u0000' + (morceaux.length - 1) + '\u0000';
    }
    md = md.replace(/\\rotatebox(?:\[[^\]]*\])?\{[^{}]*\}\{\s*\$([^${}]*)\$\s*\}/g, '$1');  // « $ » imbriqués : ils couperaient la formule en deux (transcriptions anciennes)
    md = md.replace(/\$\$([\s\S]+?)\$\$/g, function (_, t) { return garder(t, true); });
    md = md.replace(/\\\[([\s\S]+?)\\\]/g, function (_, t) { return garder(t, true); });
    md = md.replace(/\\\(([\s\S]+?)\\\)/g, function (_, t) { return garder(t, false); });
    md = md.replace(/(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, function (_, a, t) { return a + garder(t, false); });
    // LaTeX écrit SANS $ par l'IA (une ligne de formules, un \begin{cases}…\end{cases}) : rendu quand même, hors blocs de code.
    md = md.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/).map(function (seg, n) {
      if (n % 2) return seg;  // bloc de code : intact
      seg = seg.replace(/\\begin\{(cases|pmatrix|bmatrix|vmatrix|matrix|array|aligned|align\*?)\}[\s\S]*?\\end\{\1\}/g, function (t) { return t.indexOf('\n') < 0 ? t : garder(t, true); });  // sur plusieurs lignes : formule en bloc
      return seg.split('\n').map(function (l) {
        if (/`|^ {4}/.test(l) || (l.match(/\\[a-zA-Z]+/g) || []).filter(function (c) { return !/^\\(textit|textbf|emph|textrm|mathrm|q?quad)$/.test(c); }).length < 2) return l;
        var p = /^(\s*(?:[-*+>]|\d+[.)]|#{1,6})\s+)?([\s\S]*)$/.exec(l);
        return (p[1] || '') + garder(p[2], false);
      }).join('\n');
    }).join('');
    return { md: md, remettre: function (html) { return html.replace(/\u0000(\d+)\u0000/g, function (_, i) { return morceaux[+i]; }); } };
  }
  function rendre(md, enLigne) {
    var f = formules(md || '');
    var html = window.marked ? (enLigne ? marked.parseInline(sansQuad(f.md)) : marked.parse(sansQuad(f.md))) : '<pre>' + esc(f.md) + '</pre>';
    return f.remettre(annotations(html));
  }
  // Marques des transcriptions (consigne de Claude et de Gemini) : {rouge}…{/rouge}, {entoure}…, {souligne}…, {coeur}, {fleche: texte}.
  // Appliquées au HTML déjà produit (texte échappé, formules mises de côté) : rien d'autre ne peut s'y glisser.
  // \quad et \qquad écrits hors d'une formule (les formules sont déjà mises de côté) : de simples espaces.
  // Idem pour \textit{…}, \textbf{…}, \emph{…}, \text{…} : remis en Markdown.
  function sansQuad(md) {
    return md.replace(/\\q?quad\b/g, ' ')
      .replace(/\\(?:textit|emph)\{([^{}]*)\}/g, '*$1*').replace(/\\textbf\{([^{}]*)\}/g, '**$1**')
      .replace(/\\(?:text|textrm|mathrm)\{([^{}]*)\}/g, '$1');
  }
  function annotations(html) {
    return html
      .replace(/\n?\{fleche(?::\s*([^{}]*?))?\}\n?/g, function (_, t) { return '<span class="ann-fleche"><span aria-hidden="true">↓</span>' + (t ? ' <em>' + t + '</em>' : '') + '</span>'; })
      .replace(/\{(rouge|bleu|vert|orange|violet|couleur|entoure|souligne)\}/g, '<span class="ann-$1">')
      .replace(/\{\/(rouge|bleu|vert|orange|violet|couleur|entoure|souligne)\}/g, '</span>')
      .replace(/\{coeur\}/g, '<span class="ann-coeur" title="À apprendre par cœur">♥</span>')
      .replace(/\{(de|vers):(\d+)(?::\s*([^{}<>"]*?))?\}/g, function (_, s, n, t) { return '<span class="fl-bout" data-fl-' + s + '="' + n + '"' + (t ? ' data-fl-txt="' + t + '"' : '') + '>'; })
      .replace(/\{\/(de|vers)\}/g, '</span>');
  }
  // Flèches entre deux mots ou formules ({de:N}…{/de} → {vers:N}…{/vers}) : dessinées par-dessus le texte, courbes,
  // dans n'importe quel sens ; redessinées quand la largeur change (le texte se replie autrement).
  function dessinerFleches(racine) {
    if (!racine || !racine.querySelector('[data-fl-de]')) return;
    function trace() {
      var vieux = racine.querySelector(':scope > svg.fleches');
      if (vieux) vieux.remove();
      var b = racine.getBoundingClientRect(), ns = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('class', 'fleches');
      svg.setAttribute('width', racine.scrollWidth); svg.setAttribute('height', racine.scrollHeight);
      svg.innerHTML = '<defs><marker id="fl-pointe" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>';
      function centre(el) {
        var r = el.getBoundingClientRect();
        return { x: r.left - b.left + racine.scrollLeft + r.width / 2, y: r.top - b.top + racine.scrollTop + r.height / 2, w: r.width / 2, h: r.height / 2 };
      }
      // Un numéro réutilisé ailleurs dans le document (transcription ancienne ou IA distraite) ne doit pas faire traverser toute la page :
      // chaque départ prend l'arrivée du même numéro la PLUS PROCHE encore libre, et pas plus loin que ~1200 px.
      var libres = Array.prototype.slice.call(racine.querySelectorAll('[data-fl-vers]'));
      racine.querySelectorAll('[data-fl-de]').forEach(function (de) {
        var n = de.getAttribute('data-fl-de'), c0 = centre(de), vers = null, plus = 1200;
        libres.forEach(function (v) {
          if (v.getAttribute('data-fl-vers') !== n) return;
          var c1 = centre(v), d = Math.hypot(c1.x - c0.x, c1.y - c0.y);
          if (d < plus) { plus = d; vers = v; }
        });
        if (!vers) return;
        libres.splice(libres.indexOf(vers), 1);
        var a = c0, z = centre(vers), dx = z.x - a.x, dy = z.y - a.y, l = Math.hypot(dx, dy) || 1;
        // départ et arrivée au bord de chaque bout (pas au milieu du mot)
        function bord(p, ux, uy) { var k = Math.min(p.w / (Math.abs(ux) || 1e-6), p.h / (Math.abs(uy) || 1e-6)); return { x: p.x + ux * (k + 3), y: p.y + uy * (k + 3) }; }
        var p = bord(a, dx / l, dy / l), q = bord(z, -dx / l, -dy / l);
        // courbe : le point de contrôle est écarté sur le côté (plus pour une flèche presque verticale, qui passerait sur le texte)
        var c = Math.min(80, 18 + l * (Math.abs(dx) < 30 ? 0.35 : 0.15));
        var mx = (p.x + q.x) / 2 - dy / l * c, my = (p.y + q.y) / 2 + dx / l * c;
        var chemin = document.createElementNS(ns, 'path');
        chemin.setAttribute('d', 'M' + p.x + ' ' + p.y + 'Q' + mx + ' ' + my + ' ' + q.x + ' ' + q.y);
        chemin.setAttribute('marker-end', 'url(#fl-pointe)');
        svg.appendChild(chemin);
        var t = de.getAttribute('data-fl-txt');
        if (t) {
          var e = document.createElementNS(ns, 'text');
          e.setAttribute('x', (p.x + 2 * mx + q.x) / 4 + 4); e.setAttribute('y', (p.y + 2 * my + q.y) / 4);
          e.textContent = t;
          svg.appendChild(e);
        }
      });
      racine.appendChild(svg);
    }
    trace();
    if (window.ResizeObserver) {
      var l = racine.clientWidth;
      new ResizeObserver(function () { if (racine.isConnected && racine.clientWidth !== l) { l = racine.clientWidth; trace(); } }).observe(racine);
    }
  }
  // ---------- ressources : schémas (mermaid), graphes de fonctions (```graphe), dessins (```svg) ----------
  // Expression d'une courbe → fonction de x. Lecture mot à mot sur une liste fermée (jamais eval ni Function).
  var FONCS = { sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, ln: Math.log, log: Math.log10, sqrt: Math.sqrt, abs: Math.abs,
    arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh };
  // params : { u: 1.5, … } = valeurs des curseurs, relues à chaque appel (y, u, v, w en plus de x).
  function compiler(expr, params) {
    var src = String(expr || '').toLowerCase().replace(/\s+/g, '').replace(/\*\*/g, '^');
    var t = src.match(/\d+(?:\.\d+)?|\.\d+|[a-z]+|[-+*\/^(),]/g) || [];
    if (!t.length || t.join('') !== src) throw new Error('expression illisible');
    var i = 0;
    function voir() { return t[i]; }
    function prendre(x) { if (t[i] !== x) throw new Error('« ' + x + ' » attendu'); i++; }
    function somme() {
      var f = produit();
      while (voir() === '+' || voir() === '-') {
        let op = t[i++], a = f, b = produit();  // let : chaque tour garde ses propres a et b (avec var, x+x+x se rappelait lui-même sans fin)
        f = op === '+' ? function (x) { return a(x) + b(x); } : function (x) { return a(x) - b(x); };
      }
      return f;
    }
    function produit() {
      var f = signe();
      for (;;) {
        let op = voir();
        if (op === '*' || op === '/') i++;
        else if (op === undefined || !/^(\d|\.|[a-z]|\()/.test(op)) break;  // 2x, 3sin(x), (x+1)(x-1)
        else op = '*';
        let a = f, b = signe();
        f = op === '*' ? function (x) { return a(x) * b(x); } : function (x) { return a(x) / b(x); };
      }
      return f;
    }
    function signe() {
      if (voir() === '-') { i++; var a = signe(); return function (x) { return -a(x); }; }
      if (voir() === '+') { i++; return signe(); }
      return puissance();
    }
    function puissance() {
      var a = atome();
      if (voir() === '^') { i++; var b = signe(); return function (x) { return Math.pow(a(x), b(x)); }; }
      return a;
    }
    function atome() {
      var x = t[i++];
      if (x === undefined) throw new Error('expression incomplète');
      if (/^(\d|\.)/.test(x)) { var v = parseFloat(x); return function () { return v; }; }
      if (x === '(') { var f = somme(); prendre(')'); return f; }
      if (x === 'x') return function (y) { return y; };
      if (x === 'pi') return function () { return Math.PI; };
      if (x === 'e') return function () { return Math.E; };
      if (Object.prototype.hasOwnProperty.call(FONCS, x)) {
        var g = FONCS[x];
        prendre('('); var a = somme(); prendre(')');
        return function (y) { return g(a(y)); };
      }
      if (params && Object.prototype.hasOwnProperty.call(params, x)) return function () { return params[x]; };
      throw new Error('« ' + x + ' » inconnu');
    }
    var f = somme();
    if (i !== t.length) throw new Error('« ' + t[i] + ' » en trop');
    return f;
  }
  var COUL_COURBES = ['#3e8ed0', '#e5484d', '#30a46c', '#f76b15', '#8e4ec6'];
  // vals : valeurs des curseurs {u: 1}, sinon celles du graphe. Un nombre ou une expression en u, v, w → nombre.
  function tracerGraphe(json, vals) {
    var g = JSON.parse(json), L = 640, H = 400, M = 36, P = {};
    (g.curseurs || []).slice(0, 3).forEach(function (c) { P[c.id] = vals && vals[c.id] !== undefined ? +vals[c.id] : +c.val || 0; });
    function nb(e) { return typeof e === 'string' ? compiler(e, P)(0) : +e; }
    var fs = (g.fonctions || []).slice(0, 5).map(function (e) { return compiler(e, P); });
    var x0 = +((g.x || [])[0]), x1 = +((g.x || [])[1]);
    if (!(x1 > x0)) { x0 = -5; x1 = 5; }
    var pts = fs.map(function (f) {
      var l = [];
      for (var k = 0; k <= 400; k++) { var x = x0 + (x1 - x0) * k / 400, y = f(x); l.push([x, isFinite(y) ? y : NaN]); }
      return l;
    });
    var y0 = +((g.y || [])[0]), y1 = +((g.y || [])[1]);
    if (!(y1 > y0) && (g.curseurs || []).length) { y0 = x0; y1 = x1; }  // fenêtre fixe : sinon l'échelle saute quand on bouge un curseur
    // Le point est affine en u, v, w : ses extrêmes sont aux bouts des curseurs. La fenêtre les contient tous (et l'origine), calculée avant de tracer.
    var cs = (g.curseurs || []).slice(0, 3);
    if (cs.length && (g.points || []).length && !(g.x || []).length) {
      var lx = [0], ly = [0];
      for (var bits = 0; bits < (1 << cs.length); bits++) {
        var Q = {};
        cs.forEach(function (c, i) { Q[c.id] = bits >> i & 1 ? +c.max : +c.min; });
        g.points.forEach(function (p) {
          var qx = typeof p[0] === 'string' ? compiler(p[0], Q)(0) : +p[0], qy = typeof p[1] === 'string' ? compiler(p[1], Q)(0) : +p[1];
          if (isFinite(qx) && isFinite(qy)) { lx.push(qx); ly.push(qy); }
        });
      }
      var ex = Math.max.apply(null, lx) - Math.min.apply(null, lx) || 10, ey = Math.max.apply(null, ly) - Math.min.apply(null, ly) || 10;
      x0 = Math.min.apply(null, lx) - ex * 0.1; x1 = Math.max.apply(null, lx) + ex * 0.1;
      y0 = Math.min.apply(null, ly) - ey * 0.1; y1 = Math.max.apply(null, ly) + ey * 0.1;
    }
    if (!(y1 > y0)) {
      var ys = [].concat.apply([], pts.map(function (l) { return l.map(function (p) { return p[1]; }); })).filter(isFinite).sort(function (a, b) { return a - b; });
      y0 = ys.length ? ys[Math.floor(ys.length * 0.02)] : -5; y1 = ys.length ? ys[Math.ceil(ys.length * 0.98) - 1] : 5;
      if (!(y1 > y0)) { y0 -= 1; y1 += 1; }
      var marge = (y1 - y0) * 0.08; y0 -= marge; y1 += marge;
    }
    function X(x) { return M + (x - x0) / (x1 - x0) * (L - 2 * M); }
    function Y(y) { return H - M - (y - y0) / (y1 - y0) * (H - 2 * M); }
    function pas(a, b) { var p = Math.pow(10, Math.floor(Math.log10((b - a) / 6))), r = (b - a) / p; return p * (r > 30 ? 5 : r > 12 ? 2 : 1); }
    function n(v) { return +v.toFixed(6); }
    var s = '<svg class="graphe" viewBox="0 0 ' + L + ' ' + H + '" role="img" aria-label="' + esc(g.titre || 'Graphe') + '">';
    var px = pas(x0, x1), py = pas(y0, y1), v;
    for (v = Math.ceil(x0 / px) * px; v <= x1; v += px) s += '<line class="grille" x1="' + X(v) + '" x2="' + X(v) + '" y1="' + M + '" y2="' + (H - M) + '"/><text class="grad" x="' + X(v) + '" y="' + (H - M + 16) + '" text-anchor="middle">' + n(v) + '</text>';
    for (v = Math.ceil(y0 / py) * py; v <= y1; v += py) s += '<line class="grille" y1="' + Y(v) + '" y2="' + Y(v) + '" x1="' + M + '" x2="' + (L - M) + '"/><text class="grad" x="' + (M - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + n(v) + '</text>';
    if (x0 <= 0 && x1 >= 0) s += '<line class="axe" x1="' + X(0) + '" x2="' + X(0) + '" y1="' + M + '" y2="' + (H - M) + '"/>';
    if (y0 <= 0 && y1 >= 0) s += '<line class="axe" y1="' + Y(0) + '" y2="' + Y(0) + '" x1="' + M + '" x2="' + (L - M) + '"/>';
    s += '<clipPath id="cadre-g"><rect x="' + M + '" y="' + M + '" width="' + (L - 2 * M) + '" height="' + (H - 2 * M) + '"/></clipPath><g clip-path="url(#cadre-g)">';
    pts.forEach(function (l, j) {
      var d = '', avant = null;
      l.forEach(function (p) {
        var ok = isFinite(p[1]) && Math.abs(p[1] - y0) < 50 * (y1 - y0) && Math.abs(p[1] - y1) < 50 * (y1 - y0);
        if (ok && avant && Math.abs(Y(p[1]) - Y(avant[1])) < H * 3) d += 'L' + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1);
        else if (ok) d += 'M' + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1);
        avant = ok ? p : null;  // asymptote (1/x en 0) : la courbe s'interrompt
      });
      s += '<path class="courbe" stroke="' + COUL_COURBES[j] + '" d="' + d + '"/>';
    });
    (g.verticales || []).slice(0, 5 - pts.length).forEach(function (v, j) {  // droite x = constante : pas une fonction de x
      v = nb(v);
      if (isFinite(v)) s += '<line class="courbe" stroke="' + COUL_COURBES[pts.length + j] + '" x1="' + X(v) + '" x2="' + X(v) + '" y1="' + M + '" y2="' + (H - M) + '"/>';
    });
    (g.points || []).slice(0, 30).forEach(function (p) {
      var px = nb(p[0]), py = nb(p[1]);
      if (!isFinite(px) || !isFinite(py)) return;
      s += '<circle class="point" cx="' + X(px) + '" cy="' + Y(py) + '" r="4"/>' + (p[2] ? '<text class="etiq" x="' + (X(px) + 7) + '" y="' + (Y(py) - 7) + '">' + esc(String(p[2])) + '</text>' : '');
    });
    s += '</g>';
    (g.noms || g.fonctions || []).slice(0, 5).forEach(function (nom, j) {
      s += '<text class="legende" fill="' + COUL_COURBES[j] + '" x="' + (L - M - 4) + '" y="' + (M + 16 + 18 * j) + '" text-anchor="end">' + esc(String(nom)) + '</text>';
    });
    if (g.axes && g.axes.length === 2) {  // noms des deux inconnues (α, β…)
      s += '<text class="etiq" x="' + (L - M) + '" y="' + (H - 6) + '" text-anchor="end">→ ' + esc(String(g.axes[0])) + '</text><text class="etiq" x="' + (M + 4) + '" y="' + (M - 12) + '">↑ ' + esc(String(g.axes[1])) + '</text>';
    }
    return s + '</svg>';
  }
  // Formule (LaTeX ou texte copié) → expression lue par compiler(). Rend '' si rien d'utilisable.
  function texVersExpr(t) {
    var s = String(t || '').replace(/\\(?:left|right|displaystyle)\b|\\[,;!]|\\q?quad\b/g, ' ');
    s = s.replace(/^\s*[a-zA-Z]\w*\s*\(\s*x\s*\)\s*=\s*/, '').replace(/^\s*y\s*=\s*/, '');
    for (var k = 0; k < 6; k++) {  // les accolades les plus profondes d'abord
      s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1))/(($2))')
        .replace(/\\sqrt\s*\{([^{}]*)\}/g, 'sqrt($1)')
        .replace(/\^\s*\{([^{}]*)\}/g, '^($1)');
    }
    s = s.replace(/\\(?:cdot|times)\b/g, '*').replace(/\\pi\b/g, 'pi').replace(/\\(sin|cos|tan|ln|log|exp|arcsin|arccos|arctan|sinh|cosh|tanh)\b/g, '$1')
      .replace(/[{}]/g, function (c) { return c === '{' ? '(' : ')'; })
      .replace(/²/g, '^2').replace(/³/g, '^3').replace(/[−–]/g, '-').replace(/[×·⋅]/g, '*').replace(/π/g, 'pi')
      .replace(/√\s*\(([^()]*)\)/g, 'sqrt($1)').replace(/√\s*(\w+)/g, 'sqrt($1)');
    return s.replace(/\s+/g, ' ').trim();
  }
  // Ce qui est sélectionné peut-il devenir une courbe ? Rend {notion, expr, tex} ou null. Formules rendues (KaTeX) : on lit leur LaTeX d'origine.
  function courbeDe(sel, texte) {
    var cands = [];
    if (sel && sel.rangeCount) {
      var r = sel.getRangeAt(0), anc = r.commonAncestorContainer;
      anc = anc.nodeType === 1 ? anc : anc.parentElement;
      if (anc) {
        var k = anc.closest('.katex');
        (k ? [k] : Array.prototype.filter.call(anc.querySelectorAll('.katex'), function (e) { return r.intersectsNode(e); })).forEach(function (e) {
          var a = e.querySelector('annotation[encoding="application/x-tex"]');
          if (a) cands.push({ tex: a.textContent.trim(), katex: true });
        });
      }
    }
    if (!cands.length) cands.push({ tex: texte.replace(/^\$+|\$+$/g, '').trim(), katex: false });
    for (var i = 0; i < cands.length && i < 5; i++) {
      var c = cands[i], notion = c.tex;
      if (c.tex.length > 300) continue;
      c = { tex: chaine(c.tex), katex: c.katex };  // x = 2x + 3 + 2x = 4x + 3 : on garde x = 4x + 3
      // « x ↦ exp(x) » : la fonction exp(x).
      var expr = texVersExpr(c.tex.replace(/^\s*(?:[a-zA-Z]\s*:\s*)?x\s*(?:\\mapsto|↦)\s*/, ''));
      if (expr.length >= 2 && /(^|[^a-z])x([^a-z]|$)/i.test(expr)) {
        try {
          var f = compiler(expr), bons = 0;
          for (var x = -9.5; x < 10; x++) if (isFinite(f(x))) bons++;
          if (bons >= 3) return { notion: notion, tex: c.katex, libelle: 'Tracer la courbe', graphe: { titre: c.tex, fonctions: [expr], noms: ['f(x) = ' + expr] } };
        } catch (e) { /* pas une fonction de x : peut-être des droites */ }
      }
      var d = droitesDe(c.tex) || egaliteEnX(c.tex);
      if (d) return { notion: notion, tex: c.katex, libelle: d.libelle || (d.fonctions.length + d.verticales.length > 1 ? 'Tracer les droites' : 'Tracer la droite'), graphe: Object.assign({ titre: c.tex }, d, { libelle: undefined }) };
    }
    return null;
  }
  // Calcul écrit à la suite (a = b = c = d) : on garde « a = d », la première et la dernière partie. Les systèmes \begin{cases} se lisent ligne par ligne.
  function chaine(t) {
    if (/\\begin/.test(t)) return t;
    var p = t.split('=');
    return p.length > 2 ? p[0] + '=' + p[p.length - 1] : t;
  }
  // x = 4x + 3 (une seule inconnue, x) : chaque côté est une courbe, et là où elles se croisent, c'est la solution.
  function egaliteEnX(tex) {
    var p = tex.split('=');
    if (p.length !== 2 || /\\(?:iff|Rightarrow|Leftrightarrow|in|text|begin|left|ldots|dots|sum|leq?|geq?|neq)\b|[<>≤≥]/.test(tex)) return null;
    var e = p.map(texVersExpr), f, g;
    if (e.join('').length < 4 || !/(^|[^a-z])x([^a-z]|$)/.test(e.join(' '))) return null;
    try { f = compiler(e[0]); g = compiler(e[1]); } catch (err) { return null; }
    var racines = [], h = function (x) { return f(x) - g(x); }, pas = 0.05, a = -20, ha = h(a);
    for (var x = a + pas; x <= 20 && racines.length < 5; x += pas) {
      var hx = h(x);
      if (isFinite(ha) && isFinite(hx) && ha * hx <= 0 && !(ha === 0 && hx === 0)) {
        var lo = x - pas, hi = x;
        for (var k = 0; k < 50; k++) { var mi = (lo + hi) / 2; if (h(lo) * h(mi) <= 0) hi = mi; else lo = mi; }
        var r = +((lo + hi) / 2).toFixed(6);
        if (Math.abs(h(r)) < 1e-6 * (1 + Math.abs(f(r))) && isFinite(f(r)) && (!racines.length || r - racines[racines.length - 1] > 1e-3)) racines.push(r);
      }
      ha = hx;
    }
    var res = { libelle: 'Tracer les deux côtés', fonctions: [e[0], e[1]], noms: [e[0], e[1]], x: [Math.min(-5, Math.floor(Math.min.apply(null, racines) - 3)), Math.max(5, Math.ceil(Math.max.apply(null, racines) + 3))] };
    if (!racines.length) { res.x = [-5, 5]; return res; }
    res.points = racines.map(function (r) { return [r, +f(r).toFixed(6), 'x = ' + r]; });
    return res;
  }
  // Équations à DEUX inconnues, de degré 1 (x + 2y = 3 ; un système \begin{cases}…\end{cases} en α, β ; x_1, x_2…) : chaque équation est une droite, et si toutes se
  // coupent au même point, c'est la solution. 3 inconnues ou plus (plans, espaces) : pas de dessin à plat, rien n'est proposé.
  var SYMBOLES = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', lambda: 'λ', mu: 'μ', theta: 'θ', rho: 'ρ', sigma: 'σ' };
  var NOM_VAR = /[a-zA-Z]+(?:_\(?\d+\)?)?/g, NON_VAR = /^(?:sin|cos|tan|exp|ln|log|sqrt|abs|arcsin|arccos|arctan|sinh|cosh|tanh|pi|e)$/;
  function nomLisible(n) {
    return n.replace(/^[a-z]+/, function (w) { return SYMBOLES[w] || w; }).replace(/_\(?(\d+)\)?/, function (_, d) { return d.replace(/\d/g, function (k) { return '₀₁₂₃₄₅₆₇₈₉'.charAt(+k); }); });
  }
  function droitesDe(tex) {
    var m = /\\begin\{cases\}([\s\S]*?)\\end\{cases\}/.exec(tex);
    var lignes = (m ? m[1].split('\\\\') : [tex]).map(function (l) { return l.replace(/\{\/?(?:rouge|bleu|vert|orange|violet|couleur|entoure|souligne)\}|\{coeur\}/g, '').replace(/&/g, '').trim(); }).filter(Boolean);
    if (!lignes.length || lignes.length > 5) return null;
    var eqs = [], vars = [];
    for (var i = 0; i < lignes.length; i++) {
      if (/\\(?:iff|Rightarrow|Leftrightarrow|mapsto|in|text|begin|left|ldots|dots|sum|leq?|geq?|neq)\b|[<>≤≥]/.test(lignes[i])) return null;
      var gd = lignes[i].replace(/\\(alpha|beta|gamma|delta|lambda|mu|theta|rho|sigma)\b/g, ' $1 ').split('=');
      if (gd.length > 2) gd = [gd[0], gd[gd.length - 1]];  // calcul à la suite : première et dernière partie
      if (gd.length !== 2) return null;
      eqs.push(gd.map(texVersExpr));
    }
    eqs.forEach(function (e) {
      e.forEach(function (s) {
        (s.match(NOM_VAR) || []).forEach(function (n) { n = n.toLowerCase().replace(/[()]/g, ''); if (!NON_VAR.test(n) && vars.indexOf(n) < 0) vars.push(n); });
      });
    });
    // 2 inconnues = les axes ; les autres (jusqu'à 3) deviennent des curseurs u, v, w.
    if (vars.length < 2 || vars.length > 5) return null;
    if (!m && !(vars.indexOf('x') >= 0 && vars.indexOf('y') >= 0)) return null;  // une équation seule : seulement en x et y (« k = n » ou « x₂ = x₄ » ne sont pas des droites à dessiner)
    var NOMS = ['x', 'y', 'u', 'v', 'w'], np = vars.length - 2;
    function versXY(s) { return s.replace(NOM_VAR, function (n) { n = n.toLowerCase().replace(/[()]/g, ''); return NON_VAR.test(n) ? n : NOMS[vars.indexOf(n)]; }); }
    function lisible(s) { return s.replace(NOM_VAR, function (n) { n = n.toLowerCase().replace(/[()]/g, ''); return NON_VAR.test(n) ? n : nomLisible(n); }).replace(/\s*\*\s*/g, '·').replace(/\s+/g, ' ').trim(); }
    var droites = [];
    for (var j = 0; j < eqs.length; j++) {
      var expr = '(' + versXY(eqs[j][0]) + ')-(' + versXY(eqs[j][1]) + ')';
      var P = { y: 0, u: 0, v: 0, w: 0 }, fx = null;
      var ev = function (pt) { P.y = pt[1] || 0; P.u = pt[2] || 0; P.v = pt[3] || 0; P.w = pt[4] || 0; return fx(pt[0] || 0); };
      try {
        fx = compiler(expr, P);
        // expression de degré 1 dans TOUTES les inconnues : coefficients a (x), b (y), k[i] (curseurs), c0 ; vérifiés en deux autres points
        var base = vars.map(function () { return 0; }), c0 = ev(base), co = vars.map(function (_, i) { var p = base.slice(); p[i] = 1; return ev(p) - c0; });
        if (![c0].concat(co).every(isFinite) || (Math.abs(co[0]) < 1e-12 && Math.abs(co[1]) < 1e-12)) return null;
        var essais = [[2, 3, -1, 0.5, 4], [-1.5, 4, 2, -3, 1]];
        for (var t = 0; t < 2; t++) {
          var pt = essais[t].slice(0, vars.length), att = c0;
          pt.forEach(function (v, i) { att += co[i] * v; });
          if (Math.abs(ev(pt) - att) > 1e-9) return null;  // pas de degré 1
        }
        droites.push({ a: co[0], b: co[1], k: co.slice(2), c: c0, nom: lisible(eqs[j][0]) + ' = ' + lisible(eqs[j][1]) });
      } catch (e) { return null; }
    }
    var n6 = function (v) { return String(+v.toFixed(6)); }, fonctions = [], nomsF = [], verticales = [], nomsV = [];
    // partie qui dépend des curseurs : « -(k)*u-(k)*v » (vide sans curseur)
    var enU = function (ks) { return ks.map(function (k, i) { return '-(' + n6(k) + ')*' + NOMS[i + 2]; }).join(''); };
    droites.forEach(function (d) {
      if (Math.abs(d.b) > 1e-12) { fonctions.push('((' + n6(-d.c) + ')' + enU(d.k) + '-(' + n6(d.a) + ')*x)/(' + n6(d.b) + ')'); nomsF.push(d.nom); }
      else { verticales.push(np ? '((' + n6(-d.c) + ')' + enU(d.k) + ')/(' + n6(d.a) + ')' : +(-d.c / d.a).toFixed(6)); nomsV.push(d.nom); }
    });
    var res = { fonctions: fonctions, verticales: verticales, noms: nomsF.concat(nomsV), axes: [nomLisible(vars[0]), nomLisible(vars[1])], x: [-5, 5] };
    if (np) {
      delete res.x;  // la fenêtre se règle toute seule sur les positions possibles du point
      res.curseurs = vars.slice(2).map(function (v, i) { return { id: NOMS[i + 2], nom: nomLisible(v), min: -5, max: 5, val: 0, pas: 0.1 }; });
      if (droites.length === 2) {  // deux équations : leur point commun suit les curseurs (les coordonnées sont affines en u, v, w)
        var A = droites[0], B = droites[1], det = A.a * B.b - B.a * A.b;
        if (Math.abs(det) > 1e-12) {
          var aff = function (c0, ks) { return '(' + n6(c0) + ks.map(function (k, i) { return '+(' + n6(k) + ')*' + NOMS[i + 2]; }).join('') + ')'; };
          res.points = [[aff((-A.c * B.b + B.c * A.b) / det, A.k.map(function (k, i) { return (-k * B.b + B.k[i] * A.b) / det; })),
            aff((-A.a * B.c + B.a * A.c) / det, A.k.map(function (k, i) { return (-A.a * B.k[i] + B.a * k) / det; })), 'solution']];
        }
      }
      return res;
    }
    // Point commun : première paire de droites qui se coupent, puis on vérifie que toutes y passent.
    for (var p = 0; p < droites.length; p++) {
      for (var q = p + 1; q < droites.length; q++) {
        var A = droites[p], B = droites[q], det = A.a * B.b - B.a * A.b;
        if (Math.abs(det) < 1e-12) continue;
        var px = (-A.c * B.b + B.c * A.b) / det, py = (-A.a * B.c + B.a * A.c) / det;
        if (droites.every(function (d) { return Math.abs(d.a * px + d.b * py + d.c) < 1e-9 * (1 + Math.abs(px) + Math.abs(py)); })) {
          res.points = [[+px.toFixed(6), +py.toFixed(6), 'solution']];
          res.x = [Math.min(-5, Math.floor(px - 3)), Math.max(5, Math.ceil(px + 3))];
        }
        return res;
      }
    }
    return res;
  }
  var enleverEspaces = function (t) { return String(t || '').replace(/\s+/g, ''); };
  // Inconnues en trop (x₃…) : un curseur chacune, le tracé se refait à chaque mouvement.
  function curseursGraphe(div, json) {
    var cs = (JSON.parse(json).curseurs || []).slice(0, 3);
    if (!cs.length) return;
    var vals = {}, boite = document.createElement('div');
    boite.className = 'curseurs';
    cs.forEach(function (c) { vals[c.id] = +c.val || 0; });
    boite.innerHTML = cs.map(function (c) {
      return '<label class="curseur"><span>' + esc(String(c.nom)) + ' = <b data-v="' + c.id + '">' + vals[c.id] + '</b></span>' +
        '<input type="range" data-c="' + c.id + '" min="' + +c.min + '" max="' + +c.max + '" step="' + (+c.pas || 0.1) + '" value="' + vals[c.id] + '"></label>';
    }).join('');
    boite.addEventListener('input', function (e) {
      var id = e.target.dataset.c;
      if (!id) return;
      vals[id] = +e.target.value;
      boite.querySelector('b[data-v="' + id + '"]').textContent = vals[id];
      var vieux = div.querySelector('svg.graphe');
      vieux.insertAdjacentHTML('beforebegin', tracerGraphe(json, vals));
      vieux.remove();
    });
    div.appendChild(boite);
  }
  // ```graphe → courbes tracées ici ; ```svg → affiché comme une image (un SVG en image n'exécute jamais de script).
  function visuels(racine) {
    racine.querySelectorAll('code.language-graphe').forEach(function (c) {
      var div = document.createElement('div');
      div.className = 'visuel';
      try { div.innerHTML = tracerGraphe(c.textContent); curseursGraphe(div, c.textContent); }
      catch (e) { div.innerHTML = '<p class="erreur">Graphe illisible : ' + esc(e.message) + '</p>'; }
      c.parentNode.replaceWith(div);
    });
    racine.querySelectorAll('code.language-svg').forEach(function (c) {
      var t = c.textContent.trim();
      if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(t)) return;
      var img = document.createElement('img');
      img.className = 'visuel dessin';
      img.alt = 'Dessin';
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t);
      c.parentNode.replaceWith(img);
    });
  }
  // Fenêtre par-dessus : toutes les ressources d'une notion, ← → pour passer de l'une à l'autre.
  var fenetreRess = null;
  function ouvrirRessources(m, liste, i) {
    if (!fenetreRess) {
      fenetreRess = document.createElement('dialog');
      fenetreRess.className = 'fenetre-ress';
      fenetreRess.setAttribute('aria-label', 'Ressources');
      document.body.appendChild(fenetreRess);
      fenetreRess.addEventListener('click', function (e) { if (e.target === fenetreRess) fenetreRess.close(); });
      fenetreRess.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight' && fenetreRess.aller) { e.preventDefault(); fenetreRess.aller(1); }
        if (e.key === 'ArrowLeft' && fenetreRess.aller) { e.preventDefault(); fenetreRess.aller(-1); }
      });
    }
    function montrer() {
      var r = liste[i], plusieurs = liste.length > 1;
      fenetreRess.innerHTML = '<div class="ress-haut"><span class="etiquette">' + esc(r.type || 'Ressource') + ' · ' + esc(r.notion) + '</span>' +
        (plusieurs ? '<span class="meta">' + (i + 1) + ' / ' + liste.length + '</span>' : '') +
        '<button class="icone" data-ress-fermer aria-label="Fermer">✕</button></div>' +
        '<div class="ress-corps">' + (plusieurs ? '<button class="icone ress-nav" data-ress-pas="-1" aria-label="Ressource précédente">‹</button>' : '') +
        '<article class="contenu">' + lierRefs(rendre(r.md + (r.source ? '\n\n*Où la retrouver dans le cours : ' + r.source + '*' : '')), m) + '</article>' +
        (plusieurs ? '<button class="icone ress-nav" data-ress-pas="1" aria-label="Ressource suivante">›</button>' : '') + '</div>';
      diagrammes(fenetreRess);
      fenetreRess.querySelector('[data-ress-fermer]').onclick = function () { fenetreRess.close(); };
      fenetreRess.querySelectorAll('[data-ress-pas]').forEach(function (b) { b.onclick = function () { fenetreRess.aller(+b.dataset.ressPas); }; });
    }
    fenetreRess.aller = function (pasR) { i = (i + pasR + liste.length) % liste.length; montrer(); };
    montrer();
    if (!fenetreRess.open) fenetreRess.showModal();
  }
  function ressourcesDe(m, notion) {
    var n = (notion || '').toLowerCase();
    return (m.ressources || []).filter(function (r) { return (r.notion || '').toLowerCase() === n; });
  }
  // Dans une fiche : chaque notion qui a une ressource devient un lien (première fois qu'elle apparaît, hors formules et titres de page).
  function lierNotions(racine, m) {
    if (!racine || !(m.ressources || []).length) return;
    var termes = [], vues = {};
    m.ressources.forEach(function (r) {
      var n = (r.notion || '').trim();
      [n, (r.anglais || '').trim()].forEach(function (t) { var k = t.toLowerCase(); if (n.length > 2 && k.length > 2 && !vues[k]) { vues[k] = 1; termes.push([t, n]); } });
    });
    termes.sort(function (a, b) { return b[0].length - a[0].length; });
    termes.forEach(function (tn) {
      var terme = tn[0], notion = tn[1];
      // toutes les fois où elle apparaît : les textes sont relevés d'abord, puis découpés (le parcours ne bouge pas pendant)
      var bas = terme.toLowerCase(), w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT), nd, textes = [];
      while ((nd = w.nextNode())) if (!nd.parentElement.closest('.katex, a, code, pre, .mermaid, svg, h1, .visuel')) textes.push(nd);
      textes.forEach(function (reste) {
        var pos;
        while (reste && (pos = reste.data.toLowerCase().indexOf(bas)) >= 0) {
          var mot = reste.splitText(pos);
          reste = mot.splitText(terme.length);
          var a = document.createElement('a');
          a.href = '#';
          a.className = 'notion-ress';
          a.dataset.notion = notion;
          a.dataset.matiere = m.id;
          a.title = 'Voir les schémas et graphes de cette notion';
          mot.replaceWith(a);
          a.appendChild(mot);
        }
      });
    });
    // Une formule rendue dont le LaTeX est le nom d'une ressource (courbe tracée par clic droit) devient cliquable.
    racine.querySelectorAll('.katex').forEach(function (k) {
      var an = k.querySelector('annotation[encoding="application/x-tex"]');
      var tex = an ? enleverEspaces(an.textContent) : '';
      var r = tex && m.ressources.filter(function (x) { return enleverEspaces(x.notion) === tex; })[0];
      if (!r) return;
      k.classList.add('notion-ress');
      k.dataset.notion = r.notion;
      k.dataset.matiere = m.id;
      k.title = 'Voir la courbe de cette formule';
    });
    if (racine._clicNotions) return;  // lierNotions peut repasser sur la même page (nouvelle courbe) : un seul écouteur
    racine._clicNotions = true;
    racine.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.notion-ress, .katex.notion-ress');
      if (!a) return;
      e.preventDefault();
      var mm = matiere(a.dataset.matiere || m.id) || m;  // le conteneur peut avoir servi à une autre matière entre-temps
      ouvrirRessources(mm, ressourcesDe(mm, a.dataset.notion), 0);
    });
  }
  function diagrammes(racine) {
    visuels(racine);
    // Toute page qui affiche du texte de cours (fiche, transcription à côté du PDF, version texte, corrigé, chat) lie ses notions : une seule place, plus d'oubli selon la page.
    var mp = matiereDePage();
    if (mp && (mp.ressources || []).length && !(racine.classList && racine.classList.contains('fenetre-ress'))) {  // pas dans la fenêtre des ressources elle-même
      var zones = racine.matches && racine.matches('.contenu, .contenu-claude') ? [racine] : Array.prototype.slice.call(racine.querySelectorAll('article.contenu, .contenu-claude, #doc.contenu'));
      zones.forEach(function (z) { lierNotions(z, mp); });
    }
    var blocs = racine.querySelectorAll('code.language-mermaid');
    if (!blocs.length || !window.mermaid) return;
    blocs.forEach(function (c) {
      var div = document.createElement('div');
      div.className = 'mermaid';
      div.textContent = c.textContent;
      c.parentNode.replaceWith(div);
    });
    try {
      mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict' });
      mermaid.run({ nodes: racine.querySelectorAll('.mermaid') });
    } catch (e) { /* diagramme illisible : on laisse le texte */ }
  }

  function entete(t, peutRevenir) {
    if (vue.querySelector('.scinde')) vue.innerHTML = ''; // nouvelle page : l'écran partagé se referme
    document.body.classList.remove('en-scinde');
    // Appli PC : + et Claude sont toujours là, accueil compris ; une page de matière précise ensuite le contexte.
    contexteClaude = { m: null, cours: null, pages: [] };
    ajoutMatiere = null;
    if (bClaude) bClaude.hidden = !APPLI_PC && !(D.matieres || []).length;  // téléphone : questions de dernière minute
    if (bAjout) bAjout.hidden = !APPLI_PC;
    titre.textContent = t;
    document.title = t === NOM ? t : t + ', ' + NOM;
    retour.hidden = !peutRevenir;
    window.scrollTo(0, 0);
  }

  // ---------- accueil : contrôles, planning du jour, matières ----------
  function blocPlanning(lignes) {
    if (!lignes.length) return '';
    return '<h2 class="rubrique">Aujourd\'hui d\'après ton planning</h2><div class="contenu planning">' + lignes.map(function (x) {
      return '<p><span class="etiquette">' + esc(x.m.nom) + ', ' + esc(x.p.planning) + '</span><br>' + rendre(x.p.quoi.join(', '), true) + '</p>';
    }).join('') + '</div>';
  }
  // ---------- accueil : tableau de bord (contrôles, cartes du jour, reprendre, cours trouvés sur le PC) ----------
  var MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  var JOURS_SEM = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  var ICONES = {
    cartes: '<path d="M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M9 9h6M9 13h4"/>',
    calendrier: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4M8 3v4M4 11h16"/>',
    reprendre: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    alerte: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
    onenote: '<path d="M4 5h11l5 5v9a2 2 0 0 1-2 2H4z"/><path d="M8 15V9l4 6V9"/>',
    dossier: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    telechargement: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    crayon: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
    deplacer: '<path d="M3 7h6l2 2h10v10H3zM10 14h6M14 12l2 2-2 2"/>',
    lien: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
    plume: '<path d="M4 20c1-9 7-15 16-16-1 8-6 13-13 13M4 20l7-8M14 20h6"/>',
    corbeille: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    archiver: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
    desarchiver: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M12 17v-5M9.5 14.5 12 12l2.5 2.5"/>',
    pole0: '<path d="M18 5H6l6 7-6 7h12"/>',
    pole1: '<circle cx="12" cy="12" r="1.4"/><ellipse cx="12" cy="12" rx="9.5" ry="3.8"/><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(120 12 12)"/>',
    pole2: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 6l-3 12"/>',
    pole3: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'
  };
  function icone(n) { return '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONES[n] + '</svg>'; }
  function ilYa(sec) {
    if (!sec) return '';
    var j = Math.floor((aujourdhui() - new Date(new Date(sec * 1000).setHours(0, 0, 0, 0)).getTime()) / 86400000);
    var d = new Date(sec * 1000);
    return j <= 0 ? 'aujourd’hui' : j === 1 ? 'hier' : j < 7 ? 'il y a ' + j + ' jours' : 'le ' + d.getDate() + ' ' + MOIS[d.getMonth()];
  }
  // Cartes de l'accueil : chacune a un titre et une idée (menu « Ajouter une carte »). Le choix et l'ordre sont gardés sur cet appareil.
  var CLE_BENTO = 'revisions-bento-v1', CLE_NOTES = 'revisions-bloc-notes', bentoEdit = false;
  var BENTO_DEFAUT = ['cal', 'avenir', 'reprendre', 'trouves'];
  var BENTO = {
    cal: { titre: 'Calendrier', idee: 'Le mois, avec un point sous chaque jour qui a un événement.' },
    avenir: { titre: 'À venir', idee: 'Tes prochains contrôles, rendus et examens.' },
    reprendre: { titre: 'Reprendre', idee: 'Les derniers documents ouverts.' },
    trouves: { titre: 'Trouvé sur ton PC', idee: 'Pages OneNote et fichiers pas encore rangés.', pc: true },
    cartes: { titre: 'À revoir aujourd’hui', idee: 'Les flashcards à revoir, par matière.' },
    progression: { titre: 'Progression', idee: 'La part de tes flashcards déjà maîtrisées.' },
    matieres: { titre: 'Mes matières', idee: 'Un accès direct à chaque matière.' },
    planning: { titre: 'Planning du jour', idee: 'Ce que ton planning prévoit aujourd’hui.' },
    notes: { titre: 'Bloc-notes', idee: 'Un mémo libre, gardé sur cet appareil.' },
    minuteur: { titre: 'Minuteur 25 min', idee: 'Une session de travail chronométrée (pomodoro).' }
  };
  function ordreBento(lignes) {
    var l = lire(CLE_BENTO, null);
    if (!Array.isArray(l)) { l = BENTO_DEFAUT.slice(); if (lignes.length) l.push('planning'); }
    return l.filter(function (id, i) { return BENTO[id] && (!BENTO[id].pc || APPLI_PC) && l.indexOf(id) === i; });
  }
  var pomo = { reste: 1500, fin: 0, t: null };
  function tempsPomo() {
    var r = pomo.fin ? Math.max(0, Math.round((pomo.fin - Date.now()) / 1000)) : pomo.reste;
    return ('0' + Math.floor(r / 60)).slice(-2) + ':' + ('0' + (r % 60)).slice(-2);
  }
  function brancherMinuteur() {
    var go = document.getElementById('pomo-go');
    if (!go) return;
    function maj() {
      var t = document.getElementById('pomo-temps'), g = document.getElementById('pomo-go');
      if (!t) { clearInterval(pomo.t); pomo.t = null; return; }
      if (pomo.fin && Date.now() >= pomo.fin) {
        pomo.fin = 0; pomo.reste = 1500; clearInterval(pomo.t); pomo.t = null;
        bandeauClaude('<strong>Minuteur terminé</strong><br>Fais une pause.', 10000);
      }
      t.textContent = tempsPomo();
      g.textContent = pomo.fin ? 'Pause' : 'Démarrer';
    }
    go.onclick = function () {
      if (pomo.fin) { pomo.reste = Math.max(0, Math.round((pomo.fin - Date.now()) / 1000)); pomo.fin = 0; }
      else pomo.fin = Date.now() + pomo.reste * 1000;
      if (pomo.fin && !pomo.t) pomo.t = setInterval(maj, 1000);
      maj();
    };
    document.getElementById('pomo-raz').onclick = function () { pomo.fin = 0; pomo.reste = 1500; maj(); };
    if (pomo.fin && !pomo.t) pomo.t = setInterval(maj, 1000);
  }
  // OneNote met quelques secondes à répondre : des cases vides gardent la place (autant que la dernière fois, aucune s'il n'y avait rien).
  var CLE_TROUVES = 'revisions-nb-trouves', TITRE_TROUVES = 'Trouvé sur ton PC, pas encore dans tes cours';
  var FANTOME = '<div class="trouve-c fantome" aria-hidden="true"><div class="trouve-haut"><i></i><i></i></div><i></i><i></i><i></i></div>';
  function contenuCarte(id, c) {
    var label = function (ic, t) { return '<span class="dash-label">' + icone(ic) + t + '</span>'; };
    if (id === 'cal') return calendrier();
    if (id === 'reprendre') return htmlRecents(c.derniere);
    if (id === 'trouves') return label('dossier', TITRE_TROUVES) + '<div class="trouves" aria-busy="true">' + FANTOME.repeat(Math.min(3, lire(CLE_TROUVES, 3))) + '</div>';
    if (id === 'avenir') {
      return label('calendrier', 'À venir' + (peutAjouterEvt() ? '<button class="icone mini ajout-evt" data-nouvel-evt="" aria-label="Ajouter un événement" title="Ajouter un événement">+</button>' : '')) +
        (c.controles.length ? '<ul class="dash-frise">' + c.controles.slice(0, 4).map(function (x) {
          var j = joursAvant(x.e.date);
          return '<li><span class="frise-date">' + dateCourte(x.e.date) + '</span>' + lienEvenement(x) + '<span class="meta">' + (j === 0 ? 'aujourd’hui' : 'J-' + j) + '</span></li>';
        }).join('') + '</ul>' : '<span class="meta">Rien de prévu dans les 60 jours.</span>');
    }
    if (id === 'cartes') {
      return label('cartes', 'À revoir aujourd’hui') + '<span class="dash-chiffre">' + c.totalDues + '</span>' +
        '<span class="dash-puces">' + c.dues.slice(0, 3).map(function (x) { return '<a class="bouton-lien" href="#/m/' + x.m.id + '/revoir/*">' + esc(x.m.nom) + ' : ' + x.n + '</a>'; }).join('') + '</span>';
    }
    if (id === 'progression') {
      return label('cartes', 'Progression') + '<span class="dash-chiffre">' + c.pct + ' %</span>' +
        (c.toutes.length ? '<div class="progres" title="Cartes maîtrisées"><div style="width:' + c.pct + '%"></div></div><span class="meta">de tes ' + c.toutes.length + ' cartes sont maîtrisées</span>' : '<span class="meta">Pas encore de cartes.</span>');
    }
    if (id === 'matieres') {
      return label('dossier', 'Mes matières') + '<div class="recents">' + D.matieres.slice(0, 6).map(function (m) {
        return '<a class="recent" href="#/m/' + m.id + '"><strong>' + esc(m.nom) + '</strong><span class="meta">' + esc(m.annee + ', ' + m.domaine) + '</span></a>';
      }).join('') + '</div>';
    }
    if (id === 'planning') {
      return label('calendrier', 'Planning du jour') + (c.lignes.length ? '<div class="recents">' + c.lignes.map(function (x) {
        return '<p class="recent"><strong>' + esc(x.m.nom) + ', ' + esc(x.p.planning) + '</strong>' + rendre(x.p.quoi.join(', '), true) + '</p>';
      }).join('') + '</div>' : '<span class="meta">Rien de prévu aujourd’hui.</span>');
    }
    if (id === 'notes') return label('onenote', 'Bloc-notes') + '<textarea class="bloc-notes" aria-label="Bloc-notes" placeholder="Un mémo…">' + esc(lire(CLE_NOTES, '')) + '</textarea>';
    if (id === 'minuteur') {
      return label('reprendre', 'Minuteur') + '<span class="dash-chiffre" id="pomo-temps">' + tempsPomo() + '</span><div class="boutons"><button class="bouton second" id="pomo-go">' +
        (pomo.fin ? 'Pause' : 'Démarrer') + '</button><button class="bouton second" id="pomo-raz">Remettre</button></div>';
    }
    return '';
  }
  function tableauDeBord(controles, s, lignes) {
    var maintenant = new Date(), h = maintenant.getHours();
    var dues = D.matieres.map(function (m) { return { m: m, n: m.cartes.filter(function (c) { return estDue(c.id, s); }).length }; })
      .filter(function (x) { return x.n; }).sort(function (a, b) { return b.n - a.n; });
    var totalDues = dues.reduce(function (n, x) { return n + x.n; }, 0);
    var toutes = [].concat.apply([], D.matieres.map(function (m) { return m.cartes; }));
    var prochainC = controles[0], derniere = matiere(lire(CLE_DERNIERE, ''));
    var phrase = [];
    if (totalDues) phrase.push(pluriel(totalDues, 'carte') + ' à revoir');
    if (controles.length > 1) phrase.push(pluriel(controles.length, 'événement') + ' dans les 60 jours');
    var n = prochainC ? joursAvant(prochainC.e.date) : 0;
    var ctx = { controles: controles, dues: dues, totalDues: totalDues, toutes: toutes, pct: maitrise(toutes, s), derniere: derniere, lignes: lignes };
    var html = '<section class="dash bento' + (bentoEdit ? ' edition' : '') + '"><div class="dash-hero b-hero' + (prochainC && n <= 7 ? ' urgent' : '') + '">' +
      '<div class="hero-texte"><p class="dash-date">' + JOURS_SEM[maintenant.getDay()] + ' ' + maintenant.getDate() + ' ' + MOIS[maintenant.getMonth()] + '</p>' +
      '<h2 class="dash-salut">' + (h >= 5 && h < 18 ? 'Bonjour' : 'Bonsoir') + (D.prenom ? ' ' + esc(D.prenom) : '') + '</h2>' +
      '<p class="dash-phrase">' + (phrase.length ? phrase.join(', ') + '.' : 'Rien d’urgent aujourd’hui : bonne journée pour avancer.') + '</p></div>' +
      (prochainC ? '<a class="hero-compte" href="' + (prochainC.m ? '#/m/' + prochainC.m.id + '/revisions' : '#/') + '">' + (n <= 7 ? '<span class="hero-semaine">Cette semaine</span>' : '') + '<span class="hero-j">' + (n === 0 ? 'Aujourd’hui' : n === 1 ? 'Demain' : 'J-' + n) + '</span>' +
        '<span class="hero-titre">' + esc(prochainC.e.titre) + '</span><span class="hero-meta">' + esc(prochainC.m ? prochainC.m.nom + ', le ' : 'Le ') + dateCourte(prochainC.e.date) + '</span></a>' : '') +
      '</div>';
    var ordre = ordreBento(lignes);
    ordre.forEach(function (id, i) {
      html += '<div class="dash-carte b-' + id + (id === 'cal' ? ' dash-cal' : '') + '" data-carte="' + id + '"' + (bentoEdit ? ' draggable="true"' : '') + (id === 'cal' ? ' id="dash-cal"' : id === 'reprendre' ? ' id="dash-recents"' : id === 'trouves' ? ' id="dash-trouves"' + (lire(CLE_TROUVES, 3) ? '' : ' hidden') : '') + '>' +
        (bentoEdit ? '<div class="bento-outils"><button data-bento="suppr" data-id="' + id + '" aria-label="Retirer" title="Retirer">✕</button></div>' : '') +
        contenuCarte(id, ctx) + '</div>';
    });
    html += '</section>';
    if (!bentoEdit) return html + '<button class="icone bento-edit" data-bento="edit" aria-label="Modifier l’accueil" title="Modifier l’accueil">' + icone('crayon') + '</button>';
    var libres = Object.keys(BENTO).filter(function (id) { return ordre.indexOf(id) < 0 && (!BENTO[id].pc || APPLI_PC); });
    html += '<div class="bento-bas"><div class="boutons"><button class="bouton" data-bento="fin">Terminer</button><button class="bouton second" data-bento="defaut">Par défaut</button></div>' +
      (libres.length ? libres.map(function (id) {
        return '<button class="trouve-c" data-bento="ajout" data-id="' + id + '"><strong>+ ' + esc(BENTO[id].titre) + '</strong><span class="meta">' + esc(BENTO[id].idee) + '</span></button>';
      }).join('') : '<span class="meta">Toutes les cartes sont sur l’accueil.</span>') + '</div>';
    return html;
  }
  // Modifier l'accueil : avancer, reculer, retirer, ajouter une carte.
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-bento]');
    if (!b || morceaux()[0]) return;
    var ordre = ordreBento(lignesDuJour()), id = b.dataset.id, i = ordre.indexOf(id), a = b.dataset.bento;
    if (a === 'edit') bentoEdit = true;
    else if (a === 'fin') bentoEdit = false;
    else if (a === 'defaut') ecrire(CLE_BENTO, BENTO_DEFAUT);
    else if (a === 'suppr' && i >= 0) { ordre.splice(i, 1); ecrire(CLE_BENTO, ordre); }
    else if (a === 'ajout' && i < 0) { ordre.push(id); ecrire(CLE_BENTO, ordre); }
    else return;
    accueil();
  });
  // Glisser une carte sur une autre : elle prend sa place.
  var carteTiree = '';
  vue.addEventListener('dragstart', function (e) { var c = e.target.closest && e.target.closest('[data-carte]'); if (c && bentoEdit) { carteTiree = c.dataset.carte; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', carteTiree); } });
  vue.addEventListener('dragover', function (e) { if (carteTiree && e.target.closest && e.target.closest('[data-carte]')) e.preventDefault(); });
  vue.addEventListener('drop', function (e) {
    var c = carteTiree && e.target.closest && e.target.closest('[data-carte]');
    if (!c) return;
    e.preventDefault();
    var ordre = ordreBento(lignesDuJour()), de = ordre.indexOf(carteTiree), vers = ordre.indexOf(c.dataset.carte);
    carteTiree = '';
    if (de < 0 || vers < 0 || de === vers) return;
    ordre.splice(vers, 0, ordre.splice(de, 1)[0]);
    ecrire(CLE_BENTO, ordre);
    accueil();
  });
  vue.addEventListener('input', function (e) { if (e.target.classList && e.target.classList.contains('bloc-notes')) ecrire(CLE_NOTES, e.target.value); });
  function lignesDuJour() {
    var jour = isoJour(), l = [];
    D.matieres.forEach(function (m) { (m.planning || []).forEach(function (p) { if (p.date === jour) l.push({ m: m, p: p }); }); });
    return l;
  }
  // L'accueil remplit exactement la fenêtre (PC) : plus de vide en bas, plus de défilement.
  function ajusterBento() {
    var b = vue.querySelector('.bento');
    if (!b) return;
    if (window.innerWidth < 900) { b.style.height = ''; return; }
    b.style.height = Math.max(420, window.innerHeight - b.getBoundingClientRect().top - 60) + 'px';
    // Une carte trop petite pour sa liste : on cache les dernières lignes (jamais de carte coupée en deux).
    b.querySelectorAll('.dash-carte').forEach(function (c) {
      var l = [].slice.call(c.querySelectorAll('.dash-frise li, .recents .recent')).reverse();
      l.forEach(function (x) { x.hidden = false; });
      for (var i = 0; i < l.length - 1 && c.scrollHeight > c.clientHeight + 1; i++) l[i].hidden = true;
      c.classList.toggle('compact', c.scrollHeight > c.clientHeight + 1);
    });
  }
  window.addEventListener('resize', ajusterBento);
  // Les derniers documents ouverts sur cet appareil (3 d'abord, « + » pour en voir plus).
  var CLE_RECENTS = 'revisions-recents-v1', recentsTous = false;
  function noterRecent(m, titre) {
    var h = location.hash;
    if (!h || h === '#/') return;
    var l = lire(CLE_RECENTS, []).filter(function (x) { return x.h !== h && !(x.t === titre && x.m === m.nom); });
    l.unshift({ h: h, t: titre, m: m.nom });
    ecrire(CLE_RECENTS, l.slice(0, 12));
  }
  function htmlRecents(derniere) {
    var l = lire(CLE_RECENTS, []).filter(function (x) { return x && x.h && x.t; }), MAX = 3, vues = recentsTous ? l.slice(0, 9) : l.slice(0, MAX);
    var html = '<span class="dash-label">' + icone('reprendre') + 'Reprendre</span>';
    if (!vues.length) {
      return html + (derniere ? '<a class="recent" href="#/m/' + derniere.id + '"><strong>' + esc(derniere.nom) + '</strong><span class="meta">' + esc(derniere.annee + ', ' + derniere.domaine) + '</span></a>'
        : '<span class="meta">Ouvre un cours : il apparaîtra ici.</span>');
    }
    html += '<div class="recents">' + vues.map(function (x) {
      return '<a class="recent" href="' + esc(x.h) + '"><strong>' + esc(x.t) + '</strong><span class="meta">' + esc(x.m) + '</span></a>';
    }).join('') + '</div>';
    if (l.length > MAX) html += '<button class="trouve-c trouve-plus recent-plus" id="recents-plus" aria-expanded="' + recentsTous + '">' +
      (recentsTous ? '<span class="plus-signe">−</span>Moins' : '<span class="plus-signe">+</span>Plus') + '</button>';
    return html;
  }
  function brancherRecents() {
    var z = document.getElementById('dash-recents');
    if (!z) return;
    var p = document.getElementById('recents-plus');
    if (p) p.onclick = function () { recentsTous = !recentsTous; z.innerHTML = htmlRecents(matiere(lire(CLE_DERNIERE, ''))); brancherRecents(); };
  }
  // ---------- événements : contrôles, rendus, examens (avec ou sans matière) ----------
  // Téléphone : les événements partent dans un repo GitHub privé (la « boîte »), que le PC relève toutes les 5 minutes.
  // Boîte du téléphone : <compte>/mystudies-boite, d'après l'adresse du site (<compte>.github.io) ; ailleurs, pas d'ajout d'événement.
  var BOITE = (/^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname) || [])[1];
  BOITE = BOITE ? BOITE + '/mystudies-boite' : (window.SITE_PRIVE && window.SITE_PRIVE.boite) || '';  // .boite : seulement pour les essais en local
  var CLE_JETON = 'mystudies-jeton-boite', CLE_ATTENTE = 'mystudies-evt-attente';
  // QR code du PC : <site>#jeton=… → on garde le jeton sur ce téléphone et on l'efface de l'adresse.
  // Appelé au chargement ET quand l'adresse change : si le site était déjà ouvert, le scan ne recharge pas la page.
  function prendreJeton() {
    var j = /^#jeton=([^&]+)/.exec(location.hash);
    if (!j || APPLI_PC) return false;
    ecrire(CLE_JETON, decodeURIComponent(j[1]));
    // Copié aussi dans le presse-papiers pour l'icône de l'écran d'accueil. iOS veut un geste de l'utilisateur : sinon, au premier toucher.
    var jeton = decodeURIComponent(j[1]);
    function copier() { return navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(jeton) : Promise.reject(); }
    copier().catch(function () { document.addEventListener('pointerdown', function une() { document.removeEventListener('pointerdown', une); copier().catch(function () {}); }); });
    history.replaceState(null, '', location.pathname + location.search + '#/');
    setTimeout(function () { bandeauClaude('<strong>Jeton enregistré</strong><br>Le + apparaît dans « À venir ». Il est aussi copié : une fois l’icône ajoutée à l’écran d’accueil, ouvre-la et touche « Coller le jeton ».', 12000); }, 500);
    return true;
  }
  prendreJeton();
  function peutAjouterEvt() { return APPLI_PC || !!(BOITE && lire(CLE_JETON, '')); }
  function github(chemin, options) {
    options = options || {};
    options.headers = Object.assign({ Authorization: 'Bearer ' + lire(CLE_JETON, ''), Accept: 'application/vnd.github+json' }, options.headers);
    return fetch('https://api.github.com/repos/' + BOITE + chemin, options).then(function (r) {
      if (r.ok) return r;
      return r.json().catch(function () { return {}; }).then(function (j) {
        var pourquoi = { 401: 'GitHub refuse le jeton : il est mal copié ou expiré. Recopie-le en entier.',
          403: 'Le jeton n’a pas le droit d’écrire : sur GitHub, mets « Contents » en « Read and write ».',
          404: 'Le jeton ne voit pas la boîte : dans « Repository access », choisis « Only select repositories » puis mystudies-boite.' }[r.status];
        throw new Error((pourquoi || 'GitHub a répondu une erreur.') + ' (' + r.status + (j.message ? ' : ' + j.message : '') + ')');
      });
    });
  }
  // ---------- téléphone : les cours sont dans la branche « cours » du dépôt privé ----------
  function octetsFichier(rel) {  // « files/lac/cours/x.pdf » → ArrayBuffer
    return github('/contents/' + rel.split('/').map(encodeURIComponent).join('/') + '?ref=cours', { headers: { Accept: 'application/vnd.github.raw+json' } })
      .then(function (r) { return r.arrayBuffer(); });
  }
  var TYPES_IMG = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' };
  function blobFichier(rel) {
    return octetsFichier(rel).then(function (b) { return URL.createObjectURL(new Blob([b], { type: TYPES_IMG[(rel.split('.').pop() || '').toLowerCase()] || 'application/octet-stream' })); });
  }
  if (SITE_PRIVE) {
    // Liens « files/… » (télécharger, ouvrir) et images des fiches : récupérés avec le jeton, puis ouverts depuis la mémoire.
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="files/"]');
      if (!a || a.classList.contains('ref')) return;
      e.preventDefault();
      var href = a.getAttribute('href');
      blobFichier(href).then(function (u) {
        if (a.hasAttribute('download')) { var x = document.createElement('a'); x.href = u; x.download = decodeURIComponent(href.split('/').pop()); document.body.appendChild(x); x.click(); x.remove(); }
        else window.open(u, '_blank');
      }).catch(function (err) { alert('Pas ouvert : ' + err.message); });
    });
    new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        [].forEach.call(m.addedNodes, function (n) {
          var imgs = n.nodeType === 1 ? (n.matches('img[src^="files/"]') ? [n] : [].slice.call(n.querySelectorAll('img[src^="files/"]'))) : [];
          imgs.forEach(function (im) {
            var rel = im.getAttribute('src');
            im.removeAttribute('src');
            blobFichier(rel).then(function (u) { im.src = u; }).catch(function () { im.alt = (im.alt || 'image') + ' (non chargée)'; });
          });
        });
      });
    }).observe(vue, { childList: true, subtree: true });
  }
  // Charge data.json (branche « cours ») puis lance l'appli. Sans jeton : on le demande (collé ici, ou scanné depuis le PC).
  var coursCharges = false;
  function demarrerPrive() {
    if (!BOITE || !lire(CLE_JETON, '')) {
      vue.innerHTML = '<div class="contenu"><h2>Ces cours sont privés</h2><p>Sur ton PC, ouvre <strong>Réglages → Téléphone</strong>, crée le jeton et clique sur « Afficher le QR code », puis scanne-le avec ce téléphone.</p>' +
        '<form id="prive-form" autocomplete="on"><p class="info">Ou colle ici le jeton (le téléphone peut te proposer de l’enregistrer dans ton trousseau : accepte, il le remplira la prochaine fois) :</p>' +
        '<input type="text" name="username" value="MyStudies" autocomplete="username" aria-hidden="true" tabindex="-1" style="position:absolute;opacity:0;height:0;width:0;border:0;padding:0">' +
        '<div class="champs-ligne"><input type="password" id="prive-jeton" name="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="github_pat_…" aria-label="Jeton GitHub">' +
        '<button type="submit" class="bouton second" id="prive-ok">Ouvrir mes cours</button></div></form>' +
        '<div class="boutons"><button class="bouton second" id="prive-coller">Coller le jeton</button></div><p class="info" id="prive-msg">Tu viens de l’icône de l’écran d’accueil ? Ouvre d’abord le site dans Safari : Réglages → « Copier le jeton ». Reviens ici et touche « Coller le jeton ».</p></div>';
      document.getElementById('prive-coller').onclick = function () {
        var msg = document.getElementById('prive-msg');
        (navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText() : Promise.reject()).then(function (t) {
          t = (t || '').trim();
          if (!/^github_pat_\w{20,}$/.test(t)) { msg.textContent = 'Le presse-papiers ne contient pas de jeton : copie-le d’abord (Safari → Réglages → « Copier le jeton »).'; return; }
          ecrire(CLE_JETON, t);
          demarrerPrive();
        }).catch(function () { msg.textContent = 'Collage refusé : touche le champ ci-dessus, « Coller », puis « Ouvrir mes cours ».'; });
      };
      document.getElementById('prive-form').onsubmit = function (e) {
        e.preventDefault();
        var v = document.getElementById('prive-jeton').value.trim();
        if (!v) return;
        ecrire(CLE_JETON, v);
        demarrerPrive();
      };
      return;
    }
    vue.innerHTML = '<p class="info centre">Chargement de tes cours…</p>';
    github('/contents/data.json?ref=cours', { headers: { Accept: 'application/vnd.github.raw+json' } })
      .then(function (r) { return r.json(); })
      .then(function (j) { D = j; coursCharges = true; route(); chargerEvenementsBoite(); })
      .catch(function (e) {
        var pasPublie = /\(404/.test(e.message);
        vue.innerHTML = '<div class="bandeau urgent"><strong>' + (pasPublie ? 'Tes cours ne sont pas publiés, ou le jeton ne voit pas le dépôt mystudies-boite.' : 'Impossible de charger tes cours.') + '</strong><br>' +
          (pasPublie ? 'Sur ton PC : Réglages → Téléphone → « Publier » (ou « Afficher le QR code »), puis recharge cette page.' : esc(e.message)) + '</div>' +
          '<div class="boutons"><button class="bouton second" id="prive-autre-jeton">Changer le jeton</button></div>';
        document.getElementById('prive-autre-jeton').onclick = function () { ecrire(CLE_JETON, ''); demarrerPrive(); };
      });
  }
  // Les événements rangés par le PC : il en dépose la liste dans la boîte à chaque changement (pas besoin de « Publier »).
  function chargerEvenementsBoite() {
    if (APPLI_PC || !BOITE || !lire(CLE_JETON, '')) return;
    github('/contents/evenements.json', { headers: { Accept: 'application/vnd.github.raw+json' } }).then(function (r) { return r.json(); }).then(function (l) {
      if (!Array.isArray(l)) return;
      D.evenements = [];
      D.matieres.forEach(function (m) { m.echeances = []; });
      l.forEach(function (e) {
        var m = e.matiere && D.matieres.filter(function (y) { return y.chemin === e.matiere; })[0];
        (m ? m.echeances : D.evenements).push(e);
      });
      if (!morceaux()[0]) route();
    }).catch(function () { /* hors ligne ou pas encore de liste : on garde celle du site publié */ });
  }
  function deposerEvenement(c) {
    var id = 't' + Date.now(), corps = JSON.stringify(Object.assign({}, c, { id: id }));
    return github('/contents/evenements/' + id + '.json', {
      method: 'PUT', body: JSON.stringify({ message: 'Événement : ' + c.titre, content: btoa(unescape(encodeURIComponent(corps))) })
    }).then(function () {
      var l = lire(CLE_ATTENTE, []);
      l.push({ matiere: c.matiere, e: { id: id, titre: c.titre, type: c.type, date: c.date, heure: c.heure, cours: c.cours } });
      ecrire(CLE_ATTENTE, l);
      fenetreAjout.close(); route();
    });
  }
  var TYPES_EVT = ['TP', 'Contrôle de cours', 'CE', 'DE', 'Présentation', 'Autre'];
  function tousEvenements() {
    var l = [];
    D.matieres.forEach(function (m) { (m.echeances || []).forEach(function (e) { l.push({ m: m, e: e }); }); });
    (D.evenements || []).forEach(function (e) { l.push({ m: null, e: e }); });
    if (!APPLI_PC) {
      // Ajoutés depuis ce téléphone, pas encore dans le site publié : montrés « en attente ».
      // shortcut: un événement ajouté sur le PC n'arrive sur le téléphone qu'après « Publier », comme avant.
      var publies = {}; l.forEach(function (x) { publies[x.e.id] = 1; });
      var attente = lire(CLE_ATTENTE, []).filter(function (a) { return !publies[a.e.id] && joursAvant(a.e.date) >= 0; });
      ecrire(CLE_ATTENTE, attente);
      attente.forEach(function (a) { l.push({ m: D.matieres.filter(function (m) { return m.chemin === a.matiere; })[0] || null, e: a.e, attente: true }); });
    }
    return l.sort(function (a, b) { return (a.e.date + (a.e.heure || '')) < (b.e.date + (b.e.heure || '')) ? -1 : 1; });
  }
  function lienEvenement(x) {
    var txt = esc(x.e.titre) + (x.attente ? ' <span class="meta" title="Le PC le rangera à son prochain allumage">(en attente)</span>' : '');
    if (APPLI_PC && x.e.id) return '<button class="lien-evt" data-evt="' + esc(x.e.id) + '" title="Modifier">' + txt + '</button>';
    return x.m ? '<a href="#/m/' + x.m.id + '">' + txt + '</a>' : '<span>' + txt + '</span>';
  }
  // Mini-calendrier du mois : un point sous les jours qui ont un événement ; un clic montre la journée.
  var moisCal = null, jourCal = '';
  function iso(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function calendrier() {
    var auj = new Date();
    if (!moisCal) moisCal = { a: auj.getFullYear(), m: auj.getMonth() };
    var parJour = {};
    tousEvenements().forEach(function (x) { (parJour[x.e.date] = parJour[x.e.date] || []).push(x); });
    var premier = new Date(moisCal.a, moisCal.m, 1), decal = (premier.getDay() + 6) % 7, n = new Date(moisCal.a, moisCal.m + 1, 0).getDate();
    var html = '<div class="cal-tete"><button class="icone mini" data-cal="-1" aria-label="Mois précédent">‹</button><strong>' + MOIS[moisCal.m] + ' ' + moisCal.a + '</strong>' +
      '<button class="icone mini" data-cal="1" aria-label="Mois suivant">›</button></div><div class="cal-grille" role="grid">' +
      ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(function (j) { return '<span class="cal-nom">' + j + '</span>'; }).join('');
    for (var i = 0; i < decal; i++) html += '<span></span>';
    for (var d = 1; d <= n; d++) {
      var j = iso(new Date(moisCal.a, moisCal.m, d)), evs = parJour[j] || [];
      html += '<button class="cal-jour' + (j === iso(auj) ? ' auj' : '') + (evs.length ? ' a-evt' : '') + (j === jourCal ? ' choisi' : '') + '" data-jour="' + j + '"' +
        ' aria-label="' + d + ' ' + MOIS[moisCal.m] + (evs.length ? ', ' + pluriel(evs.length, 'événement') : '') + '">' + d + '</button>';
    }
    html += '</div>';
    if (jourCal) {
      var p = jourCal.split('-'), evj = parJour[jourCal] || [];
      html += '<div class="cal-jour-detail"><div class="cal-jour-tete"><strong>' + (+p[2]) + ' ' + MOIS[+p[1] - 1] + '</strong>' +
        (peutAjouterEvt() ? '<button class="icone mini ajout-evt" data-nouvel-evt="' + jourCal + '" aria-label="Ajouter un événement ce jour-là" title="Ajouter un événement ce jour-là">+</button>' : '') + '</div>' +
        (evj.length ? '<ul class="dash-frise">' + evj.map(function (x) {
        return '<li><span class="frise-date">' + esc(x.e.type || '') + '</span>' + lienEvenement(x) + '<span class="meta">' + (x.m ? esc(x.m.nom) : '') + '</span></li>';
      }).join('') + '</ul>' : '<span class="meta">Rien ce jour-là.</span>') + '</div>';
    }
    return html;
  }
  function brancherCalendrier() {
    var z = document.getElementById('dash-cal');
    if (!z || z.dataset.branche) return;
    z.dataset.branche = '1';
    z.addEventListener('click', function (e) {
      var c = e.target.closest('[data-cal]'), j = e.target.closest('[data-jour]');
      if (c) { moisCal.m += +c.dataset.cal; if (moisCal.m < 0) { moisCal.m = 11; moisCal.a--; } if (moisCal.m > 11) { moisCal.m = 0; moisCal.a++; } }
      else if (j) jourCal = jourCal === j.dataset.jour ? '' : j.dataset.jour;
      else return;
      z.innerHTML = calendrier();
    });
  }
  // Ajouter / modifier / supprimer (appli PC) : la même fenêtre que le bouton +.
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-evt], [data-nouvel-evt]');
    if (!b) return;
    e.preventDefault();
    var x = b.dataset.evt ? tousEvenements().filter(function (y) { return y.e.id === b.dataset.evt; })[0] : null;
    formEvenement(x, b.dataset.nouvelEvt || isoJour());
  });
  function formEvenement(x, date) {
    var e = x ? x.e : {}, mx = x ? x.m : null, ancienType = e.type && TYPES_EVT.indexOf(e.type) < 0 ? e.type : '';
    var type = e.type ? (ancienType ? 'Autre' : e.type) : 'Contrôle de cours';
    var corps = document.getElementById('ajout-corps');
    document.querySelector('#fenetre-ajout h2').textContent = x ? 'Modifier l’événement' : 'Nouvel événement';
    corps.innerHTML = '<div class="formulaire">' +
      '<label class="champ">Type<select id="ev-type">' + TYPES_EVT.map(function (t) { return '<option' + (t === type ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select></label>' +
      '<label class="champ"><span id="ev-nom-l">Nom</span><input id="ev-nom" maxlength="120" value="' + esc(x ? e.titre : '') + '"></label>' +
      '<label class="champ">Matière<select id="ev-matiere"><option value="">Aucune</option>' + rangees().map(function (m) {
        return '<option value="' + esc(m.chemin) + '"' + (mx === m ? ' selected' : '') + '>' + esc(m.nom) + ' (' + esc(m.annee) + ')</option>';
      }).join('') + '</select></label>' +
      '<label class="champ" id="ev-cours-l">Cours lié (facultatif)<select id="ev-cours"></select></label>' +
      '<label class="champ">Date<input type="date" id="ev-date" value="' + esc(e.date || date) + '"></label>' +
      '<p class="erreur" id="ev-erreur"></p><div class="boutons"><button class="bouton" id="ev-ok">Enregistrer</button>' +
      (x ? '<button class="bouton danger poubelle" id="ev-suppr" aria-label="Supprimer l’événement" title="Supprimer l’événement">' + icone('corbeille') + '</button>' : '') + '</div></div>';
    var selT = document.getElementById('ev-type'), selM = document.getElementById('ev-matiere'), nom = document.getElementById('ev-nom');
    function majType() {
      var autre = selT.value === 'Autre';
      document.getElementById('ev-nom-l').textContent = autre ? 'Nom (à taper)' : 'Nom (facultatif)';
      nom.placeholder = autre ? 'ex. Oral d’anglais' : selT.value + (selM.value ? ' de ' + selM.options[selM.selectedIndex].text.replace(/ \(.*/, '') : '');
    }
    function majCours() {
      var m = rangees().filter(function (y) { return y.chemin === selM.value; })[0];
      var docs = m ? m.cours.concat(m.mesCours, m.exercices).filter(function (d) { return d.chemin; }) : [];
      document.getElementById('ev-cours-l').hidden = !docs.length;
      document.getElementById('ev-cours').innerHTML = '<option value="">Aucun</option>' + docs.map(function (d) {
        return '<option value="' + esc(d.chemin) + '"' + (d.chemin === e.cours ? ' selected' : '') + '>' + esc(d.titre) + '</option>';
      }).join('');
      majType();
    }
    selT.onchange = majType;
    selM.onchange = majCours;
    majCours();
    function envoyer(c) {
      if (!APPLI_PC) return deposerEvenement(c);
      return fetch('/api/evenements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j.ok) throw new Error(j.erreur);
          fenetreAjout.close();
          // Affiché tout de suite : relire tout le dossier des cours peut prendre plusieurs secondes.
          var toutes = D.matieres.concat(D.archivees || []);
          function autre(y) { return !c.id || y.id !== c.id; }
          toutes.forEach(function (m) { m.echeances = (m.echeances || []).filter(autre); });
          D.evenements = (D.evenements || []).filter(autre);
          if (!c.supprimer) {
            var m = toutes.filter(function (y) { return y.chemin === c.matiere; })[0], ev = Object.assign({}, c, { id: j.id || c.id });
            delete ev.matiere;
            (m ? m.echeances : D.evenements).push(ev);
          }
          route();
          rechargerDonnees();
        });
    }
    document.getElementById('ev-ok').onclick = function () {
      var t = selT.value === 'Autre' ? ancienType || 'Autre' : selT.value, titre = nom.value.trim() || (selT.value === 'Autre' ? '' : nom.placeholder);
      if (!titre) { document.getElementById('ev-erreur').textContent = 'Tape le nom de l’événement.'; nom.focus(); return; }
      if (!document.getElementById('ev-date').value) { document.getElementById('ev-erreur').textContent = 'Choisis la date.'; return; }
      this.disabled = true;
      envoyer({ id: e.id || '', titre: titre, type: t, date: document.getElementById('ev-date').value, heure: e.heure || '',
        matiere: selM.value, cours: document.getElementById('ev-cours').value })
        .catch(function (err) { document.getElementById('ev-ok').disabled = false; document.getElementById('ev-erreur').textContent = 'Pas enregistré : ' + err.message; });
    };
    var bs = document.getElementById('ev-suppr');
    if (bs) bs.onclick = function () {
      if (!confirm('Supprimer l’événement « ' + e.titre + ' » du ' + dateCourte(e.date) + ' ?')) return;
      envoyer({ id: e.id, supprimer: true }).catch(function (err) { document.getElementById('ev-erreur').textContent = 'Pas supprimé : ' + err.message; });
    };
    fenetreAjout.showModal();
  }
  function matiereVide(chemin) {
    var p = chemin.split('/');
    return { nom: p[2], chemin: chemin, id: 'nouvelle-' + p[2], annee: p[0], domaine: p[1], cours: [], mesCours: [], exercices: [], fiches: [], resumes: [], copies: [],
      cartes: [], qcm: [], chapitres: [], groupes: [], liens: {}, prives: [] };
  }
  function remplirTrouves() {
    var z = document.getElementById('dash-trouves');
    if (!z) return;
    if (trouves.liste && trouves.quand) afficher(trouves.liste);  // déjà cherché : pas de cases vides pendant la nouvelle recherche
    chargerTrouves().then(afficher);
    function afficher(l) {
      if (!document.body.contains(z)) return;
      var IC = { onenote: 'onenote', 'a-ranger': 'dossier', telechargements: 'telechargement' };
      var cartes = [];
      l.forEach(function (t, i) {
        var m = t.matiere && D.matieres.filter(function (x) { return x.chemin === t.matiere; })[0];
        cartes.push('<div class="trouve-c"><div class="trouve-haut"><span class="puce-source">' + icone(IC[t.source]) + esc(SOURCES[t.source]) + '</span><span class="meta">' + ilYa(t.quand) + '</span></div>' +
          '<strong class="trouve-titre">' + esc(t.titre) + '</strong>' +
          '<span class="meta">' + (m ? esc(m.nom) : t.nouvelle ? 'Bloc-notes « ' + esc(t.nouvelle) + ' » : pas encore de matière' : 'Matière à choisir') + '</span>' +
          (m || !t.nouvelle ? '<button class="bouton second" data-ajouter="' + i + '" data-m="' + esc(m ? m.id : '') + '">Ajouter</button>'
            : '<button class="bouton second" data-creer-matiere="' + esc(t.nouvelle) + '" data-premier="' + i + '">Créer la matière</button>') + '</div>');
      });
      ecrire(CLE_TROUVES, cartes.length);
      if (z.rendu === cartes.join('')) return;  // rien de neuf : ne pas remplacer un bouton pendant qu'on clique dessus
      z.rendu = cartes.join('');
      if (!cartes.length) { z.hidden = true; return; }
      z.hidden = false;
      var outils = z.querySelector('.bento-outils');
      // Deux derniers trouvés, puis une case « + » qui ouvre la liste complète (pas de défilement sur l'accueil).
      z.innerHTML = '<span class="dash-label">' + icone('dossier') + TITRE_TROUVES + '</span><div class="trouves">' + cartes.slice(0, 2).join('') +
        (cartes.length > 2 ? '<button class="trouve-c trouve-plus" id="trouves-plus"><span class="plus-signe">+' + (cartes.length - 2) + '</span>autres trouvés</button>' : '') + '</div>';
      if (outils) z.insertBefore(outils, z.firstChild);
      function lier(zone) {
        zone.querySelectorAll('[data-ajouter]').forEach(function (b) { b.onclick = function () { ouvrirAjout(b.dataset.m && matiere(b.dataset.m), l[+b.dataset.ajouter]); }; });
        zone.querySelectorAll('[data-creer-matiere]').forEach(function (b) { b.onclick = function () { creerMatiere(b.dataset.creerMatiere, l[+b.dataset.premier]); }; });
      }
      lier(z);
      ajusterBento();
      var plus = document.getElementById('trouves-plus');
      if (plus) plus.onclick = function () {
        var corps = document.getElementById('ajout-corps');
        document.querySelector('#fenetre-ajout h2').textContent = 'Trouvé sur ton PC';
        corps.innerHTML = '<div class="trouves trouves-tous">' + cartes.join('') + '</div>';
        lier(corps);
        fenetreAjout.showModal();
      };
    }
  }
  window.addEventListener('focus', remplirTrouves);  // retour du navigateur : le cours qu'on vient de télécharger apparaît
  // Nouvelle matière (ex. un bloc-notes OneNote sans matière) : <année>/<domaine>/<nom>, puis on y ajoute la page.
  function creerMatiere(nom, element) {
    var annees = ANNEES.slice(), domaines = POLES.slice();
    Object.keys(D.modules || {}).forEach(function (a) { D.modules[a].forEach(function (d) { if (domaines.indexOf(d) < 0) domaines.push(d); }); });
    D.matieres.forEach(function (m) { if (annees.indexOf(m.annee) < 0) annees.push(m.annee); if (domaines.indexOf(m.domaine) < 0) domaines.push(m.domaine); });
    var corps = document.getElementById('ajout-corps');
    document.querySelector('#fenetre-ajout h2').textContent = 'Nouvelle matière';
    corps.innerHTML = '<div class="formulaire"><label class="champ">Nom<input id="nm-nom" value="' + esc(nom.replace(/_/g, ' ')) + '" maxlength="80"></label>' +
      '<label class="champ">Année<select id="nm-annee">' + annees.map(function (a) { return '<option>' + esc(a) + '</option>'; }).join('') + '</select></label>' +
      '<label class="champ">Domaine<select id="nm-domaine">' + domaines.map(function (d) { return '<option' + (d === 'Informatique' ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') + '</select></label>' +
      '<p class="erreur" id="nm-erreur"></p><div class="boutons"><button class="bouton" id="nm-ok">Créer et ajouter la page</button></div></div>';
    fenetreAjout.showModal();
    document.getElementById('nm-ok').onclick = function () {
      var corpsReq = { annee: document.getElementById('nm-annee').value, domaine: document.getElementById('nm-domaine').value, nom: document.getElementById('nm-nom').value.trim() };
      fetch('/api/matiere', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpsReq) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j.ok) throw new Error(j.erreur);
          document.querySelector('#fenetre-ajout h2').textContent = 'Ajouter à ' + corpsReq.nom;
          formulaireAjout(matiereVide(j.chemin), corps, element);
        })
        .catch(function (err) { document.getElementById('nm-erreur').textContent = err.message; });
    };
  }
  function accueil() {
    entete(NOM, false);
    if (!D.matieres.length) {
      vue.innerHTML = '<p class="vide">Rien pour l\'instant.</p>';
      return;
    }
    var s = lireSuivi(), jour = isoJour(), controles = [], lignes = [];
    D.matieres.forEach(function (m) { (m.planning || []).forEach(function (p) { if (p.date === jour) lignes.push({ m: m, p: p }); }); });
    controles = tousEvenements().filter(function (x) { return joursAvant(x.e.date) >= 0 && joursAvant(x.e.date) <= 60; });
    vue.innerHTML = tableauDeBord(controles, s, lignes);
    remplirTrouves();
    brancherCalendrier();
    brancherRecents();
    brancherMinuteur();
    ajusterBento();
    mesFiches(''); // prépare les titres de mes fiches pour la recherche
  }
  // Modules : toujours dans cet ordre, chacun son icône et sa couleur (les autres domaines prennent la couleur du thème).
  var POLES = ['Maths', 'Physique', 'Informatique', 'Formation générale'];
  var COULEURS_POLES = ['#4f7fe0', '#8b67d6', '#24a08a', '#d0637f'];
  var COULEURS_AUTRES = ['#e0883a', '#3aa3c9', '#b39a2c', '#c45ad1', '#5a9f52', '#d05a5a'];
  function couleurPole(d) {
    if (POLES.indexOf(d) >= 0) return COULEURS_POLES[POLES.indexOf(d)];
    for (var h = 0, i = 0; i < String(d || '').length; i++) h = (h * 31 + d.charCodeAt(i)) >>> 0;
    return d ? COULEURS_AUTRES[h % COULEURS_AUTRES.length] : 'var(--accent)';
  }
  function iconePole(d) { return '<span class="pole-ic" style="--pole:' + couleurPole(d) + '">' + icone(ICONES['pole' + POLES.indexOf(d)] ? 'pole' + POLES.indexOf(d) : 'dossier') + '</span>'; }
  // Les matières qui ont un contrôle proche passent en premier.
  function ordreMatieres() {
    return D.matieres.slice().sort(function (a, b) {
      var pa = prochain(a), pb = prochain(b);
      return (pa ? joursAvant(pa.date) : 999) - (pb ? joursAvant(pb.date) : 999);
    });
  }
  function blocMatieres(s, gerer) {
    var plis = lire(CLE_PLIS, {}), annees = {}, html = '';
    ordreMatieres().forEach(function (m) {
      var a = m.annee || 'Mes cours', d = m.domaine || POLES[3];
      annees[a] = annees[a] || {};
      (annees[a][d] = annees[a][d] || []).push(m);
    });
    // L'année en cours d'abord : Ingé 3, Ingé 2, Ingé 1, puis P2, P1.
    function rang(x) { var n = parseInt((x.match(/\d+/) || [0])[0], 10); return (/^ing/i.test(x) ? 10 : 0) + n; }
    var listeAnnees = Object.keys(annees).sort(function (a, b) { return rang(b) - rang(a) || a.localeCompare(b, 'fr'); });
    function tuile(m) {
      var dues = m.cartes.filter(function (c) { return estDue(c.id, s); }).length;
      var bouts = [];
      if (m.cours.length) bouts.push(pluriel(m.cours.length, 'cours').replace('courss', 'cours'));
      if (m.mesCours.length) bouts.push(pluriel(m.mesCours.length, 'note') + ' à moi');
      if (m.fiches.length) bouts.push(pluriel(m.fiches.length, 'fiche'));
      if (m.cartes.length) bouts.push(pluriel(m.cartes.length, 'carte') + ' (' + maitrise(m.cartes, s) + ' % maîtrisé)');
      if (m.qcm.length) bouts.push(pluriel(m.qcm.length, 'QCM').replace('QCMs', 'QCM'));
      if (m.resumes.length) bouts.push(pluriel(m.resumes.length, 'résumé'));
      var nbEx = m.exercices.length + m.copies.length;
      if (nbEx) bouts.push(pluriel(nbEx, 'exercice'));
      // L'étiquette « à revoir » sur la ligne du nom : le texte garde toute la largeur de la carte.
      return '<a class="carte-mat" href="#/m/' + m.id + '">' + iconePole(m.domaine) + '<span class="carte-mat-txt"><span class="carte-mat-titre"><strong>' + esc(m.nom) + '</strong>' +
        (dues ? '<span class="pastille">' + dues + ' à revoir</span>' : '') + '</span><span class="meta">' + esc(bouts.join(', ') || 'Vide pour l’instant') + '</span></span></a>' +
        (gerer ? boutonArchiver(m.chemin, m.nom, '', 'icone mini archiver-mat') : '');
    }
    listeAnnees.forEach(function (a, ia) {
      var cleA = 'a:' + a, ouverteA = plis[cleA] === undefined ? ia === 0 : plis[cleA];
      var doms = Object.keys(annees[a]).sort(function (x, y) {
        var ix = POLES.indexOf(x), iy = POLES.indexOf(y);
        return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy) || x.localeCompare(y, 'fr');
      });
      html += '<details class="pli annee" data-cle="' + esc(cleA) + '"' + (ouverteA ? ' open' : '') + '><summary>' + esc(a) + (gerer ? boutonArchiver(a, a, '', 'icone mini') : '') + '</summary>';
      doms.forEach(function (d) {
        var cleD = 'd:' + a + '/' + d, l = annees[a][d];
        var dues = l.reduce(function (n, m) { return n + m.cartes.filter(function (c) { return estDue(c.id, s); }).length; }, 0);
        html += '<details class="pli domaine" style="--pole:' + couleurPole(d) + '" data-cle="' + esc(cleD) + '"' + (plis[cleD] !== false ? ' open' : '') + '><summary>' + iconePole(d) +
          '<span class="pole-nom">' + esc(d) + '</span><span class="meta">' + pluriel(l.length, 'matière') + '</span>' + (dues ? '<span class="pastille">' + dues + ' à revoir</span>' : '') +
          (gerer ? boutonArchiver(a + '/' + d, d + ' (' + a + ')', '', 'icone mini') : '') +
          '</summary><div class="cartes-mat">' + l.map(function (m) { return gerer ? '<div class="carte-mat-boite">' + tuile(m) + '</div>' : tuile(m); }).join('') + '</div></details>';
      });
      html += '</details>';
    });
    return html;
  }
  function brancherPlis() {
    vue.querySelectorAll('details.pli').forEach(function (d) {
      d.addEventListener('toggle', function () { var pl = lire(CLE_PLIS, {}); pl[d.dataset.cle] = d.open; ecrire(CLE_PLIS, pl); });
    });
  }
  // Dernier chapitre ouvert dans chaque matière (sur cet appareil) : montré sur les cartes de « Mes cours ».
  var CLE_DERNIER_CHAP = 'revisions-dernier-chapitre-v1';
  function noterChapitre(m, i) {
    var c = chapitresDe(m)[i];
    if (!c) return;
    var l = lire(CLE_DERNIER_CHAP, {});
    if (l[m.id] && l[m.id].id === c.id && Date.now() - l[m.id].t < 60000) return;
    l[m.id] = { id: c.id, t: Date.now() };
    ecrire(CLE_DERNIER_CHAP, l);
  }
  function noterPageCours(m, k, page) {
    var chaps = chapitresDe(m);
    for (var i = 0; i < chaps.length; i++) {
      if (chaps[i].parties.some(function (x) { return x.cours === k && page >= x.debut && page <= x.fin; })) return noterChapitre(m, i);
    }
  }
  function depuisQuand(t) {
    var j = Math.floor((aujourdhui() - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
    return j <= 0 ? 'aujourd’hui' : j === 1 ? 'hier' : j < 7 ? 'il y a ' + j + ' j' : j < 30 ? 'il y a ' + Math.round(j / 7) + ' sem.' : 'il y a ' + Math.round(j / 30) + ' mois';
  }

  // Icône livre : tous les cours. Une année à la fois (menu), une barre avec les modules, les matières du module en cartes.
  var CLE_VUE_COURS = 'revisions-vue-cours-v1';
  var ANNEES = ['P1', 'P2', 'Ingé 1', 'Ingé 2', 'Ingé 3'];
  // Deux semestres par année ; une matière est dans l'un des deux (_liens.json → semestre). Sans semestre : visible dans les deux.
  var SEMESTRES = { 'P1': ['S1', 'S2'], 'P2': ['S3', 'S4'], 'Ingé 1': ['S5', 'S6'], 'Ingé 2': ['S7', 'S8'], 'Ingé 3': ['S9', 'S10'] };
  function semestresDe(a) { return SEMESTRES[a] || []; }
  function semestreChoisi(a) {
    var l = semestresDe(a), v = (lire(CLE_VUE_COURS, {}).semestres || {})[a];
    if (!l.length) return '';
    if (l.indexOf(v) >= 0) return v;
    var mois = new Date().getMonth();
    return mois >= 7 || mois === 0 ? l[0] : l[1];  // septembre à janvier : 1er semestre
  }
  function dansSemestre(m, sem) { return !sem || !m.semestre || m.semestre === sem; }
  function filtrerSemestre(parMod, sem) {
    var r = {};
    Object.keys(parMod || {}).forEach(function (d) { var l = parMod[d].filter(function (m) { return dansSemestre(m, sem); }); if (l.length) r[d] = l; });
    return r;
  }
  function rangAnnee(x) { var n = parseInt((x.match(/\d+/) || [0])[0], 10); return (/^ing/i.test(x) ? 10 : 0) + n; }
  // Modules d'une année : ceux choisis (Cours/_modules.json), sinon les 4 de base ; plus un dossier qui a des matières sans y être.
  function modulesDe(a, matieresAnnee) {
    var l = ((D.modules || {})[a] || POLES).slice();
    Object.keys(matieresAnnee || {}).sort().forEach(function (d) { if (l.indexOf(d) < 0) l.push(d); });
    return l;
  }
  function pageMatieres() {
    entete('Mes cours', true);
    var annees = {};
    ordreMatieres().forEach(function (m) {
      var a = m.annee || 'Mes cours', d = m.domaine || POLES[3];
      annees[a] = annees[a] || {};
      (annees[a][d] = annees[a][d] || []).push(m);
    });
    var liste = ANNEES.concat(Object.keys(annees).filter(function (x) { return ANNEES.indexOf(x) < 0; })).sort(function (x, y) { return rangAnnee(x) - rangAnnee(y) || x.localeCompare(y, 'fr'); });
    var avecMatieres = liste.filter(function (x) { return annees[x]; });
    var etat = lire(CLE_VUE_COURS, {}), a = liste.indexOf(etat.annee) >= 0 ? etat.annee : avecMatieres[avecMatieres.length - 1] || 'P1';
    var sem = semestreChoisi(a), sems = semestresDe(a);
    var parMod = filtrerSemestre(annees[a], sem), mods = modulesDe(a, annees[a]);
    var mod = (etat.modules || {})[a];
    if (mods.indexOf(mod) < 0) mod = mods.filter(function (d) { return (parMod[d] || []).length; })[0] || mods[0];
    var s = lireSuivi(), gerer = APPLI_PC;
    function compte(x, sx) { var p = sx ? filtrerSemestre(annees[x], sx) : annees[x] || {}; return Object.keys(p).reduce(function (n, d) { return n + p[d].length; }, 0); }
    vue.innerHTML = '<div class="mc">' +
      '<div class="mc-annee"><button class="mc-annee-b" aria-haspopup="true" aria-expanded="false">' + esc(a) + (sem ? '<span class="mc-sem-choisi">' + sem + '</span>' : '') + '<span class="mc-fleche" aria-hidden="true">▾</span></button>' +
      '<div class="mc-annee-l" hidden>' + liste.map(function (x) {
        var n = compte(x);
        var sx = semestresDe(x);
        return '<div class="mc-an-ligne"><button class="mc-an-nom" ' + (sx.length ? 'data-ouvrir-annee' : 'data-annee') + '="' + esc(x) + '"' + (x === a ? ' aria-current="true"' : '') +
          (sx.length ? ' aria-expanded="' + (x === a) + '"' : '') + '>' + esc(x) + '<span class="mc-an-n">' + (n ? pluriel(n, 'matière') : 'vide') + '</span></button>' +
          (gerer ? '<button class="mc-an-plus" data-plus="' + esc(x) + '" aria-label="Options de ' + esc(x) + '" aria-expanded="false">⋯</button>' : '') + '</div>' +
          (sx.length ? '<div class="mc-an-sems" data-sems="' + esc(x) + '"' + (x === a ? '' : ' hidden') + '>' + sx.map(function (y) {
            return '<button data-annee="' + esc(x) + '" data-sem="' + y + '"' + (x === a && y === sem ? ' aria-current="true"' : '') + '>' + y + '<span class="mc-an-n">' + compte(x, y) + '</span></button>';
          }).join('') + '</div>' : '') +
          (gerer ? '<div class="mc-an-options" data-options="' + esc(x) + '" hidden><button data-modifier="' + esc(x) + '">Modifier les modules</button>' +
            (n ? boutonArchiver(x, 'l’année ' + x, '', 'mc-an-archiver', 'Archiver l’année') : '') + '</div>' : '');
      }).join('') + '</div></div>' +
      '<div class="mc-modules" role="tablist" aria-label="Modules">' + mods.map(function (d) {
        var n = (parMod[d] || []).length;
        return '<button role="tab" class="mc-mod" data-mod="' + esc(d) + '" style="--pole:' + couleurPole(d) + '" aria-selected="' + (d === mod) + '"><span class="mc-mod-nom">' + esc(d) + '</span><span class="mc-mod-n">' + n + '</span></button>';
      }).join('') + '</div>' +
      '<div class="mc-piste"><div class="mc-cartes" id="mc-cartes"></div></div>' +
      '</div>' + basArchives(true);
    function cartes(d, sens) {
      var z = document.getElementById('mc-cartes'), l = parMod[d] || [];
      var html = l.map(function (m) { return carteMatiere(m, s, gerer, sems); }).join('') + (gerer ? tuileNouvelleMatiere(a, d, 'mc-nouvelle', sem) : '') +
        (l.length ? '' : '<div class="mc-vide">Pas encore de matière dans ce module en ' + esc(sem || a) + '.</div>');
      var anim = sens && reglages().effets !== '0' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!anim) { z.innerHTML = html; return; }
      z.style.animation = 'mc-sortie-' + (sens > 0 ? 'g' : 'd') + ' .16s ease-in forwards';
      setTimeout(function () {
        z.style.animation = '';
        z.innerHTML = html;
        Array.prototype.forEach.call(z.children, function (e, i) { e.style.animation = 'mc-entree-' + (sens > 0 ? 'd' : 'g') + ' .42s cubic-bezier(.2,.9,.3,1.15) ' + (i * 55) + 'ms both'; });
      }, 160);
    }
    cartes(mod, 0);
    document.getElementById('mc-cartes').addEventListener('click', function (e) {
      var b = e.target.closest('[data-semestre]');
      if (!b) return;
      e.preventDefault();
      b.disabled = true;
      fetch('/api/semestre?m=' + encodeURIComponent(b.dataset.m), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ semestre: b.dataset.semestre }) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (!j.ok) throw new Error(j.erreur); return rechargerDonnees(); })
        .catch(function (x) { b.disabled = false; alert('Pas changé : ' + x.message); });
    });
    brancherNouvelleMatiere(document.getElementById('mc-cartes'), function () {
      var e = lire(CLE_VUE_COURS, {}); e.annee = a; e.modules = e.modules || {}; e.modules[a] = mod; ecrire(CLE_VUE_COURS, e);
      return rechargerDonnees();
    });
    var boutons = Array.prototype.slice.call(vue.querySelectorAll('.mc-mod'));
    function choisir(d) {
      if (d === mod) return;
      var sens = mods.indexOf(d) > mods.indexOf(mod) ? 1 : -1;
      mod = d;
      boutons.forEach(function (b) { b.setAttribute('aria-selected', b.dataset.mod === d); });
      var e = lire(CLE_VUE_COURS, {}); e.modules = e.modules || {}; e.modules[a] = d; e.annee = a; ecrire(CLE_VUE_COURS, e);
      cartes(d, sens);
    }
    boutons.forEach(function (b, i) {
      b.onclick = function () { choisir(b.dataset.mod); };
      b.onkeydown = function (e) {
        var j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1;
        if (boutons[j]) { e.preventDefault(); boutons[j].focus(); choisir(boutons[j].dataset.mod); }
      };
    });
    var bA = vue.querySelector('.mc-annee-b'), lA = vue.querySelector('.mc-annee-l');
    function fermerAnnees() { lA.hidden = true; bA.setAttribute('aria-expanded', 'false'); }
    bA.onclick = function () { lA.hidden = !lA.hidden; bA.setAttribute('aria-expanded', !lA.hidden); };
    lA.addEventListener('click', function (e) {
      var plus = e.target.closest('[data-plus]'), modif = e.target.closest('[data-modifier]'), b = e.target.closest('[data-annee]'), ouvrir = e.target.closest('[data-ouvrir-annee]');
      if (ouvrir) {
        var z = lA.querySelector('[data-sems="' + CSS.escape(ouvrir.dataset.ouvrirAnnee) + '"]'), voir = z.hidden;
        lA.querySelectorAll('.mc-an-sems').forEach(function (x) { x.hidden = true; });
        lA.querySelectorAll('[data-ouvrir-annee]').forEach(function (x) { x.setAttribute('aria-expanded', 'false'); });
        z.hidden = !voir; ouvrir.setAttribute('aria-expanded', voir);
        if (voir) z.querySelector('button').focus();
        return;
      }
      if (plus) {
        var o = lA.querySelector('[data-options="' + CSS.escape(plus.dataset.plus) + '"]'), ouvrir = o.hidden;
        lA.querySelectorAll('.mc-an-options').forEach(function (x) { x.hidden = true; });
        lA.querySelectorAll('[data-plus]').forEach(function (x) { x.setAttribute('aria-expanded', 'false'); });
        o.hidden = !ouvrir; plus.setAttribute('aria-expanded', ouvrir);
        return;
      }
      if (modif) { fermerAnnees(); return modifierModules(modif.dataset.modifier, annees[modif.dataset.modifier] || {}); }
      if (!b) return;
      var x = lire(CLE_VUE_COURS, {}); x.annee = b.dataset.annee;
      if (b.dataset.sem) { x.semestres = x.semestres || {}; x.semestres[b.dataset.annee] = b.dataset.sem; }
      ecrire(CLE_VUE_COURS, x);
      pageMatieres();
    });
    document.addEventListener('mousedown', function fermer(e) {
      if (!lA.isConnected) return document.removeEventListener('mousedown', fermer);
      if (!lA.hidden && !e.target.closest('.mc-annee')) fermerAnnees();
    });
  }
  // Modifier les modules d'une année : renommer, ajouter, retirer (s'il n'a pas de matière), changer l'ordre.
  function modifierModules(a, parMod) {
    var lignes = modulesDe(a, parMod).map(function (d) { return { ancien: d, nom: d, n: (parMod[d] || []).length }; });
    var f = document.createElement('dialog');
    f.className = 'fenetre-modules';
    f.setAttribute('aria-label', 'Modules de ' + a);
    document.body.appendChild(f);
    f.addEventListener('close', function () { f.remove(); });
    f.addEventListener('click', function (e) { if (e.target === f) f.close(); });
    function dessiner() {
      f.innerHTML = '<h2>Modules de ' + esc(a) + '</h2>' +
        '<div class="fm-liste">' + lignes.map(function (l, i) {
          return '<div class="fm-ligne" style="--pole:' + couleurPole(l.nom) + '"><input data-i="' + i + '" value="' + esc(l.nom) + '" maxlength="80" aria-label="Nom du module ' + (i + 1) + '">' +
            '<button class="fm-petit" data-haut="' + i + '" aria-label="Monter"' + (i ? '' : ' disabled') + '>↑</button>' +
            '<button class="fm-petit" data-bas="' + i + '" aria-label="Descendre"' + (i < lignes.length - 1 ? '' : ' disabled') + '>↓</button>' +
            (l.n ? '<span class="fm-n">' + pluriel(l.n, 'matière') + '</span>' : '<button class="bouton-lien fm-retirer" data-retirer="' + i + '">Retirer</button>') + '</div>';
        }).join('') + '</div>' +
        '<button class="bouton second" id="fm-ajouter">Ajouter un module</button>' +
        '<p class="erreur" id="fm-erreur"></p><div class="boutons"><button class="bouton second" id="fm-annuler">Annuler</button><button class="bouton" id="fm-ok">Enregistrer</button></div>';
      f.querySelectorAll('input[data-i]').forEach(function (inp) { inp.oninput = function () { lignes[+inp.dataset.i].nom = inp.value; }; });
      f.querySelectorAll('[data-haut],[data-bas]').forEach(function (b) {
        b.onclick = function () {
          var i = +(b.dataset.haut || b.dataset.bas), j = b.dataset.haut !== undefined ? i - 1 : i + 1, x = lignes[i];
          lignes[i] = lignes[j]; lignes[j] = x; dessiner();
          var c = f.querySelector('[data-' + (b.dataset.haut !== undefined ? 'haut' : 'bas') + '="' + j + '"]');
          if (c && !c.disabled) c.focus();
        };
      });
      f.querySelectorAll('[data-retirer]').forEach(function (b) { b.onclick = function () { lignes.splice(+b.dataset.retirer, 1); dessiner(); }; });
      document.getElementById('fm-ajouter').onclick = function () {
        lignes.push({ ancien: '', nom: '', n: 0 }); dessiner();
        var l = f.querySelectorAll('input[data-i]'); l[l.length - 1].focus();
      };
      document.getElementById('fm-annuler').onclick = function () { f.close(); };
      document.getElementById('fm-ok').onclick = enregistrer;
    }
    function enregistrer() {
      var err = document.getElementById('fm-erreur'), noms = lignes.map(function (l) { return l.nom.trim(); });
      if (!noms.length) { err.textContent = 'Garde au moins un module.'; return; }
      if (noms.some(function (n) { return !n; })) { err.textContent = 'Donne un nom à chaque module.'; return; }
      if (noms.some(function (n, i) { return noms.map(function (x) { return x.toLowerCase(); }).indexOf(n.toLowerCase()) !== i; })) { err.textContent = 'Deux modules ont le même nom.'; return; }
      var ok = document.getElementById('fm-ok');
      ok.disabled = true;
      fetch('/api/modules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ annee: a, modules: lignes.map(function (l) { return { ancien: l.ancien, nom: l.nom.trim() }; }) }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j.ok) throw new Error(j.erreur);
          f.close();
          var v = lire(CLE_VUE_COURS, {}); v.annee = a; ecrire(CLE_VUE_COURS, v);
          return rechargerDonnees();
        })
        .catch(function (e) { ok.disabled = false; err.textContent = 'Pas enregistré : ' + e.message; });
    }
    dessiner();
    f.showModal();
  }
  function basArchives(enBas) {
    if (enBas) vue.classList.add('mc-page');
    return (D.archives || []).length ? '<div class="bas-archives' + (enBas ? ' en-bas' : '') + '"><a class="bouton second" href="#/archives">' + icone('archiver') + 'Mes cours archivés</a></div>' : '';
  }
  // Carte d'une matière : contenu, urgence, et le chapitre où j'en suis (frise : un trait par chapitre).
  function carteMatiere(m, s, gerer, sems) {
    var dues = m.cartes.filter(function (c) { return estDue(c.id, s); }).length, bouts = [];
    if (m.cours.length) bouts.push(m.cours.length + ' cours');
    if (m.mesCours.length) bouts.push(pluriel(m.mesCours.length, 'note'));
    if (m.fiches.length) bouts.push(pluriel(m.fiches.length, 'fiche'));
    if (m.cartes.length) bouts.push(pluriel(m.cartes.length, 'carte'));
    if (m.qcm.length) bouts.push(m.qcm.length + ' QCM');
    var nbEx = m.exercices.length + m.copies.length;
    if (nbEx) bouts.push(pluriel(nbEx, 'exercice'));
    var ev = prochain(m), j = ev ? joursAvant(ev.date) : 99;
    var tag = ev && j <= 14 ? '<span class="mc-tag urgent">' + esc((ev.type || ev.titre) + ' ' + (j === 0 ? 'aujourd’hui' : j === 1 ? 'demain' : 'dans ' + j + ' j')) + '</span>'
      : dues ? '<span class="mc-tag">' + dues + ' à revoir</span>' : '';
    var chaps = chapitresDe(m).filter(function (c) { return c.id !== 'autres' && c.id !== 'sans-chapitre'; }), der = lire(CLE_DERNIER_CHAP, {})[m.id], i = -1;
    if (der) chaps.forEach(function (c, k) { if (c.id === der.id) i = k; });
    var ou = i >= 0 ? '<div class="mc-ou"><strong>Chapitre ' + (i + 1) + (chaps[i].nomCourt ? ' · ' + esc(chaps[i].nomCourt) : '') + '</strong><span>dernière lecture ' + depuisQuand(der.t) + '</span></div>'
      : '<div class="mc-ou vierge"><strong>Pas encore commencé</strong><span>' + (chaps.length ? pluriel(chaps.length, 'chapitre') : 'pas encore de chapitre') + '</span></div>';
    var frise = chaps.length ? '<div class="mc-frise" role="img" aria-label="' + (i >= 0 ? 'Chapitre ' + (i + 1) + ' sur ' + chaps.length : chaps.length + ' chapitres') + '">' +
      chaps.map(function (c, k) { return '<i class="' + (k < i ? 'lu' : k === i ? 'ici' : '') + '"></i>'; }).join('') + '</div>' : '';
    var semHtml = '';
    if (gerer && (sems || []).length) {
      semHtml = m.semestre && sems.indexOf(m.semestre) >= 0
        ? ''
        : '<div class="mc-sem-a-choisir"><span>Quel semestre ?</span>' + sems.map(function (x) { return '<button data-semestre="' + x + '" data-m="' + esc(m.chemin) + '">' + x + '</button>'; }).join('') + '</div>';
    }
    return '<div class="mc-carte" style="--pole:' + couleurPole(m.domaine) + '"><a class="mc-lien" href="#/m/' + m.id + '"><span class="mc-titre"><strong>' + esc(m.nom) + '</strong>' + tag + '</span>' +
      '<span class="meta">' + esc(bouts.join(' · ') || 'Vide pour l’instant') + '</span>' + ou + frise + '</a>' + semHtml +
      (gerer ? boutonArchiver(m.chemin, m.nom, '', 'bouton-lien mc-archiver') : '') + '</div>';
  }
  // Mes cours archivés : ce qui est rangé, avec « Sortir des archives ».
  function pageArchives() {
    entete('Mes cours archivés', true);
    var tous = D.matieres.concat(D.archivees || []), html = '', GENRES = ['cours', 'mesCours', 'exercices', 'fiches', 'resumes', 'copies', 'corrections', 'formules'];
    voirArchives = true;
    (D.archives || []).slice().sort().forEach(function (x) {
      var p = x.split('/');
      if (p.length <= 3) {
        var ms = (D.archivees || []).filter(function (m) { return m.chemin === x || m.chemin.indexOf(x + '/') === 0; });
        html += '<section class="archive-bloc"><div class="archive-tete">' + boutonArchiver(x, p[p.length - 1], '', 'icone mini') + '<strong>' + esc(p.join(' › ')) + '</strong><span class="meta">' +
          ['Année', 'Module', 'Matière'][p.length - 1] + '</span></div>' +
          (ms.length ? '<div class="cartes-mat">' + ms.map(function (m) {
            return '<a class="carte-mat" style="--pole:' + couleurPole(m.domaine) + '" href="#/m/' + m.id + '">' + iconePole(m.domaine) + '<span class="carte-mat-txt"><strong>' + esc(m.nom) + '</strong><span class="meta">' + esc(m.annee + ', ' + m.domaine) + '</span></span></a>';
          }).join('') + '</div>' : '') + '</section>';
        return;
      }
      var m = tous.filter(function (y) { return x.indexOf(y.chemin + '/') === 0; })[0];
      if (!m) return;
      var rel = x.slice(m.chemin.length + 1), tuile = '';
      GENRES.forEach(function (g) { (m[g] || []).forEach(function (d, k) { if (!tuile && d.chemin === rel) tuile = tuileDoc(m, { g: g, k: k }); }); });
      html += '<section class="archive-bloc"><div class="archive-tete">' + boutonArchiver(x, rel, '', 'icone mini') + '<span class="meta">' + esc(m.nom) + '</span></div>' +
        (tuile ? '<div class="grille">' + tuile + '</div>' : '<p class="info">' + esc(rel) + '</p>') + '</section>';
    });
    voirArchives = false;
    vue.innerHTML = html || '<p class="vide">Rien d’archivé. Archive une année, un module, une matière ou un document : il disparaît des listes et se retrouve ici.</p>';
  }

  // ---------- page d'une matière : Tout | Cours magistraux | Mes cours | Exercices | Révisions | Entraînements ----------
  var ONGLETS = [['tout', 'Tout'], ['cm', 'Cours magistraux'], ['mes', 'Mes cours'], ['exos', 'Exercices'], ['revisions', 'Révisions'], ['entrainements', 'Entraînements']];
  var ANCIENS = { chapitres: 'tout', cours: 'cm', fiches: 'revisions', cartes: 'revisions', resumes: 'revisions', qcm: 'entrainements', exercices: 'exos' }; // liens d'avant

  function liste(l, vide) { l = l.filter(Boolean); return l.length ? '<div class="grille">' + l.join('') + '</div>' : '<p class="info">' + vide + '</p>'; }
  function sujetsProf(m) { return m.exercices.map(function (e, k) { return { g: 'exercices', k: k, blanc: e.blanc }; }).filter(function (x) { return !x.blanc; }); }
  function blancs(m) { return m.exercices.map(function (e, k) { return { g: 'exercices', k: k, blanc: e.blanc }; }).filter(function (x) { return x.blanc; }); }

  function pageMatiere(m, onglet) {
    entete(m.nom, true);
    onglet = ANCIENS[onglet] || onglet;
    if (!ONGLETS.some(function (o) { return o[0] === onglet; })) onglet = 'tout';
    var nb = { cm: m.cours.length, mes: m.mesCours.length, exos: sujetsProf(m).length + m.copies.length + (m.corrections || []).length,
      revisions: m.fiches.length + m.resumes.length + (m.cartes.length ? 1 : 0), entrainements: m.qcm.length + blancs(m).length };
    var html = '<nav class="onglets" aria-label="Rubriques de la matière">' + ONGLETS.map(function (o) {
      return '<button data-o="' + o[0] + '"' + (o[0] === onglet ? ' class="actif" aria-current="page"' : '') + '>' + o[1] +
        (nb[o[0]] ? '<span class="nb">' + nb[o[0]] + '</span>' : '') + '</button>';
    }).join('') + '</nav>';
    var e = prochain(m);
    if (e && joursAvant(e.date) <= 21) {
      var s = lireSuivi(), dues = m.cartes.filter(function (c) { return estDue(c.id, s); }).length;
      html += '<div class="bandeau' + (joursAvant(e.date) <= 7 ? ' urgent' : '') + '"><strong>' + esc(e.titre) + ' ' + dans(joursAvant(e.date)) + '</strong>' +
        (m.cartes.length ? '<br>' + (dues ? dues + ' cartes à revoir en priorité.' : 'Toutes tes cartes sont à jour.') : '') +
        (dues ? ' <a href="#/m/' + m.id + '/revoir/*">Réviser maintenant</a>' : '') + '</div>';
    }
    var jour = isoJour();
    var auj = (m.planning || []).filter(function (p) { return p.date === jour; });
    if (auj.length) html += '<div class="bandeau">' + auj.map(function (p) { return '<strong>Aujourd\'hui :</strong> ' + rendre(p.quoi.join(', '), true); }).join('<br>') + '</div>';
    if (archive(m.chemin)) html = '<div class="bandeau">Cette matière est dans « Mes cours archivés ». ' + boutonArchiver(m.chemin, m.nom, '', 'bouton-lien') + '</div>' + html;
    var pied = APPLI_PC ? '<div class="pied-matiere">' + (archive(m.chemin) ? '' : boutonArchiver(m.chemin, m.nom, '#/cours', 'bouton second')) +
      '<button class="bouton danger" id="suppr-matiere">Supprimer</button></div>' : '';
    vue.innerHTML = html + '<div id="corps"></div>' + pied;
    var bs = document.getElementById('suppr-matiere');
    if (bs) bs.onclick = function () {
      var n = m.cours.length + m.mesCours.length + m.exercices.length + m.fiches.length + m.resumes.length;
      if (!confirm('Supprimer toute la matière « ' + m.nom + ' » ?\n' + pluriel(n, 'document') + ', avec ses cartes, QCM et fiches.\nTu pourras la restaurer depuis la Corbeille.')) return;
      bs.disabled = true;
      fetch('/api/supprimer-matiere?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (!j.ok) throw new Error(j.erreur); history.replaceState(null, '', '#/cours'); return rechargerDonnees(); })
        .then(function () { bandeauClaude('<strong>Mise à la Corbeille</strong><br>' + esc(m.nom), 5000); })
        .catch(function (err) { bs.disabled = false; alert('Pas supprimée : ' + err.message); });
    };
    vue.querySelectorAll('.onglets button').forEach(function (b) {
      b.onclick = function () { location.replace('#/m/' + m.id + '/' + b.dataset.o); };
    });
    var corps = document.getElementById('corps');
    boutonClaude(m, null, '');
    boutonAjouter(m);
    if (onglet === 'tout') return ongletTout(m, corps);
    if (onglet === 'mes') return listeMesCours(m, corps);
    if (onglet === 'revisions') return ongletRevisions(m, corps);
    if (onglet === 'entrainements') return ongletEntrainements(m, corps);
    if (onglet === 'cm') {
      corps.innerHTML = listeParChapitre(m, 'cours', 'cm') || '<p class="info">Pas encore de support du prof dans cette matière.</p>';
      return;
    }
    corps.innerHTML = barreCreer([['exos', 'Générer des exercices']]) + liste(sujetsProf(m).map(function (it) { return tuileDoc(m, it); })
      .concat(m.copies.map(function (c, k) { return tuileDoc(m, { g: 'copies', k: k }); })), 'Pas encore de sujet d’exercices, de TP ou de DE dans cette matière.') +
      ((m.corrections || []).length ? '<h2 class="rubrique">Corrections</h2>' + liste(m.corrections.map(function (c, k) { return tuileDoc(m, { g: 'corrections', k: k }); }), '') : '');
    brancherCreer(corps);
  }

  // Cours magistraux et Mes cours : chaque document une seule fois, sous son chapitre, dans l'ordre des chapitres.
  function rangerParChapitre(chaps, docs, cle) {
    var plusieurs = { titre: 'Plusieurs chapitres', ks: [] }, sans = { titre: 'Sans chapitre', ks: [] };
    var sections = chaps.map(function (c) { return { titre: c.titre, ks: [] }; });
    docs.forEach(function (d, k) {
      var l = [];
      chaps.forEach(function (c, i) { if (c[cle].some(function (it) { return it.k === k; })) l.push(i); });
      var c = chaps[l[0]];
      // Un support sans numéro devient un « chapitre » à son nom : pas la peine d'écrire ce nom deux fois.
      if (!c || c.id === 'autres' || c.id === 'sans-chapitre' || (cle === 'cm' && /^auto:\D/.test(c.id) && c.titre === d.titre)) sans.ks.push(k);
      else (l.length > 1 ? plusieurs : sections[l[0]]).ks.push(k);
    });
    return sections.concat(plusieurs, sans).filter(function (s) { return s.ks.length; });
  }
  function listeParChapitre(m, g, cle) {
    var l = rangerParChapitre(chapitresDe(m), m[g], cle).map(function (s) {
      return { titre: s.titre, html: s.ks.map(function (k) { return tuileDoc(m, { g: g, k: k }); }).join('') };
    }).filter(function (s) { return s.html; });  // vide : tout est archivé
    return l.map(function (s) {
      return (l.length > 1 || !/^(Plusieurs chapitres|Sans chapitre)$/.test(s.titre) ? '<h2 class="rubrique">' + esc(s.titre) + '</h2>' : '') + '<div class="grille">' + s.html + '</div>';
    }).join('');
  }

  // Tout : un chapitre replié par ligne ; dedans, cours du prof, mes cours et exercices séparés par des traits.
  function ongletTout(m, corps) {
    if (APPLI_PC && enOrganisation[m.id]) return organiser(m, corps);
    var chaps = chapitresDe(m), plis = lire(CLE_PLIS, {});
    var html = chaps.map(function (c, i) {
      if (!c.cm.length && !c.mes.length && !c.exos.length) return '';
      var cle = 'c:' + m.id + ':' + c.id, ouvert = plis[cle] === undefined ? chaps.length === 1 : plis[cle];
      function sous(titreS, items, extra) {
        if (!items.length) return '';
        return '<details class="sous" open><summary>' + titreS + ' <span class="nb">' + items.length + '</span></summary>' +
          '<div class="grille">' + items.map(function (it) { return tuileDoc(m, it, extra); }).join('') + '</div></details>';
      }
      return '<details class="chap" data-cle="' + esc(cle) + '"' + (ouvert ? ' open' : '') + '><summary><strong>' + esc(c.titre) + '</strong><span class="meta">' + esc(compteChap(c)) + '</span></summary>' +
        sous('Cours magistraux', c.cm, c) + sous('Mes cours', c.mes) + sous('Exercices', c.exos) + '</details>';
    }).join('');
    corps.innerHTML = (APPLI_PC && chaps.length ? '<div class="outils-chap"><button class="bouton second" id="organiser">Organiser les chapitres</button></div>' : '') +
      (html || '<p class="vide">Pas encore de cours dans cette matière.' + (APPLI_PC ? ' Ajoute le premier avec le bouton +, en haut.' : '') + '</p>');
    var bo = document.getElementById('organiser');
    if (bo) bo.onclick = function () { enOrganisation[m.id] = true; ongletTout(m, corps); };
    corps.querySelectorAll('details.chap').forEach(function (d) {
      d.addEventListener('toggle', function () { var pl = lire(CLE_PLIS, {}); pl[d.dataset.cle] = d.open; ecrire(CLE_PLIS, pl); });
    });
  }

  // Organiser les chapitres (appli PC) : renommer, fusionner, déplacer un support, à la souris.
  // Enregistré dans <matière>/_liens.json (clé « chapitres ») par le pont ; les fichiers restent la seule source de vérité.
  var enOrganisation = {};
  function rechargerDonnees(sansAffichage) {
    return fetch('/api/donnees').then(function (r) { return r.json(); }).then(function (j) {
      if (j.ok === false) throw new Error(j.erreur);
      D = j; preparerArchives(); cacheChap = {}; index = null;
      if (!sansAffichage) route();
    });
  }

  // Synchronisation : quand un fichier change dans le dossier des cours (Claude, explorateur…), l'appli suit.
  // Pages de listes : remises à jour sur place. Lecture, cartes, QCM : rien ne bouge, un bandeau propose d'actualiser.
  function pageCalme() {
    var p = morceaux();
    var actif = document.activeElement;  // le panneau Claude ne bouge pas quand la page se redessine : on peut y écrire
    if (document.querySelector('dialog[open]') || actif && /INPUT|TEXTAREA|SELECT/.test(actif.tagName) && !actif.closest('#panneau-claude')) return false;
    if (p[0] !== 'm') return p[0] !== 'reglages';
    var m = matiere(p[1]);
    return !p[2] || (ONGLETS.some(function (o) { return o[0] === p[2]; }) && !(m && enOrganisation[m.id]));
  }
  function suivreLesFichiers() {
    if (!APPLI_PC) return;
    var enCours = false;
    setInterval(function () {
      if (document.hidden || enCours) return;
      enCours = true;
      fetch('/api/version').then(function (r) { return r.json(); }).then(function (j) {
        if (!j.v || j.v === D.v) return;
        return rechargerDonnees(true).then(function () {
          if (pageCalme()) {
            var y = window.scrollY;
            route();
            window.scrollTo(0, y);
          } else if (morceaux()[2] !== 'note') {  // sur une note : rien à actualiser (la note est lue à part)
            majNotionsCours();
            bandeauClaude('<strong>Tes cours ont changé</strong><br><a href="#" id="actualiser">Actualiser</a> (tu restes sur cette page)', 15000);
            var a = document.getElementById('actualiser');
            if (a) a.onclick = function (e) { e.preventDefault(); document.getElementById('bandeau-claude').remove(); route(); };
          }
        });
      }).catch(function () { /* pont arrêté un instant : on réessaie au prochain tour */ }).then(function () { enCours = false; });
    }, 4000);
  }
  function organiser(m, corps) {
    var chaps = chapitresDe(m).filter(function (c) { return c.id !== 'autres'; });
    var org = chaps.map(function (c) { return { id: c.id, titre: c.titre, parties: c.parties.map(function (p) { return p.id; }) }; });
    var nomPartie = {};
    chaps.forEach(function (c) { c.parties.forEach(function (p) { nomPartie[p.id] = m.cours[p.cours].titre + (p.seul ? '' : ', ' + p.titre + ' (p. ' + p.debut + '–' + p.fin + ')'); }); });
    function options(sauf, premier) {
      return '<option value="">' + premier + '</option>' + org.map(function (c, j) { return j === sauf ? '' : '<option value="' + j + '">' + esc(c.titre) + '</option>'; }).join('');
    }
    corps.innerHTML = '<div class="bandeau"><strong>Organiser les chapitres</strong><br>Glisse un support vers un autre chapitre, ou un chapitre sur un autre pour les fusionner. ' +
      'Chaque changement est enregistré tout de suite.</div><div class="boutons"><button class="bouton second" id="org-nouveau">Nouveau chapitre</button>' +
      '<button class="bouton" id="org-fini">Terminé</button></div><div id="org-etat" class="info" aria-live="polite"></div>' +
      org.map(function (c, i) {
        return '<section class="org-chap" data-i="' + i + '"><div class="org-tete" draggable="true" data-i="' + i + '"><span class="poignee" aria-hidden="true">⠿</span>' +
          '<input class="org-titre" data-i="' + i + '" value="' + esc(c.titre) + '" aria-label="Nom du chapitre" maxlength="200">' +
          '<button class="icone" data-haut="' + i + '" aria-label="Monter" title="Monter"' + (i ? '' : ' disabled') + '>↑</button>' +
          '<button class="icone" data-bas="' + i + '" aria-label="Descendre" title="Descendre"' + (i < org.length - 1 ? '' : ' disabled') + '>↓</button>' +
          '<select class="org-fusion" data-i="' + i + '" aria-label="Fusionner ce chapitre avec un autre">' + options(i, 'Fusionner avec…') + '</select>' +
          (c.id === 'sans-chapitre' ? '' : '<button class="icone" data-suppr-chap="' + i + '" aria-label="Supprimer ce chapitre" title="Supprimer le chapitre (ses documents restent, sans chapitre)">✕</button>') + '</div>' +
          '<ul class="org-parties">' + (c.parties.length ? c.parties.map(function (p) {
            return '<li class="org-partie" draggable="true" data-p="' + esc(p) + '" data-i="' + i + '"><span class="poignee" aria-hidden="true">⠿</span><span class="org-nom">' + esc(nomPartie[p] || p) + '</span>' +
              '<select class="org-deplacer" data-p="' + esc(p) + '" data-i="' + i + '" aria-label="Déplacer ce support">' + options(i, 'Déplacer vers…') + '<option value="nouveau">Nouveau chapitre</option></select></li>';
          }).join('') : '<li class="info">Vide : glisse un support ici.</li>') + '</ul></section>';
      }).join('');
    var etat = document.getElementById('org-etat');
    function enregistrer(fusions) {
      etat.textContent = 'Enregistrement…';
      fetch('/api/chapitres?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chapitres: org, fusions: fusions || {} }) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (!j.ok) throw new Error(j.erreur); return rechargerDonnees(); })
        .catch(function (e) { etat.innerHTML = '<span class="erreur">Pas enregistré : ' + esc(e.message) + '</span>'; });
    }
    function nouveau(titreN) { org.push({ id: 'perso:' + Date.now().toString(36), titre: titreN, parties: [] }); return org.length - 1; }
    function deplacer(p, de, vers) {
      if (vers === 'nouveau') vers = nouveau('Nouveau chapitre');
      vers = +vers;
      if (vers === de) return;
      org[de].parties = org[de].parties.filter(function (x) { return x !== p; });
      org[vers].parties.push(p);
      enregistrer();
    }
    function fusionner(de, vers) {
      if (de === vers || !confirm('Fusionner « ' + org[de].titre + ' » dans « ' + org[vers].titre + ' » ?')) return false;
      var f = {};
      f[org[de].id] = org[vers].id;
      org[vers].parties = org[vers].parties.concat(org[de].parties);
      org.splice(de, 1);
      enregistrer(f);
      return true;
    }
    corps.querySelectorAll('[data-suppr-chap]').forEach(function (b) {
      b.onclick = function () {
        var i = +b.dataset.supprChap, c = org[i];
        if (!confirm('Supprimer le chapitre « ' + c.titre + ' » ?\nSes documents restent dans la matière, rangés dans « Sans chapitre ».')) return;
        var sans = org.filter(function (x) { return x.id === 'sans-chapitre'; })[0];
        if (!sans) { sans = { id: 'sans-chapitre', titre: 'Sans chapitre', parties: [] }; org.push(sans); }
        sans.parties = sans.parties.concat(c.parties);
        org.splice(i, 1);
        var f = {};
        f[c.id] = 'sans-chapitre';
        enregistrer(f);
      };
    });
    document.getElementById('org-fini').onclick = function () { enOrganisation[m.id] = false; route(); };
    document.getElementById('org-nouveau').onclick = function () { nouveau('Nouveau chapitre'); enregistrer(); };
    corps.querySelectorAll('.org-titre').forEach(function (inp) {
      function valider() {
        var t = inp.value.trim(), c = org[+inp.dataset.i];
        if (!t) { inp.value = c.titre; return; }
        if (t !== c.titre) { c.titre = t; enregistrer(); }
      }
      inp.addEventListener('change', valider);
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = org[+inp.dataset.i].titre; inp.blur(); } });
    });
    corps.querySelectorAll('[data-haut], [data-bas]').forEach(function (b) {
      b.onclick = function () {
        var i = +(b.dataset.haut || b.dataset.bas), j = b.dataset.haut ? i - 1 : i + 1, x = org[i];
        org[i] = org[j]; org[j] = x;
        enregistrer();
      };
    });
    corps.querySelectorAll('.org-fusion').forEach(function (s) {
      s.onchange = function () { if (s.value === '' || !fusionner(+s.dataset.i, +s.value)) s.value = ''; };
    });
    corps.querySelectorAll('.org-deplacer').forEach(function (s) {
      s.onchange = function () { if (s.value !== '') deplacer(s.dataset.p, +s.dataset.i, s.value); };
    });
    // Glisser-déposer : un support vers un chapitre (déplacer), un chapitre sur un autre (fusionner).
    corps.querySelectorAll('[draggable]').forEach(function (el) {
      el.addEventListener('dragstart', function (e) {
        e.stopPropagation();
        e.dataTransfer.setData('text/plain', el.dataset.p ? 'p|' + el.dataset.i + '|' + el.dataset.p : 'c|' + el.dataset.i);
        e.dataTransfer.effectAllowed = 'move';
      });
    });
    corps.querySelectorAll('.org-chap').forEach(function (sec) {
      sec.addEventListener('dragover', function (e) { e.preventDefault(); sec.classList.add('survol'); });
      sec.addEventListener('dragleave', function (e) { if (!sec.contains(e.relatedTarget)) sec.classList.remove('survol'); });
      sec.addEventListener('drop', function (e) {
        e.preventDefault();
        sec.classList.remove('survol');
        var d = e.dataTransfer.getData('text/plain').split('|'), vers = +sec.dataset.i;
        if (d[0] === 'p') deplacer(d.slice(2).join('|'), +d[1], vers);
        else if (d[0] === 'c') fusionner(+d[1], vers);
      });
    });
  }

  // Révisions : fiches, cartes, résumés.
  function barreCreer(actions) {
    return APPLI_PC ? '<div class="outils-chap barre-creer">' + actions.map(function (a) {
      return '<button class="bouton second" data-creer="' + a[0] + '">' + a[1] + '</button>';
    }).join('') + '</div>' : '';
  }
  function brancherCreer(corps) {
    corps.querySelectorAll('[data-creer]').forEach(function (b) { b.onclick = function () { if (b.dataset.creer === 'formules') dialogueFormules(matiere(morceaux()[1])); else preparerAction(b.dataset.creer); }; });
  }
  function ongletRevisions(m, corps) {
    corps.innerHTML = barreCreer([['prof', 'Mode Prof'], ['fiche', 'Créer une fiche'], ['cartes', 'Créer des cartes'], ['resume', 'Créer un résumé'], ['formules', 'Créer une fiche de formules'], ['ressource', 'Créer un schéma ou un graphe']]) +
      '<h2 class="rubrique">Fiches</h2><div id="r-fiches"></div>' +
      ((m.formules || []).length ? '<h2 class="rubrique">Formules</h2>' + liste(m.formules.map(function (f, k) { return tuileDoc(m, { g: 'formules', k: k }); }), '') : '') +
      (m.cartes.length ? '<h2 class="rubrique">Cartes</h2><div id="r-cartes"></div>' : '') +
      (m.resumes.length ? '<h2 class="rubrique">Résumés</h2>' + liste(m.resumes.map(function (r, k) { return tuileDoc(m, { g: 'resumes', k: k }); }), '') : '') +
      ((m.ressources || []).length ? '<h2 class="rubrique">Ressources</h2>' + liste(m.ressources.map(function (r, k) {
        return '<button class="tuile" data-ress="' + k + '"><div class="etiquette">' + esc(r.type || 'Ressource') + '</div><h2>' + esc(r.titre) + '</h2><div class="meta">' + esc(r.notion) + '</div></button>';
      }), '') : '');
    corps.querySelectorAll('[data-ress]').forEach(function (b) {
      b.onclick = function () { var r = m.ressources[+b.dataset.ress], l = ressourcesDe(m, r.notion); ouvrirRessources(m, l, Math.max(0, l.indexOf(r))); };
    });
    var zf = document.getElementById('r-fiches');
    zf.innerHTML = liste(m.fiches.map(function (f, k) { return tuileDoc(m, { g: 'fiches', k: k }); }), 'Pas encore de fiche dans cette matière.');
    zf.appendChild(zoneDepot(m, function () { pageMatiere(m, 'revisions'); }));
    mesFiches(m.id).then(function (l) {
      if (!l.length) return;
      zf.insertAdjacentHTML('afterbegin', liste(l.map(function (f) {
        return '<a class="tuile" href="#/m/' + m.id + '/mafiche/' + f.id + '"><div class="etiquette">Ma fiche ' + (f.type === 'pdf' ? 'PDF' : 'Word') + ' <span class="pastille mienne">sur cet appareil</span></div><h2>' + esc(f.titre) + '</h2></a>';
      }), ''));
    });
    if (m.cartes.length) listeCartes(m, document.getElementById('r-cartes'));
    brancherCreer(corps);
  }

  // Entraînements : QCM et DE blancs.
  function ongletEntrainements(m, corps) {
    var b = blancs(m);
    corps.innerHTML = barreCreer([['qcm', 'Créer un QCM'], ['de', 'Créer un DE blanc'], ['question', 'Question ouverte']]) +
      (!m.qcm.length && !b.length ? '<p class="vide">Pas encore de QCM ni de DE blanc.' + (APPLI_PC ? ' Crée le premier avec les boutons ci-dessus.' : '') + '</p>' : '') +
      (m.qcm.length ? '<h2 class="rubrique">QCM</h2><div id="e-qcm"></div>' : '') +
      (b.length ? '<h2 class="rubrique">DE blancs</h2>' + liste(b.map(function (it) { return tuileDoc(m, it); }), '') : '');
    if (m.qcm.length) listeQcm(m, document.getElementById('e-qcm'));
    brancherCreer(corps);
  }

  // Bouton + (appli PC) : un document va dans le bon dossier de la matière, rattaché à un chapitre et à un TP.
  var bAjout = document.getElementById('ajouter'), fenetreAjout = document.getElementById('fenetre-ajout');
  document.getElementById('ajout-fermer').onclick = function () { fenetreAjout.close(); };
  var TYPES_AJOUT = [
    ['prof', 'Cours du prof', '.pdf,.docx,.pptx'],
    ['onenote', 'Mon cours manuscrit (export OneNote en PDF)', '.pdf'],
    ['perso', 'Mon cours tapé', '.pdf,.docx,.pptx'],
    ['exos', 'Exercices, TP, TD ou DE du prof', '.pdf,.docx,.pptx'],
    ['fiche', 'Fiche de révision', '.pdf,.docx'],
    ['perso', 'Autre document à moi', '.pdf,.docx,.pptx'],
    ['correction', 'Une correction (d’exercices, d’un TP ou d’un DE)', '.pdf,.docx,.pptx']
  ];
  function typeProbable(nom) {
    if (/\.pptx$/i.test(nom)) return 0;
    if (/corrig|correction|solution/i.test(nom)) return 6;
    if (explicite(nom)) return 3;
    if (/onenote|manuscrit|notes?\b/i.test(nom)) return 1;
    if (/fiche/i.test(nom)) return 4;
    return 0;
  }
  // Même règle que site_revision.explicite : sigles en majuscules, mots en toutes lettres.
  function explicite(nom) {
    var n = nom.replace(/\.[^.]+$/, '');
    return /(^|[^A-Za-z])(DE|DS|DST|CE|TD|TP)([^A-Za-z]|$)/.test(n) || /devoir|examen|exam([^a-z]|$)|mock|mid ?term|partiel|annale|contr[ôo]le|interro|exercices?|exercises?|(^|[^a-z])exos?([^a-z]|$)/i.test(n);
  }
  // Cours trouvés sur le PC (OneNote, À ranger, Téléchargements) : gardés dix secondes ici ; la réponse lente de OneNote est gardée une minute par le serveur.
  var trouves = { quand: 0, liste: null };
  function chargerTrouves(forcer) {
    if (!APPLI_PC) return Promise.resolve([]);
    if (!forcer && trouves.liste && Date.now() - trouves.quand < 10000) return Promise.resolve(trouves.liste);
    return fetch('/api/suggestions').then(function (r) { return r.json(); }).then(function (j) {
      trouves = { quand: Date.now(), liste: j.suggestions || [] };
      return trouves.liste;
    }).catch(function () { return []; });
  }
  var SOURCES = { onenote: 'OneNote', 'a-ranger': 'À ranger', telechargements: 'Téléchargements' };
  function ligneTrouve(t, i) {
    return '<button class="tuile trouve" data-trouve="' + i + '"><div class="etiquette">' + esc(SOURCES[t.source]) + (t.detail && t.source === 'onenote' ? ' · ' + esc(t.detail) : '') +
      '</div><h2>' + esc(t.titre) + '</h2></button>';
  }
  function formulaireAjout(m, corps, choixDirect) {
    corps.innerHTML = (APPLI_PC ? '<div id="aj-trouves"><p class="info">Je cherche dans OneNote, À ranger et Téléchargements…</p></div>' : '') +
      '<label class="depot"><strong>Choisir des fichiers</strong><br>Dépose-les ici (fichiers ou dossiers) ou clique (PDF, Word, PowerPoint)<input type="file" multiple accept=".pdf,.docx,.pptx" hidden></label>' +
      '<div class="aj-pied"><p class="info"><a href="#" id="aj-un-dossier">Choisir un dossier entier</a><input type="file" id="aj-dossier-choix" webkitdirectory hidden></p>' +
      (APPLI_PC ? '<button type="button" class="icone" id="aj-corbeille" aria-label="Récupérer depuis la Corbeille" title="Récupérer depuis la Corbeille">' + icone('corbeille') + '</button>' : '') + '</div>' +
      '<div class="formulaire" hidden></div>';
    var lab = corps.querySelector('.depot'), inp = lab.querySelector('input'), form = corps.querySelector('.formulaire');
    var bCorb = corps.querySelector('#aj-corbeille');
    if (bCorb) bCorb.onclick = function () { listeCorbeille(m, corps); };
    var chaps = chapitresDe(m).filter(function (c) { return c.id !== 'autres'; });
    var dossiers = [];
    m.cours.forEach(function (c) { if (c.dossier && dossiers.indexOf(c.dossier) < 0) dossiers.push(c.dossier); });
    if (!dossiers.length) dossiers.push('Cours');
    function choisi(f, src) {
      if (!f) return;
      if (!/\.(pdf|docx|pptx)$/i.test(f.name)) { alert('Choisis un PDF, un Word (.docx) ou un PowerPoint (.pptx).'); return; }
      var sug = suggestion(m, f.name), t0 = src && src.source === 'onenote' ? 1 : typeProbable(f.name);
      var zt = document.getElementById('aj-trouves');
      if (zt) zt.hidden = true;
      lab.hidden = true; form.hidden = false;
      // Page OneNote : seulement « transcrire » ou « garder tel quel » (c'est ton cours, écrit à la main).
      var types = src && src.source === 'onenote' ? [[1, 'Transcrire l’écriture (' + (etatIA.moteur === 'gemini' ? 'Gemini' : 'Claude') + ' la recopie à côté du manuscrit)'], [2, 'Garder tel quel (le PDF de la page, sans transcription)']]
        : TYPES_AJOUT.map(function (t, i) { return [i, t[1]]; });
      form.innerHTML = '<h3>' + esc(src ? src.titre : f.name) + (src ? ' <span class="meta">(' + esc(SOURCES[src.source]) + ')</span>' : '') + '</h3>' +
        '<label class="champ">' + (src && src.source === 'onenote' ? 'Que faire de cette page ?' : 'Type de document') + '<select id="aj-type">' + types.map(function (t) {
          return '<option value="' + t[0] + '"' + (t[0] === t0 ? ' selected' : '') + '>' + t[1] + '</option>';
        }).join('') + '</select></label>' +
        '<label class="champ" id="aj-dossier-l">Dossier des cours du prof<select id="aj-dossier">' + dossiers.map(function (d) { return '<option>' + esc(d) + '</option>'; }).join('') + '</select></label>' +
        '<label class="champ" id="aj-chap-l">Chapitre<select id="aj-chap"><option value="">Le ranger tout seul (d’après le nom)</option>' +
        chaps.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === sug.chap ? ' selected' : '') + '>' + esc(c.titre) + '</option>'; }).join('') +
        '<option value="__nouveau__">+ Nouveau chapitre…</option></select></label>' +
        '<label class="champ" id="aj-nouveau-l" hidden>Nom du nouveau chapitre<input id="aj-nouveau" placeholder="ex. Chapitre 2 : Régression linéaire" maxlength="120"></label>' +
        '<label class="champ" id="aj-exo-l">TP ou feuille d’exercices liée<select id="aj-exo"><option value="">Aucune</option>' +
        m.exercices.filter(function (e) { return e.chemin; }).map(function (e) { return '<option value="' + esc(e.chemin) + '"' + (e.chemin === sug.exo ? ' selected' : '') + '>' + esc(e.titre) + '</option>'; }).join('') +
        '</select></label>' +
        '<fieldset class="champ feuilles" id="aj-corrige-l"><legend>Elle corrige (une ou plusieurs feuilles, facultatif)</legend>' +
        (m.exercices.filter(function (e) { return e.chemin; }).map(function (e) {
          return '<label><input type="checkbox" class="aj-corrige" value="' + esc(e.chemin) + '"' + (e.chemin === sug.exo ? ' checked' : '') + '> ' + esc(e.titre) + '</label>';
        }).join('') || '<p class="info">Aucune feuille d’exercices.</p>') + '</fieldset>' +
        '<label class="case"><input type="checkbox" id="aj-preparer" checked> Préparer pour l’IA</label>' +
        '<p class="info" id="aj-info"></p>' +
        '<div class="boutons"><button class="bouton" id="aj-ok">Ajouter</button><button class="bouton second" id="aj-non">Choisir un autre fichier</button></div>';
      var selChap = form.querySelector('#aj-chap');
      function majType() {
        var i = +form.querySelector('#aj-type').value, t = TYPES_AJOUT[i][0];
        form.querySelector('#aj-dossier-l').hidden = t !== 'prof' || dossiers.length < 2;  // un seul dossier : rien à choisir
        form.querySelector('#aj-chap-l').hidden = t === 'fiche';
        form.querySelector('#aj-exo-l').hidden = t === 'fiche' || t === 'exos' || t === 'correction';
        form.querySelector('#aj-corrige-l').hidden = t !== 'correction';
        var ok = TYPES_AJOUT[i][2].split(',').some(function (e) { return f.name.toLowerCase().slice(-e.length) === e; });
        form.querySelector('#aj-info').textContent = !ok ? 'Ce type de document doit être un ' + TYPES_AJOUT[i][2].replace(/\./g, '').toUpperCase().replace(/,/g, ' ou ') + '.'
          : '';
        form.querySelector('#aj-ok').disabled = !ok;
      }
      form.querySelector('#aj-type').onchange = majType;
      majType();
      selChap.onchange = function () { form.querySelector('#aj-nouveau-l').hidden = selChap.value !== '__nouveau__'; };
      form.querySelector('#aj-non').onclick = function () { formulaireAjout(m, corps); };
      form.querySelector('#aj-ok').onclick = function () {
        var t = TYPES_AJOUT[+form.querySelector('#aj-type').value][0];
        var nouveau = selChap.value === '__nouveau__' ? form.querySelector('#aj-nouveau').value.trim() : '';
        var liees = t === 'correction' ? [].map.call(form.querySelectorAll('.aj-corrige:checked'), function (c) { return c.value; })
          : t !== 'fiche' && t !== 'exos' && form.querySelector('#aj-exo').value ? [form.querySelector('#aj-exo').value] : [];
        if (selChap.value === '__nouveau__' && !nouveau) { form.querySelector('#aj-nouveau').focus(); return; }
        var q = '?m=' + encodeURIComponent(m.chemin) + '&nom=' + encodeURIComponent(f.name) + '&type=' + t +
          (t === 'prof' ? '&dossier=' + encodeURIComponent(form.querySelector('#aj-dossier').value) : '') +
          (t !== 'fiche' && !nouveau ? '&chap=' + encodeURIComponent(selChap.value) : '') + (nouveau ? '&chapNouveau=' + encodeURIComponent(nouveau) : '') +
          liees.map(function (x) { return '&x=' + encodeURIComponent(x); }).join('') +
          (form.querySelector('#aj-preparer').checked ? '&preparer=1' : '');
        // Les choix sont lus AVANT de remplacer le formulaire par le message d'attente.
        var choix = { source: src && src.source, id: src && src.id, titre: src && src.titre, m: m.chemin, type: t, dossier: t === 'prof' ? form.querySelector('#aj-dossier').value : '',
          chap: t !== 'fiche' && !nouveau ? selChap.value : '', chapNouveau: nouveau,
          x: liees,
          preparer: form.querySelector('#aj-preparer').checked };
        form.innerHTML = '<p class="info">' + (src && src.source === 'onenote' ? 'OneNote exporte la page en PDF…' : 'Ajout de « ' + esc(f.name) + ' »…') + '</p>';
        var arret = new AbortController(), minuteur = setTimeout(function () { arret.abort(); }, 180000);  // jamais d'attente sans fin
        var envoi = src ? fetch('/api/importer', { method: 'POST', signal: arret.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(choix) })
          : f.arrayBuffer().then(function (buf) {
            return fetch('/api/ajouter' + q, { method: 'POST', body: buf, headers: { 'Content-Type': 'application/octet-stream' } });
          });
        envoi.then(function (r) { clearTimeout(minuteur); return r.json(); }).then(function (j) {
          if (src) trouves.quand = 0;  // la liste des trouvés change
          if (!j.ok) throw new Error(j.erreur);
          if (choix.preparer && j.fichier) prepEnCours[m.chemin + '/' + j.fichier] = Date.now();
          form.innerHTML = '<div class="bandeau ok"><strong>Ajouté : ' + esc(j.fichier) + '</strong>' +
            (j.tache ? '<br>' + (j.moteur === 'gemini' ? 'Gemini' : 'Claude') + ' transcrit ton manuscrit : l’avancement est en bas à droite. Tu peux fermer cette fenêtre.' : '') +
            (j.erreur_transcription ? '<br>Transcription pas lancée : ' + esc(j.erreur_transcription) : '') +
            '</div><div class="boutons"><button class="bouton second" id="aj-autre">Ajouter un autre fichier</button></div>';
          if (j.tache) majTranscriptions();
          form.querySelector('#aj-autre').onclick = function () { formulaireAjout(matiere(m.id) || m, corps); };
          if (zt) zt.remove();
          return rechargerDonnees();
        }).catch(function (e) {
          clearTimeout(minuteur);
          var msg = e.name === 'AbortError' ? 'Pas de réponse au bout de 3 minutes. Ouvre OneNote (ferme ce qu’il affiche), puis réessaie.'
            : e instanceof TypeError ? 'L’appli n’arrive pas à joindre ton PC (pont arrêté ?). Ferme et rouvre MyStudies, puis réessaie.' : e.message;
          form.innerHTML = '<div class="bandeau urgent"><strong>Pas ajouté.</strong><br>' + esc(msg) + '</div>' +
            '<div class="boutons"><button class="bouton second" id="aj-reessayer">Réessayer</button></div>';
          form.querySelector('#aj-reessayer').onclick = function () { formulaireAjout(m, corps, src); };
        });
      };
    }
    // Un fichier : le formulaire détaillé ; plusieurs (sélection multiple, dossier ou glisser-déposer) : une ligne par fichier.
    function recevoir(liste) {
      var ok = liste.filter(function (f) { return /\.(pdf|docx|pptx)$/i.test(f.name); });
      if (!ok.length) { alert('Choisis des PDF, Word (.docx) ou PowerPoint (.pptx).'); return; }
      if (ok.length === 1) return choisi(ok[0]);
      var zt = document.getElementById('aj-trouves');
      if (zt) zt.hidden = true;
      lab.hidden = true; form.hidden = false;
      ajoutMultiple(m, corps, form, ok, dossiers[0]);
    }
    inp.onchange = function () { recevoir([].slice.call(inp.files)); };
    var inpDos = corps.querySelector('#aj-dossier-choix');
    corps.querySelector('#aj-un-dossier').onclick = function (e) { e.preventDefault(); inpDos.click(); };
    inpDos.onchange = function () { recevoir([].slice.call(inpDos.files)); };
    function prendre(t) { choisi({ name: t.source === 'onenote' ? t.titre + '.pdf' : t.id }, t); }
    if (choixDirect) prendre(choixDirect);
    else chargerTrouves().then(function (l) {
      var zt = document.getElementById('aj-trouves');
      if (!zt) return;
      var ici = l.filter(function (t) { return t.matiere === m.chemin; }), ailleurs = l.filter(function (t) { return t.matiere !== m.chemin; });
      zt.innerHTML = (ici.length ? '<h3 class="rubrique">Trouvé sur ton PC pour ' + esc(m.nom) + '</h3><div class="grille">' + ici.map(function (t) { return ligneTrouve(t, l.indexOf(t)); }).join('') + '</div>' : '') +
        (ailleurs.length ? '<details class="sous"><summary>Autres trouvés <span class="nb">' + ailleurs.length + '</span></summary><div class="grille">' +
          ailleurs.map(function (t) { return ligneTrouve(t, l.indexOf(t)); }).join('') + '</div></details>' : '') +
        (!l.length ? '' : '<p class="info">Ou un autre fichier :</p>');
      zt.querySelectorAll('[data-trouve]').forEach(function (b) { b.onclick = function () { prendre(l[+b.dataset.trouve]); }; });
    });
    lab.addEventListener('dragover', function (e) { e.preventDefault(); lab.classList.add('survol'); });
    lab.addEventListener('dragleave', function () { lab.classList.remove('survol'); });
    lab.addEventListener('drop', function (e) {
      e.preventDefault(); lab.classList.remove('survol');
      fichiersDeposes(e.dataTransfer).then(recevoir);
    });
  }
  // Fichiers glissés, dossiers compris (on descend dans les sous-dossiers).
  function fichiersDeposes(dt) {
    var entrees = [].map.call(dt.items || [], function (it) { return it.webkitGetAsEntry && it.webkitGetAsEntry(); }).filter(Boolean);
    if (!entrees.length) return Promise.resolve([].slice.call(dt.files));
    function lire(en) {
      if (en.isFile) return new Promise(function (ok) { en.file(function (f) { ok([f]); }, function () { ok([]); }); });
      var lecteur = en.createReader(), tout = [];
      return new Promise(function (ok) {
        (function suite() {  // readEntries rend les entrées par paquets
          lecteur.readEntries(function (l) {
            if (!l.length) return Promise.all(tout.map(lire)).then(function (r) { ok([].concat.apply([], r)); });
            tout = tout.concat(l); suite();
          }, function () { ok([]); });
        })();
      });
    }
    return Promise.all(entrees.map(lire)).then(function (r) { return [].concat.apply([], r); });
  }
  // « Chp2 », « Chapitre 3.1 », « 2 - Intro » : un numéro de chapitre dans le nom (même idée que site_revision.numero_chapitre).
  function numeroDansNom(nom) {
    var n = nom.replace(/\.[^.]+$/, '');
    var r = /(?:^|[^a-z])(?:chap(?:itre|ter)?s?|chp|ch|cours|lecture|lec|s[ée]ance|session|module|unit[ée]?)\s*[-_.]?\s*(\d{1,2})/i.exec(n) || /^0*(\d{1,2})(?=[\s._-]|$)/.exec(n);  // « 001. Intro » = 1
    return r ? +r[1] : null;
  }
  function ajoutMultiple(m, corps, form, fichiers, dossierProf) {
    var chaps = chapitresDe(m).filter(function (c) { return c.id !== 'autres'; });
    fichiers.sort(function (a, b) { return a.name.localeCompare(b.name, 'fr', { numeric: true }); });
    function options(f) {
      var sug = suggestion(m, f.name), auto = numeroDansNom(f.name) !== null;
      var choix = sug.chap || (auto ? '' : '?');  // '' = rangé tout seul d'après le nom, '?' = à choisir
      return '<option value="?"' + (choix === '?' ? ' selected' : '') + '>À choisir…</option>' +
        (auto ? '<option value=""' + (choix === '' ? ' selected' : '') + '>Ranger tout seul (Chapitre ' + numeroDansNom(f.name) + ')</option>' : '') +
        chaps.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === choix ? ' selected' : '') + '>' + esc(c.titre) + '</option>'; }).join('') +
        '<option value="__nouveau__">+ Nouveau chapitre…</option><option value="__aucun__">Sans chapitre</option>';
    }
    var typesMulti = TYPES_AJOUT.map(function (t, i) { return [i, t]; }).filter(function (x) { return x[1][0] !== 'onenote' && x[1][0] !== 'correction'; });
    form.innerHTML = '<h3>' + fichiers.length + ' fichiers</h3>' +
      '<div class="boutons"><button type="button" class="bouton second" id="aj-ordre">Numéroter dans l’ordre (Chapitre 1, 2, 3…)</button></div>' +
      '<div class="aj-multi">' + fichiers.map(function (f, k) {
        var t0 = typeProbable(f.name);
        if (TYPES_AJOUT[t0][0] === 'onenote') t0 = 2;  // les manuscrits à transcrire passent un par un
        if (TYPES_AJOUT[t0][0] === 'correction') t0 = 0;
        return '<div class="aj-ligne" data-k="' + k + '"><div class="aj-nom" title="' + esc(f.name) + '">' + esc(f.name) + '</div>' +
          '<select class="aj-t" aria-label="Type de ' + esc(f.name) + '">' + typesMulti.map(function (x) {
            return '<option value="' + x[0] + '"' + (x[0] === t0 ? ' selected' : '') + '>' + esc(x[1][1]) + '</option>'; }).join('') + '</select>' +
          '<select class="aj-c" aria-label="Chapitre de ' + esc(f.name) + '">' + options(f) + '</select>' +
          '<input class="aj-n" maxlength="120" placeholder="Nom du nouveau chapitre" aria-label="Nouveau chapitre pour ' + esc(f.name) + '" hidden></div>';
      }).join('') + '</div>' +
      '<label class="case"><input type="checkbox" id="aj-preparer" checked> Préparer pour l’IA</label>' +
      '<p class="info" id="aj-info"></p>' +
      '<div class="boutons"><button class="bouton" id="aj-ok">Ajouter les ' + fichiers.length + ' fichiers</button><button class="bouton second" id="aj-non">Annuler</button></div>';
    var lignes = [].slice.call(form.querySelectorAll('.aj-ligne')), info = form.querySelector('#aj-info');
    function maj() {
      var reste = 0;
      lignes.forEach(function (l) {
        var c = l.querySelector('.aj-c'), fiche = TYPES_AJOUT[+l.querySelector('.aj-t').value][0] === 'fiche';
        c.hidden = fiche;
        l.querySelector('.aj-n').hidden = fiche || c.value !== '__nouveau__';
        var manque = !fiche && (c.value === '?' || (c.value === '__nouveau__' && !l.querySelector('.aj-n').value.trim()));
        l.classList.toggle('a-choisir', manque);
        if (manque) reste++;
      });
      info.textContent = reste ? pluriel(reste, 'fichier') + ' sans chapitre clair : choisis-le.' : '';
      form.querySelector('#aj-ok').disabled = !!reste;
    }
    form.addEventListener('change', maj);
    form.addEventListener('input', maj);
    // Dans l'ordre affiché (fiches de révision à part) : le chapitre N existant s'il y en a un, sinon un nouveau « Chapitre N ».
    form.querySelector('#aj-ordre').onclick = function () {
      var n = 0;
      lignes.forEach(function (l) {
        if (TYPES_AJOUT[+l.querySelector('.aj-t').value][0] === 'fiche') return;
        n++;
        var c = l.querySelector('.aj-c'), ex = chaps.filter(function (x) { return new RegExp('^Chapitre ' + n + '(\\D|$)').test(x.titre); })[0];
        c.value = ex ? ex.id : '__nouveau__';
        l.querySelector('.aj-n').value = ex ? '' : 'Chapitre ' + n;
      });
      maj();
    };
    maj();
    form.querySelector('#aj-non').onclick = function () { formulaireAjout(m, corps); };
    form.querySelector('#aj-ok').onclick = function () {
      var preparer = form.querySelector('#aj-preparer').checked;
      var envois = lignes.map(function (l) {
        var f = fichiers[+l.dataset.k], t = TYPES_AJOUT[+l.querySelector('.aj-t').value][0], c = l.querySelector('.aj-c').value;
        var nouveau = c === '__nouveau__' ? l.querySelector('.aj-n').value.trim() : '';
        var chap = t === 'fiche' || nouveau || c === '__aucun__' ? '' : c;
        return { f: f, q: '?m=' + encodeURIComponent(m.chemin) + '&nom=' + encodeURIComponent(f.name) + '&type=' + t +
          (t === 'prof' ? '&dossier=' + encodeURIComponent(dossierProf) : '') + '&chap=' + encodeURIComponent(chap) +
          (nouveau ? '&chapNouveau=' + encodeURIComponent(nouveau) : '') + (preparer ? '&preparer=1' : '') };
      });
      var faits = [], rates = [];
      form.innerHTML = '<p class="info" id="aj-avance"></p>';
      // Un fichier après l'autre : le serveur relit et réécrit _liens.json à chaque ajout.
      envois.reduce(function (p, e, i) {
        return p.then(function () {
          form.querySelector('#aj-avance').textContent = 'Ajout ' + (i + 1) + ' sur ' + envois.length + ' : « ' + e.f.name + ' »…';
          // Pont injoignable (il redémarre, fichier OneDrive pas encore là…) : 3 nouveaux essais espacés.
          // Sans risque de doublon : si l'essai d'avant était passé, le serveur répond « existe » et c'est compté comme ajouté.
          function essai(n) {
            return e.f.arrayBuffer().then(function (buf) {
              return fetch('/api/ajouter' + e.q, { method: 'POST', body: buf, headers: { 'Content-Type': 'application/octet-stream' } });
            }).then(function (r) { return r.json(); }).then(function (j) {
              if (!j.ok && !(n > 0 && j.existe)) throw new Error(j.erreur);
              if (preparer && j.fichier) prepEnCours[m.chemin + '/' + j.fichier] = Date.now();
            }).catch(function (err) {
              if (!(err instanceof TypeError) || n >= 3) throw err;
              form.querySelector('#aj-avance').textContent = 'Le pont ne répond pas, nouvel essai ' + (n + 1) + ' sur 3 pour « ' + e.f.name + ' »…';
              return new Promise(function (ok) { setTimeout(ok, 4000 * (n + 1)); }).then(function () { return essai(n + 1); });
            });
          }
          return essai(0).then(function () { faits.push(e.f.name); })
            .catch(function (err) { rates.push(e.f.name + ' : ' + (err instanceof TypeError ? 'le pont ne répond pas (après 3 nouveaux essais)' : err.message)); });
        });
      }, Promise.resolve()).then(function () {
        form.innerHTML = (faits.length ? '<div class="bandeau ok"><strong>' + pluriel(faits.length, 'fichier') + ' ajouté' + (faits.length > 1 ? 's' : '') + '</strong></div>' : '') +
          (rates.length ? '<div class="bandeau urgent"><strong>Pas ajouté :</strong><br>' + rates.map(esc).join('<br>') + '</div>' : '') +
          '<div class="boutons"><button class="bouton second" id="aj-autre">Ajouter d’autres fichiers</button></div>';
        form.querySelector('#aj-autre').onclick = function () { formulaireAjout(matiere(m.id) || m, corps); };
        return rechargerDonnees();
      });
    };
  }
  // Corbeille de Windows : les derniers documents de cette matière supprimés, remis à leur place d'un clic.
  function listeCorbeille(m, corps) {
    corps.innerHTML = '<p class="info"><a href="#" id="corb-retour">‹ Retour</a></p><h3 class="rubrique">Dans la Corbeille</h3><div id="corb-liste"><p class="info">Je regarde dans la Corbeille…</p></div>';
    corps.querySelector('#corb-retour').onclick = function (e) { e.preventDefault(); formulaireAjout(matiere(m.id) || m, corps); };
    var zone = corps.querySelector('#corb-liste');
    fetch('/api/corbeille-liste?m=' + encodeURIComponent(m.chemin)).then(function (r) { return r.json(); }).then(function (j) {
      var l = j.elements || [];
      if (!l.length) { zone.innerHTML = '<p class="vide">Rien de cette matière dans la Corbeille.</p>'; return; }
      zone.innerHTML = '<div class="grille">' + l.map(function (e) {
        var p = e.rel.split('/'), nom = p.pop();
        return '<div class="tuile corb-ligne"><h2>' + esc(nom) + '</h2><button type="button" class="bouton second" data-restaurer="' + esc(e.id) + '">Récupérer</button>' +
          '<div class="meta">' + esc(p.join(' › ') || m.nom) + ' · supprimé ' + ilYa(e.quand) + '</div></div>';
      }).join('') + '</div>';
      zone.querySelectorAll('[data-restaurer]').forEach(function (b) {
        b.onclick = function () {
          b.disabled = true; b.textContent = 'Un instant…';
          fetch('/api/restaurer?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.dataset.restaurer }) })
            .then(function (r) { return r.json(); })
            .then(function (j) {
              if (!j.ok) throw new Error(j.erreur);
              b.textContent = 'Récupéré ✓';
              bandeauClaude('<strong>Récupéré</strong><br>' + esc(j.rel.split('/').pop()), 5000);
              return rechargerDonnees();
            })
            .catch(function (err) { b.disabled = false; b.textContent = 'Récupérer'; alert('Pas récupéré : ' + err.message); });
        };
      });
    }).catch(function () { zone.innerHTML = '<p class="erreur">Impossible de lire la Corbeille.</p>'; });
  }
  var ajoutMatiere = null;
  function boutonAjouter(m) { ajoutMatiere = m; }
  function ouvrirAjout(m, element) {  // sans matière (nom du fichier pas reconnu) : on la choisit d'abord
    var corps = document.getElementById('ajout-corps'), titreF = document.querySelector('#fenetre-ajout h2');
    function titre(x) { titreF.textContent = 'Ajouter ' + (x ? 'à ' + x.nom : '« ' + element.titre + ' »'); }
    titre(m);
    if (m) formulaireAjout(m, corps, element); else choisirOuAjouter(corps, titre, element);
    if (!fenetreAjout.open) fenetreAjout.showModal();  // déjà ouverte depuis la liste complète
  }
  if (bAjout) bAjout.onclick = function () {
    var corps = document.getElementById('ajout-corps'), titreF = document.querySelector('#fenetre-ajout h2');
    function pour(m) { titreF.textContent = 'Ajouter à ' + m.nom; formulaireAjout(m, corps); }
    if (ajoutMatiere) pour(ajoutMatiere);
    else {
      titreF.textContent = 'Ajouter un document';
      choisirOuAjouter(corps, function (m) { titreF.textContent = m ? 'Ajouter à ' + m.nom : 'Ajouter un document'; });
    }
    fenetreAjout.showModal();
  };

  // Carte en pointillé « Nouvelle matière » dans un module (<année>/<module>/<nom>) : un clic ouvre le champ du nom.
  function boutonNouvelleMatiere(d) {
    return '<button type="button" class="nv-plus"><strong>Nouvelle matière</strong><span>dans ' + esc(d) + '</span></button>';
  }
  function tuileNouvelleMatiere(a, d, cls, sem) {
    return '<div class="nv-mat ' + cls + '" data-nv-annee="' + esc(a) + '" data-nv-mod="' + esc(d) + '" data-nv-sem="' + esc(sem || '') + '">' + boutonNouvelleMatiere(d) + '</div>';
  }
  function brancherNouvelleMatiere(zone, apres) {
    zone.addEventListener('click', function (e) {
      var t = e.target.closest('.nv-mat');
      if (!t || !zone.contains(t)) return;
      e.stopPropagation();
      if (e.target.closest('.nv-plus')) {
        t.classList.add('ouverte');
        t.innerHTML = '<input class="nv-nom" maxlength="80" placeholder="Nom de la matière" aria-label="Nom de la nouvelle matière">' +
          '<span class="nv-boutons"><button type="button" class="bouton second nv-annuler">Annuler</button><button type="button" class="bouton nv-ok">Créer</button></span><span class="erreur nv-err"></span>';
        var inp = t.querySelector('.nv-nom');
        inp.focus();
        inp.onkeydown = function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); t.querySelector('.nv-ok').click(); } if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); t.querySelector('.nv-annuler').click(); } };
        return;
      }
      if (e.target.closest('.nv-annuler')) {
        t.classList.remove('ouverte');
        t.innerHTML = boutonNouvelleMatiere(t.dataset.nvMod);
        return;
      }
      if (!e.target.closest('.nv-ok')) return;
      var nom = t.querySelector('.nv-nom').value.trim(), err = t.querySelector('.nv-err'), ok = t.querySelector('.nv-ok');
      if (!nom) { err.textContent = 'Écris le nom de la matière.'; return; }
      var corps = { annee: t.dataset.nvAnnee, domaine: t.dataset.nvMod, nom: nom, semestre: t.dataset.nvSem };
      if (D.matieres.some(function (m) { return m.chemin.toLowerCase() === (corps.annee + '/' + corps.domaine + '/' + nom).toLowerCase(); })) { err.textContent = 'Cette matière existe déjà.'; return; }
      ok.disabled = true;
      fetch('/api/matiere', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (!j.ok) throw new Error(j.erreur); return apres(j.chemin); })
        .catch(function (x) { ok.disabled = false; err.textContent = 'Pas créée : ' + x.message; });
    });
  }
  // Bouton + hors d'une matière : année (la dernière vue dans Mes cours), puis module, puis matière ; le formulaire s'ouvre dessous.
  function choisirOuAjouter(corps, quandChoisie, element) {
    var annees;
    function regrouper() {
      annees = {};
      D.matieres.forEach(function (m) {
        var x = m.annee || 'Mes cours', d = m.domaine || POLES[3];
        annees[x] = annees[x] || {};
        (annees[x][d] = annees[x][d] || []).push(m);
      });
    }
    regrouper();
    var liste = ANNEES.concat(Object.keys(annees).filter(function (x) { return ANNEES.indexOf(x) < 0; })).sort(function (x, y) { return rangAnnee(x) - rangAnnee(y) || x.localeCompare(y, 'fr'); });
    var avec = liste.filter(function (x) { return annees[x]; }), vu = lire(CLE_VUE_COURS, {});
    var a = annees[vu.annee] ? vu.annee : avec[avec.length - 1], sem = semestreChoisi(a), mod = null, choisie = null;
    var memo = lire('mystudies-ajout-semestre', null);  // le dernier semestre choisi ici (il change rarement)
    if (memo && semestresDe(memo.a).indexOf(memo.sem) >= 0) { a = memo.a; sem = memo.sem; }
    corps.innerHTML = '<div class="aj-choix"><div class="aj-etape">Semestre</div><div class="aj-sems" role="radiogroup" aria-label="Semestre"></div><div class="aj-annees" role="radiogroup" aria-label="Autre année"></div>' +
      '<div class="aj-etape">Module</div><div class="aj-modules" role="radiogroup" aria-label="Module"></div>' +
      '<div class="aj-etape">Matière</div><div class="aj-matieres"></div></div><div class="aj-form"></div>';
    var zA = corps.querySelector('.aj-annees'), zS = corps.querySelector('.aj-sems'), zM = corps.querySelector('.aj-modules'), zMat = corps.querySelector('.aj-matieres'), zF = corps.querySelector('.aj-form');
    function puce(cls, attr, val, texte, actif, extra, inactif) {
      return '<button type="button" class="' + cls + '" ' + attr + '="' + esc(val) + '" role="radio" aria-checked="' + !!actif + '"' + (extra || '') + (inactif ? ' disabled' : '') + '>' + texte + '</button>';
    }
    function dessiner() {
      var parMod = filtrerSemestre(annees[a], sem), mods = modulesDe(a, annees[a]);
      if (mods.indexOf(mod) < 0) mod = ((vu.modules || {})[a] && (parMod[vu.modules[a]] || []).length) ? vu.modules[a] : mods.filter(function (d) { return (parMod[d] || []).length; })[0];
      if (!mod) mod = mods[0];
      // Le semestre suffit : S5 → Ingé 1, dans un menu déroulant. Les années sans semestre (dossier à toi) gardent leur puce.
      var dansListe = semestresDe(a).indexOf(sem) >= 0;
      zS.innerHTML = '<select class="aj-sem-choix" aria-label="Semestre">' + (dansListe ? '' : '<option value="" selected hidden>Choisir…</option>') +
        [].concat.apply([], ANNEES.map(function (x) {
          return semestresDe(x).map(function (y) { return '<option value="' + esc(x + '|' + y) + '"' + (x === a && y === sem ? ' selected' : '') + '>' + y + ' · ' + esc(x) + '</option>'; });
        })).join('') + '</select>';
      var autres = liste.filter(function (x) { return !semestresDe(x).length; });
      zA.hidden = !autres.length;
      zA.innerHTML = autres.map(function (x) { return puce('aj-puce', 'data-aj-annee', x, esc(x), x === a); }).join('');
      zM.innerHTML = mods.map(function (d) {
        var n = (parMod[d] || []).length;
        return puce('aj-mod', 'data-aj-mod', d, '<span>' + esc(d) + '</span><span class="aj-mod-n">' + n + '</span>', d === mod, ' style="--pole:' + couleurPole(d) + '"');
      }).join('');
      var l = parMod[mod] || [];
      zMat.innerHTML = l.map(function (m) {
        return '<button type="button" class="aj-mat' + (m === choisie ? ' choisie' : '') + '" data-aj-mat="' + m.id + '" style="--pole:' + couleurPole(m.domaine) + '"><strong>' + esc(m.nom) + '</strong>' +
          '<span>' + esc([m.cours.length ? m.cours.length + ' cours' : '', m.mesCours.length ? pluriel(m.mesCours.length, 'note') : '', m.exercices.length ? pluriel(m.exercices.length, 'exercice') : ''].filter(Boolean).join(' · ') || 'vide') + '</span></button>';
      }).join('') + tuileNouvelleMatiere(a, mod, 'aj-nouvelle', sem);
    }
    // Matière choisie : le choix (année, module, matière) se cache, une flèche retour le rouvre.
    var zChoix = corps.querySelector('.aj-choix');
    function prendre(m) {
      choisie = m;
      quandChoisie(m);
      zChoix.hidden = true;
      zF.innerHTML = '<button type="button" class="aj-retour" aria-label="Changer de matière">← Changer de matière</button><div></div>';
      zF.firstChild.onclick = function () { zF.innerHTML = ''; zChoix.hidden = false; quandChoisie(null); };
      formulaireAjout(m, zF.lastChild, element);
      (corps.closest('dialog') || corps).scrollTop = 0;
    }
    brancherNouvelleMatiere(zMat, function (chemin) {
      return rechargerDonnees(true).then(function () {
        regrouper();
        var m = D.matieres.filter(function (x) { return x.chemin === chemin; })[0];
        if (m) prendre(m);
        dessiner();
      });
    });
    corps.querySelector('.aj-choix').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.ajAnnee) { a = b.dataset.ajAnnee; sem = semestreChoisi(a); mod = null; }
      else if (b.dataset.ajMod) mod = b.dataset.ajMod;
      else if (b.dataset.ajMat) prendre(matiere(b.dataset.ajMat));
      else return;
      dessiner();
    });
    zS.addEventListener('change', function (e) {
      var v = e.target.value.split('|');
      if (v[0] !== a) mod = null;
      a = v[0]; sem = v[1];
      ecrire('mystudies-ajout-semestre', { a: a, sem: sem });
      dessiner();
    });
    dessiner();
  }

  // Corbeille (appli PC) : le document part dans la Corbeille de Windows, d'où on peut le restaurer.
  function estPrive(m, chemin) { return !!chemin && (m.prives || []).indexOf(chemin) >= 0; }
  var CLE_CHAP_DOC = { mesCours: 'mes', exercices: 'exos', fiches: 'fiches', resumes: 'fiches', copies: 'fiches' };
  function optionsChapitres(m, g, k) {
    var chaps = chapitresDe(m), actuel = 'sans-chapitre';
    chaps.forEach(function (c) {
      if (c.id !== 'autres' && c.id !== 'sans-chapitre' && c[CLE_CHAP_DOC[g]].some(function (it) { return it.g === g && it.k === k; })) actuel = c.id;
    });
    return chaps.filter(function (c) { return c.id !== 'autres' && c.id !== 'sans-chapitre'; }).map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === actuel ? ' selected' : '') + '>' + esc(c.titre) + '</option>';
    }).join('') + '<option value="sans-chapitre"' + (actuel === 'sans-chapitre' ? ' selected' : '') + '>Sans chapitre</option><option value="nouveau">Nouveau chapitre…</option>';
  }
  function outilsDoc(m, g, k) {
    var d = m[g][k];
    if (!APPLI_PC || !d || !d.chemin) return '';
    var html = casePrive(m, d.chemin);
    if (CLE_CHAP_DOC[g]) html += '<label class="champ-ligne">Ranger dans <select data-chap-doc="' + esc(d.chemin) + '">' + optionsChapitres(m, g, k) + '</select></label>';
    return html + actionsFichier(m, g, k) + boutonArchiver(m.chemin + '/' + d.chemin, d.titre, '#/m/' + m.id);
  }
  // « Traduire en anglais » (menu ⋯) : le texte affiché est traduit par Gemini (rien n'est écrit dans les cours) ; le même bouton remet l'original sans retraduire.
  // Mode International (Réglages) : les textes s'ouvrent directement en anglais.
  var MODE_INT = false;
  function boutonTraduire(ok) {
    return APPLI_PC && ok ? '<button class="bouton second" data-traduire>Traduire en anglais</button>' : '';
  }
  function estAnglais(t) {
    var mots = (String(t).toLowerCase().match(/[a-zàâçéèêëîïôûùüœ']+/g) || []), en = 0;
    mots.forEach(function (w) { if (w === 'the' || w === 'and' || w === 'of' || w === 'to' || w === 'is' || w === 'that') en++; });
    return mots.length > 20 && en / mots.length > 0.04;
  }
  // art : l'article affiché ; md : son texte ; rend(md) : le HTML ; apres() : schémas, flèches… à refaire après chaque affichage.
  function preparerTraduction(art, md, rend, apres) {
    if (!APPLI_PC || !art) return;
    art._tr = { md: md, rend: rend, apres: apres || function () {}, traduit: null, en: false };
    if (MODE_INT && !estAnglais(md)) basculerTraduction(art, vue.querySelector('[data-traduire]'));
  }
  function basculerTraduction(art, bouton) {
    var t = art._tr;
    function afficher(en) {
      t.en = en;
      art.innerHTML = t.rend(en ? t.traduit : t.md);
      t.apres();
      if (bouton) { bouton.textContent = en ? 'Afficher l’original' : 'Traduire en anglais'; bouton.disabled = false; }
    }
    if (t.en) return afficher(false);
    if (t.traduit) return afficher(true);
    if (estAnglais(t.md)) { if (bouton) bouton.textContent = 'Déjà en anglais'; return; }
    if (bouton) { bouton.disabled = true; bouton.textContent = 'Traduction en cours…'; }
    posterJson('/api/traduire', { texte: t.md, vers: 'en' }).then(function (j) { t.traduit = j.texte; afficher(true); })
      .catch(function (err) {
        if (bouton) { bouton.disabled = false; bouton.textContent = 'Traduire en anglais'; }
        bandeauClaude('<strong>Traduction impossible</strong><br>' + esc(err.message), 8000);
      });
  }
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-traduire]');
    if (!b) return;
    var art = vue.querySelector('article.contenu');
    if (art && art._tr) basculerTraduction(art, b);
  });
  function boutonArchiver(chemin, nom, retour, classe, texte) {
    if (!APPLI_PC) return '';
    var dedans = archive(chemin), entree = (D.archives || []).filter(function (x) { return chemin === x || chemin.indexOf(x + '/') === 0; })[0];
    return '<button class="' + (classe || 'bouton second') + '" data-archiver="' + esc(dedans ? entree : chemin) + '" data-etat="' + (dedans ? 0 : 1) + '" data-nom="' + esc(nom) + '"' +
      (retour ? ' data-retour="' + esc(retour) + '"' : '') + ' title="' + (dedans ? 'Sortir des archives' : 'Ranger dans Mes cours archivés') + '">' +
      (classe === 'icone mini' ? icone(dedans ? 'desarchiver' : 'archiver') : dedans ? 'Sortir des archives' : texte || 'Archiver') + '</button>';
  }
  vue.addEventListener('change', function (e) {
    var s = e.target.closest && e.target.closest('[data-chap-doc]');
    if (!s) return;
    var m = matiere(morceaux()[1]), corps = { chemin: s.dataset.chapDoc, chapitre: s.value };
    if (!m) return;
    if (s.value === 'nouveau') {
      var nom = (prompt('Nom du nouveau chapitre :') || '').trim();
      if (!nom) { s.value = 'sans-chapitre'; return; }
      corps = { chemin: s.dataset.chapDoc, chapitreNouveau: nom };
    }
    s.disabled = true;
    fetch('/api/document?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.ok) throw new Error(j.erreur); return rechargerDonnees(); })
      .then(function () { bandeauClaude('<strong>Rangé</strong><br>' + esc(corps.chapitreNouveau || s.options[s.selectedIndex].text), 4000); })
      .catch(function (err) { s.disabled = false; alert('Pas rangé : ' + err.message); });
  });
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-archiver]');
    if (!b) return;
    e.preventDefault(); // dans un titre de rubrique repliable : ne pas la replier
    e.stopPropagation();
    var oui = b.dataset.etat === '1';
    b.disabled = true;
    fetch('/api/archiver', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chemin: b.dataset.archiver, archive: oui }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.erreur);
        if (oui && b.dataset.retour) history.replaceState(null, '', b.dataset.retour);
        return rechargerDonnees();
      })
      .then(function () { bandeauClaude('<strong>' + (oui ? 'Archivé' : 'Sorti des archives') + '</strong><br>' + esc(b.dataset.nom) + (oui ? '<br>Retrouve-le dans « Mes cours archivés », en bas de Mes cours.' : ''), 5000); })
      .catch(function (err) { b.disabled = false; alert('Pas changé : ' + err.message); });
  });
  function casePrive(m, chemin) {
    if (!APPLI_PC || !chemin) return '';
    return '<label class="case prive"><input type="checkbox" data-prive="' + esc(chemin) + '"' + (estPrive(m, chemin) ? ' checked' : '') + '> Privé : pas sur le téléphone</label>';
  }
  vue.addEventListener('change', function (e) {
    var c = e.target.closest && e.target.closest('[data-prive]');
    if (!c) return;
    var m = matiere(morceaux()[1]);
    if (!m) return;
    fetch('/api/prive?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chemin: c.dataset.prive, prive: c.checked }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.erreur || 'refusé');
        m.prives = j.prives;
        bandeauClaude(c.checked ? '<strong>Privé</strong><br>Il ne sera plus sur le téléphone à la prochaine publication.' : '<strong>Public</strong><br>Il sera sur le téléphone à la prochaine publication.', 6000);
      })
      .catch(function (err) { c.checked = !c.checked; alert('Pas changé : ' + err.message); });
  });
  function boutonCorbeille(fichiers, nom, avecTexte) {
    if (!APPLI_PC || !fichiers.length) return '';
    return '<button class="bouton danger poubelle" data-corbeille="' + esc(JSON.stringify(fichiers)) + '" data-nom="' + esc(nom) + '" aria-label="Supprimer ce document" title="Supprimer ce document">' + icone('corbeille') + (avecTexte ? ' Supprimer' : '') + '</button>';
  }
  // Menu « ⋯ » d'un document : les actions rangées dans un seul bouton (les clics gardent leurs gestionnaires habituels).
  function menuDoc(items) {
    items = items.filter(Boolean);
    if (!items.length) return '';
    return '<details class="menu-doc"><summary class="icone" aria-label="Actions sur ce document" title="Actions">⋯</summary><div class="menu-corps">' + items.join('') + '</div></details>';
  }
  document.addEventListener('click', function (e) {
    document.querySelectorAll('details.menu-doc[open]').forEach(function (x) { if (!x.contains(e.target) || e.target.closest('.menu-corps a')) x.open = false; });
  });
  // Menu « ⋯ » d'une tuile de liste (PC) : ouvrir dans les fichiers, renommer, déplacer, chapitre, transcrire, supprimer.
  function avecSuppr(tuile, fichiers, nom, actions) {
    if (!APPLI_PC || !tuile || !fichiers.length) return tuile;
    return '<div class="tuile-boite">' + tuile + menuDoc([actions || boutonOuvrir(fichiers[0]),
      '<button class="bouton danger suppr" data-corbeille="' + esc(JSON.stringify(fichiers)) + '" data-nom="' + esc(nom) + '">' + icone('corbeille') + ' Supprimer</button>']) + '</div>';
  }
  function boutonOuvrir(chemin) { return '<button data-ouvrir="' + esc(chemin) + '">' + icone('dossier') + ' Ouvrir dans les fichiers</button>'; }
  // liste : menu d'une tuile ; sinon menu de la page du document (chapitre et transcription y sont déjà).
  function actionsFichier(m, g, k, liste) {
    var d = m[g][k], cle = 'data-g="' + g + '" data-k="' + k + '"';
    if (!APPLI_PC || !d || !d.chemin) return '';
    return '<button data-renommer="' + esc(d.chemin) + '" data-nom="' + esc(d.titre) + '">' + icone('crayon') + ' Renommer</button>' +
      '<button data-deplacer ' + cle + '>' + icone('deplacer') + ' Déplacer…</button>' +
      (liste && CLE_CHAP_DOC[g] ? '<button data-associer ' + cle + '>' + icone('lien') + ' Associer à un chapitre…</button>' : '') +
      boutonOuvrir(fichiersDoc(g, d, m)[0]) +
      (liste && transcriptible(g, d) ? '<button data-transcrire="' + esc(d.chemin) + '">' + icone('plume') + ' ' + (d.md ? 'Retranscrire' : 'Transcrire') + '</button>' : '');
  }
  function transcriptible(g, d) { return g === 'mesCours' && (d.sansPdf || /\.pdf$/i.test(d.chemin)); }
  function noteDe(m, chemin) {  // la note manuscrite faite dans l'appli dont « Mes cours/x.pdf » est le PDF
    return /^Mes cours\/[^\/]+\.pdf$/i.test(chemin || '') ? (m.notes || []).filter(function (n) { return n.nom + '.pdf' === chemin.slice(10); })[0] : null;
  }
  // Le PDF d'une note, puis sa transcription : le PDF est d'abord refait, la note a pu changer depuis.
  function transcrireDoc(m, chemin) {
    var n = noteDe(m, chemin);
    return (n ? exporterNote(m, n.nom) : Promise.resolve()).then(function (r) {
      if (r === 'texte') return rechargerDonnees().then(function () { return { ok: true }; });  // déjà en texte : rien à transcrire
      return posterJson('/api/transcrire', { m: m.chemin, fichier: chemin }).then(function (j) { majTranscriptions(); return j; });
    });
  }
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-ouvrir],[data-deplacer],[data-associer],[data-transcrire]'), m = b && matiere(morceaux()[1]);
    if (!m) return;
    e.preventDefault();
    b.closest('details').open = false;
    if (b.dataset.ouvrir) {
      posterJson('/api/ouvrir?m=' + encodeURIComponent(m.chemin), { chemin: b.dataset.ouvrir }).catch(function (err) { alert('Pas ouvert : ' + err.message); });
    } else if (b.dataset.transcrire) {
      var nom = b.dataset.transcrire.split('/').pop();
      transcrireDoc(m, b.dataset.transcrire)
        .then(function () { bandeauClaude('<strong>Transcription lancée</strong><br>' + esc(nom) + ' : l’avancement est en bas à droite.', 6000); return rechargerDonnees(true); })
        .catch(function (err) { bandeauClaude('<strong>Pas transcrit</strong><br>' + esc(err.message), 8000); });
    } else if ('associer' in b.dataset) dialogueChapitre(m, b.dataset.g, +b.dataset.k);
    else dialogueDeplacer(m, b.dataset.g, +b.dataset.k);
  });
  var TYPE_DOC = { cours: 'prof', exercices: 'exos', mesCours: 'perso', fiches: 'fiche', corrections: 'correction' };
  function dialogueDeplacer(m, g, k) {
    var d = m[g][k], corps = document.getElementById('ajout-corps'), fichiers = fichiersDoc(g, d, m), ici = TYPE_DOC[g] || '';
    var ext = (/\.[a-z]+$/i.exec(d.chemin) || [''])[0].toLowerCase(), vus = {};
    // Une note, un manuscrit transcrit ou un document fait par l'IA garde son type : il a son propre dossier.
    var types = !ext || fichiers.length > 1 || d.genere || d.blanc || (g === 'mesCours' && (d.manuscrit || noteDe(m, d.chemin))) ? [] : TYPES_AJOUT.filter(function (t) {
      if (t[0] === 'onenote' || vus[t[0]]) return false;
      return vus[t[0]] = t[0] === ici || t[2].split(',').indexOf(ext) >= 0;
    });
    var noms = { perso: 'Mes cours' };
    document.querySelector('#fenetre-ajout h2').textContent = 'Déplacer « ' + d.titre + ' »';
    corps.innerHTML = '<div class="formulaire"><label class="champ">Matière<select id="dp-mat">' + optionsMatieres(m) + '</select></label>' +
      (types.length > 1 ? '<label class="champ">Type de document<select id="dp-type">' + types.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === ici ? ' selected' : '') + '>' + (noms[t[0]] || t[1]) + '</option>'; }).join('') + '</select></label>' : '') +
      '<p class="info">Dans une autre matière, il faudra le rattacher à un chapitre à nouveau.</p><p class="erreur" id="dp-erreur"></p><div class="boutons"><button class="bouton" id="dp-ok">Déplacer</button></div></div>';
    fenetreAjout.showModal();
    document.getElementById('dp-ok').onclick = function () {
      var b = this, vers = matiere(document.getElementById('dp-mat').value), t = document.getElementById('dp-type'), type = t && t.value !== ici ? t.value : '';
      if (vers === m && !type) { document.getElementById('dp-erreur').textContent = 'Choisis une autre matière' + (t ? ' ou un autre type.' : '.'); return; }
      b.disabled = true;
      posterJson('/api/deplacer?m=' + encodeURIComponent(m.chemin), { fichiers: fichiers, vers: vers.chemin, type: type })
        .then(function () {
          fenetreAjout.close();
          if (/^(doc|lire|moi)$/.test(morceaux()[2])) history.replaceState(null, '', '#/m/' + m.id);  // sa page n'existe plus à cette adresse
          bandeauClaude('<strong>Déplacé</strong><br>' + esc(d.titre) + ' → ' + esc(vers.nom) + (type ? ', ' + esc(t.options[t.selectedIndex].text) : ''), 5000);
          return rechargerDonnees();
        })
        .catch(function (err) { b.disabled = false; document.getElementById('dp-erreur').textContent = 'Pas déplacé : ' + err.message; });
    };
  }
  function optionsMatieres(m) {  // rangées par année, la matière ouverte choisie
    var annees = [];
    D.matieres.forEach(function (x) { if (annees.indexOf(x.annee) < 0) annees.push(x.annee); });
    return annees.sort(function (a, b) { return rangAnnee(b) - rangAnnee(a); }).map(function (a) {
      return '<optgroup label="' + esc(a) + '">' + D.matieres.filter(function (x) { return x.annee === a; }).map(function (x) {
        return '<option value="' + esc(x.id) + '"' + (x === m ? ' selected' : '') + '>' + esc(x.nom) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }
  function dialogueChapitre(m, g, k) {
    var d = m[g][k], corps = document.getElementById('ajout-corps');
    document.querySelector('#fenetre-ajout h2').textContent = 'Chapitre de « ' + d.titre + ' »';
    corps.innerHTML = '<div class="formulaire"><label class="champ">Chapitre<select id="ac-chap">' + optionsChapitres(m, g, k) + '</select></label>' +
      '<label class="champ" id="ac-nouveau-l" hidden>Nom du nouveau chapitre<input id="ac-nouveau" maxlength="120" placeholder="ex. Chapitre 2 : Régression linéaire"></label>' +
      '<p class="erreur" id="ac-erreur"></p><div class="boutons"><button class="bouton" id="ac-ok">Associer</button></div></div>';
    var s = document.getElementById('ac-chap'), nv = document.getElementById('ac-nouveau');
    s.onchange = function () { document.getElementById('ac-nouveau-l').hidden = s.value !== 'nouveau'; if (s.value === 'nouveau') nv.focus(); };
    fenetreAjout.showModal();
    document.getElementById('ac-ok').onclick = function () {
      var b = this, neuf = s.value === 'nouveau' ? nv.value.trim() : '';
      if (s.value === 'nouveau' && !neuf) return nv.focus();
      b.disabled = true;
      posterJson('/api/document?m=' + encodeURIComponent(m.chemin), neuf ? { chemin: d.chemin, chapitreNouveau: neuf } : { chemin: d.chemin, chapitre: s.value })
        .then(function () { fenetreAjout.close(); bandeauClaude('<strong>Associé</strong><br>' + esc(d.titre) + ' → ' + esc(neuf || s.options[s.selectedIndex].text), 5000); return rechargerDonnees(); })
        .catch(function (err) { b.disabled = false; document.getElementById('ac-erreur').textContent = 'Pas associé : ' + err.message; });
    };
  }
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-renommer]'), m = b && matiere(morceaux()[1]);
    if (!m) return;
    e.preventDefault();
    var t = prompt('Nouveau nom (laisse vide pour remettre le nom du fichier) :', b.dataset.nom);
    if (t === null) return;
    posterJson('/api/renommer?m=' + encodeURIComponent(m.chemin), { chemin: b.dataset.renommer, titre: t })
      .then(function () { return rechargerDonnees(); })
      .catch(function (err) { alert('Pas renommé : ' + err.message); });
  });
  // Les fichiers d'un document : la note manuscrite avec sa transcription, le DE blanc avec son corrigé.
  function fichiersDoc(g, d, m) {
    if (!d.chemin) return [];
    var n = g === 'mesCours' && m && noteDe(m, d.chemin), sans = d.chemin.slice(0, -4);
    if (n) return (n.pdf ? [d.chemin] : []).concat([sans + '.note.json'], d.md ? [sans + '.md'] : []);
    if (g === 'mesCours') return [d.chemin].concat(d.manuscrit && d.md ? ['Mes cours/' + d.chemin.split('/').pop().replace(/\.[^.]+$/, '') + '.md'] : []);
    if (g === 'exercices' && (d.blanc || d.genere)) return [d.chemin].concat(d.corrige ? [d.chemin + ' - corrigé'] : []);
    return [d.chemin];
  }
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-corbeille]');
    if (!b) return;
    var m = matiere(morceaux()[1]), fichiers = JSON.parse(b.dataset.corbeille);
    e.preventDefault();
    if (!m || !confirm('Supprimer « ' + b.dataset.nom + ' » ?' + (fichiers.some(function (f) { return /\.note\.json$/.test(f); }) ? '\n(la note, son PDF et sa transcription)' : fichiers.length > 1 ? '\n(avec sa transcription ou son corrigé)' : '') + '\nIl part dans la Corbeille de Windows : tu pourras le restaurer.')) return;
    b.disabled = true;
    fetch('/api/corbeille?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fichiers: fichiers }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.erreur);
        if (!b.classList.contains('suppr')) history.replaceState(null, '', '#/m/' + m.id); // depuis la page du document : retour à la matière
        return rechargerDonnees();
      })
      .then(function () { bandeauClaude('<strong>Mis à la Corbeille</strong><br>' + esc(b.dataset.nom), 5000); })
      .catch(function (err) { b.disabled = false; alert('Pas supprimé : ' + err.message); });
  });


  function pageDoc(m, genre, i) {
    var d = (m[genre] || [])[i];
    if (!d) return aller('#/m/' + m.id);
    entete(d.titre, true); noterRecent(m, d.titre);
    var citeC = premierCoursCite(m, d.md);
    boutonClaude(m, citeC, d.titre, citeC ? pagesCitees(m, d.md, citeC) : []);
    var aTexte = d.md && d.md.trim() && (genre !== 'exercices' || d.blanc || d.genere);
    var aRefs = aTexte && (m.cours || []).length && premierCoursCite(m, d.md);
    if (!d.fichier || aRefs || d.blanc || d.genere) {
      // Une fiche qui cite le cours s'ouvre en texte : ses références « [cours, p. N] » ouvrent le cours à côté.
      vue.innerHTML = aTexte ? 
        '<article class="contenu">' + lierRefs(rendre(d.md), m) + '</article>' +
        (d.corrige && genre !== 'corrections' ? '<div class="boutons colonne"><button class="bouton" id="voir-corrige">Voir le corrigé</button></div><article class="contenu" id="corrige" hidden></article>' : '') +
        (d.fichier ? '<div class="boutons colonne"><a class="bouton second" href="' + esc(d.fichier) + '" target="_blank" rel="noopener" download>Télécharger en PDF</a></div>' : '')
        : '<p class="vide">Document vide.</p>';
      vue.insertAdjacentHTML('afterbegin', '<div class="outils-doc">' + (genre === 'exercices' ? boutonCorrection(m, d.chemin) + boutonFormules(m, d.chemin) : '') +
        menuDoc([genre === 'exercices' ? menuFormules(m, d.chemin) : '', d.fichier || !aTexte ? '' : '<button id="imprimer-doc">Imprimer en PDF</button>', outilsDoc(m, genre, i), aTexte ? boutonTraduire(true) : '', boutonCorbeille(fichiersDoc(genre, d), d.titre, true)]) + '</div>' +
        (genre === 'corrections' ? feuillesCorrigees(m, i) : '') + (genre === 'formules' ? formulesPour(m, i) : '') + (d.genere ? '<p><span class="pastille">générée</span> par Claude : vérifie-la avec le cours.</p>' : ''));
      brancherCorrection(m);
      var bi = document.getElementById('imprimer-doc');
      if (bi) bi.onclick = function () { bi.closest('details').open = false; imprimer(vue.querySelector('article.contenu')); };
      diagrammes(vue);
      lierNotions(vue.querySelector('article.contenu'), m);
      var artT = vue.querySelector('article.contenu');
      if (aTexte && artT) preparerTraduction(artT, d.md, function (t) { return lierRefs(rendre(t), m); }, function () { diagrammes(artT); lierNotions(artT, m); });
      var bc = document.getElementById('voir-corrige');
      if (bc) bc.onclick = function () {
        var art = document.getElementById('corrige');
        if (art.hidden) { art.innerHTML = lierRefs(rendre(d.corrige), m); diagrammes(art); }
        art.hidden = !art.hidden;
        bc.textContent = art.hidden ? 'Voir le corrigé' : 'Cacher le corrigé';
      };
      return;
    }
    vue.innerHTML = '<div class="colonne">' +
      '<div class="boutons"><a class="bouton second" href="' + esc(d.fichier) + '" target="_blank" rel="noopener" download>Télécharger</a>' +
      (genre === 'exercices' ? boutonCorrection(m, d.chemin) + boutonFormules(m, d.chemin) : '') + menuDoc([genre === 'exercices' ? menuFormules(m, d.chemin) : '', outilsDoc(m, genre, i), boutonCorbeille(fichiersDoc(genre, d), d.titre, true)]) + '</div>' +
      (aTexte ? '<div class="segment"><button class="actif" data-v="pdf">PDF</button><button data-v="texte">Version texte</button></div>' : '') +
      '<div id="doc" class="pdf"></div>' +
      (genre === 'corrections' ? feuillesCorrigees(m, i) : '') + '</div>';
    var boite = document.getElementById('doc');
    boite.dataset.annot = m.chemin + '|' + d.chemin;
    afficherPdf(boite, d.fichier, d.fichier);
    brancherCorrection(m);
    vue.querySelectorAll('.segment button').forEach(function (b) {
      b.onclick = function () {
        vue.querySelectorAll('.segment button').forEach(function (x) { x.classList.toggle('actif', x === b); });
        if (b.dataset.v === 'pdf') { boite.className = 'pdf'; afficherPdf(boite, d.fichier, d.fichier); }
        else { boite.className = 'contenu'; boite.innerHTML = lierRefs(rendre(d.md), m); diagrammes(boite); }
      };
    });
  }

  function pageCours(m, k, page) {
    var c = (m.cours || [])[k];
    if (!c) return aller('#/m/' + m.id + '/cours');
    entete(c.titre, true); noterRecent(m, c.titre);
    boutonClaude(m, c, c.titre);
    vue.innerHTML = '<div class="colonne"><div class="boutons"><a class="bouton second" href="' + esc(c.fichier) + '" target="_blank" rel="noopener" download>Télécharger</a>' + boutonFormules(m, c.chemin) +
      menuDoc([menuFormules(m, c.chemin), boutonCorbeille([c.chemin], c.titre), casePrive(m, c.chemin), boutonArchiver(m.chemin + '/' + c.chemin, c.titre, '#/m/' + m.id)]) + '</div>' +
      '<div id="notions-cours" class="notions-cours" hidden></div><div id="doc" class="pdf"></div></div>';
    var boite = document.getElementById('doc');
    boite.dataset.annot = m.chemin + '|' + c.chemin;
    afficherPdf(boite, c.fichier, c.fichier, page || 0);
    notionsDuCours(m, k, boite, page || 1);
  }
  // Notions de ce chapitre (trouvées dans son texte .md) qui ont des schémas ou graphes : un clic ouvre leurs ressources.
  // Le chapitre suit la page lue. majNotionsCours() la remet à jour sans recharger la page (nouveau schéma pendant la lecture).
  var majNotionsCours = function () {};
  function notionsDuCours(m, k, boite, page) {
    var z = document.getElementById('notions-cours');
    if (!z) return;
    var vu = null, pageLue = page;
    function montrer(p) {
      pageLue = p;
      noterPageCours(m, k, p);
      var ch = (m.chapitres || []).filter(function (x) { return x.cours === k && (x.notions || []).length && p >= x.debut && p <= x.fin; })[0] || null;
      var cle = ch ? ch.id + '|' + ch.notions.join('|') : '';
      if (cle === vu) return;
      vu = cle;
      z.hidden = !ch;
      if (!ch) return;
      z.innerHTML = '<details><summary>Schémas (' + ch.notions.length + ')</summary><div class="notions-menu"><span class="etiquette">Schémas et graphes' +
        (ch.seul ? '' : ' de « ' + esc(ch.titre) + ' »') + '</span>' + ch.notions.map(function (n) {
        return '<button data-notion="' + esc(n) + '">' + esc(n) + '</button>';
      }).join('') + '</div></details>';
      var menu = z.querySelector('details');
      z.querySelectorAll('[data-notion]').forEach(function (b) { b.onclick = function () { menu.open = false; ouvrirRessources(m, ressourcesDe(m, b.dataset.notion), 0); }; });
    }
    montrer(page);
    majNotionsCours = function () {
      if (!z.isConnected) return;
      m = matiere(m.id) || m;
      montrer(pageLue);
    };
    var defile = racineDefilement(boite) || window, t;
    function surDefilement() {
      if (!z.isConnected) return defile.removeEventListener('scroll', surDefilement);
      clearTimeout(t);
      t = setTimeout(function () {
        var pages = boite.querySelectorAll('.pagepdf'), p = 1, haut = window.innerHeight / 3;
        for (var i = 0; i < pages.length; i++) { if (pages[i].getBoundingClientRect().top <= haut) p = +pages[i].dataset.n; else break; }
        montrer(p);
      }, 120);
    }
    defile.addEventListener('scroll', surDefilement, { passive: true });
  }

  // ---------- chapitres : regroupés par site_revision (m.groupes), tout ce qui concerne un chapitre au même endroit ----------
  var cacheChap = {};
  function chapitreParTitre(chaps, texte) {
    var t = cleNom(texte), meilleur = -1, long = 0;
    chaps.forEach(function (c, i) {
      var n = cleNom(c.nomCourt);
      if (n.length > 4 && t.indexOf(n) >= 0 && n.length > long) { meilleur = i; long = n.length; }
    });
    return meilleur;
  }
  function chapitreParPages(chaps, k, pages) {
    var compte = {};
    pages.forEach(function (p) {
      chaps.forEach(function (c, i) { if (c.parties.some(function (x) { return x.cours === k && p >= x.debut && p <= x.fin; })) compte[i] = (compte[i] || 0) + 1; });
    });
    var best = -1, n = 0;
    Object.keys(compte).forEach(function (i) { if (compte[i] > n) { n = compte[i]; best = +i; } });
    return best;
  }
  function chapitreDuTexte(m, chaps, md) {
    var parCours = {}, r;
    RE_REF.lastIndex = 0;
    while ((r = RE_REF.exec(md || ''))) {
      var k = trouverCours(m, r[1]);
      if (k >= 0) (parCours[k] = parCours[k] || []).push(+r[2]);
    }
    var best = -1, n = 0;
    Object.keys(parCours).forEach(function (k) {
      var i = chapitreParPages(chaps, +k, parCours[k]);
      if (i >= 0 && parCours[k].length > n) { n = parCours[k].length; best = i; }
    });
    return best;
  }
  function chapitresDe(m) {
    if (cacheChap[m.id]) return cacheChap[m.id];
    var parties = {};
    (m.chapitres || []).forEach(function (c) { parties[c.id] = c; });
    var groupes = m.groupes || (m.chapitres || []).map(function (c) { return { id: c.id, titre: c.titre, parties: c.perso ? [] : [c.id], perso: !!c.perso }; });
    var chaps = groupes.map(function (g) {
      var ps = g.parties.map(function (id) { return parties[id]; }).filter(function (p) { return p && !docArchive(m, (m.cours[p.cours] || {}).chemin); }), p0 = ps[0];
      return { id: g.id, titre: g.titre, nomCourt: g.titre.replace(/^Chapitre [\d.]+(?: : )?/, ''), perso: !!g.perso, parties: ps,
        cours: p0 ? p0.cours : -1, debut: p0 ? p0.debut : 0, fin: p0 ? p0.fin : 0, seul: p0 ? p0.seul : true,
        cm: ps.map(function (p) { return { g: 'cours', k: p.cours, extra: p }; }), mes: [], exos: [], fiches: [], cartes: [], qcm: [] };
    });
    var iSans = -1;
    chaps.forEach(function (c, i) { if (c.id === 'sans-chapitre') iSans = i; });
    var autres = iSans >= 0 ? chaps.splice(iSans, 1)[0] : { id: 'autres', titre: 'Sans chapitre', nomCourt: '', cours: -1, parties: [], cm: [], mes: [], exos: [], fiches: [], cartes: [], qcm: [] };
    autres.titre = 'Sans chapitre';
    // Une note peut être liée au chapitre (id du groupe) ou, comme avant, à une partie d'un cours du prof.
    function idx(id) { for (var i = 0; i < chaps.length; i++) if (chaps[i].id === id || chaps[i].parties.some(function (p) { return p.id === id; })) return i; return -1; }
    function mettre(i, cle, item) {
      if (item && item.g && docArchive(m, (m[item.g][item.k] || {}).chemin)) return;
      (i >= 0 ? chaps[i] : autres)[cle].push(item);
    }
    var liens = m.liens || {};
    m.mesCours.forEach(function (d, k) {
      var i = idx(d.chapitre);
      mettre(i, 'mes', { g: 'mesCours', k: k });
      (d.exercices || []).forEach(function (chemin) {
        m.exercices.forEach(function (e, j) { if (e.chemin === chemin && i >= 0 && chaps[i].exos.every(function (x) { return x.k !== j; })) chaps[i].exos.push({ g: 'exercices', k: j }); });
      });
    });
    m.exercices.forEach(function (e, k) {
      if (chaps.some(function (c) { return c.exos.some(function (x) { return x.k === k; }); })) return;
      var l = e.chemin && liens[e.chemin];
      var i = l && l.chapitre ? idx(l.chapitre) : (e.blanc ? -1 : chapitreParTitre(chaps, e.titre));
      mettre(i, 'exos', { g: 'exercices', k: k });
    });
    [['fiches', 'fiches'], ['resumes', 'fiches'], ['copies', 'fiches']].forEach(function (gc) {
      (m[gc[0]] || []).forEach(function (d, k) {
        var l = d.chemin && liens[d.chemin];
        var i = l && l.chapitre ? idx(l.chapitre) : chapitreDuTexte(m, chaps, d.md);
        if (i < 0) i = chapitreParTitre(chaps, d.titre);
        mettre(i, gc[1], { g: gc[0], k: k });
      });
    });
    var paquets = {};
    m.cartes.forEach(function (c) { (paquets[c.paquet] = paquets[c.paquet] || []).push(c); });
    Object.keys(paquets).forEach(function (nom) {
      var i = chapitreParTitre(chaps, nom);
      if (i < 0) i = chapitreDuTexte(m, chaps, paquets[nom].map(function (c) { return c.source || ''; }).join(' '));
      mettre(i, 'cartes', nom);
    });
    m.qcm.forEach(function (q, k) {
      var i = chapitreParTitre(chaps, (q.chapitres || []).join(' '));
      mettre(i, 'qcm', k);
    });
    var tout = chaps.slice();
    if (['cm', 'mes', 'exos', 'fiches', 'cartes', 'qcm'].some(function (c) { return autres[c].length; })) tout.push(autres);
    // Ce que Claude lit pour un chapitre : les parties du cours du prof, puis le texte de mes notes (transcriptions).
    tout.forEach(function (c) {
      c.cles = c.parties.map(function (p) { return p.id; });
      c.mes.forEach(function (it) { (m.mesCours[it.k].cles || []).forEach(function (x) { c.cles.push(x.cle); }); });
    });
    cacheChap[m.id] = tout;
    return tout;
  }
  function compteChap(c) {
    var b = [];
    if (c.cm.length) b.push(pluriel(c.cm.length, 'support') + ' du prof');
    if (c.mes.length) b.push(pluriel(c.mes.length, 'note') + ' à moi');
    if (c.exos.length) b.push(pluriel(c.exos.length, 'exercice'));
    return b.join(', ');
  }
  var SECTIONS_CHAP = [['tout', 'Tout'], ['cm', 'Cours magistral'], ['mes', 'Mes cours'], ['exos', 'Exercices'], ['reviser', 'Réviser']];
  var voirArchives = false;
  // Les corrections (dossier Corrections) qui corrigent cette feuille : leurs numéros dans m.corrections.
  function correctionsDe(m, chemin) {
    var l = [];
    (m.corrections || []).forEach(function (c, k) { if (chemin && (c.corrige || []).indexOf(chemin) >= 0 && !docArchive(m, c.chemin)) l.push(k); });
    return l;
  }
  function boutonCorrection(m, chemin) {
    var l = correctionsDe(m, chemin);
    return l.length ? '<button class="bouton" id="voir-correction" data-k="' + l.join(',') + '">Afficher la correction' + (l.length > 1 ? ' (' + l.length + ')' : '') + '</button>'
      : APPLI_PC && chemin && /\.(pdf|docx|pptx|doc|ppt)$/i.test(chemin) ? '<button class="bouton second" id="generer-correction" data-f="' + esc(chemin) + '"' + (genCorr[chemin] === 1 ? ' disabled' : '') + '>Générer une correction</button>' +
        '<div id="gen-correction" class="meta">' + (genCorr[chemin] === 1 ? barreAvance({ titre: 'la correction' }) : esc(genCorr[chemin] || '')) + '</div>' : '';
  }
  // Pas encore de correction : Claude l'écrit d'après les corrections fournies, les TD/TP du chapitre puis le cours (textes .md, jamais les PDF).
  // Petit suivi dans la barre du haut : pourcentage, étape en cours ; un clic ramène à la feuille. haut(null) l'enlève.
  function suiviHaut(m, f) {
    var k = (m.exercices || []).map(function (e) { return e.chemin; }).indexOf(f), z = document.createElement('a');
    z.className = 'suivi-corr';
    if (k >= 0) z.href = '#/m/' + m.id + '/doc/exercices/' + k;
    document.getElementById('titre').insertAdjacentElement('afterend', z);
    return function (pct, texte) {
      if (pct === null) return z.remove();
      z.title = 'Correction de « ' + f.split('/').pop() + ' » : ' + texte;
      z.innerHTML = '<strong>' + pct + ' %</strong><div class="barre-av" role="progressbar" aria-label="Correction" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><div style="width:' + pct + '%"></div></div><span>' + esc(texte) + '</span>';
    };
  }
  // État gardé hors de la page : elle est redessinée pendant la correction (le texte de la feuille vient d'être extrait).
  var genCorr = {};  // chemin → 1 (en cours) ou message
  function brancherGenererCorrection(m) {
    var b = document.getElementById('generer-correction');
    if (!b) return;
    b.onclick = function () {
      var f = b.dataset.f;
      function etat(v) {
        genCorr[f] = v;
        var bb = document.getElementById('generer-correction'), z = document.getElementById('gen-correction');
        if (!bb || bb.dataset.f !== f) return;
        bb.disabled = v === 1;
        z.innerHTML = v === 1 ? barreAvance({ titre: 'la correction' }) : esc(v);
      }
      etat(1);
      posterJson('/api/claude/corriger?m=' + encodeURIComponent(m.chemin), { fichier: f }).then(function (j) {
        var erreur = '', pct = 5, haut = suiviHaut(m, f);
        haut(pct, 'Lecture du sujet');
        return suivreTache(j.tache, function (ev) {
          // Avancement estimé d'après ce que Claude fait : lectures (sujet, images, cours) puis écriture de la correction.
          if (ev.type === 'outil') {
            pct = /^(Écrit|Modifie)/.test(ev.texte) ? Math.min(95, Math.max(pct, 85) + 2) : Math.min(80, pct + 4);
            haut(pct, ev.texte);
          }
          if (ev.type === 'erreur') erreur = ev.texte;
          else if (ev.type === 'fin') {
            haut(null);
            if (ev.etat === 'fini') { delete genCorr[f]; bandeauClaude('<strong>Correction prête</strong>', 8000); rechargerDonnees(); }
            else etat(erreur || 'Arrêtée avant la fin.');
          }
        });
      }).catch(function (e) { etat('Pas lancée : ' + e.message); });
    };
  }
  // ---------- Fiches de formules : liées à un cours ou à une feuille d'exercices (m.formules[].pour = chemins) ----------
  // Une feuille d'exercices montre aussi les fiches de formules des cours de son chapitre.
  function formulesDe(m, chemin) {
    var cibles = [chemin], k = (m.exercices || []).map(function (e) { return e.chemin; }).indexOf(chemin), l = [];
    if (k >= 0) chapitresDe(m).forEach(function (c) {
      if (c.exos.some(function (x) { return x.k === k; })) c.parties.forEach(function (p) { var cc = m.cours[p.cours]; if (cc && cc.chemin) cibles.push(cc.chemin); });
    });
    (m.formules || []).forEach(function (f, i) { if (!docArchive(m, f.chemin) && (f.pour || []).some(function (x) { return cibles.indexOf(x) >= 0; })) l.push(i); });
    return l;
  }
  function boutonFormules(m, chemin) {
    var l = chemin ? formulesDe(m, chemin) : [];
    return l.length ? '<button class="bouton" data-formules="voir" data-f="' + esc(chemin) + '">Afficher les formules' + (l.length > 1 ? ' (' + l.length + ')' : '') + '</button>' : '';
  }
  function menuFormules(m, chemin) {
    if (!chemin) return '';
    return (formulesDe(m, chemin).length ? '<button data-formules="voir" data-f="' + esc(chemin) + '">Afficher les formules</button>' : '') +
      (APPLI_PC && /\.(pdf|docx|pptx|doc|ppt)$/i.test(chemin) ? '<button data-formules="generer" data-f="' + esc(chemin) + '">Générer les formules</button>' : '');
  }
  // À droite du document ; plusieurs fiches : petites flèches ‹ › dans la barre du volet.
  function scinderFormules(m, l, i) {
    i = (i + l.length) % l.length;
    scinder(m, l[i], 1, 'formules');
    var bar = vue.querySelector('.volet.cours .barre-volet #fermer-scinde');
    if (!bar || l.length < 2) return;
    bar.insertAdjacentHTML('beforebegin', '<button class="icone" data-fnav="-1" aria-label="Fiche précédente" title="Fiche précédente">‹</button><span class="meta">' + (i + 1) + '/' + l.length + '</span>' +
      '<button class="icone" data-fnav="1" aria-label="Fiche suivante" title="Fiche suivante">›</button>');
    vue.querySelectorAll('.volet.cours [data-fnav]').forEach(function (b) { b.onclick = function () { scinderFormules(m, l, i + +b.dataset.fnav); }; });
  }
  vue.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-formules]');
    if (!b) return;
    var m = matiere(morceaux()[1]);
    if (!m) return;
    var menu = b.closest('details.menu-doc');
    if (menu) menu.open = false;
    if (b.dataset.formules === 'voir') scinderFormules(m, formulesDe(m, b.dataset.f), 0);
    else dialogueFormules(m, b.dataset.f);
  });
  // « Créer une fiche de formules » : on choisit le cours ou la feuille d'exercices, Claude écrit un tableau (formule, termes + unités, exemple, page du cours).
  function dialogueFormules(m, chemin) {
    var ok = function (d) { return d.chemin && /\.(pdf|docx|pptx|doc|ppt)$/i.test(d.chemin) && !docArchive(m, d.chemin); };
    var opt = function (d) { return '<option value="' + esc(d.chemin) + '"' + (d.chemin === chemin ? ' selected' : '') + '>' + esc(d.titre) + '</option>'; };
    var chaps = chapitresDe(m).filter(function (c) { return c.parties.length; });
    var cours = m.cours.filter(ok), exos = (m.exercices || []).filter(function (e) { return ok(e) && !e.blanc && !e.genere; });
    var corps = document.getElementById('ajout-corps');
    document.querySelector('#fenetre-ajout h2').textContent = 'Fiche de formules';
    if (!chaps.length && !cours.length && !exos.length) { corps.innerHTML = '<p class="info">Aucun cours ni feuille d’exercices à lier dans cette matière.</p>'; fenetreAjout.showModal(); return; }
    corps.innerHTML = '<div class="formulaire"><label class="champ">Pour quel document ?<select id="fo-doc">' +
      (chaps.length ? '<optgroup label="Chapitres (tout le chapitre)">' + chaps.map(function (c) { return '<option value="chap:' + esc(c.id) + '">' + esc(c.titre) + '</option>'; }).join('') + '</optgroup>' : '') +
      (cours.length ? '<optgroup label="Cours">' + cours.map(opt).join('') + '</optgroup>' : '') + (exos.length ? '<optgroup label="Feuilles d’exercices">' + exos.map(opt).join('') + '</optgroup>' : '') + '</select></label>' +
      '<p class="meta">Un tableau : formule, explication de chaque terme (avec les unités), exemple d’utilisation, page du cours. Pour une feuille d’exercices : les formules du cours et celles utilisées dans les exercices.</p>' +
      '<p class="erreur" id="fo-erreur"></p><div id="fo-suivi" class="meta"></div><div class="boutons"><button class="bouton" id="fo-ok">Créer la fiche</button></div></div>';
    fenetreAjout.showModal();
    document.getElementById('fo-ok').onclick = function () {
      var b = this, z = document.getElementById('fo-suivi');
      b.disabled = true;
      z.innerHTML = barreAvance({ titre: 'la fiche de formules' }) + 'Tu peux fermer cette fenêtre.';
      posterJson('/api/claude/formules?m=' + encodeURIComponent(m.chemin), (function (v) {
        if (v.indexOf('chap:') !== 0) return { fichier: v };
        var c = chaps.filter(function (x) { return 'chap:' + x.id === v; })[0];
        return { chapitre: c.id, titre: c.titre, pour: c.parties.map(function (p) { return (m.cours[p.cours] || {}).chemin; }).filter(Boolean) };
      })(document.getElementById('fo-doc').value)).then(function (j) {
        return suivreTache(j.tache, function (ev) {
          if (ev.type === 'erreur') z.textContent = ev.texte;
          else if (ev.type === 'fin') {
            if (ev.etat === 'fini') { bandeauClaude('<strong>Fiche de formules prête</strong>', 8000); rechargerDonnees(); if (fenetreAjout.open) fenetreAjout.close(); }
            else { b.disabled = false; z.textContent = z.textContent || 'Arrêtée avant la fin.'; }
          }
        });
      }).catch(function (e) { b.disabled = false; z.textContent = ''; document.getElementById('fo-erreur').textContent = 'Pas lancée : ' + e.message; });
    };
  }
  // Page d'une fiche de formules : les documents auxquels elle est liée.
  function formulesPour(m, k) {
    var f = m.formules[k], l = [];
    (f.pour || []).forEach(function (c) {
      var i = m.cours.map(function (x) { return x.chemin; }).indexOf(c), j = m.exercices.map(function (x) { return x.chemin; }).indexOf(c);
      if (i >= 0) l.push('<a class="bouton-lien" href="#/m/' + m.id + '/lire/' + i + '">' + esc(m.cours[i].titre) + '</a>');
      else if (j >= 0) l.push('<a class="bouton-lien" href="#/m/' + m.id + '/doc/exercices/' + j + '">' + esc(m.exercices[j].titre) + '</a>');
    });
    return '<div class="corrige-de"><span class="etiquette">Formules de</span>' + (l.join('') || '<span class="meta">aucun document lié</span>') + '</div>';
  }
  // Imprimer en PDF (Windows : « Microsoft Print to PDF ») seulement ce texte, pas le reste de la page.
  function imprimer(el) {
    el.classList.add('a-imprimer');
    document.body.classList.add('impression');
    window.print();
    el.classList.remove('a-imprimer');
    document.body.classList.remove('impression');
  }
  // Écran partagé : la feuille à gauche, la correction à droite ; s'il y en a plusieurs, on choisit d'abord.
  function brancherCorrection(m) {
    brancherGenererCorrection(m);
    var b = document.getElementById('voir-correction');
    if (!b) return;
    b.onclick = function () {
      var l = b.dataset.k.split(',').map(Number);
      if (l.length === 1) return scinder(m, l[0], 1, 'corrections');
      var menu = document.getElementById('choix-correction');
      if (menu) return menu.remove();
      b.insertAdjacentHTML('afterend', '<div class="choix-correction" id="choix-correction" role="menu"><p class="info">Quelle correction ?</p>' + l.map(function (k) {
        return '<button class="bouton second" role="menuitem" data-k="' + k + '">' + esc(m.corrections[k].titre) + '</button>';
      }).join('') + '</div>');
      document.querySelectorAll('#choix-correction [data-k]').forEach(function (x) {
        x.onclick = function () { document.getElementById('choix-correction').remove(); scinder(m, +x.dataset.k, 1, 'corrections'); };
      });
    };
  }
  // Page d'une correction (PC) : les feuilles qu'elle corrige, à cocher.
  function feuillesCorrigees(m, k) {
    var c = m.corrections[k], feuilles = m.exercices.filter(function (e) { return e.chemin && !e.blanc; });
    var liees = feuilles.filter(function (e) { return (c.corrige || []).indexOf(e.chemin) >= 0; });
    var html = '<div class="corrige-de"><span class="etiquette">Corrige</span>' + (liees.length ? liees.map(function (e) {
      return '<a class="bouton-lien" href="#/m/' + m.id + '/doc/exercices/' + m.exercices.indexOf(e) + '">' + esc(e.titre) + '</a>';
    }).join('') : '<span class="meta">aucune feuille liée</span>') + '</div>';
    if (APPLI_PC && feuilles.length) html += '<details class="sous"><summary>Changer les feuilles corrigées</summary><div class="feuilles">' + feuilles.map(function (e) {
      return '<label><input type="checkbox" class="corrige-case" value="' + esc(e.chemin) + '"' + (liees.indexOf(e) >= 0 ? ' checked' : '') + '> ' + esc(e.titre) + '</label>';
    }).join('') + '</div></details>';
    return html;
  }
  vue.addEventListener('change', function (e) {
    if (!e.target.classList || !e.target.classList.contains('corrige-case')) return;
    var p = morceaux(), m = matiere(p[1]), c = m && m.corrections[+p[4]];
    if (!c) return;
    var l = [].map.call(vue.querySelectorAll('.corrige-case:checked'), function (x) { return x.value; });
    fetch('/api/document?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chemin: c.chemin, corrige: l }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.ok) throw new Error(j.erreur); return rechargerDonnees(); })
      .catch(function (err) { alert('Pas changé : ' + err.message); });
  });
  function tuileDoc(m, it, extra) {
    var d = m[it.g][it.k], h, et;
    if (!voirArchives && docArchive(m, d.chemin)) return '';
    extra = it.extra || extra;
    if (it.g === 'cours') { h = '#/m/' + m.id + '/lire/' + it.k + (extra && extra.debut ? '/' + extra.debut : ''); et = 'Cours du prof' + (extra && !extra.seul ? ', p. ' + extra.debut + '–' + extra.fin : ''); }
    else if (it.g === 'mesCours') { h = '#/m/' + m.id + (d.sansPdf ? '/note/' + encodeURIComponent(d.chemin.slice(10, -4)) : '/moi/' + it.k); var nt = noteDe(m, d.chemin); et = nt && nt.texte ? 'Note texte' : d.manuscrit ? (d.md ? 'Manuscrit + transcription' : 'Manuscrit, transcription en cours') : nt ? 'Note manuscrite' : 'Document à moi'; }
    else if (it.g === 'exercices') { h = '#/m/' + m.id + '/doc/exercices/' + it.k; et = d.blanc ? 'DE blanc (avec corrigé)' : d.genere ? 'Exercices générés (avec corrigé)' : 'Sujet du prof' + (correctionsDe(m, d.chemin).length ? ' · corrigé' : ''); }
    else if (it.g === 'corrections') { h = '#/m/' + m.id + '/doc/corrections/' + it.k; et = d.genere ? 'Correction générée' : 'Correction'; }
    else { h = '#/m/' + m.id + '/doc/' + it.g + '/' + it.k; et = it.g === 'formules' ? 'Fiche de formules' : it.g === 'resumes' ? 'Résumé' : it.g === 'copies' ? 'Copie modèle' : (d.type || 'Fiche'); }
    return avecSuppr('<a class="tuile" href="' + h + '"><div class="etiquette">' + esc(et) + (estPrive(m, d.chemin) ? ' <span class="pastille">privé</span>' : '') + (APPLI_PC && d.prepare !== undefined && d.prepare !== true ? ' <span class="non-prepare" title="' + (d.prepare === 'echec' ? 'Texte illisible : l’IA ne pourra pas lire ce document' : 'Pas encore préparé pour l’IA') + '" aria-label="Pas encore préparé pour l’IA">' + icone('alerte') + '</span>' : '') + '</div><h2>' + esc(d.titre) + '</h2></a>',
      voirArchives ? [] : fichiersDoc(it.g, d, m), d.titre, actionsFichier(m, it.g, it.k, true));
  }
  function pageChapitre(m, i, section) {
    var chaps = chapitresDe(m), c = chaps[i];
    if (!c) return aller('#/m/' + m.id);
    noterChapitre(m, i);
    entete(c.titre, true); noterRecent(m, c.titre);
    var prof = c.cours >= 0 ? m.cours[c.cours] : null;
    if (prof) boutonClaude(m, prof, c.titre, c.seul ? [] : [c.debut, c.fin]);
    else boutonClaude(m, null, c.titre);
    section = SECTIONS_CHAP.some(function (s) { return s[0] === section; }) ? section : 'tout';
    var html = '<nav class="onglets">' + SECTIONS_CHAP.map(function (s) {
      return '<button data-s="' + s[0] + '"' + (s[0] === section ? ' class="actif"' : '') + '>' + s[1] + '</button>';
    }).join('') + '</nav>';
    function bloc(cle, titreBloc, contenu, vide) {
      if (section !== 'tout' && section !== cle) return '';
      return '<section class="bloc-chap"><h2 class="rubrique">' + titreBloc + '</h2>' + (contenu || '<p class="info">' + vide + '</p>') + '</section>';
    }
    var grille = function (l) { return l.length ? '<div class="grille">' + l.join('') + '</div>' : ''; };
    var cm = grille(c.cm.map(function (it) { return tuileDoc(m, it, c); }));
    var mes = grille(c.mes.map(function (it) { return tuileDoc(m, it); }));
    var exos = grille(c.exos.map(function (it) { return tuileDoc(m, it); }));
    var rev = grille(c.fiches.map(function (it) { return tuileDoc(m, it); })
      .concat(c.cartes.length ? ['<a class="tuile" href="#/m/' + m.id + '/revoir/' + encodeURIComponent('@' + i) + '"><div class="etiquette">Flashcards</div><h2>Réviser les cartes du chapitre</h2><div class="meta">' + esc(c.cartes.join(', ')) + '</div></a>'] : [])
      .concat(c.qcm.map(function (k) { return '<a class="tuile" href="#/m/' + m.id + '/qcm/' + k + '"><div class="etiquette">QCM</div><h2>' + esc(m.qcm[k].titre) + '</h2></a>'; })));
    var blocs = [
      bloc('cm', 'Cours magistral', cm, 'Pas de support du prof pour ce chapitre.'),
      bloc('mes', 'Mes cours', mes, 'Pas encore de note à toi pour ce chapitre.'),
      bloc('exos', 'Exercices, TP et DE', exos, 'Pas encore d’exercice lié à ce chapitre.'),
      bloc('reviser', 'Réviser', rev, 'Pas encore de fiche, de cartes ou de QCM pour ce chapitre.'),
    ].filter(Boolean);
    vue.innerHTML = html + blocs.join('<hr class="trait">');
    vue.querySelectorAll('.onglets button').forEach(function (b) {
      b.onclick = function () { location.replace('#/m/' + m.id + '/chap/' + i + '/' + b.dataset.s); };
    });
  }
  function listeMesCours(m, corps) {
    corps.innerHTML = listeParChapitre(m, 'mesCours', 'mes') || '<p class="info">Pas encore de note à toi dans cette matière.</p>';
    if (APPLI_PC) {
      corps.insertAdjacentHTML('afterbegin', '<div class="outils-chap"><button class="bouton" id="nouvelle-note">Nouvelle note</button><button class="bouton second" id="ajout-mes">Ajouter un cours à moi</button></div>');
      document.getElementById('ajout-mes').onclick = function () { bAjout.click(); };
      document.getElementById('nouvelle-note').onclick = function () { dialogueNouvelleNote(m, ''); };
    }
  }

  function suggestion(m, nom) {
    var chaps = chapitresDe(m).filter(function (c) { return c.id !== 'autres'; }), n = cleNom(nom), chap = '', exo = '';
    var r = /(?:chap(?:itre)?s?|chp|ch|cours|lecture)\s*(\d+)/i.exec(nom) || /^0*(\d+)(?:[.\s_-]|$)/.exec(nom);
    if (r) {
      chaps.forEach(function (c) { if (!chap && (new RegExp('Chapitre ' + r[1] + '( |\\.|$)').test(c.titre) || new RegExp('(^|\\D)' + r[1] + '\\s*[-–:]').test(c.titre))) chap = c.id; });
      if (!chap && chaps[+r[1] - 1]) chap = chaps[+r[1] - 1].id;
    }
    var t = /\b(TP|TD|DE|DS|CE)\s*[-_ ]?(\d+)/i.exec(nom);
    if (t) m.exercices.forEach(function (e) { if (!exo && e.chemin && new RegExp('\\b' + t[1] + '\\s*[-_ ]?0*' + t[2] + '(\\D|$)', 'i').test(e.titre)) exo = e.chemin; });
    if (!chap) { var i = chapitreParTitre(chaps, nom); if (i >= 0) chap = chaps[i].id; }
    if (!chap && exo) {
      var lie = (m.liens || {})[exo];
      if (lie && lie.chapitre) chap = lie.chapitre;
    }
    return { chap: chap, exo: exo, manuscrit: /onenote|manuscrit|notes?|correction|corrig/i.test(nom) || /\.pdf$/i.test(nom) };
  }
  // ---------- un cours à moi : manuscrit et transcription côte à côte, défilement synchronisé ----------
  function reperes(md) {
    return (md || '').replace(/^\s*\[\[\s*page\s+(\d+)\s*\]\]\s*$/gim, function (_, n) { return '\n<div class="repere" data-page="' + n + '">Page ' + n + '</div>\n'; });
  }
  function pageMoi(m, k) {
    var d = m.mesCours[k];
    if (!d) return aller('#/m/' + m.id + '/mes');
    if (d.sansPdf) return location.replace('#/m/' + m.id + '/note/' + encodeURIComponent(d.chemin.slice(10, -4)));
    entete(d.titre, true); noterRecent(m, d.titre);
    boutonClaude(m, null, d.titre);
    var chaps = chapitresDe(m), c = chaps.filter(function (x) { return x.id === d.chapitre; })[0];
    // Un seul menu « ⋯ » : aller au cours, transcrire, masquer, ranger, privé, archiver, supprimer.
    var menu = [];
    if (c && c.cours >= 0) menu.push('<a href="#" class="ref" data-g="cours" data-c="' + c.cours + '" data-p="' + (c.seul ? 1 : c.debut) + '">Aller au cours du prof</a>');
    (d.exercices || []).forEach(function (chemin) {
      m.exercices.forEach(function (e, j) { if (e.chemin === chemin) menu.push('<a href="#" class="ref" data-g="exercices" data-c="' + j + '" data-p="1">Exercices : ' + esc(e.titre) + '</a>'); });
    });
    if (c) menu.push('<a href="#/m/' + m.id + '/tout">Tout le chapitre</a>');
    // Transcriptions : la principale (lue par Claude pour les fiches…) et celle de l'autre IA, à comparer (Mes cours/_essais).
    var principale = d.md ? (/par Gemini \(/.test(d.md.slice(0, 600)) ? 'Gemini' : 'Claude') : '';
    var versions = d.md ? [[principale, d.md, true]] : [];
    Object.keys(d.essais || {}).forEach(function (ia) { if (ia !== principale) versions.push([ia, d.essais[ia], false]); });
    var v = masquerTranscription ? null : versions.filter(function (x) { return x[0] === vueTranscription; })[0] || versions[0];
    if (APPLI_PC && !d.manuscrit && /\.pdf$/i.test(d.chemin || '')) menu.push('<button id="transcrire" title="Avec ' + (etatIA.moteur === 'gemini' ? 'Gemini' : 'Claude') + ' (choix dans Réglages)">Transcrire</button>');
    if (APPLI_PC && d.manuscrit && d.original) {
      menu.push('<button id="transcrire" title="Avec ' + (etatIA.moteur === 'gemini' ? 'Gemini' : 'Claude') + ' (choix dans Réglages)">' + (d.md ? 'Retranscrire' : 'Transcrire') + '</button>');
      if (v && !v[2]) menu.push('<button id="garder-version" data-ia="' + v[0] + '" title="Celle que Claude lit pour les fiches, corrections…">Utiliser la version ' + v[0] + '</button>');
    }
    if (versions.length) menu.push('<button id="masquer-trans">' + (masquerTranscription ? 'Afficher la transcription' : 'Masquer la transcription') + '</button>');
    menu.push(outilsDoc(m, 'mesCours', k), d.manuscrit && v ? boutonTraduire(true) : '', boutonCorbeille(fichiersDoc('mesCours', d, m), d.titre, true));
    var choixVersion = v && versions.length > 1 ? '<span class="segment mini">' + versions.map(function (x) {
      return '<button data-version="' + x[0] + '"' + (x === v ? ' class="actif"' : '') + '>' + x[0] + '</button>';
    }).join('') + '</span>' : '';
    var note = APPLI_PC && noteDe(m, d.chemin);
    var barre = '<div class="liens-haut">' + (note ? '<a class="bouton" href="#/m/' + m.id + '/note/' + encodeURIComponent(note.nom) + '">Modifier la note</a>' : '') +
      (c ? '<span class="etiquette">' + esc(c.titre) + '</span>' : '') + choixVersion + menuDoc(menu) + '</div>' +
      '<div id="trans-suivi" data-m="' + esc(m.chemin) + '" data-f="' + esc(d.chemin || '') + '"></div>';
    if (!d.manuscrit || !v) {
      vue.innerHTML = '<div class="colonne">' + barre + (d.manuscrit && !versions.length ? '<div class="bandeau">Transcription pas encore faite : elle apparaîtra ici, à côté du manuscrit.</div>' : '') +
        '<div id="doc" class="pdf"></div></div>';
      brancherTranscription(m, d, k);
      if (d.original) afficherPdf(document.getElementById('doc'), d.original, d.original);
      return;
    }
    vue.innerHTML = '<div class="scinde fixe"><div class="volet fiche">' + barre + '<article class="contenu">' + lierRefs(rendre(reperes(v[1])), m) + '</article></div>' +
      '<div class="volet cours" data-k="mesCours:' + k + '"><div class="barre-volet"><strong>Mon manuscrit</strong> · <span>p. 1</span></div><div class="pdf"></div></div></div>';
    document.body.classList.add('en-scinde');
    window.scrollTo(0, 0);
    hauteurScinde();
    diagrammes(vue);
    dessinerFleches(vue.querySelector(".volet.fiche .contenu"));
    var artM = vue.querySelector('.volet.fiche .contenu');
    preparerTraduction(artM, v[1], function (t) { return lierRefs(rendre(reperes(t)), m); }, function () { diagrammes(artM); dessinerFleches(artM); });
    var gauche = vue.querySelector('.volet.fiche'), droite = vue.querySelector('.volet.cours'), boite = droite.querySelector('.pdf');
    afficherPdf(boite, d.original, d.original);
    synchroniser(gauche, droite);
    brancherTranscription(m, d, k);
  }
  var vueTranscription = '', masquerTranscription = false;
  function brancherTranscription(m, d, k) {
    vue.querySelectorAll('[data-version]').forEach(function (b) { b.onclick = function () { vueTranscription = b.dataset.version; pageMoi(m, k); }; });
    var bm = document.getElementById('masquer-trans');
    if (bm) bm.onclick = function () { masquerTranscription = !masquerTranscription; pageMoi(m, k); };
    var z = document.getElementById('trans-suivi');
    function erreur(msg) { z.innerHTML = '<div class="bandeau urgent"><strong>Pas transcrit.</strong> ' + esc(msg) + '</div>'; }
    var bg = document.getElementById('garder-version');
    if (bg) bg.onclick = function () {
      posterJson('/api/transcription/principale', { m: m.chemin, fichier: d.chemin, moteur: bg.dataset.ia.toLowerCase() })
        .then(function () { vueTranscription = bg.dataset.ia; return rechargerDonnees(); }).catch(function (e) { erreur(e.message); });
    };
    var b = document.getElementById('transcrire');
    if (b) b.onclick = function () {
      b.closest('details').open = false;
      transcrireDoc(m, d.chemin)
        .then(function (j) {
          vueTranscription = j.moteur === 'gemini' ? 'Gemini' : 'Claude'; masquerTranscription = false;
          if (j.fichier && j.fichier !== d.chemin) return rechargerDonnees(true).then(function () {  // PDF passé dans Mes cours/_originaux
            var mm = D.matieres.filter(function (y) { return y.chemin === m.chemin; })[0], k2 = mm ? mm.mesCours.map(function (y) { return y.chemin; }).indexOf(j.fichier) : -1;
            if (k2 >= 0 && k2 !== +k) aller('#/m/' + mm.id + '/moi/' + k2); else route();
          });
        })
        .catch(function (e) { erreur(e.message); });
    };
    dessinerTranscriptions();
  }
  function posterJson(url, corps) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
      .then(function (r) { return r.json(); }).then(function (j) { if (!j.ok) throw new Error(j.erreur); return j; });
  }
  // ---------- transcriptions en cours ou coupées : barre d'avancement sur la page, et icône en bas à droite ----------
  var transListe = [];
  function majTranscriptions() {
    if (!APPLI_PC) return;
    clearTimeout(majTranscriptions.t);
    fetch('/api/transcriptions').then(function (r) { return r.json(); }).then(function (j) {
      var avant = transListe.filter(function (x) { return x.etat === 'en-cours'; });
      transListe = j.liste || [];
      var finies = avant.filter(function (x) { return !transListe.some(function (y) { return y.id === x.id; }); });
      finies.forEach(function (x) { bandeauClaude('<strong>Transcription finie</strong><br>' + esc(x.titre), 8000); });
      if (finies.length) rechargerDonnees();
      dessinerTranscriptions();
      if (transListe.some(function (x) { return x.etat === 'en-cours'; })) majTranscriptions.t = setTimeout(majTranscriptions, 2000);
    }).catch(function () { majTranscriptions.t = setTimeout(majTranscriptions, 5000); });
  }
  function barreAvance(x) {
    var pct = x.total ? Math.round(100 * x.fait / x.total) : 0;
    return '<div class="barre-av' + (x.total ? '' : ' indefinie') + '" role="progressbar" aria-label="Transcription de ' + esc(x.titre) + '"' +
      (x.total ? ' aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"' : '') + '><div style="width:' + (x.total ? Math.max(4, pct) : 35) + '%"></div></div>';
  }
  function lienTranscription(x) {
    var m = D.matieres.filter(function (y) { return y.chemin === x.m; })[0], g = x.genre === 'cours' ? 'cours' : 'mesCours';
    var k = m ? m[g].map(function (y) { return y.chemin; }).indexOf(x.fichier) : -1;
    if (k < 0 && m && g === 'cours') { g = 'exercices'; k = m.exercices.map(function (y) { return y.chemin; }).indexOf(x.fichier); }
    var h = g === 'cours' ? '/lire/' : g === 'exercices' ? '/doc/exercices/' : '/moi/';
    return k >= 0 ? '<a href="#/m/' + m.id + h + k + '">' + esc(x.titre) + '</a>' : '<span>' + esc(x.titre) + '</span>';
  }
  function dessinerTranscriptions() {
    var z = document.getElementById('trans-suivi');
    if (z) {
      var ici = transListe.filter(function (x) { return x.m === z.dataset.m && x.fichier === z.dataset.f; })[0];
      z.innerHTML = !ici ? '' : ici.etat === 'en-cours' ? '<div class="trans-ligne">' + barreAvance(ici) + '<button class="icone mini" data-trans-annuler="' + ici.id + '" title="Annuler la transcription" aria-label="Annuler la transcription">✕</button></div>'
        : '<div class="bandeau urgent"><strong>Transcription coupée.</strong> ' + esc(ici.raison || '') + ' <button class="bouton second" data-trans-relancer="' + ici.id + '">Relancer</button></div>';
    }
    var boite = document.getElementById('suivi-trans');
    if (!boite) return;
    boite.hidden = !transListe.length;
    if (!transListe.length) { boite.querySelector('details').open = false; return; }
    var coupees = transListe.filter(function (x) { return x.etat === 'coupee'; }).length;
    boite.querySelector('summary').innerHTML = coupees ? '<span aria-hidden="true">!</span>' : '<span class="anneau" aria-hidden="true"></span>';
    boite.querySelector('summary').setAttribute('aria-label', coupees ? pluriel(coupees, 'transcription coupée') : 'Transcriptions en cours');
    boite.classList.toggle('alerte', !!coupees);
    boite.querySelector('.suivi-liste').innerHTML = '<strong>Transcriptions</strong>' + transListe.map(function (x) {
      return '<div class="suivi-ligne"><div class="suivi-haut">' + lienTranscription(x) + '<span class="meta">' + (x.moteur === 'gemini' ? 'Gemini' : 'Claude') + '</span>' +
        (x.etat === 'coupee' ? '<button class="icone mini" data-trans-relancer="' + x.id + '" title="Relancer" aria-label="Relancer ' + esc(x.titre) + '">↻</button>' : '') +
        '<button class="icone mini" data-trans-annuler="' + x.id + '" title="Annuler" aria-label="Annuler ' + esc(x.titre) + '">✕</button></div>' +
        (x.etat === 'en-cours' ? barreAvance(x) : '<span class="meta">Coupée : ' + esc(x.raison || '') + '</span>') + '</div>';
    }).join('');
  }
  document.addEventListener('click', function (e) {
    var r = e.target.closest && e.target.closest('[data-trans-relancer], [data-trans-annuler]');
    if (!r) return;
    var rel = !!r.dataset.transRelancer;
    r.disabled = true;
    if (!rel) transListe = transListe.filter(function (x) { return x.id !== r.dataset.transAnnuler; });  // annulée : pas de bandeau « Transcription finie »
    posterJson('/api/transcriptions', { id: r.dataset.transRelancer || r.dataset.transAnnuler, action: rel ? 'relancer' : 'annuler' })
      .then(majTranscriptions).catch(function (err) { r.disabled = false; alert(err.message); });
  });
  if (APPLI_PC) {
    document.body.insertAdjacentHTML('beforeend', '<div id="suivi-trans" hidden><details><summary title="Transcriptions"></summary><div class="suivi-liste"></div></details></div>');
  }
  function synchroniser(gauche, droite) {
    var calme = 0;
    function haut(el, conteneur) { return el.getBoundingClientRect().top - conteneur.getBoundingClientRect().top; }
    gauche.addEventListener('scroll', function () {
      if (Date.now() < calme || !droite.dataset.k || droite.dataset.k.indexOf('mesCours:') !== 0) return;
      var n = 0;
      gauche.querySelectorAll('.repere').forEach(function (r) { if (haut(r, gauche) <= 60) n = +r.dataset.page; });
      var boite = droite.querySelector('.pdf');
      if (n && boite.allerPage && droite.dataset.page !== String(n)) {
        calme = Date.now() + 300;
        droite.dataset.page = n;
        droite.querySelector('.barre-volet span').textContent = 'p. ' + n;
        boite.allerPage(n);
      }
    }, { passive: true });
    droite.addEventListener('scroll', function () {
      if (Date.now() < calme || !droite.dataset.k || droite.dataset.k.indexOf('mesCours:') !== 0) return;
      var n = 0;
      droite.querySelectorAll('.pagepdf').forEach(function (p) { if (haut(p, droite) <= droite.clientHeight / 3) n = +p.dataset.n; });
      if (!n || droite.dataset.page === String(n)) return;
      droite.dataset.page = n;
      droite.querySelector('.barre-volet span').textContent = 'p. ' + n;
      var r = gauche.querySelector('.repere[data-page="' + n + '"]');
      if (r) { calme = Date.now() + 300; gauche.scrollTop += haut(r, gauche) - 8; }
    }, { passive: true });
  }

  // ---------- QCM ----------
  function listeQcm(m, corps) {
    var sc = lire(CLE_QCM, {});
    corps.innerHTML = '<div class="grille">' + m.qcm.map(function (q, i) {
      var r = sc[q.id];
      return avecSuppr('<a class="tuile" href="#/m/' + m.id + '/qcm/' + i + '"><h2>' + esc(q.titre) + '</h2><div class="meta">' +
        esc(q.chapitres.join(', ') || '') + (r ? '<br>Meilleur score : <strong>' + r.meilleur + ' / ' + r.total + '</strong>' : '<br>Pas encore fait') + '</div></a>', ['QCM/' + q.id + '.json'], q.titre);
    }).join('') + '</div>';
  }

  function jouerQcm(m, i) {
    var q0 = m.qcm[i];
    if (!q0) return aller('#/m/' + m.id + '/entrainements');
    entete(q0.titre, true);
    var q = { id: q0.id, chapitres: q0.chapitres, questions: q0.questions.map(function (x) {
      var p = melanger(x.choix.map(function (_, k) { return k; }));
      return { question: x.question, source: x.source, bonne: p.indexOf(x.bonne),
        choix: p.map(function (k) { return x.choix[k]; }), explications: p.map(function (k) { return (x.explications || [])[k] || ''; }) };
    }) };
    var ordre = q.questions.map(function (_, k) { return k; });
    var rang = 0, bons = 0, ratees = [];

    function question() {
      if (rang >= ordre.length) return bilan();
      var x = q.questions[ordre[rang]];
      zone().innerHTML = '<div class="colonne">' +
        '<div class="progres"><div style="width:' + Math.round(100 * rang / ordre.length) + '%"></div></div>' +
        '<p class="info">Question ' + (rang + 1) + ' / ' + ordre.length + '</p>' +
        '<div class="contenu question">' + rendre(x.question) + '</div>' +
        '<div class="choix">' + x.choix.map(function (c, k) {
          return '<button class="choix-qcm" data-k="' + k + '"><span class="lettre">' + 'ABCDE'[k] + '</span><span>' + rendre(c, true) + '</span></button>';
        }).join('') + '</div><div id="expl"></div></div>';
      zone().querySelectorAll('.choix-qcm').forEach(function (b) {
        b.onclick = function () { repondre(x, +b.dataset.k); };
      });
    }
    function repondre(x, k) {
      var ok = k === x.bonne;
      if (ok) bons++; else ratees.push(ordre[rang]);
      zone().querySelectorAll('.choix-qcm').forEach(function (b) {
        var j = +b.dataset.k;
        b.disabled = true;
        if (j === x.bonne) b.classList.add('bon');
        else if (j === k) b.classList.add('mauvais');
      });
      var ex = '';
      if (!ok && x.explications[k]) ex += '<p><strong>Ta réponse :</strong> ' + rendre(x.explications[k], true) + '</p>';
      if (x.explications[x.bonne]) ex += '<p><strong>Bonne réponse :</strong> ' + rendre(x.explications[x.bonne], true) + '</p>';
      if (x.source) ex += '<p class="info">' + lierRefs(esc(x.source), m) + '</p>';
      document.getElementById('expl').innerHTML =
        '<div class="bandeau ' + (ok ? 'ok' : 'urgent') + '">' + (ok ? 'Bonne réponse !' : 'Raté.') + '</div>' +
        (ex ? '<div class="contenu">' + ex + '</div>' : '') +
        '<div class="boutons"><button class="bouton" id="suite">' + (rang + 1 < ordre.length ? 'Question suivante' : 'Voir mon score') + '</button></div>';
      document.getElementById('suite').onclick = function () { rang++; question(); };
    }
    function bilan() {
      var complet = ordre.length === q.questions.length;
      if (complet) {
        var sc = lire(CLE_QCM, {}), r = sc[q.id] || { meilleur: 0, total: ordre.length };
        sc[q.id] = { meilleur: Math.max(r.meilleur, bons), total: ordre.length, dernier: bons };
        ecrire(CLE_QCM, sc);
        if (APPLI_PC) fetch('/api/score?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chapitres: q.chapitres || [], difficulte: 'QCM', score: bons, total: ordre.length }) }).catch(function () {});
      }
      zone().innerHTML = '<p class="vide"><span class="score">' + bons + ' / ' + ordre.length + '</span><br>' +
        (bons === ordre.length ? 'Parfait !' : complet ? 'Revois les questions ratées.' : 'Erreurs revues.') + '</p>' +
        '<div class="boutons">' + (ratees.length ? '<button class="bouton" id="erreurs">Refaire mes ' + pluriel(ratees.length, 'erreur') + '</button>' : '') +
        '<button class="bouton second" id="encore">Recommencer tout</button></div>';
      var be = document.getElementById('erreurs');
      if (be) be.onclick = function () { ordre = ratees; ratees = []; rang = 0; bons = 0; question(); };
      document.getElementById('encore').onclick = function () { ordre = q.questions.map(function (_, k) { return k; }); ratees = []; rang = 0; bons = 0; question(); };
    }
    question();
  }

  // ---------- flashcards ----------
  function paquets(m) {
    var p = {};
    m.cartes.forEach(function (c) { (p[c.paquet] = p[c.paquet] || []).push(c); });
    return p;
  }
  function listeCartes(m, corps) {
    var s = lireSuivi(), p = paquets(m), mode = reglages().mode;
    var dues = m.cartes.filter(function (c) { return estDue(c.id, s); }).length;
    var pct = maitrise(m.cartes, s);
    var html = '<div class="contenu bilan"><div class="ligne-bilan"><span>Maîtrisé</span><strong>' + pct + ' %</strong></div>' +
      '<div class="progres"><div style="width:' + pct + '%"></div></div></div>' +
      '<div class="segment"><button data-mode="retourner"' + (mode !== 'ecrire' ? ' class="actif"' : '') + '>Retourner la carte</button>' +
      '<button data-mode="ecrire"' + (mode === 'ecrire' ? ' class="actif"' : '') + '>Écrire ma réponse</button></div>' +
      '<div class="boutons"><a class="bouton" href="#/m/' + m.id + '/revoir/*">' +
      (dues ? 'Réviser les ' + dues + ' cartes du jour' : 'Tout est à jour : revoir quand même') + '</a></div><div class="grille">';
    Object.keys(p).forEach(function (nom) {
      var n = p[nom].filter(function (c) { return estDue(c.id, s); }).length, pc = maitrise(p[nom], s);
      html += avecSuppr('<a class="tuile" href="#/m/' + m.id + '/revoir/' + encodeURIComponent(nom) + '"><h2>' + esc(nom) +
        (n ? '<span class="pastille">' + n + '</span>' : '') + '</h2><div class="meta">' + p[nom].length + ' cartes, ' + pc + ' % maîtrisé</div>' +
        '<div class="progres fin"><div style="width:' + pc + '%"></div></div></a>', ['Flashcards/' + nom + '.json'], 'les cartes « ' + nom + ' »');
    });
    corps.innerHTML = html + '</div>';
    corps.querySelectorAll('.segment button').forEach(function (b) {
      b.onclick = function () { changerReglage('mode', b.dataset.mode); listeCartes(m, corps); };
    });
  }

  function melanger(t) {
    for (var i = t.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var x = t[i]; t[i] = t[j]; t[j] = x; }
    return t;
  }

  function revoir(m, paquet) {
    var s = lireSuivi(), ecrireMode = reglages().mode === 'ecrire';
    var chapC = paquet.charAt(0) === '@' ? chapitresDe(m)[+paquet.slice(1)] : null;
    var toutes = paquet === '*' ? m.cartes : chapC ? m.cartes.filter(function (c) { return chapC.cartes.indexOf(c.paquet) >= 0; }) : m.cartes.filter(function (c) { return c.paquet === paquet; });
    var file = toutes.filter(function (c) { return estDue(c.id, s); });
    if (!file.length) file = toutes.slice(); // tout est à jour : on revoit quand même
    file = melanger(file);
    var total = file.length, sues = 0;
    entete(paquet === '*' ? 'Cartes de ' + m.nom : chapC ? 'Cartes : ' + chapC.titre : paquet, true);

    function suivante() {
      if (!file.length) {
        zone().innerHTML = '<p class="vide"><span class="score">' + sues + ' / ' + total + '</span><br>du premier coup. Maîtrisé : ' + maitrise(toutes, lireSuivi()) + ' %</p>' +
          '<div class="boutons"><a class="bouton" href="#/m/' + m.id + '/cartes">Retour aux cartes</a></div>';
        return;
      }
      var c = file[0];
      var fait = total - file.length;
      zone().innerHTML = '<div class="colonne">' +
        '<div class="progres"><div style="width:' + Math.round(100 * fait / total) + '%"></div></div>' +
        '<p class="info">' + (fait + 1) + ' / ' + total + (ecrireMode ? ', écris ta réponse puis vérifie' : ', touche la carte pour la retourner') + '</p>' +
        '<div class="scene"><div class="flash" id="carte">' +
        '<div class="face"><div class="etiquette">' + esc(c.genre || 'Question') + '</div><div class="texte">' + rendre(c.recto, true) + '</div></div>' +
        '<div class="face dos"><div class="etiquette">Réponse</div><div class="texte">' + rendre(c.verso, true) + '</div>' +
        (c.source ? '<div class="source">' + lierRefs(esc(c.source), m) + '</div>' : '') + '</div>' +
        '</div></div>' +
        (ecrireMode ? '<textarea id="reponse" class="chercher" rows="3" placeholder="Ta réponse…"></textarea><div class="boutons" id="verif"><button class="bouton" id="verifier">Vérifier</button></div><div id="tienne"></div>' : '') +
        '<div class="boutons" id="choix" hidden><button class="bouton second" id="non">À revoir</button><button class="bouton" id="oui">Je savais</button></div></div>';
      var carte = document.getElementById('carte');
      var choix = document.getElementById('choix');
      ajusterHauteur(carte);
      function montrer() { carte.classList.add('retournee'); choix.hidden = false; }
      if (ecrireMode) {
        document.getElementById('verifier').onclick = function () {
          var t = document.getElementById('reponse').value.trim();
          document.getElementById('verif').hidden = true;
          document.getElementById('reponse').hidden = true;
          document.getElementById('tienne').innerHTML = '<div class="contenu"><p><strong>Ta réponse :</strong> ' + (t ? esc(t) : '<em>rien écrit</em>') + '</p></div>';
          montrer();
        };
        carte.onclick = function (e) { if (e.target.closest('a.ref')) return; if (carte.classList.contains('retournee')) carte.classList.toggle('retournee'); };
      } else {
        carte.onclick = function (e) { if (e.target.closest('a.ref')) return; carte.classList.toggle('retournee'); choix.hidden = false; };
      }
      document.getElementById('oui').onclick = function () { noter(c, true); file.shift(); sues++; suivante(); };
      document.getElementById('non').onclick = function () { noter(c, false); file.push(file.shift()); suivante(); };
    }
    function noter(c, ok) {
      if (APPLI_PC) {  // boîtes 0 à 5, écrite dans _flashcards.json
        var et = (m.etatsCartes = m.etatsCartes || {}), b = ok ? Math.min(((et[c.idMod] || {}).boite || 0) + 1, 5) : 1;
        var j = new Date(aujourdhui() + [0, 1, 3, 7, 14, 30][b] * 86400000);
        et[c.idMod] = { boite: b, prochaine: j.getFullYear() + '-' + ('0' + (j.getMonth() + 1)).slice(-2) + '-' + ('0' + j.getDate()).slice(-2) };
        fetch('/api/carte?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.idMod, savait: ok }) })
          .then(function (r) { return r.json(); }).then(function (rep) { if (rep.ok) { et[c.idMod] = rep.etat; D.v = rep.v; } })
          .catch(function () { bandeauClaude('<strong>Progression pas enregistrée</strong><br>Le pont ne répond pas.', 6000); });
        return;
      }
      var st = lireSuivi(), e = st[c.id] || { b: 0, due: 0 };
      if (e.vu !== aujourdhui() || !ok) { // la première réponse du jour fixe la boîte
        e.b = ok ? Math.min(e.b + 1, JOURS.length - 1) : 0;
        e.due = aujourdhui() + JOURS[e.b] * 86400000;
        e.vu = aujourdhui();
      }
      st[c.id] = e;
      ecrire(CLE, st);
    }
    suivante();
  }
  // Les faces sont en position absolue : la carte prend la hauteur de la plus longue.
  function ajusterHauteur(carte) {
    var h = 260;
    carte.querySelectorAll('.face').forEach(function (f) {
      f.style.position = 'relative'; h = Math.max(h, f.offsetHeight + 10); f.style.position = '';
    });
    carte.style.minHeight = h + 'px';
  }

  // ---------- recherche dans tout le site ----------
  var index = null;
  function texteBrut(md) { return String(md || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#*_>`|$\\[\]{}()-]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function construireIndex() {
    index = [];
    D.matieres.forEach(function (m) {
      function doc(genre, et) {
        (m[genre] || []).forEach(function (d, i) {
          index.push({ m: m, et: et || d.type || genre, titre: d.titre, texte: texteBrut(d.md), lien: '#/m/' + m.id + '/doc/' + genre + '/' + i });
        });
      }
      mesTitres.filter(function (f) { return f.mid === m.id; }).forEach(function (f) { index.push({ m: m, et: 'Ma fiche', titre: f.titre, texte: '', lien: '#/m/' + m.id + '/mafiche/' + f.id }); });
      (m.cours || []).forEach(function (c, i) { index.push({ m: m, et: 'Cours', titre: c.titre, texte: c.nom, lien: '#/m/' + m.id + '/lire/' + i }); });
      doc('fiches'); doc('resumes', 'Résumé'); doc('exercices', 'Sujet'); doc('copies', 'Copie modèle');
      m.cartes.forEach(function (c) { index.push({ m: m, et: 'Carte', titre: c.recto, texte: c.verso, carte: c }); });
      m.qcm.forEach(function (q, i) {
        q.questions.forEach(function (x) { index.push({ m: m, et: 'QCM', titre: x.question, texte: x.choix[x.bonne] + ' ' + (x.explications[x.bonne] || ''), lien: '#/m/' + m.id + '/qcm/' + i }); });
      });
    });
    index.forEach(function (x) { x.cle = sansAccent(x.titre + ' ' + x.texte); });
  }
  function extrait(texte, mot) {
    var i = sansAccent(texte).indexOf(mot);
    if (i < 0) return texte.slice(0, 140);
    var debut = Math.max(0, i - 60);
    return (debut ? '…' : '') + texte.slice(debut, i + 100) + '…';
  }
  function pageRecherche() {
    entete('Chercher', true);
    vue.innerHTML = '<input class="chercher" id="q" type="search" placeholder="ex. k-means, RSA, overfitting…" autocomplete="off"><div id="res"></div>';
    var champ = document.getElementById('q'), res = document.getElementById('res');
    champ.value = sessionStorage.getItem('revisions-q') || '';
    function chercher() {
      try { sessionStorage.setItem('revisions-q', champ.value); } catch (e) { /* rien */ }
      var mots = sansAccent(champ.value).split(/\s+/).filter(function (x) { return x.length > 1; });
      if (!mots.length) { res.innerHTML = ''; return; }
      if (!index) construireIndex();
      var trouves = index.filter(function (x) { return mots.every(function (w) { return x.cle.indexOf(w) >= 0; }); });
      res.innerHTML = '<p class="info">' + pluriel(trouves.length, 'résultat') + '</p><div class="grille">' + trouves.slice(0, 60).map(function (x) {
        var tete = '<div class="etiquette">' + esc(x.et) + ', ' + esc(x.m.nom) + '</div>';
        if (x.carte) {
          return '<details class="tuile">' + '<summary>' + tete + '<h2>' + rendre(x.carte.recto, true) + '</h2></summary><div class="meta">' + rendre(x.carte.verso, true) + '</div></details>';
        }
        return '<a class="tuile" href="' + x.lien + '">' + tete + '<h2>' + esc(x.titre).slice(0, 160) + '</h2><div class="meta">' + esc(extrait(x.texte, mots[0])) + '</div></a>';
      }).join('') + '</div>';
    }
    champ.oninput = chercher;
    chercher();
    setTimeout(function () { champ.focus(); }, 50);
  }

  // ---------- réglages ----------
  var ongletReg = 'general';
  function aide(t) { return '<button type="button" class="aide" data-aide="' + esc(t) + '" aria-label="' + esc(t) + '">?</button>'; }  // l'explication sort au survol ou au clic
  function rubrique(t, explication) { return '<h2 class="rubrique">' + t + (explication ? aide(explication) : '') + '</h2>'; }
  function attente(id) { return '<div class="contenu bilan" id="' + id + '"><p class="info">Chargement…</p></div>'; }
  function pageReglages() {
    entete('Réglages', true);
    var r = reglages();
    function nuancier(cle, titreN, liste) {
      return rubrique(titreN) + '<div class="nuancier">' + liste.map(function (a) {
        return '<button class="pastille-couleur' + (r[cle] === a[0] ? ' actif' : '') + '" data-couleur="' + cle + '" data-v="' + a[0] + '" style="background:' + a[0] + '" aria-label="' + a[1] + '" title="' + a[1] + '"></button>';
      }).join('') + '<label class="couleur-libre" title="Choisir une autre couleur"><input type="color" data-libre="' + cle + '" value="' + esc(r[cle]) + '"> Autre…</label></div>';
    }
    function choix(cle, options) {
      return '<div class="segment">' + options.map(function (o) {
        return '<button data-cle="' + cle + '" data-v="' + o[0] + '"' + (String(r[cle]) === String(o[0]) ? ' class="actif"' : '') + '>' + o[1] + '</button>';
      }).join('') + '</div>';
    }
    var pages = {
      general: (APPLI_PC ? rubrique('Semestre actuel', 'Les matières des autres semestres vont dans « Mes cours archivés ». « Int » : l’IA écrit en anglais et les textes s’affichent traduits.') +
          '<div id="reg-semestre" class="reg-semestre"></div>' +
          rubrique('Zoom de l’appli', 'Agrandit toute l’appli. Sur une note ou un PDF, Ctrl + molette agrandit seulement la feuille ou le PDF.') +
          '<div class="reg-zoom"><input type="range" id="reg-zoom" min="60" max="200" step="5" aria-label="Zoom de l’appli"><output id="reg-zoom-val"></output>' +
          '<button class="bouton second" id="reg-zoom-100">Remettre à 100 %</button></div>' : '') +
        rubrique('Flashcards', '« Écrire ma réponse » : tu tapes ta réponse avant de voir celle de la carte.') + choix('mode', [['retourner', 'Retourner la carte'], ['ecrire', 'Écrire ma réponse']]) +
        (APPLI_PC ? rubrique('Dossier de tes cours', 'Le dossier qui contient tes années (P1, P2…).') + attente('reg-dossier') :
          (BOITE ? rubrique('Jeton de ce téléphone', 'Il donne accès à tes cours et à tes événements. Il vient du QR code affiché sur ton PC.') + '<div class="contenu bilan">' +
            '<div class="champs-ligne"><input type="text" id="reg-jeton" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="github_pat_…" value="' + esc(lire(CLE_JETON, '')) + '"><button class="bouton second" id="reg-jeton-ok">Enregistrer et tester</button></div><p class="info" id="reg-jeton-msg"></p>' +
            (lire(CLE_JETON, '') ? '<div class="boutons"><button class="bouton second" id="reg-jeton-copier">Copier le jeton</button>' +
              aide('L’icône de l’écran d’accueil garde ses données à part de Safari : copie le jeton ici, ouvre l’icône, puis touche « Coller le jeton ».') + '</div>' : '') + '</div>' : '') +
          rubrique('Mettre le site sur l’écran d’accueil') + '<div class="contenu bilan"><p><strong>iPhone :</strong> dans Safari, Partager, puis « Sur l’écran d’accueil ».</p>' +
          '<p><strong>Android :</strong> dans Chrome, menu ⋮, puis « Ajouter à l’écran d’accueil ».</p></div>'),
      style: rubrique('Style', 'Choisir un style change aussi les couleurs. Tu peux les modifier ensuite.') + '<div class="themes">' + STYLES.map(function (s) {
        var actif = r.style === s[0];
        return '<button class="theme' + (actif ? ' actif' : '') + '" data-style-id="' + s[0] + '" aria-pressed="' + actif + '" style="background:' + s[2] + '">' +
          '<span class="theme-case" style="background:' + s[3] + '"><span class="theme-accent" style="background:' + s[4] + '"></span></span>' +
          '<span class="theme-nom" style="font-family:' + esc(s[5]) + ';color:' + (luminance(s[2]) > 0.4 ? '#1f2633' : '#e8ebf0') + '">' + s[1] + '</span></button>';
      }).join('') + '</div>' +
        rubrique('Taille du texte') + choix('taille', [[0.9, 'Petit'], [1, 'Normal'], [1.15, 'Grand'], [1.3, 'Très grand']]) +
        rubrique('Thème') + '<div class="themes">' + THEMES.map(function (t, i) {
        var actif = r.fond === t[1] && r.cases === t[2] && r.accent === t[3];
        return '<button class="theme' + (actif ? ' actif' : '') + '" data-theme-i="' + i + '" aria-pressed="' + actif + '" style="background:' + t[1] + '">' +
          '<span class="theme-case" style="background:' + t[2] + '"><span class="theme-accent" style="background:' + t[3] + '"></span></span>' +
          '<span class="theme-nom" style="color:' + (luminance(t[1]) > 0.4 ? '#1f2633' : '#e8ebf0') + '">' + t[0] + '</span></button>';
      }).join('') + '</div>' +
        nuancier('fond', 'Fond', FONDS) + nuancier('cases', 'Cases', CASES) + nuancier('accent', 'Couleur de l’appli', ACCENTS) +
        rubrique('Ambiance du fond') + choix('ambiance', AMBIANCES) +
        rubrique('Style des cartes') + choix('cartes', STYLES_CARTES) +
        rubrique('Effets légers', 'Petites animations quand une page s’ouvre ou quand la souris passe sur un bouton.') + choix('effets', [['1', 'Activés'], ['0', 'Désactivés']]),
      ia: rubrique('Claude', 'Sert au chat, aux fiches, aux QCM et aux corrections.') + attente('reg-claude') +
        rubrique('Gemini', 'Pour avoir une clé : aistudio.google.com, « Get API key ».') + attente('reg-gemini'),
      telephone: rubrique('Site du téléphone', '« Publier » envoie tes cours dans ton dépôt privé. Le téléphone se met à jour 1 à 2 minutes après. Ensuite, c’est automatique quand tes cours changent.') + attente('reg-site'),
      appli: rubrique('Version') + attente('reg-appli') +
        rubrique('Désinstaller', 'Tes cours et tes documents restent sur le PC.') +
        '<div class="contenu bilan"><div class="boutons"><button class="bouton danger" id="reg-desinstaller">Désinstaller l’appli</button></div></div>'
    };
    var onglets = [['general', 'Général'], ['style', 'Style']].concat(APPLI_PC ? [['ia', 'IA'], ['telephone', 'Téléphone'], ['appli', 'Appli']] : []);
    vue.innerHTML = '<nav class="onglets onglets-reg" aria-label="Catégories des réglages">' + onglets.map(function (o) {
      return '<button data-onglet-reg="' + o[0] + '"' + (o[0] === ongletReg ? ' class="actif" aria-current="true"' : '') + '>' + o[1] + '</button>';
    }).join('') + '</nav>' + pages[ongletReg];
    vue.querySelectorAll('[data-onglet-reg]').forEach(function (b) { b.onclick = function () { ongletReg = b.dataset.ongletReg; pageReglages(); }; });
    var cz = document.getElementById('reg-zoom');
    if (cz) {
      var zoomLu = function (z) { cz.value = z; document.getElementById('reg-zoom-val').textContent = z + ' %'; document.getElementById('reg-zoom-100').hidden = +z === 100; };
      zoomLu(Math.round(lire(CLE_ZOOM, 1) * 100));
      cz.oninput = function () { zoomLu(cz.value); };
      cz.onchange = function () { zoomer(cz.value / 100); };  // seulement au lâcher : sinon le curseur bouge sous la souris
      document.getElementById('reg-zoom-100').onclick = function () { zoomLu(100); zoomer(1); };
    }
    vue.querySelectorAll('.segment button').forEach(function (b) {
      b.onclick = function () {
        var v = b.dataset.v;
        changerReglage(b.dataset.cle, b.dataset.cle === 'taille' ? +v : v);
        pageReglages();
      };
    });
    vue.querySelectorAll('[data-theme-i]').forEach(function (b) {
      b.onclick = function () {
        var t = THEMES[+b.dataset.themeI], r2 = reglages();
        r2.fond = t[1]; r2.cases = t[2]; r2.accent = t[3];
        ecrire(CLE_REG, r2); appliquerReglages(); pageReglages();
      };
    });
    vue.querySelectorAll('[data-style-id]').forEach(function (b) {
      b.onclick = function () {
        var s = STYLES.filter(function (x) { return x[0] === b.dataset.styleId; })[0], r2 = reglages();
        r2.style = s[0]; r2.fond = s[2]; r2.cases = s[3]; r2.accent = s[4]; r2.ambiance = 'uni'; r2.cartes = 'plat';
        ecrire(CLE_REG, r2); appliquerReglages(); pageReglages();
      };
    });
    vue.querySelectorAll('[data-couleur]').forEach(function (b) { b.onclick = function () { changerReglage(b.dataset.couleur, b.dataset.v); pageReglages(); }; });
    vue.querySelectorAll('[data-libre]').forEach(function (inp) {
      inp.oninput = function () { changerReglage(inp.dataset.libre, inp.value); };
      inp.onchange = function () { pageReglages(); };
    });
    if (APPLI_PC) { reglageSemestre(); reglageDossier(); reglageSite(); reglageClaude(); reglageGemini(); reglageAppli(); reglageDesinstaller(); }
    var bc = document.getElementById('reg-jeton-copier');
    if (bc) bc.onclick = function () {
      var champ = document.getElementById('reg-jeton'), msg = document.getElementById('reg-jeton-msg');
      function copie() { champ.focus(); champ.select(); champ.setSelectionRange(0, 999); msg.textContent = document.execCommand && document.execCommand('copy') ? 'Jeton copié.' : 'Touche le champ, « Tout sélectionner », puis « Copier ».'; }
      (navigator.clipboard ? navigator.clipboard.writeText(lire(CLE_JETON, '')).then(function () { msg.textContent = 'Jeton copié.'; }) : Promise.reject()).catch(copie);
    };
    var bj = document.getElementById('reg-jeton-ok');
    if (bj) bj.onclick = function () {
      ecrire(CLE_JETON, document.getElementById('reg-jeton').value.trim());
      var msg = document.getElementById('reg-jeton-msg');
      if (!lire(CLE_JETON, '')) { msg.textContent = 'Jeton retiré.'; return; }
      msg.textContent = 'Test en cours…';
      github('').then(function () {
        msg.textContent = 'Le jeton voit la boîte : le + apparaît dans « À venir » à l’accueil.';
        chargerEvenementsBoite();
      }).catch(function (err) { msg.textContent = err.message; });
    };
  }
  // Attend que le serveur se coupe puis réponde de nouveau, et recharge la page (mise à jour, nouveau dossier des cours).
  function rechargerApresRelance() {
    var t0 = Date.now(), coupe = false;
    (function attendre() {
      fetch('/ping', { cache: 'no-store' })
        .then(function () { if (coupe || Date.now() - t0 > 180000) location.reload(); else setTimeout(attendre, 1000); })
        .catch(function () { coupe = true; setTimeout(attendre, 1000); });
    })();
  }
  // Dossier des cours (celui qui contient P1, P2…, ex. CoursMyStudies) : gardé sur ce PC ; le serveur se relance dessus.
  // Semestre actuel : les matières des autres semestres vont dans « Mes cours archivés », et le téléphone ne propose que celles-ci.
  function reglageSemestre() {
    var z = document.getElementById('reg-semestre');
    if (!z) return;
    fetch('/api/dossier').then(function (r) { return r.json(); }).then(function (k) {
      var opts = ANNEES.map(function (a) {
        return semestresDe(a).map(function (s) { return '<option value="' + s + '"' + (s === k.semestre ? ' selected' : '') + '>' + s + ' · ' + esc(a) + '</option>'; }).join('');
      }).join('');
      z.innerHTML = '<div class="champs-ligne"><select class="aj-sem-choix" id="sem-actuel" aria-label="Semestre actuel">' + (k.semestre ? '' : '<option value="" selected hidden>Choisir…</option>') + opts + '</select>' +
        // Int : tout ce que Claude et Gemini écrivent (chat, fiches, cartes, QCM, transcriptions, .md) est en anglais, et les textes s'affichent traduits.
        '<select class="aj-sem-choix" id="langue" aria-label="Langue"><option value="">Classique</option><option value="int"' + (k.anglais ? ' selected' : '') + '>Int</option></select></div>';
      var sel = document.getElementById('sem-actuel'), lg = document.getElementById('langue');
      lg.onchange = function () {
        var en = lg.value === 'int';
        fetch('/api/dossier', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anglais: en }) })
          .then(function (r) { return r.json(); }).then(function (j) { if (!j.ok) throw new Error(j.erreur); MODE_INT = en; })
          .catch(function (e) { bandeauClaude(esc(e.message), 5000); lg.value = MODE_INT ? 'int' : ''; });
      };
      sel.onchange = function () {
        sel.disabled = true;
        fetch('/api/dossier', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ semestre: sel.value }) })
          .then(function (r) { return r.json(); }).then(function (j) {
            if (!j.ok) throw new Error(j.erreur);
            k.semestre = j.semestre; rechargerDonnees();
          }).catch(function (e) { bandeauClaude(esc(e.message), 5000); sel.value = k.semestre || ''; })
          .then(function () { sel.disabled = false; });
      };
    });
  }
  function reglageDossier() {
    var z = document.getElementById('reg-dossier');
    if (!z) return;
    function poster(corps) {
      return fetch('/api/dossier', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
        .then(function (r) { return r.json(); }).then(function (j) { if (!j.ok) throw new Error(j.erreur); return j; });
    }
    fetch('/api/dossier').then(function (r) { return r.json(); }).then(function (k) {
      z.innerHTML = '<div class="champs-ligne"><input type="text" id="dos-chemin" spellcheck="false" aria-label="Dossier de tes cours" value="' + esc(k.racine) + '"' + (k.force ? ' disabled' : '') + '>' +
        '<button class="bouton second" id="dos-parcourir"' + (k.force ? ' disabled' : '') + '>Parcourir…</button></div>' +
        '<div class="boutons"><button class="bouton second" id="dos-ok"' + (k.force ? ' disabled' : '') + '>Utiliser ce dossier</button></div>' +
        '<p class="info" id="dos-msg">' + (k.force ? 'Dossier imposé au lancement (MYSTUDIES_RACINE).' : '') + '</p>' +
        '<label class="champ">Ton prénom<div class="champs-ligne"><input type="text" id="dos-prenom" maxlength="40" value="' + esc(k.prenom || '') + '"><button class="bouton second" id="dos-prenom-ok">Enregistrer</button></div></label>';
      document.getElementById('dos-prenom-ok').onclick = function () {
        poster({ prenom: document.getElementById('dos-prenom').value }).then(function () { msg.textContent = 'Prénom enregistré.'; rechargerDonnees(); })
          .catch(function (e) { msg.textContent = e.message; });
      };
      var inp = document.getElementById('dos-chemin'), msg = document.getElementById('dos-msg');
      document.getElementById('dos-parcourir').onclick = function () {
        msg.textContent = 'Une fenêtre Windows s’ouvre pour choisir le dossier…';
        poster({ choisir: true }).then(function (j) { if (j.chemin) inp.value = j.chemin; msg.textContent = j.chemin ? 'Clique « Utiliser ce dossier » pour confirmer.' : ''; })
          .catch(function (e) { msg.textContent = e.message; });
      };
      document.getElementById('dos-ok').onclick = function () {
        var b = this, v = inp.value.trim();
        if (!v || v === k.racine) { msg.textContent = 'C’est déjà ce dossier.'; return; }
        b.disabled = true;
        poster({ racine: v }).then(function (j) {
          if (j.relance) { msg.textContent = 'Dossier changé. L’appli se relance dessus…'; rechargerApresRelance(); }
          else msg.textContent = 'Dossier gardé : il servira au prochain lancement de l’appli.';
        }).catch(function (e) { b.disabled = false; msg.textContent = e.message; });
      };
    });
  }
  // Désinstaller : le serveur lance desinstaller.ps1 (copié hors du dossier de l'appli), qui ne touche jamais aux cours.
  function reglageDesinstaller() {
    var b = document.getElementById('reg-desinstaller');
    if (!b) return;
    b.onclick = function () {
      if (!confirm('Désinstaller MyStudies de ce PC ?\n\nL’appli, ses icônes et son serveur seront enlevés. Tes cours et tes documents restent sur le PC.\n\nPour la remettre : relance MyStudies-Setup.exe.')) return;
      b.disabled = true; b.textContent = 'Désinstallation…';
      fetch('/api/desinstaller', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j.ok) throw new Error(j.erreur);
          vue.innerHTML = '<p class="vide">MyStudies se désinstalle. La fenêtre va se fermer. Tes cours et tes documents restent sur le PC.</p>';
        })
        .catch(function (err) { b.disabled = false; b.textContent = 'Désinstaller l’appli'; alert(err.message); });
    };
  }
  // Jeton du téléphone : page GitHub pré-remplie (sans expiration, Contents en écriture) ; le dépôt mystudies-boite se choisit à la main.
  var LIEN_JETON = 'https://github.com/settings/personal-access-tokens/new?name=MyStudies+telephone&description=' +
    encodeURIComponent('Boîte mystudies-boite : événements ajoutés depuis le téléphone') + '&expires_in=none&contents=write';
  // Le jeton passe au téléphone dans le QR code (après #, jamais envoyé à un serveur) ; le PC ne le garde pas.
  // ---------- téléphone : questions de dernière minute sur les chapitres cochés (Gemini, clé lue dans le dépôt privé avec le jeton) ----------
  var API_GEMINI = 'https://generativelanguage.googleapis.com/v1beta', CLE_IA = 'mystudies-cle-ia', CLE_TEL = 'mystudies-tel-chapitres';
  var SYSTEME_TEL = 'Tu aides un étudiant qui révise à la dernière minute, juste avant un contrôle. Réponds en français, court et direct (quelques phrases ou une liste), ' +
    'sans introduction. Appuie-toi UNIQUEMENT sur le cours fourni ci-dessous ; cite le document entre crochets, ex. [Fiche : Chapitre 2]. ' +
    'Formules en LaTeX ($…$). Si la réponse n’est pas dans ce cours, dis-le franchement au lieu d’inventer.';
  var tel = { m: null, chaps: {}, histo: [], envoi: false, boite: null };
  function cleIA(neuve) {
    var c = neuve ? '' : lire(CLE_IA, '');
    if (c) return Promise.resolve(c);
    if (!BOITE || !lire(CLE_JETON, '')) return Promise.reject(new Error('Il faut d’abord le jeton du téléphone (QR code du PC).'));
    return github('/contents/cle-ia.json?ref=cours', { headers: { Accept: 'application/vnd.github.raw+json' } }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.cle) throw new Error('vide');
      ecrire(CLE_IA, j.cle);
      return j.cle;
    }).catch(function () { throw new Error('Pas de clé Gemini sur ce téléphone : sur le PC, mets-la dans Réglages (Gemini), puis publie pour le téléphone.'); });
  }
  function modelesTel(cle) {
    var c = lire('mystudies-modeles-ia', null);
    if (c && c.cle === cle.slice(-8) && Date.now() - c.t < 7 * 864e5) return Promise.resolve(c.l);
    return fetch(API_GEMINI + '/models?pageSize=200', { headers: { 'x-goog-api-key': cle } }).then(function (r) {
      if (!r.ok) { if (r.status === 400 || r.status === 403) ecrire(CLE_IA, ''); throw new Error(r.status === 400 || r.status === 403 ? 'Google refuse la clé : republie depuis le PC après l’avoir mise à jour.' : 'Google a répondu ' + r.status + '.'); }
      return r.json();
    }).then(function (j) {
      var ver = function (n) { return parseFloat((/gemini-(\d+(?:\.\d+)?)/.exec(n) || [0, 0])[1]); }, lite = function (n) { return /lite/.test(n) ? 1 : 0; };
      var l = (j.models || []).filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; })
        .map(function (m) { return m.name.replace(/^models\//, ''); })
        .filter(function (n) { return /^gemini/.test(n) && /flash/.test(n) && !/tts|image|embedding|live|audio|robotics|computer|transcribe|omni|nano|banana|preview|exp|latest|-\d{3}$/.test(n); })
        .sort(function (a, b) { return lite(a) - lite(b) || ver(b) - ver(a); }).slice(0, 4);
      if (!l.length) throw new Error('Aucun modèle Gemini utilisable avec cette clé.');
      ecrire('mystudies-modeles-ia', { cle: cle.slice(-8), t: Date.now(), l: l });
      return l;
    });
  }
  // Ce que Gemini lit : fiches, résumés, notes transcrites et exercices des chapitres cochés (le texte des cours du prof n'est pas sur le téléphone).
  function texteChapitresTel(m, ids) {
    var out = [], taille = 0;
    chapitresDe(m).filter(function (c) { return ids[c.id]; }).forEach(function (c) {
      var docs = [];
      c.mes.forEach(function (it) { docs.push(['Mes notes', m.mesCours[it.k]]); });
      c.fiches.forEach(function (it) { docs.push([it.g === 'resumes' ? 'Résumé' : it.g === 'copies' ? 'Copie modèle' : 'Fiche', m[it.g][it.k]]); });
      c.exos.forEach(function (it) { docs.push(['Exercice', m.exercices[it.k]]); });
      c.parties.forEach(function (p) { var t = p.texte && tel.textes && tel.textes[p.texte]; if (t) docs.push(['Cours du prof', { titre: (m.cours[p.cours] || {}).titre + (p.seul ? '' : ' — ' + p.titre), md: t }]); });
      docs.forEach(function (x) {
        var d = x[1], md = d && d.md ? d.md.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() : '';
        if (!md) return;
        var t = '### [' + x[0] + ' : ' + d.titre + '] (chapitre : ' + c.titre + ')\n' + md;
        if (taille + t.length > 350000) return;
        taille += t.length;
        out.push(t);
      });
    });
    return out.join('\n\n');
  }
  function appelGemini(cle, modeles, corps, i) {
    var modele = modeles[i], essaiSans = false;
    function essayer(avecReflexion) {
      var c = Object.assign({}, corps, { generationConfig: Object.assign({ temperature: 0.3 }, avecReflexion ? { thinkingConfig: { thinkingBudget: 0 } } : {}) });
      var ctl = new AbortController(), minuterie = setTimeout(function () { ctl.abort(); }, 60000);
      return fetch(API_GEMINI + '/models/' + modele + ':generateContent', { method: 'POST', signal: ctl.signal, headers: { 'x-goog-api-key': cle, 'Content-Type': 'application/json' }, body: JSON.stringify(c) })
        .then(function (r) { clearTimeout(minuterie); return r.json().then(function (j) { return { r: r, j: j }; }); }, function (e) { clearTimeout(minuterie); throw e; });
    }
    return essayer(/flash/.test(modele)).then(function (x) {
      var msg = ((x.j.error || {}).message || '').toLowerCase();
      if (!x.r.ok && x.r.status === 400 && /think/.test(msg)) return essayer(false);  // ce modèle refuse le réglage : sans
      return x;
    }).then(function (x) {
      if (x.r.ok) {
        var cand = (x.j.candidates || [{}])[0], t = ((cand.content || {}).parts || []).map(function (p) { return p.text || ''; }).join('').trim();
        if (!t) throw new Error('Réponse vide de Gemini (' + (cand.finishReason || (x.j.promptFeedback || {}).blockReason || '?') + ').');
        tel.bon = modele;  // les questions suivantes commencent par le modèle qui répond
        return { texte: t, modele: modele };
      }
      if ((x.r.status === 400 || x.r.status === 403) && /api key|api_key/.test(JSON.stringify(x.j).toLowerCase())) { ecrire(CLE_IA, ''); throw new Error('Google refuse la clé : republie depuis le PC après l’avoir mise à jour.'); }
      var suivant = i + 1 < modeles.length;
      if (suivant && (x.r.status === 429 || x.r.status === 404 || x.r.status >= 500)) return appelGemini(cle, modeles, corps, i + 1);  // quota fini ou panne : modèle suivant
      throw new Error(x.r.status === 429 ? 'Quota gratuit de Gemini atteint : réessaie dans quelques minutes (ou demain).' : 'Gemini a répondu une erreur (' + x.r.status + ').');
    }, function (e) {
      if (i + 1 < modeles.length) return appelGemini(cle, modeles, corps, i + 1);
      throw new Error(e && e.name === 'AbortError' ? 'Gemini ne répond pas : réessaie.' : 'Pas de connexion à Google.');
    });
  }
  function fenetreTel() {
    var f = document.getElementById('fenetre-tel');
    if (f) return f;
    f = document.createElement('dialog');
    f.id = 'fenetre-tel';
    f.innerHTML = '<div class="tel-haut"><strong>Questions sur le cours</strong><select id="tel-m" aria-label="Matière"></select><button class="icone" id="tel-fermer" aria-label="Fermer">✕</button></div>' +
      '<details id="tel-chaps"><summary id="tel-resume">Chapitres</summary><div id="tel-liste"></div></details>' +
      '<div id="tel-msgs" aria-live="polite"></div>' +
      '<form id="tel-form"><textarea id="tel-q" rows="2" placeholder="Ex. rappelle-moi la définition d’un sous-espace…"></textarea><button class="bouton" id="tel-envoyer">Envoyer</button></form>' +
      '<p class="info" id="tel-pied">Réponses de Gemini d’après tes fiches, résumés et notes : vérifie l’essentiel avec ton cours.</p>';
    document.body.appendChild(f);
    f.querySelector('#tel-fermer').onclick = function () { f.close(); };
    f.querySelector('#tel-m').onchange = function () { choisirMatiereTel(matiere(this.value)); };
    f.querySelector('#tel-form').onsubmit = function (e) { e.preventDefault(); envoyerTel(); };
    f.querySelector('#tel-q').onkeydown = function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); envoyerTel(); } };
    f.querySelector('#tel-liste').onchange = function (e) {
      var c = e.target.closest('input[data-tel-chap]');
      if (!c) return;
      if (c.dataset.telChap === '*') chapitresDe(tel.m).forEach(function (x) { tel.chaps[x.id] = c.checked; });
      else tel.chaps[c.dataset.telChap] = c.checked;
      var tous = lire(CLE_TEL, {}); tous[tel.m.id] = Object.keys(tel.chaps).filter(function (k) { return tel.chaps[k]; }); ecrire(CLE_TEL, tous);
      dessinerChapitresTel();
    };
    return f;
  }
  function dessinerChapitresTel() {
    var chaps = chapitresDe(tel.m), n = chaps.filter(function (c) { return tel.chaps[c.id]; }).length;
    document.getElementById('tel-resume').textContent = n ? n + ' chapitre' + (n > 1 ? 's' : '') + ' coché' + (n > 1 ? 's' : '') : 'Choisis les chapitres';
    document.getElementById('tel-liste').innerHTML = '<label class="tel-chap"><input type="checkbox" data-tel-chap="*"' + (n === chaps.length && n ? ' checked' : '') + '> Tout</label>' +
      chaps.map(function (c) { return '<label class="tel-chap"><input type="checkbox" data-tel-chap="' + esc(c.id) + '"' + (tel.chaps[c.id] ? ' checked' : '') + '> ' + esc(c.titre) + '</label>'; }).join('');
  }
  function choisirMatiereTel(m) {
    tel.m = m; tel.histo = []; tel.chaps = {};
    (lire(CLE_TEL, {})[m.id] || []).forEach(function (id) { tel.chaps[id] = true; });
    document.getElementById('tel-msgs').innerHTML = '';
    dessinerChapitresTel();
    document.getElementById('tel-chaps').open = !Object.keys(tel.chaps).length;
  }
  function bulleTel(role, html) {
    var d = document.createElement('div');
    d.className = 'tel-msg ' + role;
    d.innerHTML = html;
    var z = document.getElementById('tel-msgs');
    z.appendChild(d);
    z.scrollTop = z.scrollHeight;
    return d;
  }
  function ouvrirTel() {
    var f = fenetreTel(), liste = rangees();
    if (!liste.length) return;
    var courante = matiereDePage() || matiere(lire(CLE_DERNIERE, '')) || liste[0];
    f.querySelector('#tel-m').innerHTML = liste.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x === courante ? ' selected' : '') + '>' + esc(x.nom) + '</option>'; }).join('');
    if (!tel.m || tel.m.id !== courante.id) choisirMatiereTel(courante);
    if (!f.open) f.showModal();
    f.querySelector('#tel-q').focus();
  }
  // Textes des cours (PDF, PowerPoint…) des chapitres cochés : un fichier .md par chapitre dans le dépôt privé, lu seulement quand on pose une question.
  function chargerTextesTel(m, ids) {
    tel.textes = tel.textes || {};
    var aLire = [];
    chapitresDe(m).filter(function (c) { return ids[c.id]; }).forEach(function (c) {
      c.parties.forEach(function (p) { if (p.texte && tel.textes[p.texte] === undefined && aLire.indexOf(p.texte) < 0) aLire.push(p.texte); });
    });
    return Promise.all(aLire.map(function (rel) {
      return octetsFichier(rel).then(function (b) { tel.textes[rel] = new TextDecoder('utf-8').decode(b); }).catch(function () { tel.textes[rel] = ''; });
    }));
  }
  function envoyerTel() {
    var q = document.getElementById('tel-q'), question = q.value.trim(), m = tel.m;
    if (!question || tel.envoi) return;
    if (!BOITE) return bulleTel('claude', '<p class="erreur">Cette fonction demande le site privé (jeton du téléphone).</p>');
    if (!Object.keys(tel.chaps).some(function (k) { return tel.chaps[k]; })) { document.getElementById('tel-chaps').open = true; return bulleTel('claude', '<p class="info">Coche d’abord un ou plusieurs chapitres.</p>'); }
    tel.envoi = true;
    document.getElementById('tel-envoyer').disabled = true;
    var att = null;
    chargerTextesTel(m, tel.chaps).then(function () {
      var ctx = texteChapitresTel(m, tel.chaps);
      if (!ctx) { tel.envoi = false; document.getElementById('tel-envoyer').disabled = false; return bulleTel('claude', '<p class="info">Ces chapitres n’ont ni cours, ni fiche, ni résumé, ni notes transcrites sur le téléphone : coche-en d’autres.</p>'); }
      q.value = '';
      bulleTel('moi', esc(question).replace(/\n/g, '<br>'));
      att = bulleTel('claude', '<p class="info">Gemini réfléchit…</p>');
      var corps = { system_instruction: { parts: [{ text: SYSTEME_TEL + '\n\nMatière : ' + m.nom + '\n\nCOURS :\n' + ctx }] },
        contents: tel.histo.slice(-8).concat([{ role: 'user', parts: [{ text: question }] }]) };
      return cleIA().then(function (cle) { return modelesTel(cle).then(function (l) { if (tel.bon && l.indexOf(tel.bon) > 0) l = [tel.bon].concat(l.filter(function (x) { return x !== tel.bon; })); return appelGemini(cle, l, corps, 0); }); }).then(function (r) {
        tel.histo.push({ role: 'user', parts: [{ text: question }] }, { role: 'model', parts: [{ text: r.texte }] });
        att.innerHTML = rendre(r.texte);
        diagrammes(att);
      });
    }).catch(function (e) { if (att) att.innerHTML = '<p class="erreur">' + esc(e.message) + '</p>'; })
      .then(function () { tel.envoi = false; document.getElementById('tel-envoyer').disabled = false; document.getElementById('tel-msgs').scrollTop = 1e9; });
  }
  function qrJeton(url, jeton, zone) {
    if (!/^github_pat_\w{20,}$/.test(jeton)) { zone.innerHTML = '<p class="info">Colle le jeton complet (il commence par github_pat_).</p>'; return; }
    charger('vendor/qrcode.js').then(function () {
      var q = qrcode(0, 'M');
      q.addData(url + '#jeton=' + encodeURIComponent(jeton));
      q.make();
      zone.innerHTML = '<div class="qr">' + q.createSvgTag({ cellSize: 4, margin: 4, scalable: true }) + '</div>' +
        '<p class="info">Scanne-le avec l’appareil photo du téléphone.</p>' +
        '<div class="boutons"><button class="bouton second" id="tel-lien">Copier le lien de connexion</button>' +
        aide('Le même lien que le QR code, à ouvrir sur le téléphone. Il contient ton jeton : ne le partage pas.') + '</div>';
      document.getElementById('tel-lien').onclick = function () {
        var b = this;
        (navigator.clipboard ? navigator.clipboard.writeText(url + '#jeton=' + encodeURIComponent(jeton)) : Promise.reject())
          .then(function () { b.textContent = 'Lien copié'; }).catch(function () { b.textContent = 'Copie impossible'; });
      };
    }).catch(function () { zone.innerHTML = '<p class="info">Le générateur de QR code n’a pas pu se charger.</p>'; });
  }
  // Publier : le site public (téléphone, amis) est refait avec la même interface, sans les documents privés.
  function reglageSite() {
    var z = document.getElementById('reg-site');
    if (!z) return;
    fetch('/api/site').then(function (r) { return r.json(); }).then(function (c) {
      var enCours = c.etat === 'en-cours';
      z.innerHTML = (c.url ? '<p><a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.url) + '</a></p>' : '') +
        '<p class="info">' + (c.maj ? 'Publié le ' + esc(c.maj) : 'Jamais publié') + '</p>' +
        (c.etat === 'erreur' ? '<div class="bandeau urgent">Pas publié : ' + esc(c.message) + '</div>' : '') +
        '<div class="boutons"><button class="bouton" id="reg-publier">' + (enCours ? 'Publication…' : 'Publier') + '</button></div>' +
        (c.url ? '<h3>Connecter un téléphone' + aide('1. Sur GitHub, choisis « Only select repositories », puis mystudies-boite, puis « Generate token », et copie le jeton. 2. Colle-le ici et scanne le QR code avec le téléphone.') + '</h3>' +
          '<div class="boutons"><a class="bouton second" href="' + LIEN_JETON + '" target="_blank" rel="noopener">1. Créer le jeton sur GitHub</a></div>' +
          '<div class="champs-ligne"><input type="password" id="tel-jeton" autocomplete="off" spellcheck="false" placeholder="github_pat_…" aria-label="Jeton GitHub du téléphone">' +
          '<button class="bouton second" id="tel-qr">2. Afficher le QR code</button></div><div id="tel-qr-zone"></div>' : '');
      if (c.url) document.getElementById('tel-qr').onclick = function () {
        var jeton = document.getElementById('tel-jeton').value.trim(), zone = document.getElementById('tel-qr-zone');
        if (!/^github_pat_\w{20,}$/.test(jeton)) { qrJeton(c.url, jeton, zone); return; }  // message « colle le jeton complet »
        // Le QR code n'apparaît qu'une fois le site du téléphone publié : scanné trop tôt, il ouvrirait une ancienne version.
        var bq = document.getElementById('tel-qr');
        bq.disabled = true;
        zone.innerHTML = '<div class="prep" role="status"><span class="roue" aria-hidden="true"></span><span>Préparation de l’appli pour téléphone… (environ une minute)</span></div>';
        function fini(html) { var b2 = document.getElementById('tel-qr'); if (b2) b2.disabled = false; var z = document.getElementById('tel-qr-zone'); if (z && html !== null) z.innerHTML = html; }
        fetch('/api/publier', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(function (r) { return r.status === 409 || r.ok ? 0 : Promise.reject(); }).then(function () {
          (function suivre(n) {  // la publication peut durer plusieurs minutes la première fois (cours envoyés dans le dépôt privé)
            fetch('/api/site').then(function (r) { return r.json(); }).then(function (st) {
              var z = document.getElementById('tel-qr-zone');
              if (!z) return;  // la page des réglages a été quittée
              if (st.etat === 'en-cours' && n < 300) { setTimeout(function () { suivre(n + 1); }, 3000); return; }
              if (st.etat === 'erreur') { fini('<div class="bandeau urgent"><strong>Site pas publié.</strong><br>' + esc(st.message || '') + '</div>'); return; }
              fini(null);
              qrJeton(c.url, jeton, z);
            }).catch(function () { fini('<div class="bandeau urgent">Le PC ne répond plus : réessaie.</div>'); });
          })(0);
        }).catch(function () { fini('<div class="bandeau urgent">Publication impossible : le PC ne répond pas.</div>'); });
      };
      var b = document.getElementById('reg-publier');
      b.disabled = enCours;
      if (enCours) setTimeout(reglageSite, 3000);
      b.onclick = function () {
        fetch('/api/publier', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(reglageSite);
      };
    });
  }
  // Clé Google AI Studio : gardée sur ce PC (pas dans OneDrive ni sur GitHub) ; l'appli n'en revoit que les 4 derniers caractères.
  function reglageGemini() {
    var z = document.getElementById('reg-gemini');
    if (!z) return;
    function poster(corps) {
      return fetch('/api/gemini', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
        .then(function (r) { return r.json(); }).then(function (j) { if (!j.ok) throw new Error(j.erreur); return j; });
    }
    function afficher(g, msg) {
      etatIA = g;
      z.innerHTML = '<p>Transcrire mes manuscrits avec :</p><div class="segment">' + [['claude', 'Claude'], ['gemini', 'Gemini']].map(function (x) {
        return '<button data-moteur-reg="' + x[0] + '"' + (g.moteur === x[0] ? ' class="actif"' : '') + (x[0] === 'gemini' && !g.configuree ? ' disabled title="Ajoute d’abord ta clé ci-dessous"' : '') + '>' + x[1] + '</button>';
      }).join('') + '</div>' +
        (g.configuree ? '<p>Clé enregistrée (…' + esc(g.fin) + ').</p><label class="champ">Modèle<select id="gm-modele">' + g.modeles.map(function (x) {
          return '<option' + (x === g.modele ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></label>' : '') +
        '<label class="champ">' + (g.configuree ? 'Remplacer la clé' : 'Ta clé') +
        '<input type="password" id="gm-cle" autocomplete="off" spellcheck="false" placeholder="AIza…"></label>' +
        '<div class="boutons"><button class="bouton second" id="gm-ok">Enregistrer et tester</button>' + (g.configuree ? '<button class="bouton second" id="gm-effacer">Effacer la clé</button>' : '') + '</div>' +
        '<p class="info" id="gm-msg">' + esc(msg || '') + '</p>';
      z.querySelectorAll('[data-moteur-reg]').forEach(function (b) {
        b.onclick = function () { poster({ moteur: b.dataset.moteurReg }).then(function (j) { afficher(j); }).catch(function (e) { afficher(g, e.message); }); };
      });
      var sel = document.getElementById('gm-modele');
      if (sel) sel.onchange = function () { poster({ modele: sel.value }).then(function (j) { afficher(j); }).catch(function (e) { afficher(g, e.message); }); };
      document.getElementById('gm-ok').onclick = function () {
        var cle = document.getElementById('gm-cle').value.trim();
        if (!cle) return;
        document.getElementById('gm-msg').textContent = 'Test de la clé…';
        poster({ cle: cle }).then(function (j) { afficher(j, 'Clé bonne : ' + j.modeles.length + ' modèles disponibles.'); }).catch(function (e) { afficher(g, e.message); });
      };
      var bx = document.getElementById('gm-effacer');
      if (bx) bx.onclick = function () { if (confirm('Effacer la clé Gemini de ce PC ?')) poster({ effacer: true }).then(function (j) { afficher(j, 'Clé effacée.'); }); };
    }
    fetch('/api/gemini').then(function (r) { return r.json(); }).then(function (g) { afficher(g); });
  }
  // Connexion au compte Claude (utile pour un nouvel utilisateur : la fenêtre de connexion de Claude Code s'ouvre).
  function reglageClaude() {
    var z = document.getElementById('reg-claude');
    if (!z) return;
    fetch('/api/claude/etat').then(function (r) { return r.json(); }).then(function (k) {
      z.innerHTML = '<p>' + (k.connecte ? 'Connecté à ton compte.' : 'Pas connecté.') + '</p>' +
        '<div class="boutons"><button class="bouton second" id="reg-claude-co">' + (k.connecte ? 'Changer de compte' : 'Me connecter à Claude') + '</button></div><p class="info" id="reg-claude-msg"></p>';
      document.getElementById('reg-claude-co').onclick = function () {
        fetch('/api/claude/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(function () {
          document.getElementById('reg-claude-msg').textContent = 'Connecte-toi dans la fenêtre qui s’ouvre, puis rouvre Réglages.';
        });
      };
    });
  }
  function reglageAppli() {
    var z = document.getElementById('reg-appli');
    if (!z) return;
    fetch('/api/appli').then(function (r) { return r.json(); }).then(function (a) {
      z.innerHTML = '<p class="info">' + esc(a.version || '?') + (a.date ? ' du ' + esc(a.date) : '') + '</p>' +
        '<div class="boutons"><button class="bouton second" id="reg-maj">Mettre à jour l’appli</button></div>';
      document.getElementById('reg-maj').onclick = function () {
        var b = this;
        b.disabled = true; b.textContent = 'Mise à jour…';
        fetch('/api/mise-a-jour', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (!j.ok) throw new Error(j.erreur);
            rechargerApresRelance();  // l'installateur coupe le pont puis le relance
          })
          .catch(function (err) { b.disabled = false; b.textContent = 'Mettre à jour l’appli'; alert(err.message); });
      };
    });
  }

  // ---------- Claude dans l'appli : un panneau à droite (chapitres cochés, conversations gardées) ----------
  var panneau = document.getElementById('panneau-claude');
  var pcMessages = document.getElementById('pc-messages'), pcConv = document.getElementById('pc-conv'), pcMatiere = document.getElementById('pc-matiere');
  var pcChap = document.getElementById('pc-chapitres'), pcResume = document.getElementById('pc-resume'), pcTexte = document.getElementById('pc-texte'), pcInfo = document.getElementById('pc-info');
  var pc = { m: null, conv: '', cles: [], enCours: false, estimations: {}, messages: 0 };
  function suivreTache(tid, surEvenement) {
    return new Promise(function (ok) {
      var n = 0;
      (function tour() {
        fetch('/api/taches/' + tid + '?depuis=' + n).then(function (r) { return r.json(); }).then(function (j) {
          n = j.n;
          j.evenements.forEach(surEvenement);
          if (j.etat === 'en-cours') setTimeout(tour, 700); else ok(j.etat);
        }).catch(function () { setTimeout(tour, 2000); });
      })();
    });
  }
  function ouvrirClaude() {
    panneau.hidden = false;
    document.body.classList.add('avec-claude');
    var m = contexteClaude.m || pc.m || rangees()[0];
    pcMatiere.innerHTML = rangees().map(function (x) { return '<option value="' + x.id + '"' + (x === m ? ' selected' : '') + '>' + esc(x.nom) + '</option>'; }).join('');
    verifierConnexion();
    setTimeout(function () { pcTexte.focus(); }, 50);
    return m ? choisirMatiereClaude(m, contexteClaude) : Promise.resolve();
  }
  function rangees() { return D.matieres.slice().sort(function (a, b) { return a.chemin.localeCompare(b.chemin, 'fr', { numeric: true }); }); }
  document.getElementById('pc-fermer').onclick = function () { panneau.hidden = true; document.body.classList.remove('avec-claude'); };
  pcMatiere.onchange = function () { choisirMatiereClaude(matiere(pcMatiere.value), null); };
  function choisirMatiereClaude(m, ctx) {
    pc.m = m; pc.conv = '';
    return fetch('/api/claude/conversations?m=' + encodeURIComponent(m.chemin)).then(function (r) { return r.json(); }).then(function (j) {
      pcConv.innerHTML = '<option value="">Nouvelle conversation</option>' + (j.conversations || []).map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.titre || c.id) + '</option>';
      }).join('');
      // Ouvert depuis un cours : ses chapitres (aux pages vues) ; sinon ce qui était coché la dernière fois (_selection.json).
      var chaps = chapitresDe(m);
      pc.cles = ctx && ctx.cours ? [].concat.apply([], chaps.map(function (c) {
        return c.parties.filter(function (p) {
          return m.cours[p.cours] === ctx.cours && (!ctx.pages.length || ctx.pages.some(function (n) { return n >= p.debut && n <= p.fin; }));
        }).map(function (p) { return p.id; });
      })) : (j.selection || []);
      dessinerChapitres();
      afficherConversation('');
    });
  }
  function dessinerChapitres() {
    // Un chapitre sans cours du prof compte aussi : Claude lit alors mes notes transcrites.
    var chaps = chapitresDe(pc.m).filter(function (c) { return c.cles.length || c.mes.length; });
    pcChap.innerHTML = chaps.map(function (c, i) {
      var coche = c.cles.some(function (k) { return pc.cles.indexOf(k) >= 0; });
      return '<label class="case"><input type="checkbox" data-i="' + i + '"' + (coche ? ' checked' : '') + (c.cles.length ? '' : ' disabled') + '> ' + esc(c.titre) +
        (c.cles.length ? '' : ' <span class="meta">(transcris d’abord tes notes)</span>') + '</label>';
    }).join('') || '<p class="info">Pas encore de chapitre dans cette matière.</p>';
    pcChap.querySelectorAll('input').forEach(function (inp) {
      inp.onchange = function () {
        var ids = chaps[+inp.dataset.i].cles;
        pc.cles = pc.cles.filter(function (k) { return ids.indexOf(k) < 0; }).concat(inp.checked ? ids : []);
        dessinerChapitres();
      };
    });
    var n = chaps.filter(function (c) { return c.cles.some(function (k) { return pc.cles.indexOf(k) >= 0; }); }).length;
    pcResume.textContent = n ? 'Chapitres : ' + n + ' coché' + (n > 1 ? 's' : '') : 'Aucun chapitre coché (tout le cours)';
  }
  pcConv.onchange = function () { afficherConversation(pcConv.value); };
  function bulle(role, texte, cout) {
    var d = document.createElement('div');
    d.className = 'pc-msg ' + role;
    d.innerHTML = role === 'moi' ? esc(texte).replace(/\n/g, '<br>') : '<div class="contenu-claude">' + lierRefs(rendre(texte), pc.m) + '</div>';
    pcMessages.appendChild(d);
    if (role !== 'moi') diagrammes(d);
    pcMessages.scrollTop = pcMessages.scrollHeight;
    return d;
  }
  function afficherConversation(id) {
    pc.conv = id;
    pcMessages.innerHTML = '';
    pc.messages = 0;
    if (!id) {
      pcMessages.innerHTML = '<div class="pc-depart"><button class="bouton" data-pc-act="prof">Mode Prof</button>' +
        '<button class="bouton second" data-pc-act="ressource">Générer un schéma</button><button class="bouton second" data-pc-act="formules">Fiche de formules</button></div>' +
        '';
      pcMessages.querySelectorAll('[data-pc-act]').forEach(function (b) { b.onclick = function () { if (b.dataset.pcAct === 'formules') dialogueFormules(matiere(pcMatiere.value) || rangees()[0]); else preparerAction(b.dataset.pcAct); }; });
      majInfo();
      afficherConnexion();
      return;
    }
    fetch('/api/claude/conversation?m=' + encodeURIComponent(pc.m.chemin) + '&id=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (c) {
      (c.messages || []).forEach(function (x) { bulle(x.role, x.texte, x.cout); });
      pc.messages = (c.messages || []).length;
      majInfo();
    });
  }
  function majInfo() { pcInfo.textContent = ''; }
  function verifierConnexion() {
    fetch('/api/claude/etat').then(function (r) { return r.json(); }).then(function (j) {
      pc.estimations = j.estimations || {};
      pc.connecte = j.connecte;
      majInfo();
      afficherConnexion();
    });
  }
  function afficherConnexion() {
      if (pc.connecte !== false) return;
      pcMessages.innerHTML = '<div class="bandeau"><strong>Claude n’est pas encore connecté à ton compte dans l’appli.</strong><br>Une seule fois : clique, connecte-toi dans le navigateur, puis reviens ici.' +
        '<div class="boutons"><button class="bouton" id="pc-connexion">Me connecter à Claude</button></div></div>';
      document.getElementById('pc-connexion').onclick = function () {
        fetch('/api/claude/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        this.textContent = 'J’attends ta connexion…';
        this.disabled = true;
        var attente = setInterval(function () {
          fetch('/api/claude/etat').then(function (r) { return r.json(); }).then(function (k) {
            if (k.connecte) { clearInterval(attente); pc.connecte = true; afficherConversation(pc.conv); }
          });
        }, 3000);
      };
  }
  document.getElementById('pc-form').onsubmit = function (e) {
    e.preventDefault();
    var texte = pcTexte.value.trim();
    if (!texte || pc.enCours || !pc.m) return;
    if (!pc.messages) pcMessages.innerHTML = '';
    pc.enCours = true;
    document.getElementById('pc-envoyer').disabled = true;
    pcTexte.value = '';
    bulle('moi', texte);
    var rep = bulle('claude', ''), accumule = '';
    rep.innerHTML = '<ul class="pc-outils"></ul><div class="contenu-claude"><p class="info">Claude réfléchit…</p></div>';
    var outils = rep.querySelector('.pc-outils'), corps = rep.querySelector('.contenu-claude');
    fetch('/api/claude/message?m=' + encodeURIComponent(pc.m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texte: texte, conversation: pc.conv, chapitres: pc.cles }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.erreur);
        if (j.conversation !== pc.conv) {
          pc.conv = j.conversation;
          pcConv.insertAdjacentHTML('beforeend', '<option value="' + esc(j.conversation) + '">' + esc(texte.slice(0, 60)) + '</option>');
          pcConv.value = j.conversation;
        }
        return suivreTache(j.tache, function (ev) {
          if (ev.type === 'texte') { accumule += (accumule ? '\n\n' : '') + ev.texte; corps.innerHTML = lierRefs(rendre(accumule), pc.m); diagrammes(corps); }
          else if (ev.type === 'outil' || ev.type === 'refus') outils.insertAdjacentHTML('beforeend', '<li' + (ev.type === 'refus' ? ' class="erreur"' : '') + '>' + esc(ev.texte) + '</li>');
          else if (ev.type === 'erreur') corps.innerHTML = '<div class="bandeau urgent">' + esc(ev.texte) + '</div>';
          pcMessages.scrollTop = pcMessages.scrollHeight;
        });
      })
      .catch(function (err) { corps.innerHTML = '<div class="bandeau urgent">Pas envoyé : ' + esc(err.message) + '</div>'; })
      .then(function (etat) {
        pc.enCours = false;
        pc.messages += 2;
        document.getElementById('pc-envoyer').disabled = false;
        if (etat === 'pas-connecte') verifierConnexion();
        majInfo();
      });
  };
  // Révisions et Entraînements : Claude crée une fiche, des cartes, un résumé, un QCM ou un DE blanc sur les chapitres cochés.
  // Mode Prof : c'est une conversation, le coût est celui d'un long échange.
  var REGLES_PROF = ['Règles du prof (à respecter à chaque message) :',
    '- Phrases simples et courtes. Chaque terme technique ou symbole est défini clairement la première fois, sans exception.',
    '- Ne saute AUCUNE notion du périmètre choisi, et ne passe à la suivante qu’après une question de vérification réussie.',
    '- Pour chaque notion : un exemple concret, une analogie ou image mentale, et un schéma (bloc ```mermaid, simple) quand ça aide vraiment à comprendre (processus, étapes, relations).',
    '- Ne donne pas toutes les réponses : quand je pose une question ou me trompe, guide-moi d’abord (indice, question intermédiaire, rappel d’une définition) pour que je trouve moi-même ; donne la réponse complète seulement si je bloque après deux essais ou si je la demande.',
    '- Si je me trompe, réexplique AUTREMENT (autre exemple, autre analogie), jamais la même explication répétée.',
    '- Appuie-toi sur le cours de référence et cite [fichier, p. N] ; « complément hors cours » pour le reste.'].join('\n');
  function lancerProf(per, partie) {
    if (!pc.cles.length) { document.getElementById('pa-erreur').textContent = 'Coche au moins un chapitre.'; return; }
    if (per === 'partie' && !partie) { document.getElementById('pa-erreur').textContent = 'Écris la partie à travailler.'; return; }
    var perimetre = per === 'essentiel' ? 'seulement les éléments les plus importants (ceux qui tombent en contrôle), mais sans en sauter aucun.'
      : per === 'partie' ? 'uniquement la partie « ' + partie + ' » (avec juste ce qu’il faut des notions voisines pour la comprendre).'
      : 'tout le chapitre, en suivant la trame du cours dans l’ordre.';
    pcAction.hidden = true;
    pcTexte.value = 'Mode Prof sur les chapitres cochés.\nPérimètre : ' + perimetre + '\n' +
      'Déroulé : donne d’abord en une ligne le plan (liste des notions), puis explique UNE notion à la fois, et termine chaque explication par UNE question courte pour vérifier que j’ai compris ; attends ma réponse avant de continuer. ' +
      'Je pourrai te poser mes propres questions à tout moment, ou te dire « pause ».\n' + REGLES_PROF + '\n' +
      'Sers-toi des exercices de la matière (TD, DE) pour tes exemples et tes questions de vérification. ' +
      'Quand je dis « pause » ou à la fin : bilan (ce que je maîtrise, ce qu’il faut revoir), et ajoute ce qui reste à revoir au fichier a-revoir.md du dossier de la matière.';
    document.getElementById('pc-form').requestSubmit();
  }
  var ACTIONS = { exos: 'Générer des exercices', prof: 'Mode Prof', ressource: 'Générer un schéma', fiche: 'Créer une fiche', cartes: 'Créer des cartes', resume: 'Créer un résumé', qcm: 'Créer un QCM', de: 'Créer un DE blanc' };
  var pcAction = document.getElementById('pc-action');
  function selectOptions(id, valeurs, choisie) {
    return '<select id="' + id + '">' + valeurs.map(function (v) { return '<option' + (String(v[0]) === String(choisie) ? ' selected' : '') + ' value="' + v[0] + '">' + v[1] + '</option>'; }).join('') + '</select>';
  }
  function preparerAction(type, texte) {
    ouvrirClaude().then(function () {
      if (type === 'question') {
        pcTexte.value = 'Pose-moi UNE question ouverte sur les chapitres cochés, comme dans un vrai DE, sans la réponse. Attends ma réponse. ' +
          'Ensuite corrige-la : note sur 20, ce qui est juste, ce qui manque, ce qui est faux, la réponse attendue avec les sources [fichier, p. N]. Puis propose une autre question.';
        return document.getElementById('pc-form').requestSubmit();
      }
      var opts = type === 'qcm' ? selectOptions('pa-n', [[5, '5 questions'], [10, '10 questions'], [20, '20 questions']], 10) + selectOptions('pa-niveau', [['Facile', 'Facile'], ['Moyen', 'Moyen'], ['Difficile', 'Difficile']], 'Moyen')
        : type === 'cartes' ? selectOptions('pa-n', [[10, '≈ 10 cartes par chapitre'], [20, '≈ 20 cartes par chapitre'], [30, '≈ 30 cartes par chapitre']], 20)
        : type === 'de' ? selectOptions('pa-minutes', [[30, '30 min'], [60, '1 h'], [90, '1 h 30'], [120, '2 h']], 60)
        : type === 'exos' ? selectOptions('pa-n', [[4, '4 exercices'], [6, '6 exercices'], [10, '10 exercices']], 6) + '<input id="pa-demande" placeholder="Indications (facultatif) : ex. surtout des calculs de rang">'
        : type === 'ressource' ? '<input id="pa-demande" placeholder="Un schéma de quoi ? (ex. les sous-espaces, graphe de x² et de sa dérivée)">'
        : type === 'prof' ? selectOptions('pa-perimetre', [['tout', 'Apprendre tout le chapitre'], ['essentiel', 'Réviser l’essentiel'], ['partie', 'Une partie précise']], 'tout') +
          '<input id="pa-partie" placeholder="Laquelle ? (ex. base d’un espace vectoriel)" hidden>' : '';
      pcAction.hidden = false;
      pcAction.innerHTML = '<p><strong>' + ACTIONS[type] + '</strong></p>' + (opts ? '<div class="pa-options">' + opts + '</div>' : '') +
        '<div class="pc-envoi"><span class="meta"></span>' +
        '<span><button class="bouton second" id="pa-annuler">Annuler</button> <button class="bouton" id="pa-lancer">Lancer</button></span></div><p class="erreur" id="pa-erreur"></p>';
      document.querySelector('.pc-perimetre').open = true;
      document.getElementById('pa-annuler').onclick = function () { pcAction.hidden = true; };
      document.getElementById('pa-lancer').onclick = function () { lancerAction(type); };
      var per = document.getElementById('pa-perimetre');
      if (per) per.onchange = function () { document.getElementById('pa-partie').hidden = per.value !== 'partie'; };
      var dem = document.getElementById('pa-demande');
      if (dem && texte) dem.value = texte;
      if (dem && type === 'ressource') { dem.focus(); dem.onkeydown = function (ev) { if (ev.key === 'Enter') lancerAction(type); }; }
    });
  }
  // Clic droit sur un texte sélectionné : demander à l'IA ou générer un schéma (appli PC seulement).
  var menuIA = document.createElement('div');
  menuIA.className = 'menu-ia';
  menuIA.hidden = true;
  menuIA.setAttribute('role', 'menu');
  menuIA.innerHTML = '<button role="menuitem" data-ia="question">Demander à l’IA</button><button role="menuitem" data-ia="courbe" hidden>Tracer la courbe</button><button role="menuitem" data-ia="ressource">Générer un schéma</button><button role="menuitem" data-ia="copier">Copier</button>';
  document.body.appendChild(menuIA);
  function fermerMenuIA() { menuIA.hidden = true; }
  function matiereDePage() { var p = morceaux(); return p[0] === 'm' ? matiere(p[1]) : null; }
  // Clic droit → « Tracer la courbe » : la formule devient une ressource (Ressources/courbe-….md, 0 token) ; elle se lie toute seule dans les textes.
  function tracerCourbe(c) {
    var m = matiereDePage();
    if (!m) return;
    fetch('/api/courbe?m=' + encodeURIComponent(m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.erreur);
        return rechargerDonnees(true).then(function () {
          var m2 = matiere(m.id) || m, r = (m2.ressources || []).filter(function (x) { return x.chemin === j.chemin; });
          document.querySelectorAll('article.contenu').forEach(function (a) { lierNotions(a, m2); });  // la formule devient un lien sans redessiner la page
          if (r.length) ouvrirRessources(m2, r, 0);
        });
      })
      .catch(function (err) { bandeauClaude('<strong>Courbe pas créée</strong><br>' + esc(err.message), 6000); });
  }
  document.addEventListener('contextmenu', function (e) {
    var sel = window.getSelection(), texte = sel ? sel.toString().trim() : '';
    if (!APPLI_PC || !texte || !D.matieres.length || e.target.closest('input, textarea, .menu-ia')) return fermerMenuIA();
    e.preventDefault();
    menuIA.dataset.texte = texte.slice(0, 1500);
    var courbe = matiereDePage() && courbeDe(sel, texte);  // proposé seulement si la sélection est une fonction de x
    menuIA.dataset.courbe = courbe ? JSON.stringify(courbe) : '';
    var bc = menuIA.querySelector('[data-ia="courbe"]');
    bc.hidden = !courbe;
    if (courbe) bc.textContent = courbe.libelle;
    menuIA.hidden = false;
    menuIA.style.left = Math.min(e.clientX, window.innerWidth - menuIA.offsetWidth - 8) + 'px';
    menuIA.style.top = Math.min(e.clientY, window.innerHeight - menuIA.offsetHeight - 8) + 'px';
    menuIA.querySelector('button').focus();
  });
  menuIA.addEventListener('click', function (e) {
    var b = e.target.closest('[data-ia]'), texte = menuIA.dataset.texte;
    if (!b) return;
    fermerMenuIA();
    if (b.dataset.ia === 'copier') return copier(texte);
    if (b.dataset.ia === 'courbe') return tracerCourbe(JSON.parse(menuIA.dataset.courbe));
    if (b.dataset.ia === 'ressource') return preparerAction('ressource', texte);
    ouvrirClaude().then(function () { pcTexte.value = '« ' + texte + ' »\n\n'; pcTexte.focus(); pcTexte.setSelectionRange(pcTexte.value.length, pcTexte.value.length); });
  });
  document.addEventListener('mousedown', function (e) { if (!menuIA.hidden && !menuIA.contains(e.target)) fermerMenuIA(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') fermerMenuIA(); });
  window.addEventListener('scroll', fermerMenuIA, true);
  function lancerAction(type) {
    if (type === 'ressource' && !(document.getElementById('pa-demande').value || '').trim()) { document.getElementById('pa-erreur').textContent = 'Écris de quoi tu veux un schéma.'; return; }
    if (!pc.cles.length && type !== 'ressource') { document.getElementById('pa-erreur').textContent = 'Coche au moins un chapitre.'; return; }
    var val = function (id) { var x = document.getElementById(id); return x ? x.value : undefined; };
    if (type === 'prof') return lancerProf(val('pa-perimetre'), (val('pa-partie') || '').trim());
    var corps = { type: type, chapitres: pc.cles, n: +val('pa-n') || 0, niveau: val('pa-niveau'), minutes: +val('pa-minutes') || 0, demande: val('pa-demande') || '' };
    pcAction.hidden = true;
    if (!pc.messages) pcMessages.innerHTML = '';
    var rep = bulle('claude', '');
    rep.innerHTML = '<p><strong>' + ACTIONS[type] + '</strong></p><ul class="pc-outils"></ul><div class="contenu-claude"><p class="info">Claude lit le cours…</p></div>';
    var outils = rep.querySelector('.pc-outils'), zoneTexte = rep.querySelector('.contenu-claude'), texte = '', mAvant = pc.m;
    var avant = (mAvant.ressources || []).map(function (r) { return r.chemin; });
    fetch('/api/claude/generer?m=' + encodeURIComponent(pc.m.chemin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.erreur);
        return suivreTache(j.tache, function (ev) {
          if (ev.type === 'texte') { texte += (texte ? '\n\n' : '') + ev.texte; zoneTexte.innerHTML = lierRefs(rendre(texte), pc.m); diagrammes(zoneTexte); }
          else if (ev.type === 'outil' || ev.type === 'refus') outils.insertAdjacentHTML('beforeend', '<li' + (ev.type === 'refus' ? ' class="erreur"' : '') + '>' + esc(ev.texte) + '</li>');
          else if (ev.type === 'erreur') zoneTexte.innerHTML = '<div class="bandeau urgent">' + esc(ev.texte) + '</div>';
          else if (ev.type === 'fin') {
            rep.insertAdjacentHTML('beforeend', '<p class="pc-cout">' + (ev.etat === 'fini' ? 'Prêt : il apparaît dans ' + (type === 'qcm' || type === 'de' ? 'Entraînements' : type === 'exos' ? 'Exercices' : 'Révisions') + '.' : '') + '</p>');
            if (ev.etat === 'fini' && type === 'ressource') montrerNouvellesRessources(mAvant, avant, rep);
            else if (ev.etat === 'fini') bandeauClaude('<strong>' + ACTIONS[type].replace('Créer', 'Prêt :') + '</strong>', 8000);
          }
          pcMessages.scrollTop = pcMessages.scrollHeight;
        });
      })
      .catch(function (err) { zoneTexte.innerHTML = '<div class="bandeau urgent">Pas lancé : ' + esc(err.message) + '</div>'; });
  }
  function montrerNouvellesRessources(mAvant, avant, rep) {
    rechargerDonnees(true).then(function () {
      var m = matiere(mAvant.id) || mAvant;
      var neuves = (m.ressources || []).filter(function (r) { return avant.indexOf(r.chemin) < 0; });
      majNotionsCours();
      if (pageCalme()) { var y = window.scrollY; route(); window.scrollTo(0, y); }
      if (!neuves.length) return;
      var b = document.createElement('button');
      b.className = 'bouton second';
      b.textContent = neuves.length > 1 ? 'Voir les ' + neuves.length + ' schémas' : 'Voir le schéma';
      b.onclick = function () { ouvrirRessources(m, neuves, 0); };
      rep.appendChild(b);
      ouvrirRessources(m, neuves, 0);
    });
  }
  pcTexte.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); document.getElementById('pc-form').requestSubmit(); } });
  // Une référence « [cours, p. N] » dans une réponse ouvre le cours à côté, comme dans les fiches.
  panneau.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.ref');
    if (!a || !pc.m) return;
    e.preventDefault();
    var ouvrir = function () { scinder(pc.m, +a.dataset.c, +a.dataset.p, a.dataset.g || 'cours'); };
    if (morceaux()[1] !== pc.m.id) { aller('#/m/' + pc.m.id + '/cm'); setTimeout(ouvrir, 300); } else ouvrir();
  });

  // ---------- navigation ----------
  function morceaux() { return location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent); }
  var CLE_DERNIERE = 'revisions-derniere-matiere';
  function cadre(p) {
    var mc = p[0] === 'm' ? matiere(p[1]) : null;
    if (mc) ecrire(CLE_DERNIERE, mc.id);
    document.getElementById('accueil').hidden = !p[0];
    var bas = document.getElementById('bas');
    if (!bas) return;
    var cible = mc || matiere(lire(CLE_DERNIERE, '')) || rangees()[0];
    bas.querySelector('[data-bas="claude"]').hidden = !APPLI_PC;
    bas.querySelectorAll('a').forEach(function (a) {
      var k = a.dataset.bas;
      if (k === 'entrainements') a.href = cible ? '#/m/' + cible.id + '/' + k : '#/';
      a.classList.toggle('actif', k === 'accueil' ? !p[0] : k === 'cours' ? p[0] === 'cours' || p[0] === 'archives' : !!mc && p[2] === k);
    });
  }
  // Zoom de l'appli PC : seulement avec le curseur de Réglages (gardé d'une fois sur l'autre). Ctrl + molette, Ctrl +/-/0 et le pincement
  // ne zooment plus toute la fenêtre ; sur une note, ils zooment la feuille. Dans un navigateur (téléphone), son zoom reste libre.
  var CLE_ZOOM = 'revisions-zoom';
  function zoomer(z) {
    z = Math.min(2, Math.max(0.6, Math.round(z * 20) / 20));
    document.documentElement.style.zoom = z === 1 ? '' : z;
    hauteurScinde();
    ecrire(CLE_ZOOM, z);
  }
  function facteurMolette(e) { return Math.exp(-Math.max(-12, Math.min(12, e.deltaY)) / 100); }  // un cran de molette : 13 % ; pincement du pavé tactile : petits pas
  function sensZoom(e) {  // Ctrl + : 1 ; Ctrl - : -1 ; Ctrl 0 : 0 ; autre touche : null
    if (!e.ctrlKey || e.altKey) return null;
    return e.key === '+' || e.key === '=' ? 1 : e.key === '-' ? -1 : /^(Digit|Numpad)0$/.test(e.code) ? 0 : null;
  }
  if (APPLI_PC) {
    zoomer(lire(CLE_ZOOM, 1));
    document.documentElement.style.touchAction = 'pan-x pan-y';  // écran tactile : pas de zoom à deux doigts
    window.addEventListener('wheel', function (e) { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
    window.addEventListener('keydown', function (e) {
      var sens = sensZoom(e), l = document.querySelectorAll('.pdf-defile');
      if (sens === null) return;
      e.preventDefault();
      // Le PDF sous la souris, sinon le seul de la page (à côté d'une note, c'est la feuille qui zoome).
      var c = document.querySelector('.pdf-defile:hover') || (l.length === 1 && !document.querySelector('.note-ecran') ? l[0] : null);
      if (c && c.zoomClavier) c.zoomClavier(sens);
    });
  }
  document.querySelector('#bas [data-bas="claude"]').addEventListener('click', function (e) { e.preventDefault(); ouvrirClaude(); });
  // Cours et exercices ajoutés à la main (explorateur…) : pas encore de texte pour l'IA. Un petit message propose de les préparer (script, sans IA, 0 token).
  // Ajoutés avec « Préparer pour l'IA » : le script tourne déjà, pas de message pendant 10 min.
  var prepEnCours = {};
  function nonPrepares() {
    var n = 0;
    D.matieres.forEach(function (m) { ['cours', 'exercices'].forEach(function (g) { (m[g] || []).forEach(function (d) {
      if (d.prepare === false && /\.(pdf|docx|pptx)$/i.test(d.chemin || '') && !(Date.now() - (prepEnCours[m.chemin + '/' + d.chemin] || 0) < 600000)) n++;
    }); }); });
    return n;
  }
  function popupPreparation() {
    var z = document.getElementById('popup-prep'), n = APPLI_PC ? nonPrepares() : 0;
    if (!n || sessionStorage.getItem('mystudies-prep-plus-tard')) { if (z && !z.dataset.encours) z.remove(); return; }
    if (z) return;
    z = document.createElement('div');
    z.id = 'popup-prep'; z.className = 'bandeau flottant popup-prep';
    z.innerHTML = '<strong>Rendre ' + (n > 1 ? 'les ' + n + ' cours ajoutés' : 'le cours ajouté') + ' manuellement lisible' + (n > 1 ? 's' : '') + ' par l’IA</strong>' +
      '<div class="boutons"><button class="bouton" id="prep-go">Préparer</button><button class="bouton second" id="prep-non">Plus tard</button></div>';
    pileMessages().appendChild(z);
    document.getElementById('prep-non').onclick = function () { sessionStorage.setItem('mystudies-prep-plus-tard', '1'); z.remove(); };
    document.getElementById('prep-go').onclick = function () {
      z.dataset.encours = '1';
      z.innerHTML = '<strong>Préparation…</strong><br><span class="meta" id="prep-etat">démarrage</span>';
      posterJson('/api/preparer-tout', {}).then(function () {
        (function tour() {
          fetch('/api/preparer-etat').then(function (r) { return r.json(); }).then(function (j) {
            var e = document.getElementById('prep-etat');
            if (e) e.textContent = j.fait + ' / ' + j.total;
            if (j.etat === 'en-cours') return setTimeout(tour, 1500);
            z.remove();
            bandeauClaude('<strong>Documents préparés</strong>', 6000);
            rechargerDonnees();
          }).catch(function () { setTimeout(tour, 3000); });
        })();
      }).catch(function (err) { z.dataset.encours = ''; z.innerHTML = '<strong>Pas lancé</strong><br><span class="meta">' + esc(err.message) + '</span>'; setTimeout(function () { z.remove(); }, 6000); });
    };
  }
  // ---------- note manuscrite (appli PC) : une feuille sans fin à écrire au stylet, jusqu'à 2 documents à droite, enregistrée en direct ----------
  // Fichiers : Mes cours/<nom>.note.json (modifiable) et Mes cours/<nom>.pdf (« Enregistrer en PDF », découpé en pages A4).
  // Coordonnées en unités (1 unité = 1 px à 100 %). La feuille fait doc.l × doc.h et grandit quand on écrit près du bas ou du bord droit.
  var NOTE_L = 794, NOTE_H = 1123;  // une page A4 en unités : largeur de départ, et découpage du PDF
  var NOTE_PALETTES = {
    stylo: [['#1d1d1f', 'Noir'], ['#1f5fd1', 'Bleu'], ['#d12f2f', 'Rouge'], ['#198a4a', 'Vert'], ['#e07b00', 'Orange'], ['#7b3fc4', 'Violet']],
    surligneur: [['#ffe14d', 'Jaune'], ['#7ee08a', 'Vert'], ['#7cc8ff', 'Bleu'], ['#ff9ad5', 'Rose']], gomme: [], selection: []
  };
  NOTE_PALETTES.texte = NOTE_PALETTES.stylo;
  var NOTE_TAILLES = { stylo: [1.2, 2, 3.5], surligneur: [10, 16, 24], gomme: [6, 14, 28], selection: [], texte: [15, 20, 28] };
  var NOTE_FONDS = [['blanc', 'Blanc'], ['lignes', 'Lignes'], ['carreaux', 'Petits carreaux'], ['seyes', 'Grands carreaux'], ['points', 'Points'], ['millimetre', 'Millimétré']];
  var NOTE_PAPIERS = { blanc: '#ffffff', creme: '#fbf6e9', sombre: '#23272f' };
  var NOTE_ECARTS = { lignes: { petit: 24, moyen: 30, grand: 38 }, carreaux: { petit: 15, moyen: 18.9, grand: 25 }, points: { petit: 15, moyen: 18.9, grand: 25 } };
  var NOTE_IC = {
    stylo: '<path d="M4 20l4-1 11-11-3-3L5 16l-1 4z"/><path d="M14 6l3 3"/>',
    surligneur: '<path d="M4 20h7"/><path d="M8 16l-2-2 9-9 4 4-9 9z"/><path d="M6 14l-2 4 4-2"/>',
    gomme: '<path d="M9 20h11"/><path d="M5 15l9-9 5 5-8 8H8z"/><path d="M9 11l5 5"/>',
    selection: '<rect x="4" y="4" width="13" height="13" rx="2" stroke-dasharray="3 3"/><path d="M12 12l9 3.5-4 1.5-1.5 4z" fill="currentColor"/>',
    texte: '<path d="M5 6V4h14v2"/><path d="M12 4v16"/><path d="M9 20h6"/>',
    tableau: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16M15 4v16"/>',
    graphique: '<path d="M4 3v17h17"/><path d="M7 16c3-1 4-9 7-9 2 0 2 4 6 4"/>',
    regle: '<path d="M3 16L16 3l5 5L8 21z"/><path d="M7 12l2 2M10 9l2 2M13 6l2 2"/>',
    page: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7"/>',
    annuler: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    retablir: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
    retour: '<path d="M15 18l-6-6 6-6"/>',
    plein: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    cours: '<rect x="3" y="4" width="13" height="16" rx="2"/><path d="M7 9h5M7 13h5M19 9v6M16 12h6"/>'
  };
  // Texte → image transparente (2× pour rester net au zoom), coupé en lignes de « largeur » unités au plus.
  var POLICE_MAIN = '"Fredoka", "Segoe UI", system-ui, sans-serif';  // ronde et grasse, très lisible (vendor/fonts, licence OFL)
  var cssMain = null;  // la même, dans une image (réponse de l'IA) : écrite dedans, l'image ne va rien chercher dehors
  function policeMain() {
    return cssMain = cssMain || fetch('vendor/fonts/fredoka.woff2').then(function (r) { return r.blob(); }).then(function (f) {
      return new Promise(function (ok) { var l = new FileReader(); l.onload = function () { ok('@font-face{font-family:"Fredoka";font-weight:300 700;src:url(' + l.result + ') format("woff2")}'); }; l.readAsDataURL(f); });
    }).catch(function () { cssMain = null; return ''; });
  }
  function texteEnImage(v, couleur, s, largeur) {
    var k = 2, cv = document.createElement('canvas'), g = cv.getContext('2d'), police = '500 ' + s + 'px ' + POLICE_MAIN, lignes = [], pas = s * 1.35;
    g.font = police;
    v.split('\n').forEach(function (par) {
      var l = '';
      par.split(' ').forEach(function (mot) { var e = l ? l + ' ' + mot : mot; if (l && g.measureText(e).width > largeur) { lignes.push(l); l = mot; } else l = e; });
      lignes.push(l);
    });
    var l = Math.ceil(Math.max.apply(null, lignes.map(function (x) { return g.measureText(x).width; }).concat(10))) + 4, h = Math.ceil(lignes.length * pas) + 4;
    cv.width = l * k; cv.height = h * k;
    g = cv.getContext('2d'); g.scale(k, k); g.font = police; g.fillStyle = couleur; g.textBaseline = 'middle';
    lignes.forEach(function (x, i) { g.fillText(x, 2, 2 + (i + .5) * pas); });
    return { png: cv.toDataURL('image/png'), l: l, h: h };
  }
  var textesCaches = new WeakSet();  // texte en cours de modification : on ne dessine pas l'ancien dessous
  // Zone de texte flottante (note manuscrite, annotations) : la croix en bas à gauche la déplace, quel que soit l'outil.
  function zoneTexte(parent, valeur, bouger) {
    var b = document.createElement('div'), ta = document.createElement('textarea'), p = document.createElement('button');
    b.className = 'note-texte-boite'; ta.className = 'note-texte'; ta.value = valeur; ta.setAttribute('aria-label', 'Texte');
    p.type = 'button'; p.className = 'texte-deplacer'; p.title = 'Déplacer le texte'; p.setAttribute('aria-label', 'Déplacer le texte');
    p.innerHTML = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>';
    p.addEventListener('pointerdown', function (e) {
      e.preventDefault(); e.stopPropagation();  // le texte garde le curseur, la page ne voit pas le clic
      try { p.setPointerCapture(e.pointerId); } catch (x) { /* pointeur déjà levé */ }
      var x = e.clientX, y = e.clientY;
      p.onpointermove = function (ev) { bouger(ev.clientX - x, ev.clientY - y); x = ev.clientX; y = ev.clientY; };
      p.onpointerup = p.onpointercancel = function () { p.onpointermove = null; ta.focus(); };
    });
    b.append(ta, p); parent.appendChild(b);
    function hauteur() { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
    ta.addEventListener('input', hauteur);
    return { b: b, ta: ta, hauteur: hauteur };
  }
  function noteIc(n) { return '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + NOTE_IC[n] + '</svg>'; }
  var refNote = null;  // clic sur une référence « [cours, p. N] » dans un document ouvert à côté de la note
  var noteCopie = null;  // sélection copiée dans une note (collable dans une autre) : { objets, x, y, m: matière, seq: état du presse-papiers de Windows }
  var finNote = null;  // ferme l'éditeur ouvert (écouteurs, dernier enregistrement) : renvoie une promesse

  // Fond (lignes, carreaux…) de la zone x0..x1 × y0..y1, en unités (le contexte est déjà mis à l'échelle).
  function dessinerFond(ctx, f, x0, y0, x1, y1) {
    f = f || {};
    var sombre = f.couleur === 'sombre', t = f.type || 'blanc', mm = NOTE_L / 210, e = (NOTE_ECARTS[t] || {})[f.ecart || 'moyen'];
    var fort = sombre ? '#4a5262' : '#bccbe0', fin = sombre ? '#353c48' : '#dde5f0';
    ctx.fillStyle = NOTE_PAPIERS[f.couleur] || '#ffffff';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    function droites(pas, depart, c, l, horiz) {
      var a = horiz ? y0 : x0, b = horiz ? y1 : x1, v = depart + Math.max(0, Math.ceil((a - depart) / pas)) * pas;
      ctx.strokeStyle = c; ctx.lineWidth = l; ctx.beginPath();
      for (; v <= b; v += pas) { if (horiz) { ctx.moveTo(x0, v); ctx.lineTo(x1, v); } else { ctx.moveTo(v, y0); ctx.lineTo(v, y1); } }
      ctx.stroke();
    }
    if (t === 'lignes') droites(e, 96, fort, 1, true);
    if (t === 'carreaux') { droites(e, e, fort, .8, true); droites(e, e, fort, .8, false); }
    if (t === 'points') {
      ctx.fillStyle = fort; ctx.beginPath();
      for (var y = Math.max(1, Math.ceil(y0 / e)) * e; y <= y1; y += e) for (var x = Math.max(1, Math.ceil(x0 / e)) * e; x <= x1; x += e) { ctx.moveTo(x + 1.4, y); ctx.arc(x, y, 1.4, 0, 7); }
      ctx.fill();
    }
    if (t === 'seyes') { droites(2 * mm, 20 * mm, fin, .6, true); droites(8 * mm, 20 * mm, fort, 1, true); droites(8 * mm, 8 * mm, fort, .8, false); }
    if (t === 'millimetre') {
      var c1 = sombre ? '#4a3a30' : '#f6dcc8', c5 = sombre ? '#6a4a35' : '#efb68e', c10 = sombre ? '#8a5a3a' : '#e3935a';
      [[mm, c1, .4], [5 * mm, c5, .7], [10 * mm, c10, 1]].forEach(function (g) { droites(g[0], 0, g[1], g[2], true); droites(g[0], 0, g[1], g[2], false); });
    }
    if (f.marge && t !== 'millimetre') { var xm = t === 'seyes' ? 32 * mm : 95; ctx.strokeStyle = '#e58a8a'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(xm, y0); ctx.lineTo(xm, y1); ctx.stroke(); }
  }
  function largeurTrait(t, pr) { return t.o === 'surligneur' || t.f ? t.e : t.e * (0.35 + 1.3 * (pr == null ? .5 : pr)); }
  function milieu(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
  // Un trait : courbes entre les milieux des points, épaisseur selon la pression du stylet. depuis : redessine seulement la fin (trait en cours).
  function tracerTrait(ctx, t, papier, depuis) {
    var p = t.p, n = p.length, j;
    if (!n) return;
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle = encreSur(t.c, papier);
    if (t.f) {  // forme redressée (droite, rectangle, ovale) : des segments droits, épaisseur fixe
      ctx.lineWidth = t.e * (0.35 + 1.3 * p[0][2]);
      ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
      for (j = 1; j < n; j++) ctx.lineTo(p[j][0], p[j][1]);
      ctx.stroke(); ctx.restore();
      return;
    }
    if (t.o === 'surligneur') {  // d'un seul tenant : sinon la transparence fonce là où les morceaux se touchent
      ctx.globalAlpha = .45; ctx.globalCompositeOperation = 'multiply';
      ctx.lineWidth = t.e;
      ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
      for (j = 1; j < n - 1; j++) ctx.quadraticCurveTo(p[j][0], p[j][1], (p[j][0] + p[j + 1][0]) / 2, (p[j][1] + p[j + 1][1]) / 2);
      ctx.lineTo(p[n - 1][0] + (n === 1 ? .01 : 0), p[n - 1][1]);
      ctx.stroke(); ctx.restore();
      return;
    }
    if (n === 1) { ctx.beginPath(); ctx.arc(p[0][0], p[0][1], largeurTrait(t, p[0][2]) / 2, 0, 7); ctx.fill(); ctx.restore(); return; }
    for (j = Math.max(1, depuis || 1); j < n; j++) {
      var a = j === 1 ? p[0] : milieu(p[j - 2], p[j - 1]), c = p[j - 1], b = j === n - 1 ? p[j] : milieu(p[j - 1], p[j]);
      ctx.lineWidth = largeurTrait(t, (p[j - 1][2] + p[j][2]) / 2);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]); ctx.stroke();
    }
    ctx.restore();
  }
  var boites = new WeakMap();  // rectangle qui contient chaque trait fini : on ne dessine que ceux qui se voient
  function boite(t) {
    var b = boites.get(t);
    if (b) return b;
    b = [Infinity, Infinity, -Infinity, -Infinity];
    t.p.forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); });
    var m = largeurTrait(t, 1);
    b = [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
    boites.set(t, b);
    return b;
  }
  function boiteDe(x) { return x.p ? boite(x) : [x.x, x.y, x.x + x.l, x.y + x.h]; }  // un trait, ou une image, un tableau, un graphique
  // ---------- blocs d'une note : tableaux { tab: { c: largeurs, l: hauteurs, t: ligne de titre } } et graphiques { plan: … }. Rangés avec les images (doc.images) ;
  // jamais modifiés, toujours remplacés par un neuf : « Annuler » et le cache des courbes s'appuient dessus. ----------
  // <calculs-note> (testé par tests/test_note_js.py)
  // Le stylo « noir » est le stylo contrasté : blanc sur papier sombre. Le fichier garde #1d1d1f : changer de papier suffit à l'inverser.
  // Une couleur qui n'en est pas une (« sombre », « creme »… : d'anciens traits écrits après un changement de papier) compte comme du noir.
  function encreSur(c, papier) {
    if (!/^#[0-9a-f]{6}$/i.test(c)) c = '#1d1d1f';
    return papier === 'sombre' && c === '#1d1d1f' ? '#ffffff' : c;
  }
  function cumul(l, n) { for (var s = 0, k = 0; k < n; k++) s += l[k]; return s; }
  function rang(l, v) { for (var k = 0; k < l.length - 1 && v >= l[k]; k++) v -= l[k]; return k; }  // la case où tombe v
  function leTableau(x, y, c, l, t) { return { tab: { c: c, l: l, t: t }, x: x, y: y, l: r1(cumul(c, c.length)), h: r1(cumul(l, l.length)) }; }
  function r1(v) { return Math.round(v * 10) / 10; }
  // L'écriture suit sa case : un trait du tableau av, à sa place dans le tableau ap. mc, ml : nouveau rang de chaque colonne, ligne (-1 : enlevée). null : le trait part avec sa case.
  function encreTableau(av, ap, t, b, mc, ml) {
    var i = rang(av.tab.c, (b[0] + b[2]) / 2 - av.x), j = rang(av.tab.l, (b[1] + b[3]) / 2 - av.y), ni = mc ? mc(i) : i, nj = ml ? ml(j) : j;
    if (ni < 0 || nj < 0) return null;
    var dx = ap.x + cumul(ap.tab.c, ni) - av.x - cumul(av.tab.c, i), dy = ap.y + cumul(ap.tab.l, nj) - av.y - cumul(av.tab.l, j);
    return dx || dy ? Object.assign({}, t, { p: t.p.map(function (q) { return [r1(q[0] + dx), r1(q[1] + dy), q[2]]; }) }) : t;
  }
  // Ce qu'on écrit à la main → ce que comprend compiler() : 0,5  x²  √2  π  2×x  |x|  xy
  function exprPropre(t) {
    return String(t).toLowerCase().replace(/\s+/g, '').replace(/(\d),(\d)/g, '$1.$2').replace(/²/g, '^2').replace(/³/g, '^3').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-')
      .replace(/π/g, 'pi').replace(/√(\d+(?:\.\d+)?|x)/g, 'sqrt($1)').replace(/√/g, 'sqrt').replace(/\|([^|]+)\|/g, 'abs($1)').replace(/xy/g, 'x*y').replace(/x(?=(?:sin|cos|tan|ln|log|exp|sqrt|abs)\(|e\^)/g, 'x*');
  }
  function nombreNote(t) {  // borne ou pas : « 10 », « 0,5 », « 2π »
    var e = exprPropre(t);
    if (/x(?!p)/.test(e)) throw new Error('un nombre est attendu');
    var v = compiler(e)(0);
    if (!isFinite(v)) throw new Error('un nombre est attendu');
    return v;
  }
  // « y = 2x + 1 », « f(x) = x² », « x² » → { f } ; « x² + y² = 4 », « x = 2 » → { imp } (nul sur la courbe) ; « A(1 ; 2) » → { pt, nom }
  function lireEquation(t) {
    var m = /^\s*([A-Za-z]\w?)?\s*\(([^()]*)\)\s*$/.exec(t), s = m && (m[2].indexOf(';') >= 0 ? ';' : ',');
    if (m && m[2].split(s).length === 2) return { pt: m[2].split(s).map(nombreNote), nom: m[1] || '' };
    var brut = exprPropre(t), e = brut.replace(/^(y|[a-z]\(x\))=/, ''), c = brut.split('='), P = { y: 0 };
    if (!/[=y]/.test(e)) return { f: compiler(e) };
    if (c.length !== 2) throw new Error('il faut un seul « = »');
    var a = compiler(c[0], P), b = compiler(c[1], P);
    return { imp: function (x, y) { P.y = y; return a(x) - b(x); } };
  }
  var CASE_MIN = 16;  // largeur ou hauteur minimale d'une case
  var MAX_GRAD = 50;  // graduations par axe
  function pasJoli(v) { var d = Math.pow(10, Math.floor(Math.log10(v))), m = v / d; return +((m <= 1.0001 ? 1 : m <= 2.0001 ? 2 : m <= 5.0001 ? 5 : 10) * d).toPrecision(6); }
  // [début, fin, pas] écrits → [x0, x1, pas, en π] ; pas vide : choisi tout seul
  function lireAxe(nom, de, a, pas) {
    var v;
    try { v = [nombreNote(de), nombreNote(a)]; v.push(String(pas).trim() ? nombreNote(pas) : pasJoli((v[1] - v[0]) / 10 || 1)); }
    catch (e) { throw new Error('Axe ' + nom + ' : un nombre est illisible.'); }
    if (!(v[1] > v[0])) throw new Error('Axe ' + nom + ' : la fin doit être plus grande que le début.');
    if (!(v[2] > 0)) throw new Error('Axe ' + nom + ' : le pas doit être plus grand que 0.');
    if ((v[1] - v[0]) / v[2] > MAX_GRAD + 1e-9) {
      var err = new Error('Axe ' + nom + ' : trop de graduations (' + Math.floor((v[1] - v[0]) / v[2]).toLocaleString('fr-FR') + ', maximum ' + MAX_GRAD + ').');
      err.pas = pasJoli((v[1] - v[0]) / MAX_GRAD);
      throw err;
    }
    return v.concat(/π|pi/i.test('' + de + a + pas) ? 1 : 0);
  }
  function graduation(v, pi) {  // 0,5 ; −3 ; 3π/2
    if (Math.abs(v) < 1e-12) return '0';
    if (pi) for (var k = 0, D = [1, 2, 3, 4, 6, 8, 12]; k < D.length; k++) {
      var n = v / Math.PI * D[k];
      if (Math.abs(n - Math.round(n)) < 1e-6) { n = Math.round(n); return (n === 1 ? '' : n === -1 ? '−' : String(n).replace('-', '−')) + 'π' + (D[k] > 1 ? '/' + D[k] : ''); }
    }
    return String(+v.toPrecision(10)).replace('-', '−').replace('.', ',');
  }
  // Courbe F(x, y) = 0 : petits segments là où F change de signe (grille nx × ny). [[x, y, x, y], …]
  function segmentsCourbe(F, ax, ay, nx, ny) {
    var l = [], avant = null, dx = (ax[1] - ax[0]) / nx, dy = (ay[1] - ay[0]) / ny;
    function coupe(x1, y1, a, x2, y2, b) {
      if (!isFinite(a) || !isFinite(b) || a > 0 === b > 0) return null;
      var u = a / (a - b), x = x1 + (x2 - x1) * u, y = y1 + (y2 - y1) * u;
      a = Math.abs(a); b = Math.abs(b);
      return Math.abs(F(x, y)) <= Math.min(a, b) + 1e-9 * Math.max(a, b) ? [x, y] : null;  // changement de signe par l'infini (1/x) : pas la courbe
    }
    for (var j = 0; j <= ny; j++) {
      var ligne = [], y = ay[0] + j * dy;
      for (var i = 0; i <= nx; i++) ligne.push(F(ax[0] + i * dx, y));
      if (avant) for (i = 0; i < nx; i++) {
        var x = ax[0] + i * dx, p = [coupe(x, y - dy, avant[i], x + dx, y - dy, avant[i + 1]), coupe(x + dx, y - dy, avant[i + 1], x + dx, y, ligne[i + 1]), coupe(x + dx, y, ligne[i + 1], x, y, ligne[i]), coupe(x, y, ligne[i], x, y - dy, avant[i])].filter(Boolean);
        for (var k = 0; k + 1 < p.length; k += 2) l.push(p[k].concat(p[k + 1]));
      }
      avant = ligne;
    }
    return l;
  }
  // Relu dans le fichier de la note : une image, un tableau ou un graphique complet (sinon il est laissé de côté, la note s'ouvre quand même).
  function objetValide(x) {
    function nb(l) { return Array.isArray(l) && l.length > 0 && l.every(function (v) { return typeof v === 'number' && isFinite(v); }); }
    function axe(a) { return nb(a) && a.length === 4 && a[1] > a[0] && a[2] > 0 && (a[1] - a[0]) / a[2] <= MAX_GRAD + 1; }
    if (!x || !nb([x.x, x.y, x.l, x.h])) return false;
    if (x.tab) return nb(x.tab.c) && nb(x.tab.l);
    if (x.plan) return axe(x.plan.x) && axe(x.plan.y) && Array.isArray(x.plan.eq) && x.plan.eq.every(function (q) { return q && typeof q.t === 'string'; });
    return /^[0-9a-f]{40}\.png$/.test(x.img);
  }
  // Où couper une feuille de hauteur bas en pages de hauteur hp (hp0 pour la première) : jamais au milieu d'un bloc [haut, bas].
  // Un bloc plus grand que la page est coupé quand même ; une page n'est jamais vide à plus des deux tiers.
  function coupesPages(blocs, bas, hp0, hp) {
    var y = 0, coupes = [0];
    while (y + (y ? hp : hp0) < bas) {
      var h = y ? hp : hp0, c = y + h, bouge = true;
      while (bouge) {
        bouge = false;
        blocs.forEach(function (b) { if (b[0] < c && b[1] > c && b[1] - b[0] < h) { c = b[0]; bouge = true; } });
      }
      y = c > y + h / 3 ? c : y + h;
      coupes.push(y);
    }
    return coupes;
  }
  // Ce qu'il ne faut pas couper dans un tableau : lui en entier, ou chacune de ses lignes s'il est plus grand qu'une page.
  function blocsTableau(x, hp) {
    if (x.h < hp * 2 / 3) return [[x.y - 1, x.y + x.h + 1]];
    var l = x.tab.l;
    return l.map(function (_, i) { return [x.y + cumul(l, i) - (i ? 0 : 1), x.y + cumul(l, i + 1) + (i === l.length - 1 ? 1 : 0)]; });
  }
  // Réponse de l'IA sur une note manuscrite : son texte, et le bloc ```actions (ce qu'elle ajoute sur la feuille, jamais ce qu'elle enlève).
  // cadre : le passage envoyé en image, en unités de la note ; les positions de l'IA (0 à 1 dans l'image) y sont ramenées, les couleurs vérifiées.
  function actionsIA(rep, cadre) {
    rep = String(rep || '');
    var m = /```actions[^\n]*\n([\s\S]*?)```/.exec(rep), r = { md: formuleIA(rep.replace(/```actions[^\n]*\n[\s\S]*?(```|$)/, '').trim()), textes: [], traits: [], plans: [], couleurs: [] }, l;
    try { l = m ? JSON.parse(m[1]).objets : []; } catch (e) { l = []; }
    function coul(c, d) { return /^#[0-9a-f]{6}$/i.test(c) ? c : d; }
    function fr(v, max) { v = typeof v === 'number' ? v : NaN; return isFinite(v) ? Math.max(0, Math.min(max || 1, v)) : null; }
    function pt(q, max) { var x = Array.isArray(q) ? fr(q[0], max) : null, y = Array.isArray(q) ? fr(q[1], max) : null; return x === null || y === null ? null : [r1(cadre.x + x * cadre.l), r1(cadre.y + y * cadre.h)]; }
    function forme(p, c) { r.traits.push({ c: c, e: 3, f: 1, p: p.map(function (q) { return [q[0], q[1], .5]; }) }); }
    (Array.isArray(l) ? l : []).slice(0, 16).forEach(function (o) {
      if (!o || typeof o !== 'object') return;
      var c = coul(o.couleur, '#d12f2f'), z = Array.isArray(o.zone) ? [pt(o.zone.slice(0, 2)), pt(o.zone.slice(2, 4))] : [], k;
      if (/^(entourer|souligner|surligner|recolorer)$/.test(o.type) && z[0] && z[1]) {
        var x0 = Math.min(z[0][0], z[1][0]), x1 = Math.max(z[0][0], z[1][0]), y0 = Math.min(z[0][1], z[1][1]), y1 = Math.max(z[0][1], z[1][1]);
        if (o.type === 'souligner') return forme([[x0, r1(y1 + 3)], [x1, r1(y1 + 3)]], c);
        if (o.type === 'recolorer') return r.couleurs.push({ b: [x0, y0, x1, y1], c: c });
        if (o.type === 'surligner') { var ym = r1((y0 + y1) / 2); return r.traits.push({ o: 'surligneur', c: coul(o.couleur, '#ffe14d'), e: r1(Math.max(10, Math.min(36, y1 - y0 + 4))), p: [[x0, ym, .5], [x1, ym, .5]] }); }
        var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2 + 8, ry = (y1 - y0) / 2 + 6, p = [];
        for (k = 0; k <= 48; k++) p.push([r1(cx + rx * Math.cos(k * Math.PI / 24)), r1(cy + ry * Math.sin(k * Math.PI / 24))]);
        return forme(p, c);
      }
      if (o.type === 'fleche') {  // par : point de passage, pour une flèche courbe
        var a = pt(o.de, 1.6), b = pt(o.a, 1.6), v = pt(o.par, 1.6), corps = [a];
        if (!a || !b || (a[0] === b[0] && a[1] === b[1])) return;
        for (k = 1; v && k < 24; k++) { var u = k / 24; corps.push([(1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * v[0] + u * u * b[0], (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * v[1] + u * u * b[1]]); }
        corps.push(b);
        var tr = { c: c, e: 3, f: 1, p: avecPointe(corps, 12, .5) };
        Object.defineProperty(tr, 'fl', { value: { a: a, b: b, v: v } });  // pas enregistré : sert seulement au placement
        return r.traits.push(tr);
      }
      if (o.type === 'texte' && typeof o.md === 'string' && o.md.trim()) {  // pos : là où il commence (au-delà de 1 : à droite ou sous le passage)
        var t = { md: formuleIA(o.md.trim().slice(0, 4000)), c: coul(o.couleur, '#1f5fd1') }, q = pt(o.pos, 1.6);
        if (q) t.pos = q;
        return r.textes.push(t);
      }
      if (o.type === 'graphe' && Array.isArray(o.x) && Array.isArray(o.y) && Array.isArray(o.eq)) {
        var ax = o.x.slice(0, 2).map(Number), ay = o.y.slice(0, 2).map(Number), eq = o.eq.filter(function (e) { return typeof e === 'string' && e.trim(); }).slice(0, 5);
        if (!eq.length || !ax.concat(ay).every(isFinite) || !(ax[1] > ax[0]) || !(ay[1] > ay[0])) return;
        r.plans.push({ x: [ax[0], ax[1], pasJoli((ax[1] - ax[0]) / 10), 0], y: [ay[0], ay[1], pasJoli((ay[1] - ay[0]) / 10), 0], g: true, n: true, o: false, e: true,
          eq: eq.map(function (t, i) { return { t: t.slice(0, 120), c: ['#1f5fd1', '#d12f2f', '#198a4a', '#e07b00', '#7b3fc4'][i] }; }) });
      }
    });
    return r;
  }
  // Flèche propre d'un seul trait : le corps (points), puis la pointe au bout. taille : longueur des branches.
  function avecPointe(corps, taille, pr) {
    var n = corps.length, z = corps[n - 1], k = n - 2;
    while (k > 0 && Math.hypot(z[0] - corps[k][0], z[1] - corps[k][1]) < taille * .6) k--;  // direction prise un peu avant le bout
    var a = Math.atan2(z[1] - corps[k][1], z[0] - corps[k][0]);
    function br(s) { return [r1(z[0] - taille * Math.cos(a + s)), r1(z[1] - taille * Math.sin(a + s)), pr]; }
    return corps.map(function (q) { return [r1(q[0]), r1(q[1]), pr]; }).concat([br(.45), [r1(z[0]), r1(z[1]), pr], br(-.45)]);
  }
  // Courbe tremblée → courbe propre : moyenne glissante (les bouts ne bougent pas), puis un point sur trois.
  function lisser(p) {
    for (var t = 0; t < 4; t++) p = p.map(function (q, i) {
      if (i < 1 || i > p.length - 2) return q;
      var l = p.slice(Math.max(0, i - 2), i + 3);
      return [l.reduce(function (s, x) { return s + x[0]; }, 0) / l.length, l.reduce(function (s, x) { return s + x[1]; }, 0) / l.length];
    });
    return p.filter(function (q, i) { return i % 3 === 0 || i === p.length - 1; });
  }
  // « $64 - 2 = $ » : une espace collée au $ empêche la formule d'être reconnue
  function formuleIA(md) { return md.replace(/(^|[^$\\])\$[ \t]*([^$\n]*?[^\s$])[ \t]*\$(?!\$)/g, '$1$$$2$$'); }
  // L'IA change la couleur de traits de l'élève (la plupart de leurs points dans la zone) : des copies, rien n'est effacé ; un Annuler remet tout.
  function recolorerIA(traits, couleurs) {
    return traits.map(function (t) {
      var z = couleurs.filter(function (k) { return t.o !== 'surligneur' && t.p && t.p.filter(function (q) { return q[0] >= k.b[0] - 4 && q[0] <= k.b[2] + 4 && q[1] >= k.b[1] - 4 && q[1] <= k.b[3] + 4; }).length >= t.p.length * .6; }).pop();
      return z ? Object.assign({}, t, { c: z.c }) : t;
    });
  }
  // </calculs-note>
  function dessinerTableau(ctx, x, papier) {
    var t = x.tab, sombre = papier === 'sombre', k, v;
    ctx.fillStyle = NOTE_PAPIERS[papier] || '#ffffff'; ctx.fillRect(x.x, x.y, x.l, x.h);
    if (t.t) { ctx.fillStyle = sombre ? '#34415a' : '#dfe9f8'; ctx.fillRect(x.x, x.y, x.l, t.l[0]); }
    ctx.strokeStyle = sombre ? '#93a0b8' : '#5d6b82'; ctx.lineWidth = 1.2; ctx.beginPath();
    for (k = 0; k <= t.c.length; k++) { v = x.x + cumul(t.c, k); ctx.moveTo(v, x.y); ctx.lineTo(v, x.y + x.h); }
    for (k = 0; k <= t.l.length; k++) { v = x.y + cumul(t.l, k); ctx.moveTo(x.x, v); ctx.lineTo(x.x + x.l, v); }
    ctx.stroke();
  }
  // Graphique : plan = { x: [début, fin, pas, en π], y: […], g: quadrillage, n: nombres, o: même échelle, e: équations écrites, eq: [{ t: texte, c: couleur }] }
  function bordPlan(p) { return p.n ? 26 : 14; }
  function hauteurPlan(p, l) { var m = 2 * bordPlan(p); return Math.round((l - m) * (p.y[1] - p.y[0]) / (p.x[1] - p.x[0]) + m); }
  var courbes = new WeakMap();  // calculées une fois par graphique
  function courbesDe(x) {
    var r = courbes.get(x), p = x.plan, M = bordPlan(p), L = x.l - 2 * M, H = x.h - 2 * M, ax = p.x, ay = p.y;
    if (r) return r;
    function X(v) { return M + (v - ax[0]) / (ax[1] - ax[0]) * L; }
    function Y(v) { var e = (ay[1] - ay[0]) * 5; return M + (ay[1] - Math.max(ay[0] - e, Math.min(ay[1] + e, v))) / (ay[1] - ay[0]) * H; }
    r = p.eq.map(function (q) {
      var c = { c: q.c, t: q.t.trim(), trace: new Path2D() }, e, n, k, avant = null;
      try { e = lireEquation(q.t); } catch (x2) { return c; }
      if (e.pt) { c.pt = [X(e.pt[0]), M + (ay[1] - e.pt[1]) / (ay[1] - ay[0]) * H]; c.nom = e.nom; c.hors = e.pt[0] < ax[0] || e.pt[0] > ax[1] || e.pt[1] < ay[0] || e.pt[1] > ay[1]; return c; }
      if (e.imp) {
        segmentsCourbe(e.imp, ax, ay, Math.min(240, Math.ceil(L / 3)), Math.min(240, Math.ceil(H / 3))).forEach(function (s) { c.trace.moveTo(X(s[0]), Y(s[1])); c.trace.lineTo(X(s[2]), Y(s[3])); });
        return c;
      }
      for (n = Math.min(2000, Math.ceil(L * 2)), k = 0; k <= n; k++) {
        var vx = ax[0] + (ax[1] - ax[0]) * k / n, vy = e.f(vx);
        if (!isFinite(vy)) { avant = null; continue; }
        var saut = avant !== null && (avant > ay[1] && vy < ay[0] || avant < ay[0] && vy > ay[1]);
        if (saut) { var mi = e.f(vx - (ax[1] - ax[0]) / n / 2); saut = !(mi > Math.min(avant, vy) && mi < Math.max(avant, vy)); }  // asymptote (tan) : on lève le crayon
        c.trace[avant === null || saut ? 'moveTo' : 'lineTo'](X(vx), Y(vy));
        avant = vy;
      }
      return c;
    });
    courbes.set(x, r);
    return r;
  }
  function dessinerPlan(ctx, x, papier) {
    var p = x.plan, M = bordPlan(p), L = x.l - 2 * M, H = x.h - 2 * M, ax = p.x, ay = p.y, sombre = papier === 'sombre', encre = sombre ? '#e8ebf0' : '#1d1d1f', fond = NOTE_PAPIERS[papier] || '#ffffff';
    function X(v) { return M + (v - ax[0]) / (ax[1] - ax[0]) * L; }
    function Y(v) { return M + (ay[1] - v) / (ay[1] - ay[0]) * H; }
    function valeurs(a) { for (var l = [], k = Math.ceil(a[0] / a[2] - 1e-9); k * a[2] <= a[1] + a[2] * 1e-9; k++) l.push(k * a[2]); return l; }
    var vx = valeurs(ax), vy = valeurs(ay), x0 = X(Math.max(ax[0], Math.min(ax[1], 0))), y0 = Y(Math.max(ay[0], Math.min(ay[1], 0)));  // 0 hors des bornes : l'axe passe au bord
    ctx.save();
    ctx.translate(x.x, x.y);
    ctx.fillStyle = fond; ctx.fillRect(0, 0, x.l, x.h);
    ctx.lineCap = 'butt';
    if (p.g) {
      ctx.strokeStyle = sombre ? '#3d4657' : '#d3deee'; ctx.lineWidth = .8; ctx.beginPath();
      vx.forEach(function (v) { ctx.moveTo(X(v), M); ctx.lineTo(X(v), M + H); });
      vy.forEach(function (v) { ctx.moveTo(M, Y(v)); ctx.lineTo(M + L, Y(v)); });
      ctx.stroke();
    }
    ctx.strokeStyle = ctx.fillStyle = encre; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(M, y0); ctx.lineTo(M + L + 9, y0); ctx.moveTo(x0, M + H); ctx.lineTo(x0, M - 9);
    vx.forEach(function (v) { ctx.moveTo(X(v), y0 - 3); ctx.lineTo(X(v), y0 + 3); });
    vy.forEach(function (v) { ctx.moveTo(x0 - 3, Y(v)); ctx.lineTo(x0 + 3, Y(v)); });
    ctx.stroke(); ctx.beginPath();
    ctx.moveTo(M + L + 13, y0); ctx.lineTo(M + L + 6, y0 - 4); ctx.lineTo(M + L + 6, y0 + 4); ctx.moveTo(x0, M - 13); ctx.lineTo(x0 - 4, M - 6); ctx.lineTo(x0 + 4, M - 6); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.rect(M, M, L, H); ctx.clip();
    ctx.lineWidth = 2; ctx.lineJoin = ctx.lineCap = 'round';
    var cs = courbesDe(x).map(function (c) { return Object.assign({}, c, { c: encreSur(c.c, papier) }); });
    cs.forEach(function (c) { if (!c.pt) { ctx.strokeStyle = c.c; ctx.stroke(c.trace); } });
    ctx.restore();
    ctx.font = '12px "Segoe UI", system-ui, sans-serif'; ctx.textBaseline = 'middle';
    function texte(t, tx, ty, al, c) {  // un liseré couleur papier : lisible par-dessus les courbes
      ctx.textAlign = al; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = fond; ctx.strokeText(t, tx, ty);
      ctx.fillStyle = c || encre; ctx.fillText(t, tx, ty);
    }
    if (p.n) {
      var noms = vx.map(function (v) { return graduation(v, ax[3]); }), large = Math.max.apply(null, noms.map(function (t) { return ctx.measureText(t).width; }).concat(1)) + 8;
      var sautX = Math.ceil(large / (ax[2] / (ax[1] - ax[0]) * L)), sautY = Math.ceil(15 / (ay[2] / (ay[1] - ay[0]) * H)), croix = ax[0] <= 0 && ax[1] >= 0 && ay[0] <= 0 && ay[1] >= 0;  // un nombre sur n quand c'est serré, 0 toujours gardé
      vx.forEach(function (v, k) { if (Math.round(v / ax[2]) % sautX === 0 && !(croix && Math.abs(v) < ax[2] / 2)) texte(noms[k], X(v), y0 + 12, 'center'); });
      vy.forEach(function (v) { if (Math.round(v / ay[2]) % sautY === 0 && !(croix && Math.abs(v) < ay[2] / 2)) texte(graduation(v, ay[3]), x0 < 40 ? x0 + (x0 - 6 < ctx.measureText(graduation(v, ay[3])).width ? 6 : -6) : x0 - 6, Y(v), x0 < 40 && x0 - 6 < ctx.measureText(graduation(v, ay[3])).width ? 'left' : 'right'); });
      if (croix) texte('0', x0 - 5, y0 + 12, 'right');
    }
    texte('x', M + L + 8, y0 - 12, 'center'); texte('y', x0 + 13, M - 7, 'center');
    cs.forEach(function (c) {
      if (!c.pt || c.hors) return;
      ctx.fillStyle = c.c; ctx.beginPath(); ctx.arc(c.pt[0], c.pt[1], 4, 0, 7); ctx.fill();
      if (c.nom) texte(c.nom, c.pt[0] + 8, c.pt[1] - 10, 'left', c.c);
    });
    if (p.e) cs.filter(function (c) { return !c.pt && c.t; }).forEach(function (c, k) {
      var t = /=/.test(c.t) ? c.t : 'y = ' + c.t, w = ctx.measureText(t).width;
      ctx.globalAlpha = .85; ctx.fillStyle = fond; ctx.fillRect(M + L - w - 8, M + 1 + k * 17, w + 8, 17); ctx.globalAlpha = 1;
      texte(t, M + L - 4, M + 9 + k * 17, 'right', c.c);
    });
    ctx.restore();
  }
  // Fenêtre « Graphique » : bornes, pas, équations, avec un aperçu. fin(plan) à la validation. p : le graphique à modifier, ou null.
  function dialogueGraphique(p, papier, fin) {
    var corps = document.getElementById('ajout-corps'), neuf = !p, bon = null;
    p = p || { x: [-5, 5, 1, 0], y: [-5, 5, 1, 0], g: true, n: true, o: false, e: true, eq: [] };
    var MODELES = [['0 à 1', ['0', '1', '0,1', '0', '1', '0,1']], ['0 à 10', ['0', '10', '1', '0', '10', '1']], ['−5 à 5', ['−5', '5', '1', '−5', '5', '1']], ['−10 à 10', ['−10', '10', '1', '−10', '10', '1']], ['Trigo (π)', ['−2π', '2π', 'π/2', '−2', '2', '0,5']]];
    function axe(a, v) {
      return '<div class="gr-axe"><strong>' + a + '</strong>' + [['de', 'Début'], ['à', 'Fin'], ['pas', 'Pas']].map(function (c, k) {
        return '<label>' + c[0] + ' <input id="gr-' + a + k + '" maxlength="20" value="' + esc(graduation(v[k], v[3])) + '" aria-label="' + c[1] + ' de l’axe ' + a + '"' + (k === 2 ? ' placeholder="auto"' : '') + '></label>';
      }).join('') + '</div>';
    }
    function ligne(q) {
      return '<div class="gr-eq"><input type="color" value="' + esc(q.c) + '" aria-label="Couleur de la courbe"><input class="gr-t" maxlength="120" value="' + esc(q.t) + '" placeholder="y = 2x + 1" aria-label="Équation"><button type="button" class="icone" title="Enlever" aria-label="Enlever cette équation">✕</button><span class="erreur"></span></div>';
    }
    function couleur(k) { return COUL_COURBES[k % COUL_COURBES.length]; }
    function case_(id, nom, oui) { return '<label class="case"><input type="checkbox" id="gr-' + id + '"' + (oui ? ' checked' : '') + '> ' + nom + '</label>'; }
    document.querySelector('#fenetre-ajout h2').textContent = neuf ? 'Nouveau graphique' : 'Modifier le graphique';
    corps.innerHTML = '<div class="formulaire gr"><div><div class="note-choix">' + MODELES.map(function (x, k) { return '<button type="button" data-modele="' + k + '">' + x[0] + '</button>'; }).join('') + '</div>' +
      axe('x', p.x) + axe('y', p.y) + '<p class="erreur" id="gr-erreur" aria-live="polite"></p>' +
      '<div class="gr-cases">' + case_('g', 'Quadrillage', p.g) + case_('n', 'Nombres sur les axes', p.n) + case_('o', 'Même échelle sur x et y', p.o) + case_('e', 'Écrire les équations', p.e) + '</div>' +
      '<div class="etiquette">Équations et points</div><div id="gr-eqs">' + p.eq.concat(neuf ? [{ t: '', c: couleur(0) }] : []).map(ligne).join('') + '</div>' +
      '<button type="button" class="bouton second petit" id="gr-plus">+ Ajouter une équation</button><p class="info">Exemples : y = x² − 1 · sin(x) · x = 2 · x² + y² = 9 · A(1 ; 2)</p></div>' +
      '<div class="gr-droite"><canvas id="gr-apercu" aria-label="Aperçu du graphique"></canvas><div class="boutons"><button class="bouton" id="gr-ok">' + (neuf ? 'Mettre dans la note' : 'Enregistrer') + '</button></div></div></div>';
    var eqs = document.getElementById('gr-eqs'), err = document.getElementById('gr-erreur'), ok = document.getElementById('gr-ok');
    function v(id) { return document.getElementById('gr-' + id); }
    function relire() {
      var q = { g: v('g').checked, n: v('n').checked, o: v('o').checked, e: v('e').checked, eq: [] }, juste = true;
      err.textContent = '';
      eqs.querySelectorAll('.gr-eq').forEach(function (d) {
        var t = d.querySelector('.gr-t').value.trim(), m = '';
        if (t) try { lireEquation(t); q.eq.push({ t: t, c: d.querySelector('[type=color]').value }); } catch (e) { m = 'Équation pas comprise : ' + e.message; juste = false; }
        d.querySelector('.erreur').textContent = m;
      });
      ['x', 'y'].forEach(function (a) {
        try { q[a] = lireAxe(a, v(a + 0).value, v(a + 1).value, v(a + 2).value); }
        catch (e) {
          juste = false; err.textContent = e.message + ' ';
          if (e.pas) { var b = document.createElement('button'); b.type = 'button'; b.className = 'bouton second petit'; b.textContent = 'Mettre un pas de ' + graduation(e.pas); b.onclick = function () { v(a + 2).value = graduation(e.pas); relire(); }; err.appendChild(b); }
        }
      });
      var cv = v('apercu'), h = 260;
      if (q.x && q.y) {
        if (q.o) { h = hauteurPlan(q, 400); if (h < 70 || h > 1600) { juste = false; h = 260; err.textContent = 'Même échelle impossible avec ces bornes : un axe est beaucoup plus long que l’autre.'; } }
        var k = window.devicePixelRatio || 1, c = cv.getContext('2d');
        cv.width = 400 * k; cv.height = h * k; cv.style.aspectRatio = '400 / ' + h;
        c.setTransform(k, 0, 0, k, 0, 0);
        dessinerPlan(c, { plan: q, x: 0, y: 0, l: 400, h: h }, papier);
      }
      bon = juste ? q : null; ok.disabled = !juste;
    }
    corps.firstChild.oninput = relire;
    corps.firstChild.onclick = function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.modele) { MODELES[b.dataset.modele][1].forEach(function (t, k) { v((k < 3 ? 'x' : 'y') + k % 3).value = t; }); relire(); }
      else if (b.id === 'gr-plus') { eqs.insertAdjacentHTML('beforeend', ligne({ t: '', c: couleur(eqs.children.length) })); eqs.lastElementChild.querySelector('.gr-t').focus(); }
      else if (b.parentNode.className === 'gr-eq') { b.parentNode.remove(); relire(); }
      else if (b === ok && bon) { fenetreAjout.close(); fin(bon); }
    };
    corps.firstChild.onkeydown = function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); if (e.target.className === 'gr-t' && e.target.value.trim()) v('plus').click(); } };
    relire();
    fenetreAjout.showModal();
  }
  // Images d'abord, traits par-dessus (on écrit sur une capture). image(nom) : l'image chargée. sel.d : ce qui est en train d'être déplacé.
  function dessinerZone(ctx, doc, x0, y0, x1, y1, image, sel, enCours) {
    dessinerFond(ctx, doc.fond, x0, y0, x1, y1);
    function poser(x, tracer) {
      var b = boiteDe(x), d = sel && sel.d && sel.objets.has(x) ? sel.d : null;
      if (d) { ctx.save(); ctx.translate(sel.b[0] + d.x, sel.b[1] + d.y); ctx.scale(d.k, d.k); ctx.translate(-sel.b[0], -sel.b[1]); tracer(); ctx.restore(); }
      else if (b[2] >= x0 && b[0] <= x1 && b[3] >= y0 && b[1] <= y1) tracer();
    }
    doc.images.forEach(function (im) {
      poser(im, function () {
        if (im.tab) return dessinerTableau(ctx, im, (doc.fond || {}).couleur);
        if (im.plan) return dessinerPlan(ctx, im, (doc.fond || {}).couleur);
        if (textesCaches.has(im)) return;
        var i = image(im.img);
        if (i.naturalWidth) ctx.drawImage(i, im.x, im.y, im.l, im.h);
        else { ctx.fillStyle = 'rgba(128, 136, 150, .25)'; ctx.fillRect(im.x, im.y, im.l, im.h); }  // pas encore chargée, ou fichier disparu
      });
    });
    doc.traits.forEach(function (t) { poser(t, function () { tracerTrait(ctx, t, (doc.fond || {}).couleur); }); });
    if (enCours) tracerTrait(ctx, enCours, (doc.fond || {}).couleur);
  }
  function distSegment(q, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l)) : 0;
    return Math.hypot(q[0] - a[0] - u * dx, q[1] - a[1] - u * dy);
  }
  // Droite de a vers b, calée à l'horizontale, la verticale ou 45° si elle en est à moins de 5°. a ne bouge pas.
  function droiteVers(a, b, pr) {
    var ang = Math.atan2(b[1] - a[1], b[0] - a[0]), cal = Math.round(ang / (Math.PI / 4)) * Math.PI / 4;
    if (Math.abs(ang - cal) < 0.09) { var D = Math.hypot(b[0] - a[0], b[1] - a[1]); b = [a[0] + Math.cos(cal) * D, a[1] + Math.sin(cal) * D]; }
    return [[r1(a[0]), r1(a[1]), pr], [r1(b[0]), r1(b[1]), pr]];
  }
  // Stylo gardé appuyé sans bouger (comme OneNote) : un trait presque droit devient une droite,
  // un tracé fermé devient un rectangle ou un ovale (carré ou cercle si presque). null : on garde le trait tel quel.
  function formeDe(p) {
    var n = p.length, pr = 0, L = 0, k, r = r1;
    if (n < 4) return null;
    p.forEach(function (q) { pr += q[2]; });
    pr = Math.round(pr / n * 100) / 100;
    // Rectangle qui contient le tracé, vu penché de l'angle th (0 : droit).
    function cadreDe(pts, th) {
      var c = Math.cos(th), s = Math.sin(th), b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      b.q = pts.map(function (q) {
        var x = q[0] * c + q[1] * s, y = q[1] * c - q[0] * s;
        b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
        return [x, y];
      });
      b.w = b.x1 - b.x0; b.h = b.y1 - b.y0; b.cx = (b.x0 + b.x1) / 2; b.cy = (b.y0 + b.y1) / 2;
      return b;
    }
    function ecartOvale(b) {  // écart moyen à l'ovale inscrit dans le cadre (0 : parfait)
      return b.q.reduce(function (s, q) { return s + Math.abs(Math.hypot((q[0] - b.cx) / (b.w / 2), (q[1] - b.cy) / (b.h / 2)) - 1); }, 0) / b.q.length;
    }
    var b = cadreDe(p, 0), taille = Math.max(b.w, b.h), a = p[0], z = p[n - 1], D = Math.hypot(z[0] - a[0], z[1] - a[1]);
    for (k = 1; k < n; k++) L += Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]);
    if (taille < 24) return null;  // une lettre, pas une forme
    if (D > 0.8 * taille && L < 1.15 * D) {  // droite
      var ecart = 0;
      p.forEach(function (q) { ecart = Math.max(ecart, distSegment(q, a, z)); });
      return ecart > Math.max(3, 0.06 * D) ? null : droiteVers(a, z, pr);
    }
    // Points régulièrement espacés : une main qui ralentit ne pèse pas plus.
    var pts = [a], pas = L / 80, reste = pas;
    for (k = 1; k < n; k++) {
      var u = p[k - 1], d = Math.hypot(p[k][0] - u[0], p[k][1] - u[1]), fait = 0;
      while (d - fait >= reste) { fait += reste; pts.push([u[0] + (p[k][0] - u[0]) * fait / d, u[1] + (p[k][1] - u[1]) * fait / d]); reste = pas; }
      reste -= d - fait;
    }
    // Flèche d'un seul trait : le corps, puis un demi-tour net (la pointe) vers la fin. Courbe gardée, mais lissée.
    var N1 = pts.length, ip = -1, tour = 0;
    for (k = Math.ceil(N1 * .5); k < N1 - 3; k++) {
      if (ip > 0 && tour <= 1.9 && k - ip > 3) { ip = -1; tour = 0; }  // virage trop doux : on cherche plus loin
      var v1 = [pts[k][0] - pts[k - 3][0], pts[k][1] - pts[k - 3][1]], v2 = [pts[k + 3][0] - pts[k][0], pts[k + 3][1] - pts[k][1]];
      var an = Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1))));
      if (an > tour && (ip < 0 || k - ip <= 3)) { tour = an; ip = k; }  // le premier demi-tour net : la pointe, pas le bout d'une branche
      else if (ip > 0 && tour > 1.9 && k - ip > 3) break;
    }
    if (ip > 0 && tour > 1.9) {
      var T = pts[ip], barbe = 0, corpsF = pts.slice(0, ip + 1), ec = 0, lc = 0;
      pts.slice(ip).forEach(function (q) { barbe = Math.max(barbe, Math.hypot(q[0] - T[0], q[1] - T[1])); });
      for (k = 1; k < corpsF.length; k++) lc += Math.hypot(corpsF[k][0] - corpsF[k - 1][0], corpsF[k][1] - corpsF[k - 1][1]);
      if (barbe > 5 && barbe < .6 * lc && (N1 - ip) < N1 * .45) {
        corpsF.forEach(function (q) { ec = Math.max(ec, distSegment(q, a, T)); });
        corpsF = ec <= Math.max(3, .05 * lc) ? droiteVers(a, T, pr) : lisser(corpsF);
        return avecPointe(corpsF, Math.max(8, Math.min(40, barbe)), pr);
      }
    }
    // Là où le tracé se referme : les bouts qui dépassent ou se croisent sont coupés.
    var N = pts.length, i0 = 0, j0 = N - 1, ferme = Infinity;
    for (var i = 0; i < N * 0.25; i++) for (var j = N - 1; j > N * 0.75; j--) {
      var e = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) + (i + N - 1 - j) * pas * 0.05;  // à distance égale, on coupe le moins possible
      if (e < ferme) { ferme = e; i0 = i; j0 = j; }
    }
    pts = pts.slice(i0, j0 + 1);
    b = cadreDe(pts, 0); taille = Math.max(b.w, b.h);
    if (ferme > 0.55 * taille || L < 1.7 * taille || Math.min(b.w, b.h) < 8) return null;  // pas une forme fermée
    var eE = ecartOvale(b), eR = b.q.reduce(function (s, q) { return s + Math.min(q[0] - b.x0, b.x1 - q[0], q[1] - b.y0, b.y1 - q[1]); }, 0) / pts.length / Math.min(b.w, b.h);
    if (eR < 0.08 && eR < eE * 0.6) {
      if (Math.abs(b.w - b.h) < 0.12 * taille) b.w = b.h = (b.w + b.h) / 2;  // carré
      return [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(function (s) { return [r(b.cx + s[0] * b.w / 2), r(b.cy + s[1] * b.h / 2), pr]; });
    }
    var th = 0, eP = eE;  // ovale penché : seulement s'il colle nettement mieux que l'ovale droit
    for (k = 5; k < 90; k += 5) { var bk = cadreDe(pts, k * Math.PI / 180), ek = ecartOvale(bk); if (ek < eP) { eP = ek; th = k * Math.PI / 180; } }
    if (eP < eE * 0.6 && eE > 0.08) { b = cadreDe(pts, th); eE = eP; } else th = 0;
    if (eE > 0.24) return null;
    if (Math.abs(b.w - b.h) < 0.15 * Math.max(b.w, b.h)) b.w = b.h = (b.w + b.h) / 2;  // cercle
    var o = [], co = Math.cos(th), si = Math.sin(th);
    for (k = 0; k <= 72; k++) {
      var x = b.cx + Math.cos(k * Math.PI / 36) * b.w / 2, y = b.cy + Math.sin(k * Math.PI / 36) * b.h / 2;
      o.push([r(x * co - y * si), r(x * si + y * co), pr]);
    }
    return o;
  }
  // Une note des premières versions (en pages) : ses pages mises bout à bout sur une seule feuille.
  function noteSansPages(doc) {
    if (!doc || !Array.isArray(doc.pages)) return doc || {};
    var traits = [];
    doc.pages.forEach(function (pg, i) {
      (pg.traits || []).forEach(function (t) { traits.push(Object.assign({}, t, { p: t.p.map(function (q) { return [q[0], q[1] + i * NOTE_H, q[2]]; }) })); });
    });
    return { version: 2, fond: doc.fond, l: NOTE_L, h: Math.max(1, doc.pages.length) * NOTE_H, traits: traits };
  }

  // Une nouvelle note reprend le dernier type de page choisi, mais toujours sur papier blanc.
  function fondDefaut() { return Object.assign({ type: 'lignes', ecart: 'moyen', marge: true }, lire('note-fond', null), { couleur: 'blanc' }); }
  function noteComplete(doc) {  // une note relue du fichier : objets abîmés laissés de côté, tailles par défaut
    doc = noteSansPages(doc);
    doc.version = 2;
    doc.traits = Array.isArray(doc.traits) ? doc.traits.filter(function (t) { return t && Array.isArray(t.p); }) : [];
    doc.images = Array.isArray(doc.images) ? doc.images.filter(objetValide) : [];
    doc.l = Math.max(NOTE_L, +doc.l || 0); doc.h = Math.max(NOTE_H, +doc.h || 0);
    doc.fond = doc.fond || fondDefaut();
    return doc;
  }
  // La partie écrite, découpée en pages A4 (150 dpi) entre les tableaux, images et lignes d'écriture : des JPEG que le serveur assemble.
  function pagesNote(doc, image) {
    var largeur = NOTE_L, bas = 0, blocs = [], cv = document.createElement('canvas');
    doc.images.concat(doc.traits).forEach(function (t) { var b = boiteDe(t); largeur = Math.max(largeur, b[2] + 20); bas = Math.max(bas, b[3] + 20); });
    var hp = largeur * NOTE_H / NOTE_L, haut = hp * .025, k = 1240 / largeur, pages = [];  // haut : marge en haut des pages suivantes
    doc.images.concat(doc.traits).forEach(function (t) { var b = boiteDe(t); blocs = blocs.concat(t.tab ? blocsTableau(t, hp) : [[b[1], b[3]]]); });
    var coupes = coupesPages(blocs, bas, hp, hp - haut);
    cv.width = 1240; cv.height = 1754;
    var c = cv.getContext('2d');
    return Promise.all(doc.images.map(function (x) { return x.img && image(x.img).decode().catch(function () {}); })).then(function () {  // toutes les images chargées
      coupes.forEach(function (y, i) {
        var h0 = i ? y - haut : 0, fin = i + 1 < coupes.length ? coupes[i + 1] : h0 + hp;
        c.setTransform(k, 0, 0, k, 0, -h0 * k);
        dessinerFond(c, doc.fond, 0, h0, largeur, h0 + hp);
        c.save(); c.beginPath(); c.rect(0, y, largeur, fin - y); c.clip();
        dessinerZone(c, doc, 0, y, largeur, fin, image);
        c.restore();
        pages.push(cv.toDataURL('image/jpeg', 0.9));
      });
      return pages;
    });
  }
  // Enregistre le PDF d'une note sans l'ouvrir (avant de la transcrire, depuis une liste).
  function exporterNote(m, nom) {
    var q = 'm=' + encodeURIComponent(m.chemin) + '&nom=' + encodeURIComponent(nom), chargees = {};
    return fetch('/api/note?' + q).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.erreur);
      if (j.note.type === 'texte') {  // note tapée : mise en page hors de l'écran, puis PDF + texte pour l'IA (pas de transcription)
        var p = document.createElement('div');
        p.className = 'txt-page';
        p.innerHTML = '<div class="txt-entete"></div><div class="txt-corps"></div>';
        p.firstChild.innerHTML = nettoyerHtml(j.note.entete); p.lastChild.innerHTML = nettoyerHtml(j.note.html);
        return pagesTexte(p, '/api/note?' + q).then(function () { return 'texte'; });
      }
      return pagesNote(noteComplete(j.note), function (f) {
        if (!chargees[f]) { chargees[f] = new Image(); chargees[f].src = '/api/note-image?' + q + '&f=' + f; }
        return chargees[f];
      });
    }).then(function (pages) { return posterJson('/api/note-pdf?' + q, { pages: pages }); });
  }

  // Nouvelle note : nom, matière (celle où l'on est), chapitre (ou un nouveau). Depuis Mes cours ou l'icône cahier en haut.
  function dialogueNouvelleNote(m0, chap0) {
    var corps = document.getElementById('ajout-corps'), dt = new Date(), mats;
    if (!D.matieres.length) return alert('Crée d’abord une matière.');
    // Seulement les matières de l'année actuelle : celle de la matière ouverte, sinon la plus avancée.
    var annee = m0 ? m0.annee : D.matieres.map(function (x) { return x.annee; }).sort(function (a, b) { return rangAnnee(b) - rangAnnee(a); })[0];
    mats = D.matieres.filter(function (x) { return x.annee === annee; });
    m0 = m0 || matiere(lire(CLE_DERNIERE, ''));
    if (mats.indexOf(m0) < 0) m0 = mats[0];
    document.querySelector('#fenetre-ajout h2').textContent = 'Nouvelle note';
    var genre = lire('note-genre', 'manuscrit') === 'texte' ? 'texte' : 'manuscrit';
    corps.innerHTML = '<div class="formulaire">' +
      '<div class="segment" role="radiogroup" aria-label="Genre de note" id="nn-genre">' + [['manuscrit', 'Manuscrit (stylet)'], ['texte', 'Texte (comme Word)']].map(function (g) {
        return '<button type="button" role="radio" data-g="' + g[0] + '" aria-checked="' + (g[0] === genre) + '"' + (g[0] === genre ? ' class="actif"' : '') + '>' + g[1] + '</button>';
      }).join('') + '</div>' +
      '<label class="champ">Nom<input id="nn-nom" maxlength="100" value="Note du ' + dt.getDate() + '-' + (dt.getMonth() + 1) + '-' + dt.getFullYear() + '"></label>' +
      '<label class="champ">Matière<select id="nn-mat">' + mats.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === m0.id ? ' selected' : '') + '>' + esc(x.nom) + '</option>'; }).join('') + '</select></label>' +
      '<div class="champ">Chapitre<div class="nn-chap"><select id="nn-chap" aria-label="Chapitre"></select><button type="button" class="bouton second" id="nn-plus" title="Nouveau chapitre" aria-label="Nouveau chapitre">+</button></div>' +
      '<input id="nn-nouveau" maxlength="100" placeholder="Nom du nouveau chapitre" aria-label="Nom du nouveau chapitre" hidden></div>' +
      '<p class="erreur" id="nn-erreur"></p><div class="boutons"><button class="bouton" id="nn-ok">Créer et écrire</button></div></div>';
    var selM = document.getElementById('nn-mat'), selC = document.getElementById('nn-chap'), nv = document.getElementById('nn-nouveau');
    document.getElementById('nn-genre').onclick = function (e) {
      var x = e.target.closest('[data-g]');
      if (!x) return;
      genre = x.dataset.g; ecrire('note-genre', genre);
      this.querySelectorAll('[data-g]').forEach(function (y) { y.classList.toggle('actif', y === x); y.setAttribute('aria-checked', y === x); });
    };
    function chapitres() {
      var m = matiere(selM.value), chaps = chapitresDe(m).filter(function (c) { return c.id !== 'autres'; });
      selC.innerHTML = '<option value="">Sans chapitre</option>' + chaps.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === chap0 ? ' selected' : '') + '>' + esc(c.titre) + '</option>'; }).join('');
      nv.hidden = true; nv.value = ''; selC.disabled = false;
    }
    selM.onchange = function () { chap0 = ''; chapitres(); };
    document.getElementById('nn-plus').onclick = function () { nv.hidden = !nv.hidden; selC.disabled = !nv.hidden; if (!nv.hidden) nv.focus(); };
    chapitres();
    fenetreAjout.showModal();
    var champNom = document.getElementById('nn-nom');
    champNom.select();
    document.getElementById('nn-ok').onclick = function () {
      var b = this, m = matiere(selM.value), t = champNom.value.replace(/[\\/:*?"<>|]+/g, '-').replace(/^[\s_.]+|[\s.]+$/g, ''), nouveau = nv.hidden ? '' : nv.value.trim();
      if (!t) return champNom.focus();
      if (!nv.hidden && !nouveau) return nv.focus();
      b.disabled = true;
      posterJson('/api/note-nouvelle?m=' + encodeURIComponent(m.chemin) + '&nom=' + encodeURIComponent(t) +
        (nouveau ? '&chapNouveau=' + encodeURIComponent(nouveau) : '&chap=' + encodeURIComponent(selC.value)),
        genre === 'texte' ? { type: 'texte', version: 2, html: '', entete: '', traits: [] } : { version: 2, traits: [], fond: fondDefaut() })
        .then(function (j) { fenetreAjout.close(); aller('#/m/' + m.id + '/note/' + encodeURIComponent(j.nom)); rechargerDonnees(true).catch(function () {}); })  // l'IA a besoin du chapitre choisi
        .catch(function (err) { b.disabled = false; document.getElementById('nn-erreur').textContent = 'Note pas créée : ' + err.message; });
    };
  }
  var bEcrire = document.getElementById('ecrire');
  if (bEcrire) bEcrire.hidden = !APPLI_PC;
  if (bEcrire) bEcrire.onclick = function () {
    var p = morceaux(), m = p[0] === 'm' ? matiere(p[1]) : null, chap = '';
    if (m && p[2] === 'chap') { var c = chapitresDe(m)[+p[3]]; chap = c ? c.id : ''; }
    dialogueNouvelleNote(m, chap);
  };

  // ---------- l'IA dans une note : la zone choisie part en image, la réponse revient en carte (une image, comme une capture) ----------
  var ACTIONS_IA = [['expliquer', 'Expliquer ce passage', 'Explication'], ['corriger', 'Corriger ce passage', 'Correction'], ['schema', 'Faire un schéma', 'Schéma'],
    ['indice', 'Donner un indice', 'Indice'], ['resoudre', 'Résoudre étape par étape', 'Résolution'], ['exercice', 'Proposer un exercice semblable', 'Exercice'], ['propre', 'Mettre au propre', 'Au propre']];
  var noteOuverte = null;  // { base, poser } : la note à l'écran
  var derniereFermeture = null;  // dernier enregistrement d'une note fermée (les réponses arrivées après s'ajoutent à la suite, une par une)
  // Où poser la réponse : sous la zone b ; si c'est pris, à droite ; sinon plus bas, dès qu'il y a la place.
  // La place x, y, l, h ne recouvre rien (un trait libre ne compte que là où il passe vraiment).
  function placeVide(doc, x, y, l, h) {
    return !doc.images.concat(doc.traits).some(function (o) {
      var c = boiteDe(o);
      if (c[2] <= x || c[0] >= x + l || c[3] <= y || c[1] >= y + h) return false;
      return !o.p || o.f || o.p.some(function (q) { return q[0] > x && q[0] < x + l && q[1] > y && q[1] < y + h; });
    });
  }
  function placeLibre(doc, b, l, h) {
    var objets = doc.images.concat(doc.traits);
    function libre(x, y) {
      return !objets.some(function (o) {
        var c = boiteDe(o);
        if (c[2] <= x || c[0] >= x + l || c[3] <= y || c[1] >= y + h) return false;
        return !o.p || o.f || o.p.some(function (q) { return q[0] > x && q[0] < x + l && q[1] > y && q[1] < y + h; });
      });
    }
    var x = Math.max(8, b[0]), y = b[3] + 16;
    if (libre(x, y)) return [x, y];
    if (libre(b[2] + 24, b[1])) return [b[2] + 24, b[1]];
    while (!libre(x, y)) y += 40;
    return [x, y];
  }
  var cssKatex = null;  // feuille de style de KaTeX avec ses polices dedans : une image ne va rien chercher dehors
  function katexIntegre() {
    function enDonnees(u) {
      return fetch('vendor/katex/' + u).then(function (r) { return r.blob(); }).then(function (f) {
        return new Promise(function (ok, non) { var l = new FileReader(); l.onload = function () { ok([u, l.result]); }; l.onerror = non; l.readAsDataURL(f); });
      });
    }
    cssKatex = cssKatex || fetch('vendor/katex/katex.min.css').then(function (r) { return r.text(); }).then(function (css) {
      var re = /src:[^;}]*?url\((fonts\/[^)]+\.woff2)\)[^;}]*/g, polices = [];
      css.replace(re, function (_, u) { polices.push(u); });
      return Promise.all(polices.map(enDonnees)).then(function (l) {
        var d = {};
        l.forEach(function (x) { d[x[0]] = x[1]; });
        return css.replace(re, function (_, u) { return 'src:url(' + d[u] + ') format("woff2")'; });
      });
    }).catch(function (e) { cssKatex = null; throw e; });
    return cssKatex;
  }
  var CSS_CARTE = '.carte{box-sizing:border-box;--encre:#1d1d1f;--doux:#5d6677;--trait:#d5dbe6;--accent:#2b6fd6;--feuille:#fff;--papier:#f3f6fb;padding:12px 18px 14px;background:#fff;color:#1d1d1f;border:1px solid #c9d4e8;border-left:4px solid #2b6fd6;border-radius:10px;font:15px/1.5 "Segoe UI",system-ui,sans-serif;overflow-wrap:anywhere}' +
    '.carte .titre{color:#2b6fd6;font-size:12px;font-weight:600}.carte p,.carte ul,.carte ol{margin:6px 0}.carte ul,.carte ol{padding-left:22px}.carte h1,.carte h2,.carte h3{font-size:16px;margin:8px 0 4px}' +
    '.carte table{border-collapse:collapse;font-size:14px}.carte th,.carte td{border:1px solid #d5dbe6;padding:4px 8px}.carte code{background:#f3f6fb;padding:1px 4px;border-radius:4px}.carte pre{background:#f3f6fb;padding:8px;border-radius:8px;white-space:pre-wrap}' +
    '.carte blockquote{margin:8px 0;padding:4px 12px;border-left:3px solid #e0a030;background:#fdf8ec}.carte .katex-display{margin:8px 0}.carte img,.carte svg.schema,.carte .visuel svg{display:block;width:100%;height:auto;margin:6px auto}.carte .katex{font-size:1.12em}' +
    '.carte.encre{background:transparent;border:0;padding:2px 4px;font-family:"Fredoka","Segoe UI",system-ui,sans-serif;font-weight:500;font-size:16px;line-height:1.45}.carte.encre strong,.carte.encre b{font-weight:650}.ann-rouge{color:#d12f2f;font-weight:600}.ann-bleu{color:#1f5fd1;font-weight:600}.ann-vert{color:#198a4a;font-weight:600}' +
    '.ann-orange{color:#e07b00;font-weight:600}.ann-violet{color:#7b3fc4;font-weight:600}.ann-entoure{border:1.5px solid currentColor;border-radius:999px;padding:0 .45em}.ann-souligne{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px}';
  // Markdown → { png, l, h } : mis en page à l'abri des styles de l'appli, puis dessiné en image.
  function carteIA(titre, md, largeur, encre) {
    var corps = new DOMParser().parseFromString(rendre(md), 'text/html').body, hote = document.createElement('div');  // document inerte : rien ne s'exécute
    visuels(corps);
    corps.querySelectorAll('script, style, iframe, object, embed, link, form, input, button, img:not([src^="data:image/"])').forEach(function (x) { x.remove(); });
    corps.querySelectorAll('*').forEach(function (x) { Array.prototype.slice.call(x.attributes).forEach(function (a) { if (/^on/i.test(a.name)) x.removeAttribute(a.name); }); });
    var schemas = Array.prototype.slice.call(corps.querySelectorAll('code.language-mermaid'));
    if (schemas.length && window.mermaid) mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict' });
    return schemas.reduce(function (p, c, k) {
      return p.then(function () { return mermaid.render('ia-schema-' + Date.now() + k, c.textContent); }).then(function (r) {
        var d = document.createElement('div');
        d.innerHTML = r.svg;
        d.firstElementChild.classList.add('schema');
        d.firstElementChild.style.maxWidth = '100%';
        c.parentNode.replaceWith(d);
      }).catch(function () { /* schéma illisible : on laisse son texte */ });
    }, Promise.resolve()).then(function () { return Promise.all([corps.querySelector('.katex') ? katexIntegre() : '', encre ? policeMain() : '']); }).then(function (l) {
      var css = l.join('');
      var carte = document.createElement('div'), style = document.createElement('style');
      carte.className = encre ? 'carte encre' : 'carte';
      carte.style.width = largeur + 'px';
      if (encre) carte.style.color = encre;  // écrit à l'encre sur la feuille, sans cadre : modifiable comme un texte
      else carte.innerHTML = '<div class="titre">' + esc(titre) + ' · IA</div>';
      while (corps.firstChild) carte.appendChild(corps.firstChild);
      style.textContent = css + CSS_CARTE;
      hote.style.cssText = 'all:initial;position:fixed;left:-9999px;top:0;zoom:' + 1 / (parseFloat(document.documentElement.style.zoom) || 1);
      hote.attachShadow({ mode: 'open' }).append(style, carte);
      document.body.appendChild(hote);
      carte.getBoundingClientRect();  // mise en page : demande les polices
      return Promise.all(Array.prototype.map.call(carte.querySelectorAll('img'), function (i) { return i.decode().catch(function () { i.remove(); }); }).concat(document.fonts.ready)).then(function () {
        var h = Math.ceil(carte.offsetHeight) + 2, img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + largeur + '" height="' + h + '"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">' +
          new XMLSerializer().serializeToString(style) + new XMLSerializer().serializeToString(carte) + '</div></foreignObject></svg>');
        return img.decode().then(function () { return new Promise(function (ok) { setTimeout(ok, 150); }); }).then(function () {  // le temps que les polices de l'image soient prêtes
          var cv = document.createElement('canvas'), k = Math.min(2, 8000 / h);
          cv.width = Math.round(largeur * k); cv.height = Math.round(h * k);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          return { png: cv.toDataURL('image/png'), l: largeur, h: h };
        });
      });
    }).finally(function () { hote.remove(); });
  }
  // Demande, attend, dessine et pose la réponse. Continue même si on quitte la note : la réponse y est ajoutée directement.
  // Objets de l'IA pas encore placés (textes, graphiques) : posés près du passage, sans rien recouvrir. Les traits (entourer, flèches) ont déjà leur place.
  function placerIA(doc, b, objs) {
    var tmp = { images: doc.images.slice(), traits: doc.traits.concat(objs.traits) };
    function prend(x) { return tmp.images.some(function (o) { var c = boiteDe(o); return !(c[2] <= x.x || c[0] >= x.x + x.l || c[3] <= x.y || c[1] >= x.y + x.h); }); }
    objs.images.filter(function (x) { return x.x != null; }).forEach(function (x) {  // posé par l'IA à côté de ce qu'il commente : glissé un peu plus bas si la place est prise
      var y0 = x.y, x0 = x.x;
      for (var k = 0; k < 40 && prend(x); k++) x.y = r1(y0 + (k < 20 ? k + 1 : 19 - k) * 8);  // un peu plus bas (l'ordre des notes est gardé), sinon un peu plus haut
      if (prend(x)) { var p = placeLibre(tmp, [x.x, y0, x.x + x.l, y0], x.l, x.h); x.x = p[0]; x.y = p[1]; }
      tmp.images.push(x);
      if (x.x !== x0 || x.y !== y0) objs.traits.forEach(function (t, i) {  // la flèche qui partait de cette note la suit
        var f = t.fl;
        if (!f || f.a[0] < x0 - 30 || f.a[0] > x0 + x.l + 30 || f.a[1] < y0 - 30 || f.a[1] > y0 + x.h + 30) return;
        var a = [r1(f.a[0] + x.x - x0), r1(f.a[1] + x.y - y0)], corps = [a], v = f.v && [f.v[0] + (x.x - x0) / 2, f.v[1] + (x.y - y0) / 2];
        for (var k2 = 1; v && k2 < 24; k2++) { var u = k2 / 24; corps.push([(1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * v[0] + u * u * f.b[0], (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * v[1] + u * u * f.b[1]]); }
        corps.push(f.b);
        objs.traits[i] = { c: t.c, e: t.e, f: 1, p: avecPointe(corps, 12, .5) };
      });
    });
    // Tout ce qui commence sous y descend de d (la feuille, et ce que l'IA a déjà posé) : des copies, Annuler remet tout.
    function decaler(y, d) {
      function bas(o) { return boiteDe(o)[1] >= y; }
      function desc(o) { return o.p ? Object.assign({}, o, { p: o.p.map(function (q) { return [q[0], r1(q[1] + d), q[2]]; }) }) : Object.assign({}, o, { y: r1(o.y + d) }); }
      doc.images = doc.images.map(function (o) { return bas(o) ? desc(o) : o; });
      doc.traits = doc.traits.map(function (o) { return bas(o) ? desc(o) : o; });
      objs.images.forEach(function (o) { if (o.x != null && o.y >= y) o.y = r1(o.y + d); });
      objs.traits = objs.traits.map(function (o) { return bas(o) ? desc(o) : o; });
      doc.h = (doc.h || NOTE_H) + d;
      tmp = { images: doc.images.concat(objs.images.filter(function (o) { return o.x != null; })), traits: doc.traits.concat(objs.traits) };
    }
    // Texte principal, graphique : juste en dessous, sinon à droite, au-dessus, à gauche ; sinon on fait de la place en dessous.
    objs.images.forEach(function (x) {
      if (tmp.images.indexOf(x) >= 0) return;
      var c = [[b[0], b[3] + 16], [b[2] + 24, b[1]], [b[0], b[1] - x.h - 16], [b[0] - x.l - 24, b[1]]].filter(function (p) {
        return p[0] >= 8 && p[1] >= 8 && p[0] + x.l <= Math.max(doc.l || NOTE_L, NOTE_L) && placeVide(tmp, p[0], p[1], x.l, x.h);  // sans sortir de la feuille
      })[0];
      if (!c) { decaler(b[3] + 8, x.h + 32); c = [b[0], b[3] + 16]; }
      x.x = r1(Math.max(8, c[0])); x.y = r1(c[1]); tmp.images.push(x);
      b = [x.x, x.y, x.x + x.l, x.y + x.h - 8];  // le bloc suivant se range par rapport à celui-ci
    });
    return objs;
  }
  // Demande, attend, et écrit la réponse sur la feuille (texte modifiable, cercles, flèches, graphiques). Continue même si on quitte la note.
  function demanderIA(m, base, titre, corps, b, cadre, fond) {
    var params = base.split('?')[1], rep = '', err = '', largeur = Math.round(Math.max(400, Math.min(640, b[2] - b[0])));
    return posterJson('/api/claude/note?m=' + encodeURIComponent(m.chemin), corps).then(function (j) {
      return suivreTache(j.tache, function (e) { if (e.type === 'texte') rep = e.texte; if (e.type === 'erreur') err = e.texte; });  // le dernier texte est la réponse
    }).then(function (etat) {
      if (etat === 'pas-connecte') ouvrirClaude();
      if (etat !== 'fini' || !rep) throw new Error(err || 'l’IA n’a rien répondu');
      var a = actionsIA(rep, cadre), blocs = (a.md ? [{ md: a.md, c: '#1d1d1f' }] : []).concat(a.textes);
      if (!blocs.length && !a.traits.length && !a.plans.length && !a.couleurs.length) throw new Error('l’IA n’a rien répondu');
      return Promise.all(blocs.map(function (x) {
        return carteIA(titre, x.md, x.pos ? 280 : largeur, encreSur(x.c, fond)).then(function (c) {
          return posterJson('/api/note-image?' + params, { image: c.png }).then(function (j) { return Object.assign({ img: j.img, l: c.l, h: c.h, texte: { md: x.md, c: x.c } }, x.pos ? { x: x.pos[0], y: x.pos[1] } : {}); });
        });
      })).then(function (imgs) {
        return { images: imgs.concat(a.plans.map(function (p) { return { plan: p, l: 360, h: 270 }; })), traits: a.traits, couleurs: a.couleurs };
      });
    }).then(function (objs) {
      if (noteOuverte && noteOuverte.base === base) return noteOuverte.poser(objs, b);
      return derniereFermeture = Promise.resolve(derniereFermeture).catch(function () {}).then(function () { return fetch(base); }).then(function (r) { return r.json(); }).then(function (n) {
        if (!n.ok) throw new Error(n.erreur);
        if (noteOuverte && noteOuverte.base === base) return noteOuverte.poser(objs, b);  // rouverte entre-temps
        var doc = noteSansPages(n.note);
        doc.images = doc.images || []; doc.traits = doc.traits || [];
        placerIA(doc, b, objs);
        doc.images = doc.images.concat(objs.images); doc.traits = recolorerIA(doc.traits, objs.couleurs).concat(objs.traits);
        objs.images.concat(objs.traits).forEach(function (x) { var c = boiteDe(x); doc.l = Math.max(doc.l || NOTE_L, c[2] + 100); doc.h = Math.max(doc.h || NOTE_H, c[3] + 300); });
        return posterJson(base, doc).then(function () { bandeauClaude('<strong>Réponse de l’IA ajoutée</strong><br>Elle t’attend dans ta note.', 6000); });
      });
    });
  }

  // ---------- note texte (appli PC) : comme Word, dans le même fichier Mes cours/<nom>.note.json ({ type: 'texte', html, entete }) ----------
  // Contenu collé ou relu du fichier : jamais de script ni de lien javascript (l'appli écrit des fichiers sur le PC).
  var BALISES_INTERDITES = 'script,style,iframe,frame,frameset,object,embed,link,meta,base,form,input,button,textarea,select,option,template,noscript,audio,video,source,foreignObject';
  function nettoyerHtml(html) {
    var corps = new DOMParser().parseFromString('<!doctype html><body>' + (html || ''), 'text/html').body;
    corps.querySelectorAll(BALISES_INTERDITES).forEach(function (x) { x.remove(); });
    corps.querySelectorAll('*').forEach(function (x) {
      Array.prototype.slice.call(x.attributes).forEach(function (a) {
        var n = a.name.toLowerCase(), v = a.value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase();
        if (/^on/.test(n) || n === 'contenteditable' || n === 'srcdoc' || n === 'formaction' || n === 'action') return x.removeAttribute(a.name);
        if (/(^|:)href$/.test(n) && !/^(https?:|#|mailto:)/.test(v)) return x.removeAttribute(a.name);
        if (n === 'src' && !(x.tagName === 'IMG' && /^(data:image\/(png|jpeg|gif|webp);|\/api\/note-image\?)/.test(v))) return x.removeAttribute(a.name);
        if (n === 'style' && /url\(|expression|javascript:/.test(v)) x.removeAttribute(a.name);
      });
    });
    return corps.innerHTML;
  }
  // Texte de la note pour l'IA (Mes cours/<nom>.md) : titres, listes et tableaux gardés, le reste en paragraphes.
  function htmlVersMd(racine) {
    var l = [];
    racine = racine.cloneNode(true);
    racine.querySelectorAll('.katex').forEach(function (k) {  // formule : son LaTeX, pas le texte affiché en double
      var a = k.querySelector('annotation[encoding="application/x-tex"]');
      k.replaceWith(a ? (k.closest('.katex-display') ? '$$' + a.textContent + '$$' : '$' + a.textContent + '$') : k.textContent);
    });
    Array.prototype.forEach.call(racine.children, function (b) {
      var t = b.tagName;
      if (/^H[1-4]$/.test(t)) l.push('#'.repeat(+t[1]) + ' ' + b.innerText.trim());
      else if (t === 'UL' || t === 'OL') Array.prototype.forEach.call(b.querySelectorAll('li'), function (li, i) { l.push((t === 'OL' ? (i + 1) + '. ' : '- ') + li.innerText.trim()); });
      else if (t === 'TABLE') Array.prototype.forEach.call(b.rows, function (r, i) {
        var c = Array.prototype.map.call(r.cells, function (x) { return x.innerText.trim().replace(/\|/g, '\\|').replace(/\n/g, ' '); });
        l.push('| ' + c.join(' | ') + ' |');
        if (!i) l.push('|' + c.map(function () { return ' --- '; }).join('|') + '|');
      });
      else if (b.innerText.trim()) l.push(b.innerText.trim());
      l.push('');
    });
    return l.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  var CSS_TXT_PAGE = '.txt-page{box-sizing:border-box;width:794px;padding:56px 72px 64px;background:#fff;color:#1d1d1f;font:500 16px/1.55 "Fredoka","Segoe UI",system-ui,sans-serif;overflow-wrap:anywhere}' +
    '.txt-entete{min-height:22px;padding-bottom:8px;margin-bottom:18px;border-bottom:1px solid #d5dbe6;color:#5d6677;font-size:13px}.txt-entete:empty{border-bottom-color:transparent}' +
    '.txt-corps h1{font-size:28px;margin:18px 0 8px}.txt-corps h2{font-size:22px;margin:16px 0 6px}.txt-corps h3{font-size:18px;margin:14px 0 4px}.txt-corps p{margin:0 0 8px}' +
    '.txt-corps table{border-collapse:collapse;margin:8px 0;width:100%}.txt-corps td,.txt-corps th{border:1px solid #9aa6b8;padding:5px 8px;min-width:40px;vertical-align:top}' +
    '.txt-corps img{max-width:100%;height:auto}.txt-corps blockquote{margin:8px 0;padding:4px 12px;border-left:3px solid #e0a030;background:#fdf8ec}' +
    '.txt-corps .ia-bloc{margin:10px 0;padding:8px 14px;border:1px solid #c9d4e8;border-left:4px solid #2b6fd6;border-radius:8px;background:#f6f9ff}.txt-corps .ia-titre{color:#2b6fd6;font-size:12px;font-weight:600}' + '.ann-rouge{color:#d12f2f;font-weight:600}.ann-bleu{color:#1f5fd1;font-weight:600}.ann-vert{color:#198a4a;font-weight:600}.ann-entoure{border:1.5px solid currentColor;border-radius:999px;padding:0 .45em}.ann-souligne{text-decoration:underline 2px}' + '.txt-page b,.txt-page strong{font-weight:650}';
  // Pages A4 en images (1240 px de large, comme une note manuscrite), coupées entre deux blocs.
  function pagesTexte(page, base) {
    var clone = page.cloneNode(true), imgs = clone.querySelectorAll('img');
    clone.querySelectorAll('[contenteditable]').forEach(function (x) { x.removeAttribute('contenteditable'); });
    return Promise.all(Array.prototype.map.call(imgs, function (i) {  // dans une image SVG, une image doit être dedans (data:)
      return fetch(i.getAttribute('src')).then(function (r) { return r.blob(); }).then(function (b) {
        return new Promise(function (ok) { var f = new FileReader(); f.onload = function () { i.setAttribute('src', f.result); ok(); }; f.readAsDataURL(b); });
      }).catch(function () { i.remove(); });
    })).then(function () { return Promise.all([clone.querySelector('.katex') ? katexIntegre() : '', policeMain()]); }).then(function (l) {
      var css = l.join('');
      var hote = document.createElement('div'), style = document.createElement('style');
      style.textContent = css + CSS_TXT_PAGE;
      hote.style.cssText = 'all:initial;position:fixed;left:-9999px;top:0;zoom:' + 1 / (parseFloat(document.documentElement.style.zoom) || 1);
      hote.attachShadow({ mode: 'open' }).append(style, clone);
      document.body.appendChild(hote);
      var h = Math.ceil(clone.offsetHeight), r0 = clone.getBoundingClientRect().top, blocs = [];
      clone.querySelectorAll('.txt-corps > *, .txt-corps tr, .txt-corps li').forEach(function (b) { var r = b.getBoundingClientRect(); blocs.push([r.top - r0, r.bottom - r0]); });
      var coupes = coupesPages(blocs, h, NOTE_H, NOTE_H - 48), img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="794" height="' + h + '"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">' +
        new XMLSerializer().serializeToString(style) + new XMLSerializer().serializeToString(clone) + '</div></foreignObject></svg>');
      hote.remove();
      return img.decode().then(function () { return new Promise(function (ok) { setTimeout(ok, 150); }); }).then(function () {
        var cv = document.createElement('canvas'), c = cv.getContext('2d'), k = 1240 / 794;
        cv.width = 1240; cv.height = 1754;
        return coupes.map(function (y, i) {
          var fin = i + 1 < coupes.length ? coupes[i + 1] : y + NOTE_H, haut = i ? 48 : 0;  // marge en haut des pages suivantes
          c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
          c.drawImage(img, 0, y, 794, fin - y, 0, haut * k, 794 * k, (fin - y) * k);
          return cv.toDataURL('image/jpeg', 0.9);
        });
      });
    }).then(function (pages) {
      return posterJson('/api/note-pdf?' + base.split('?')[1], { pages: pages, md: htmlVersMd(page.querySelector('.txt-corps')) });
    });
  }
  function editeurTexte(m, nom, base, doc) {
    var params = base.split('?')[1], TAILLES = [11, 12, 14, 16, 18, 20, 24, 28, 32, 40];
    function b(cmd, ic, titre, extra) { return '<button class="outil" data-cmd="' + cmd + '" title="' + titre + '" aria-label="' + titre + '"' + (extra || '') + '>' + ic + '</button>'; }
    vue.innerHTML = '<style>' + CSS_TXT_PAGE + '</style><div class="txt-ecran">' +
      '<div class="note-outils txt-outils" role="toolbar" aria-label="Mise en forme">' +
        '<select id="t-bloc" aria-label="Style du paragraphe" title="Style du paragraphe"><option value="p">Normal</option><option value="h1">Titre 1</option><option value="h2">Titre 2</option><option value="h3">Titre 3</option><option value="blockquote">Encadré</option></select>' +
        '<select id="t-taille" aria-label="Taille du texte" title="Taille du texte"><option value="">Taille</option>' + TAILLES.map(function (t) { return '<option>' + t + '</option>'; }).join('') + '</select>' +
        '<span class="note-sep"></span>' + b('bold', '<b>G</b>', 'Gras (Ctrl+B)') + b('italic', '<i>I</i>', 'Italique (Ctrl+I)') + b('underline', '<u>S</u>', 'Souligner (Ctrl+U)') + b('strikeThrough', '<s>B</s>', 'Barrer') +
        '<label class="outil txt-couleur" title="Couleur du texte"><span>A</span><input type="color" id="t-couleur" value="#d12f2f" aria-label="Couleur du texte"></label>' +
        '<label class="outil txt-couleur fluo" title="Surligner"><span>ab</span><input type="color" id="t-fluo" value="#ffe14d" aria-label="Couleur du surligneur"></label>' +
        '<span class="note-sep"></span>' + b('justifyLeft', '⇤', 'Aligner à gauche') + b('justifyCenter', '↔', 'Centrer') + b('justifyRight', '⇥', 'Aligner à droite') +
        b('insertUnorderedList', '•', 'Liste à puces') + b('insertOrderedList', '1.', 'Liste numérotée') +
        '<span class="note-sep"></span>' + b('tableau', noteIc('tableau'), 'Insérer un tableau 3 × 3') + b('ligne', '+L', 'Ajouter une ligne au tableau', ' hidden') + b('colonne', '+C', 'Ajouter une colonne au tableau', ' hidden') +
        b('image', '🖼', 'Insérer une photo') + '<input type="file" id="t-fichier" accept="image/*" hidden>' + b('entete', 'En-tête', 'Écrire dans l’en-tête de la page') +
        '<span class="note-sep"></span>' + b('undo', noteIc('annuler'), 'Annuler (Ctrl+Z)') + b('redo', noteIc('retablir'), 'Rétablir (Ctrl+Y)') +
        '<details class="note-menu" id="t-ia"><summary class="outil" title="L’IA sur le texte choisi" aria-label="L’IA sur le texte choisi">IA</summary><div class="note-pop" role="menu">' +
          ACTIONS_IA.map(function (a) { return '<button role="menuitem" data-ia="' + a[0] + '">' + a[1] + '</button>'; }).join('') +
          '<button role="menuitem" data-ia="question">Poser une question…</button></div></details>' +
        '<span class="note-etat meta" id="t-etat" aria-live="polite">Enregistré</span>' +
        '<button class="bouton second petit" id="t-pdf" title="Enregistrer en PDF dans Mes cours (et en texte pour l’IA)">PDF</button>' +
      '</div><div class="txt-defile"><div class="txt-page"><div class="txt-entete" contenteditable="true" data-vide="En-tête"></div>' +
      '<div class="txt-corps" contenteditable="true" spellcheck="true"></div></div></div></div>';
    document.body.classList.add('en-scinde');
    function hauteur() { var e = vue.querySelector('.txt-ecran'); if (e) e.style.height = (window.innerHeight / echelleDe(e) - document.getElementById('haut').offsetHeight) + 'px'; }
    hauteur();
    window.addEventListener('resize', hauteur);
    var page = vue.querySelector('.txt-page'), corps = page.querySelector('.txt-corps'), entete = page.querySelector('.txt-entete'), etat = document.getElementById('t-etat');
    corps.innerHTML = nettoyerHtml(doc.html) || '<p><br></p>';
    entete.innerHTML = nettoyerHtml(doc.entete);
    diagrammes(corps);
    document.execCommand('styleWithCSS', false, true);  // couleurs et tailles en style, pas en <font>
    document.execCommand('defaultParagraphSeparator', false, 'p');
    corps.focus();

    // --- enregistrement : 0,8 s après la dernière frappe ---
    var minuterie = 0, envoi = null, sale = false, change = false;
    function enregistrer() {
      clearTimeout(minuterie);
      if (!sale) return envoi || Promise.resolve();
      sale = false; etat.textContent = 'Enregistrement…';
      envoi = posterJson(base, { type: 'texte', version: 2, html: corps.innerHTML, entete: entete.innerHTML, traits: [] })
        .then(function () { if (!sale) etat.textContent = 'Enregistré'; })
        .catch(function (err) { sale = true; etat.textContent = 'Pas enregistré (' + err.message + '), nouvel essai…'; minuterie = setTimeout(enregistrer, 5000); })
        .then(function () { envoi = null; });
      return envoi;
    }
    function modifie() { sale = change = true; etat.textContent = 'Modifié'; clearTimeout(minuterie); minuterie = setTimeout(enregistrer, 800); }
    page.addEventListener('input', modifie);
    // Collé depuis le web ou Word : nettoyé avant d'entrer
    page.addEventListener('paste', function (e) {
      var html = e.clipboardData && e.clipboardData.getData('text/html');
      if (!html) return;
      e.preventDefault();
      document.execCommand('insertHTML', false, nettoyerHtml(html.replace(/^[\s\S]*<!--StartFragment-->|<!--EndFragment-->[\s\S]*$/g, '')));
    });

    // --- barre d'outils ---
    var dernier = null;  // dernière sélection dans la page : les menus la font perdre
    function garder() { var s = window.getSelection(); if (s.rangeCount && page.contains(s.anchorNode)) dernier = s.getRangeAt(0).cloneRange(); }
    function remettre() { if (!dernier) return; var s = window.getSelection(); s.removeAllRanges(); s.addRange(dernier); }
    function caseIci() { var s = window.getSelection(), n = s.anchorNode; n = n && (n.nodeType === 1 ? n : n.parentElement); return n && corps.contains(n) ? n.closest('td, th') : null; }
    document.addEventListener('selectionchange', surSelection);
    function surSelection() {
      garder();
      var td = caseIci();
      vue.querySelectorAll('[data-cmd="ligne"], [data-cmd="colonne"]').forEach(function (x) { x.hidden = !td; });
    }
    var barre = vue.querySelector('.txt-outils');
    barre.addEventListener('mousedown', function (e) { if (e.target.closest('button')) e.preventDefault(); });  // le clic ne vole pas la sélection
    barre.addEventListener('click', function (e) {
      var x = e.target.closest('[data-cmd]');
      if (!x) return;
      var c = x.dataset.cmd;
      remettre();
      if (c === 'image') return document.getElementById('t-fichier').click();
      if (c === 'entete') { entete.focus(); return; }
      if (c === 'tableau') {
        var l = '<tr>' + '<td><br></td>'.repeat(3) + '</tr>';
        document.execCommand('insertHTML', false, '<table><tbody>' + l.replace(/td/g, 'th') + l + l + '</tbody></table><p><br></p>');
      } else if (c === 'ligne' || c === 'colonne') {
        var td = caseIci();
        if (!td) return;
        var tr = td.parentElement, k = td.cellIndex;
        if (c === 'ligne') { var n = tr.cloneNode(true); Array.prototype.forEach.call(n.cells, function (x) { x.innerHTML = '<br>'; }); tr.after(n); }
        else Array.prototype.forEach.call(tr.closest('table').rows, function (r) { var v = r.cells[k], n = document.createElement(v ? v.tagName : 'td'); n.innerHTML = '<br>'; (v ? v.after(n) : r.appendChild(n)); });
      } else document.execCommand(c, false, null);
      modifie();
    });
    document.getElementById('t-bloc').onchange = function () { remettre(); document.execCommand('formatBlock', false, this.value); this.value = 'p'; modifie(); corps.focus(); };
    document.getElementById('t-taille').onchange = function () {
      var t = this.value; this.value = '';
      if (!t) return;
      remettre();
      document.execCommand('fontSize', false, 7);  // puis la taille exacte à la place de « 7 »
      page.querySelectorAll('[style*="xxx-large"], font[size="7"]').forEach(function (s) {
        if (s.tagName === 'FONT') { var n = document.createElement('span'); n.innerHTML = s.innerHTML; s.replaceWith(n); s = n; }
        s.style.fontSize = t + 'px';
      });
      modifie(); corps.focus();
    };
    document.getElementById('t-couleur').oninput = function () { remettre(); document.execCommand('foreColor', false, this.value); modifie(); };
    document.getElementById('t-fluo').oninput = function () { remettre(); document.execCommand('hiliteColor', false, this.value); modifie(); };
    document.getElementById('t-fichier').onchange = function () {
      var f = this.files[0]; this.value = '';
      if (!f) return;
      var lecteur = new FileReader();
      lecteur.onload = function () {
        etat.textContent = 'Ajout de la photo…';
        posterJson('/api/note-image?' + params, { image: lecteur.result }).then(function (j) {
          remettre();
          document.execCommand('insertHTML', false, '<img src="/api/note-image?' + esc(params) + '&amp;f=' + j.img + '" alt="">');
          modifie();
        }).catch(function (err) { etat.textContent = 'Photo pas ajoutée : ' + err.message; });
      };
      lecteur.readAsDataURL(f);
    };
    // Une photo cliquée : sa largeur se règle (menu à côté)
    corps.addEventListener('click', function (e) {
      var i = e.target.closest('img');
      vue.querySelectorAll('.txt-taille-img').forEach(function (x) { x.remove(); });
      if (!i) return;
      var r = i.getBoundingClientRect(), z = document.createElement('div'), ech = echelleDe(corps);
      z.className = 'txt-taille-img note-pop';
      z.style.cssText = 'position:fixed;left:' + r.left / ech + 'px;top:' + r.bottom / ech + 'px';
      z.innerHTML = ['25', '50', '75', '100'].map(function (p) { return '<button data-p="' + p + '">' + p + ' %</button>'; }).join('') + '<button data-p="x">Retirer</button>';
      z.onclick = function (ev) { var p = ev.target.dataset.p; if (!p) return; if (p === 'x') i.remove(); else i.style.width = p + '%'; z.remove(); modifie(); };
      document.body.appendChild(z);
    });

    // --- l'IA sur le texte choisi : la réponse s'insère juste après ---
    var menuIA = document.getElementById('t-ia');
    menuIA.addEventListener('click', function (e) {
      var x = e.target.closest('[data-ia]');
      if (!x) return;
      menuIA.open = false;
      remettre();
      var s = window.getSelection(), texte = String(s).trim(), a = x.dataset.ia, act = ACTIONS_IA.filter(function (y) { return y[0] === a; })[0];
      if (!texte) return bandeauClaude('<strong>Choisis d’abord un passage</strong><br>Sélectionne le texte à donner à l’IA.', 5000);
      var question = a === 'question' ? prompt('Ta question sur ce passage :') : '';
      if (a === 'question' && !question) return;
      var plage = s.getRangeAt(0).cloneRange(), bloc = plage.endContainer;
      bloc = (bloc.nodeType === 1 ? bloc : bloc.parentElement).closest('.txt-corps > *') || corps.lastElementChild;
      var place = document.createElement('div');
      place.className = 'ia-bloc'; place.contentEditable = 'false';
      place.innerHTML = '<div class="ia-titre">' + esc(act ? act[2] : 'Réponse') + ' · IA</div><p class="meta">L’IA réfléchit…</p>';
      bloc.after(place);
      var mj = matiere(m.id) || m, lien = (mj.liens || {})['Mes cours/' + nom + '.pdf'] || {}, chap = chapitresDe(mj).filter(function (c) { return lien.chapitre && (c.id === lien.chapitre || c.parties.some(function (p) { return p.id === lien.chapitre; })); })[0];
      var rep = '', err = '';
      posterJson('/api/claude/note?m=' + encodeURIComponent(m.chemin), { action: a, question: question || '', texte: texte, chapitres: chap ? chap.cles : [] }).then(function (j) {
        return suivreTache(j.tache, function (ev) { if (ev.type === 'texte') rep = ev.texte; if (ev.type === 'erreur') err = ev.texte; });
      }).then(function (fin) {
        if (fin === 'pas-connecte') ouvrirClaude();
        if (fin !== 'fini' || !rep) throw new Error(err || 'l’IA n’a rien répondu');
        var rempl = /^\s*REMPLACER[ \t]*\r?\n/.exec(rep);
        if (rempl && vue.contains(corps)) {  // dans la note texte, l'IA peut réécrire le passage (Ctrl+Z le remet)
          place.remove();
          corps.focus();
          var sl = window.getSelection(); sl.removeAllRanges(); sl.addRange(plage);
          document.execCommand('insertHTML', false, nettoyerHtml(rendre(rep.slice(rempl[0].length))));
          diagrammes(corps); modifie();
          return;
        }
        place.innerHTML = '<div class="ia-titre">' + esc(act ? act[2] : 'Réponse') + ' · IA</div>' + nettoyerHtml(rendre(rep));
        place.removeAttribute('contenteditable');
        diagrammes(place);
        modifie();
      }).catch(function (e2) { place.remove(); bandeauClaude('<strong>Pas de réponse de l’IA</strong><br>' + esc(e2.message), 8000); });
    });

    document.getElementById('t-pdf').onclick = function () {
      var bt = this;
      bt.disabled = true; etat.textContent = 'PDF en cours…';
      enregistrer().then(function () { return pagesTexte(page, base); }).then(function () { change = false; etat.textContent = 'PDF enregistré dans Mes cours'; rechargerDonnees(true).catch(function () {}); })
        .catch(function (err) { etat.textContent = 'PDF pas fait : ' + err.message; }).then(function () { bt.disabled = false; });
    };
    function clavier(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); enregistrer(); }
    }
    function quitter() { var p = morceaux(); if (!(p[2] === 'note' && p[3] === nom && vue.contains(page))) fermer(); }
    function cache() { if (document.hidden) enregistrer(); }
    function fermer() {
      finNote = null;
      window.removeEventListener('hashchange', quitter); window.removeEventListener('beforeunload', enregistrer);
      document.removeEventListener('keydown', clavier); document.removeEventListener('visibilitychange', cache); document.removeEventListener('selectionchange', surSelection); window.removeEventListener('resize', hauteur);
      vue.querySelectorAll('.txt-taille-img').forEach(function (x) { x.remove(); });
      // En partant : PDF et texte pour l'IA refaits si la note a changé (comme une note manuscrite transcrite)
      return (derniereFermeture = enregistrer().then(function () { if (change) return pagesTexte(page, base).catch(function () {}); }));
    }
    finNote = fermer;
    window.addEventListener('hashchange', quitter); window.addEventListener('beforeunload', enregistrer);
    document.addEventListener('keydown', clavier); document.addEventListener('visibilitychange', cache);
  }

  function pageNote(m, nom) {
    if (!APPLI_PC) return aller('#/m/' + m.id + '/mes');
    entete(nom, true);
    var base = '/api/note?m=' + encodeURIComponent(m.chemin) + '&nom=' + encodeURIComponent(nom);
    vue.innerHTML = '<p class="info centre">Ouverture de la note…</p>';
    (finNote ? finNote() : Promise.resolve()).then(function () { return fetch(base); }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.erreur);
      var p = morceaux();
      if (p[2] === 'note' && p[3] === nom) (j.note.type === 'texte' ? editeurTexte : editeurNote)(m, nom, base, j.note);  // sinon : page quittée entre-temps
    }).catch(function (e) { vue.innerHTML = '<p class="vide">Impossible d’ouvrir la note : ' + esc(e.message) + '</p>'; });
  }

  function editeurNote(m, nom, base, doc) {
    doc = noteComplete(doc);
    var o = lire('note-outils', null) || {};
    o.outil = NOTE_TAILLES[o.outil] ? o.outil : 'stylo';
    o.stylo = o.stylo || { c: '#1d1d1f', e: 2 }; o.surligneur = o.surligneur || { c: '#ffe14d', e: 16 }; o.gomme = o.gomme || { e: 14 }; o.selection = {}; o.texte = o.texte || { c: '#1d1d1f', e: 20 };
    o.stylo.c = encreSur(o.stylo.c); if (!/^#/.test(o.surligneur.c)) o.surligneur.c = '#ffe14d';  // réglages abîmés par l'ancien changement de papier
    var docs = [null, null];  // documents à droite (« genre:n ») ; null : volet fermé
    var GENRES_NOTE = [['cours', 'Cours du prof'], ['exercices', 'Exercices'], ['corrections', 'Corrections'], ['mesCours', 'Mes cours'], ['fiches', 'Fiches'], ['resumes', 'Résumés'], ['formules', 'Formules']];
    var options = '<option value="">Choisir un document…</option>' + GENRES_NOTE.filter(function (g) { return (m[g[0]] || []).length; }).map(function (g) {
      return '<optgroup label="' + g[1] + '">' + m[g[0]].map(function (d, k) { return d.fichier || d.original || d.md ? '<option value="' + g[0] + ':' + k + '">' + esc(d.titre) + '</option>' : ''; }).join('') + '</optgroup>';
    }).join('');
    function volet(n) {
      return '<div class="volet note-doc" data-n="' + n + '"><div class="barre-volet"><select aria-label="Document ' + (n + 1) + ' à côté de la note">' + options + '</select>' +
        '<button class="icone" data-fermer title="Fermer ce document" aria-label="Fermer ce document">✕</button></div><div></div></div>';
    }
    function bouton(id, ic, titre) { return '<button class="outil" id="' + id + '" title="' + titre + '" aria-label="' + titre + '">' + ic + '</button>'; }
    vue.innerHTML = '<div class="scinde note-ecran sans-docs">' +
      '<div class="note-gauche"><div class="note-outils" role="toolbar" aria-label="Outils de la note">' +
        '<button class="outil" id="n-quitter-plein" title="Quitter le plein écran (Échap)" aria-label="Quitter le plein écran" hidden>' + noteIc('retour') + '</button>' +
        [['stylo', 'Stylo'], ['surligneur', 'Surligneur'], ['gomme', 'Gomme (ou le bout gomme du stylet)'], ['selection', 'Sélection : entoure des choses, puis tire-les pour les déplacer'], ['texte', 'Texte : clique sur la feuille pour écrire au clavier (clic sur un texte : le modifier)']].map(function (x) {
          return '<button class="outil" data-outil="' + x[0] + '" title="' + x[1] + '" aria-label="' + x[1] + '">' + noteIc(x[0]) + '</button>';
        }).join('') +
        '<span class="note-sep"></span><span class="note-couleurs"></span><span class="note-tailles"></span><span class="note-sep"></span>' +
        bouton('n-regle', noteIc('regle'), 'Règle (tire-la au doigt ou à la souris, rond au bout : tourner)') +
        '<details class="note-menu"><summary class="outil" title="Type de page" aria-label="Type de page">' + noteIc('page') + '</summary><div class="note-pop" id="n-page"></div></details>' +
        '<details class="note-menu"><summary class="outil" title="Ajouter un tableau" aria-label="Ajouter un tableau">' + noteIc('tableau') + '</summary><div class="note-pop note-grille" id="n-tableau"></div></details>' +
        bouton('n-graphique', noteIc('graphique'), 'Ajouter un graphique') +
        bouton('n-annuler', noteIc('annuler'), 'Annuler (Ctrl+Z)') + bouton('n-retablir', noteIc('retablir'), 'Rétablir (Ctrl+Y)') +
        '<span class="note-sep"></span>' + bouton('n-moins', '−', 'Dézoomer (Ctrl + molette)') + bouton('n-plus', '+', 'Zoomer (Ctrl + molette)') +
        bouton('n-cours', noteIc('cours'), 'Ajouter un cours ou un exercice à côté') + bouton('n-plein', noteIc('plein'), 'Plein écran') +
        '<span class="note-etat meta" id="n-etat" aria-live="polite">Enregistré</span>' +
        '<button class="bouton second petit" id="n-pdf" title="Enregistrer en PDF dans Mes cours">PDF</button>' +
      '</div><div class="note-zone"><canvas class="note-toile" aria-label="Feuille de la note"></canvas><div class="note-defile"><div class="note-espace"></div></div>' +
      '<div class="regle" hidden><svg aria-hidden="true"></svg><span class="regle-angle">0°</span><button class="regle-tourner" title="Tire pour tourner la règle" aria-label="Tourner la règle"></button></div><div class="note-bords droite" hidden><button data-bord="c" data-sens="1" title="Ajouter une colonne" aria-label="Ajouter une colonne">+</button><button data-bord="c" data-sens="-1" title="Retirer la dernière colonne" aria-label="Retirer la dernière colonne">−</button></div>' +
      '<div class="note-bords bas" hidden><button data-bord="l" data-sens="1" title="Ajouter une ligne" aria-label="Ajouter une ligne">+</button><button data-bord="l" data-sens="-1" title="Retirer la dernière ligne" aria-label="Retirer la dernière ligne">−</button></div>' +
      '<div class="note-bords plan" hidden><button data-bord="plan">Modifier le graphique</button></div><div class="note-ctx" role="menu" hidden></div></div></div>' +
      '<div class="note-droite un-seul">' + volet(0) + '<div class="separateur sep-h" data-cle="note-part-droite" role="separator" aria-label="Changer la taille des deux documents (tirer)" title="Tire pour changer la taille"></div>' + volet(1) + '</div></div>';
    document.body.classList.add('en-scinde');
    window.scrollTo(0, 0);
    hauteurScinde();
    var ecran = vue.querySelector('.note-ecran'), zone = vue.querySelector('.note-zone'), defile = vue.querySelector('.note-defile'), espace = vue.querySelector('.note-espace');
    var toile = vue.querySelector('.note-toile'), ctx = toile.getContext('2d'), droite = vue.querySelector('.note-droite'), etat = document.getElementById('n-etat');
    var partDroite = lire('note-part-droite', '');
    if (partDroite) droite.style.setProperty('--part', partDroite);

    // --- la feuille : un canevas de la taille de l'écran, redessiné au défilement (seulement ce qui se voit) ---
    var zoom = lire('note-zoom', 1), ech = 1, dpr = 1, trait = null, prevu = false;  // ech : zoom de l'appli (voir echelleDe)
    function majEspace() {
      espace.style.width = Math.max(doc.l * zoom, defile.clientWidth) + 'px';
      espace.style.height = Math.max(doc.h * zoom, defile.clientHeight) + 'px';
    }
    function dessiner() {
      ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, -defile.scrollLeft * dpr, -defile.scrollTop * dpr);
      var x0 = defile.scrollLeft / zoom, y0 = defile.scrollTop / zoom;
      dessinerZone(ctx, doc, x0, y0, x0 + defile.offsetWidth / zoom, y0 + defile.offsetHeight / zoom, image, sel, trait ? trait.t : null);
      dessinerSelection();
    }
    function bientot() { if (!prevu) { prevu = true; requestAnimationFrame(function () { prevu = false; dessiner(); }); } }
    function taille() {
      var w = defile.offsetWidth, h = defile.offsetHeight;  // barres de défilement comprises : elles flottent sur la feuille
      if (!w || !h) return;
      ech = echelleDe(defile); dpr = Math.min((window.devicePixelRatio || 1) * ech, 3);
      toile.style.width = w + 'px'; toile.style.height = h + 'px';
      toile.width = Math.round(w * dpr); toile.height = Math.round(h * dpr);
      majEspace(); dessiner();
      if (!regleEl.hidden) graduer();
    }
    var ro = new ResizeObserver(taille);
    ro.observe(defile);
    defile.addEventListener('scroll', bientot, { passive: true });
    function versFeuille(x, y) {
      var r = defile.getBoundingClientRect();
      return [r1(((x - r.left) / ech + defile.scrollLeft) / zoom), r1(((y - r.top) / ech + defile.scrollTop) / zoom)];
    }

    // --- annuler / rétablir : copie de la liste des traits avant chaque changement ---
    var passe = [], futur = [];
    function copie() { return { fond: doc.fond, l: doc.l, h: doc.h, traits: doc.traits.slice(), images: doc.images }; }  // images : liste remplacée à chaque changement, jamais modifiée
    function instantane() { passe.push(copie()); if (passe.length > 100) passe.shift(); futur = []; }
    function remettre(c) { Object.assign(doc, c); choisir([]); majEspace(); dessiner(); modifie(); majOutils(); }
    function annuler() { if (passe.length && !trait && !prise) { futur.push(copie()); remettre(passe.pop()); } }
    function retablir() { if (futur.length && !trait && !prise) { passe.push(copie()); remettre(futur.pop()); } }

    // --- enregistrement en direct (1 s après le dernier trait) ---
    var minuterie = null, envoi = null, sale = false, perdue = false;
    function modifie() { sale = true; etat.textContent = 'Modifié…'; clearTimeout(minuterie); minuterie = setTimeout(enregistrer, 1000); }
    function enregistrer() {
      clearTimeout(minuterie);
      if (envoi) { if (sale) minuterie = setTimeout(enregistrer, 800); return envoi; }
      if (!sale || perdue) return Promise.resolve();
      sale = false;
      etat.textContent = 'Enregistrement…';
      var corps = JSON.stringify(doc);
      envoi = fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corps, keepalive: corps.length < 60000 })
        .then(function (r) { if (r.status === 404) perdue = true; return r.json(); })
        .then(function (j) { if (!j.ok) throw new Error(j.erreur); etat.classList.remove('erreur'); if (!sale) etat.textContent = 'Enregistré'; })
        .catch(function (err) {
          etat.classList.add('erreur');
          if (perdue) { etat.textContent = 'Note supprimée : plus enregistrée'; return; }
          sale = true; etat.textContent = 'Pas enregistré (' + err.message + '), nouvel essai…';
          minuterie = setTimeout(enregistrer, 5000);
        })
        .then(function () { envoi = null; });
      return envoi;
    }

    // --- outils : stylo, surligneur, gomme, couleurs, épaisseurs ---
    // Curseur dessiné ici (celui de Windows peut passer au blanc sur papier blanc) : un petit rond de la couleur du stylo, une croix pour la sélection.
    function majCurseur() {
      var papier = doc.fond.couleur, fond = NOTE_PAPIERS[papier] || '#ffffff', contraste = encreSur('#1d1d1f', papier), c = encreSur(o[o.outil].c || contraste, papier);
      var a = luminance(c) + .05, b = luminance(fond) + .05;
      if (Math.max(a, b) / Math.min(a, b) < 2) c = contraste;  // jaune sur blanc… : on ne le verrait pas
      var forme = o.outil === 'selection' ? '<path d="M12 2v20M2 12h20"/>' : '<circle cx="12" cy="12" r="3.5"/>';
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none"><g stroke="' + fond + '" stroke-width="3.5">' + forme + '</g><g stroke="' + c + '" stroke-width="1.5">' + forme + '</g></svg>';
      defile.style.setProperty('--curseur', o.outil === 'texte' ? 'text' : 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '") 12 12, crosshair');
    }
    function majOutils() {
      vue.querySelectorAll('[data-outil]').forEach(function (b) { b.classList.toggle('actif', b.dataset.outil === o.outil); b.setAttribute('aria-pressed', b.dataset.outil === o.outil); });
      var ou = o[o.outil], pal = NOTE_PALETTES[o.outil];
      vue.querySelector('.note-couleurs').innerHTML = pal.map(function (c) {
        var teinte = encreSur(c[0], doc.fond.couleur), nomC = teinte === c[0] ? c[1] : 'Blanc';
        return '<button class="pastille-couleur' + (c[0] === ou.c ? ' actif' : '') + '" data-couleur="' + c[0] + '" style="background:' + teinte + '" title="' + nomC + '" aria-label="Couleur ' + nomC + '" aria-pressed="' + (c[0] === ou.c) + '"></button>';
      }).join('') + (pal.length ? '<label class="pastille-couleur autre' + (pal.some(function (c) { return c[0] === ou.c; }) ? '' : ' actif') + '" title="Autre couleur"><input type="color" value="' + ou.c + '" aria-label="Autre couleur"></label>' : '');
      vue.querySelector('.note-tailles').innerHTML = NOTE_TAILLES[o.outil].map(function (t, k) {
        var nomT = (o.outil === 'texte' ? ['Petit', 'Moyen', 'Grand'] : ['Fin', 'Moyen', 'Épais'])[k];
        return '<button class="outil taille' + (t === ou.e ? ' actif' : '') + '" data-taille="' + t + '" title="' + nomT + '" aria-label="' + nomT + '" aria-pressed="' + (t === ou.e) + '"><span style="width:' + (4 + 4 * k) + 'px;height:' + (4 + 4 * k) + 'px"></span></button>';
      }).join('');
      majCurseur();
      ecrire('note-outils', o);
    }
    var barre = vue.querySelector('.note-outils');
    barre.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      fermerMenu();
      if (b.dataset.outil) { o.outil = b.dataset.outil; choisir([]); majOutils(); }
      else if (b.dataset.couleur && b.closest('.note-couleurs')) { o[o.outil].c = b.dataset.couleur; majOutils(); }
      else if (b.dataset.taille) { o[o.outil].e = +b.dataset.taille; majOutils(); }
    });
    barre.addEventListener('change', function (e) { if (e.target.type === 'color') { o[o.outil].c = e.target.value; majOutils(); } });

    // --- type de page : fond, couleur du papier, espacement, marge ---
    var pop = document.getElementById('n-page');
    function docNote() { return ((matiere(m.id) || m).mesCours || []).filter(function (x) { return x.chemin === 'Mes cours/' + nom + '.pdf'; })[0]; }
    function menuPage() {
      var f = doc.fond;
      function choix(attr, liste, actuel) {
        return '<div class="note-choix">' + liste.map(function (x) { return '<button data-' + attr + '="' + x[0] + '" aria-pressed="' + (x[0] === actuel) + '"' + (x[0] === actuel ? ' class="actif"' : '') + '>' + x[1] + '</button>'; }).join('') + '</div>';
      }
      pop.innerHTML = '<div class="etiquette">Type de page</div>' + choix('type', NOTE_FONDS, f.type) +
        '<div class="etiquette">Papier</div>' + choix('couleur', [['blanc', 'Blanc'], ['creme', 'Crème'], ['sombre', 'Sombre']], f.couleur || 'blanc') +
        '<div class="etiquette">Espacement</div>' + choix('ecart', [['petit', 'Petit'], ['moyen', 'Moyen'], ['grand', 'Grand']], f.ecart || 'moyen') +
        '<label class="case"><input type="checkbox" id="n-marge"' + (f.marge ? ' checked' : '') + '> Marge rouge</label>' +
        boutonCorbeille(fichiersDoc('mesCours', docNote() || { chemin: 'Mes cours/' + nom + '.pdf' }, matiere(m.id) || m), nom, true);
    }
    function appliquerFond(ch) {
      instantane();
      doc.fond = Object.assign({}, doc.fond, ch);
      ecrire('note-fond', doc.fond);
      dessiner(); modifie(); menuPage(); majOutils();
    }
    function menuDeroulant(pop, remplir) {
      var d = pop.parentElement;
      d.addEventListener('toggle', function () {
        if (!d.open) return;
        vue.querySelectorAll('.note-menu[open]').forEach(function (x) { if (x !== d) x.open = false; });
        remplir();
        var r = d.getBoundingClientRect(), gr = zone.getBoundingClientRect();  // reste dans la note (sinon coupé sur le côté)
        pop.style.left = Math.max((gr.left - r.left) / ech + 8, Math.min(0, (gr.right - r.left) / ech - 8 - pop.offsetWidth)) + 'px';
      });
    }
    menuDeroulant(pop, menuPage);
    pop.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || b.dataset.corbeille) return;
      var ch = {};
      ['type', 'couleur', 'ecart'].forEach(function (k) { if (b.dataset[k]) ch[k] = b.dataset[k]; });
      appliquerFond(ch);
    });
    pop.addEventListener('change', function (e) { if (e.target.id === 'n-marge') appliquerFond({ marge: e.target.checked }); });
    document.getElementById('n-annuler').onclick = annuler;
    document.getElementById('n-retablir').onclick = retablir;
    var ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2];
    // Le point q de la feuille (par défaut celui qui est sous x, y) reste sous x, y (pixels de l'écran).
    function zoomerFeuille(z, x, y, q) {
      var r = defile.getBoundingClientRect();
      q = q || versFeuille(x, y);
      zoom = Math.min(4, Math.max(.3, Math.round(z * 1000) / 1000)); ecrire('note-zoom', zoom);
      majEspace();
      defile.scrollLeft = q[0] * zoom - (x - r.left) / ech; defile.scrollTop = q[1] * zoom - (y - r.top) / ech;
      bientot();
      if (!regleEl.hidden) graduer();
    }
    function changerZoom(sens) {  // autour du milieu de l'écran ; 0 : taille normale
      var r = defile.getBoundingClientRect(), l = ZOOMS.filter(function (z) { return sens > 0 ? z > zoom + .01 : z < zoom - .01; });
      zoomerFeuille(!sens ? 1 : !l.length ? zoom : sens > 0 ? l[0] : l[l.length - 1], r.left + r.width / 2, r.top + r.height / 2);
    }
    zone.addEventListener('wheel', function (e) {  // Ctrl + molette, ou pincement du pavé tactile (petits pas)
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (!trait && !prise && !gommage && !lasso) zoomerFeuille(zoom * facteurMolette(e), e.clientX, e.clientY);
    }, { passive: false });
    // Écran tactile, deux doigts : les écarter ou les pincer zoome la feuille, les bouger la fait défiler. Écouté avant l'écriture (capture).
    var doigts = {}, pince = null;
    function ecart() {
      var k = Object.keys(doigts), a = doigts[k[0]], b = doigts[k[1]];
      return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) };
    }
    zone.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'touch' || e.target.closest('button, .note-ctx, .regle')) return;
      if (pince) return e.stopPropagation();  // 3e doigt
      if (e.isPrimary) doigts = {};
      doigts[e.pointerId] = [e.clientX, e.clientY];
      if (Object.keys(doigts).length !== 2 || prise || Date.now() - vuStylet < 700 || (trait || gommage || lasso || { type: 'touch' }).type === 'pen') return;  // paume pendant l'écriture
      if (trait) annulerTrait();
      if (gommage && !gommage.touche) passe.pop();
      gommage = lasso = glisse = appui = null;
      var m = ecart();
      pince = { z: zoom, d: m.d, q: versFeuille(m.x, m.y) };
      e.preventDefault(); e.stopPropagation(); capturer(e); bientot();
    }, true);
    zone.addEventListener('pointermove', function (e) {
      if (!doigts[e.pointerId]) return;
      doigts[e.pointerId] = [e.clientX, e.clientY];
      if (!pince) return;
      e.stopPropagation();
      var m = ecart();
      zoomerFeuille(pince.z * m.d / pince.d, m.x, m.y, pince.q);
    }, true);
    ['pointerup', 'pointercancel'].forEach(function (n) {
      zone.addEventListener(n, function (e) {
        if (!doigts[e.pointerId]) return;
        delete doigts[e.pointerId];
        if (pince) { pince = null; e.stopPropagation(); }
      }, true);
    });
    document.getElementById('n-moins').onclick = function () { changerZoom(-1); };
    document.getElementById('n-plus').onclick = function () { changerZoom(1); };

    // --- plein écran : la note et les cours prennent tout l'écran ; flèche en haut à gauche (ou Échap) pour revenir ---
    function plein(oui) {
      document.body.classList.toggle('note-plein', oui);
      document.getElementById('n-quitter-plein').hidden = !oui;
      document.getElementById('n-plein').hidden = oui;
      try {
        if (oui && !document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
        if (!oui && document.fullscreenElement) document.exitFullscreen().catch(function () {});
      } catch (x) { /* plein écran refusé : la note prend au moins toute la fenêtre */ }
      hauteurScinde();
    }
    function sortiePleinEcran() { if (!document.fullscreenElement && document.body.classList.contains('note-plein')) plein(false); }
    document.getElementById('n-plein').onclick = function () { plein(true); };
    document.getElementById('n-quitter-plein').onclick = function () { plein(false); };

    // --- règle : se déplace au doigt ou à la souris, tourne par le rond au bout ; le stylet trace droit le long de ses bords ---
    var regleEl = vue.querySelector('.regle'), RL = 640, RH = 72, rg = lire('note-regle', null);
    function placerRegle() {
      regleEl.style.width = RL + 'px'; regleEl.style.height = RH + 'px';
      regleEl.style.transform = 'translate(' + (rg.x - RL / 2) + 'px,' + (rg.y - RH / 2) + 'px) rotate(' + rg.a + 'deg)';
      var a = ((rg.a % 180) + 180) % 180;
      regleEl.querySelector('.regle-angle').textContent = Math.round(a > 90 ? 180 - a : a) + '°';
    }
    function graduer() {  // graduations en mm à l'échelle affichée
      var mm = zoom * NOTE_L / 210, h = '';
      for (var k = 0; 10 + k * mm < RL - 10; k++) {
        if (mm < 3 && k % 5) continue;
        var x = 10 + k * mm, l = k % 10 ? (k % 5 ? 7 : 11) : 16;
        h += '<line x1="' + x + '" y1="0" x2="' + x + '" y2="' + l + '"/>' + (k % 10 ? '' : '<text x="' + x + '" y="29">' + k / 10 + '</text>');
      }
      var svg = regleEl.querySelector('svg');
      svg.setAttribute('viewBox', '0 0 ' + RL + ' ' + RH);
      svg.innerHTML = h;
    }
    document.getElementById('n-regle').onclick = function () {
      regleEl.hidden = !regleEl.hidden;
      this.classList.toggle('actif', !regleEl.hidden);
      this.setAttribute('aria-pressed', !regleEl.hidden);
      if (regleEl.hidden) return;
      if (!rg || rg.x < 0 || rg.y < 0 || rg.x > zone.clientWidth || rg.y > zone.clientHeight) rg = { x: zone.clientWidth / 2, y: zone.clientHeight / 2, a: (rg && rg.a) || 0 };
      graduer(); placerRegle();
    };
    regleEl.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'pen') return;  // le stylet écrit (géré plus bas)
      e.preventDefault(); e.stopPropagation();
      var tourne = e.target.closest('.regle-tourner'), b = zone.getBoundingClientRect(), dx = (e.clientX - b.left) / ech - rg.x, dy = (e.clientY - b.top) / ech - rg.y;
      try { regleEl.setPointerCapture(e.pointerId); } catch (x) { /* pointeur déjà levé */ }
      function bouger(ev) {
        var x = (ev.clientX - b.left) / ech, y = (ev.clientY - b.top) / ech;
        if (tourne) { var a = Math.atan2(y - rg.y, x - rg.x) * 180 / Math.PI, k = Math.round(a / 15) * 15; rg.a = Math.abs(a - k) < 2.5 ? k : Math.round(a); }
        else { rg.x = x - dx; rg.y = y - dy; }
        placerRegle();
      }
      function fin() {
        regleEl.removeEventListener('pointermove', bouger); regleEl.removeEventListener('pointerup', fin); regleEl.removeEventListener('pointercancel', fin);
        ecrire('note-regle', rg);
      }
      regleEl.addEventListener('pointermove', bouger); regleEl.addEventListener('pointerup', fin); regleEl.addEventListener('pointercancel', fin);
    });
    // Un trait commencé près d'un bord de la règle suit ce bord (chaque point est ramené sur la droite du bord).
    function bordRegle(x, y) {
      if (regleEl.hidden) return null;
      var b = zone.getBoundingClientRect(), cx = b.left + rg.x * ech, cy = b.top + rg.y * ech, demiL = RL / 2 * ech, demiH = RH / 2 * ech, a = rg.a * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
      var d = (x - cx) * nx + (y - cy) * ny, le = (x - cx) * ux + (y - cy) * uy;
      if (Math.abs(le) > demiL + 10 || Math.abs(Math.abs(d) - demiH) > 26 * ech) return null;
      var cote = d < 0 ? -demiH : demiH;
      return function (px, py) { var l = (px - cx) * ux + (py - cy) * uy; return [cx + ux * l + nx * cote, cy + uy * l + ny * cote]; };
    }

    // --- écrire : stylet, souris ou doigt. Dès qu'un stylet est vu, le doigt fait défiler (la paume n'écrit pas). ---
    var gommage = null, glisse = null, stylet = false, dessinDemande = false;
    function capturer(e) { try { zone.setPointerCapture(e.pointerId); } catch (x) { /* pointeur déjà levé */ } }
    function annulerTrait() { clearTimeout(trait.attente); trait = null; passe.pop(); dessiner(); }
    zone.addEventListener('contextmenu', function (e) { e.preventDefault(); });  // l'appui long sert aux formes, pas au menu de Windows
    // Formes comme OneNote : stylo (ou souris) gardé appuyé sans bouger → belle forme, qui suit le stylo tant qu'il est posé.
    function surveiller(x, y) {
      if (trait.regle || trait.t.o !== 'stylo') return;
      if (trait.arret && Math.hypot(x - trait.arret.x, y - trait.arret.y) < 8 * ech) return;  // la main tremble : toujours à l'arrêt
      trait.arret = { x: x, y: y, n: trait.t.p.length };
      clearTimeout(trait.attente);
      trait.attente = setTimeout(enForme, 600);
    }
    function enForme() {
      if (!trait) return;
      var f = formeDe(trait.t.p.slice(0, trait.arret.n));  // sans les points tremblés pendant l'arrêt
      if (!f) return;
      var c = [0, 1].map(function (k) { var v = f.map(function (q) { return q[k]; }), mi = Math.min.apply(null, v), ma = Math.max.apply(null, v); return { c: (mi + ma) / 2, d: (ma - mi) / 2 }; });
      var q0 = versFeuille(trait.arret.x, trait.arret.y);
      trait.forme = { p: f, x: c[0], y: c[1], r0: Math.max(5, Math.hypot(q0[0] - c[0].c, q0[1] - c[1].c)) };
      trait.t.p = f; trait.t.f = 1;
      dessiner();
    }
    function etirer(q) {  // droite : le bout suit le stylo. Forme fermée : elle grandit ou rétrécit autour de son centre
      var f = trait.forme, p = f.p;
      if (p.length === 2) trait.t.p = droiteVers(p[0], q, p[0][2]);
      else {
        var k = Math.hypot(q[0] - f.x.c, q[1] - f.y.c) / f.r0;
        k = Math.max(0.1, Math.min(k, f.x.c / f.x.d, f.y.c / f.y.d));  // ne sort pas par la gauche ni par le haut
        trait.t.p = p.map(function (s) { return [r1(f.x.c + (s[0] - f.x.c) * k), r1(f.y.c + (s[1] - f.y.c) * k), s[2]]; });
      }
      trait.t.p.forEach(function (s) { agrandir(s); });
      bientot();
    }
    // Près du bas ou du bord droit : la feuille grandit.
    function agrandir(q) {
      var h = q[1] > doc.h - 250, l = q[0] > doc.l - 200;
      if (h) doc.h = Math.ceil(q[1] + 700);
      if (l) doc.l = Math.ceil(q[0] + 500);
      if (h || l) majEspace();
    }

    // --- images collées et sélection : on choisit (appui sur une image, ou lasso), on déplace, on agrandit par le coin, on supprime ---
    var sel = null, attentes = [], prise = null, lasso = null, appui = null, vuStylet = 0, chargees = {}, params = base.split('?')[1];
    var menu = vue.querySelector('.note-ctx');
    function image(f) {
      if (!chargees[f]) {
        var i = chargees[f] = new Image(), essais = 0;
        i.onload = bientot;
        i.onerror = function () { if (++essais < 4) setTimeout(function () { i.src = '/api/note-image?' + params + '&f=' + f + '&r=' + essais; }, 800 * essais); };
        i.src = '/api/note-image?' + params + '&f=' + f;
      }
      return chargees[f];
    }
    function dedans(t, x) {  // trait écrit dans ce bloc
      var b = boite(t), cx = (b[0] + b[2]) / 2 - x.x, cy = (b[1] + b[3]) / 2 - x.y;
      return cx >= 0 && cy >= 0 && cx <= x.l && cy <= x.h && b[2] - b[0] <= x.l + 20 && b[3] - b[1] <= x.h + 20;
    }
    function choisir(l) {
      if (!l.length && !sel) return;
      // Un seul tableau ou graphique (avec au plus ce qui est écrit dedans) : ses boutons et ses poignées ; l'écriture qu'il contient le suit.
      var blocs = l.filter(function (x) { return x.tab || x.plan; }), bloc = blocs.length === 1 && l.every(function (x) { return x === blocs[0] || (x.p && dedans(x, blocs[0])); }) ? blocs[0] : null;
      if (bloc) { sel = { objets: new Set([bloc].concat(doc.traits.filter(function (t) { return dedans(t, bloc); }))), d: null, b: boiteDe(bloc), bloc: bloc }; return bientot(); }
      sel = l.length ? { objets: new Set(l), d: null, b: l.map(boiteDe).reduce(function (a, b) { return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]; }) } : null;
      bientot();
    }
    function dessinerSelection() {
      ctx.lineWidth = 1.5 / zoom; ctx.strokeStyle = ctx.fillStyle = '#2b6fd6'; ctx.setLineDash([6 / zoom, 4 / zoom]);
      attentes.forEach(function (a) {  // l'IA travaille : étiquette juste sous la zone, par-dessus le reste
        var x = Math.max(8, a[0]), y = a[3] + 8;
        ctx.save(); ctx.setLineDash([]);
        ctx.fillStyle = '#2b6fd6'; ctx.fillRect(x, y, 170, 34);
        ctx.fillStyle = '#fff'; ctx.font = '600 15px "Segoe UI", sans-serif'; ctx.fillText('✦ L’IA réfléchit…', x + 14, y + 22);
        ctx.restore();
      });
      if (lasso) { ctx.beginPath(); lasso.p.forEach(function (q) { ctx.lineTo(q[0], q[1]); }); ctx.stroke(); }
      if (sel) {
        var d = sel.d || { x: 0, y: 0, k: 1 }, x = sel.b[0] + d.x, y = sel.b[1] + d.y, l = (sel.b[2] - sel.b[0]) * d.k, h = (sel.b[3] - sel.b[1]) * d.k;
        ctx.strokeRect(x, y, l, h);
        ctx.setLineDash([]); ctx.beginPath(); ctx.arc(x + l, y + h, 7 / zoom, 0, 7); ctx.fill();  // poignée pour agrandir
        if (sel.bloc && sel.bloc.tab && !sel.d) {  // une prise par colonne (en haut) et par ligne (à gauche)
          var T = sel.bloc.tab, g = 4 / zoom, k;
          for (k = 1; k <= T.c.length; k++) ctx.fillRect(x + cumul(T.c, k) - g, y - g, 2 * g, 2 * g);
          for (k = 1; k <= T.l.length; k++) ctx.fillRect(x - g, y + cumul(T.l, k) - g, 2 * g, 2 * g);
        }
      }
      placerBords();
      ctx.setLineDash([]);
    }
    function objetSous(q, traitsAussi) {  // le plus haut sous le doigt : un trait (outil Sélection seulement), sinon une image
      var k, l = doc.traits, r = 10 / zoom;
      for (k = l.length - 1; traitsAussi && k >= 0; k--) {
        var b = boite(l[k]), p = l[k].p;
        if (q[0] < b[0] - r || q[0] > b[2] + r || q[1] < b[1] - r || q[1] > b[3] + r) continue;
        for (var j = 0; j < p.length; j++) if (distSegment(q, p[j], p[j + 1] || p[j]) <= r + largeurTrait(l[k], .5) / 2) return l[k];
      }
      for (k = doc.images.length - 1; k >= 0; k--) { var i = doc.images[k]; if (q[0] >= i.x && q[0] <= i.x + i.l && q[1] >= i.y && q[1] <= i.y + i.h) return i; }
      return null;
    }
    function dansLasso(q) {
      var dedans = false, p = lasso.p;
      for (var i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > q[1]) !== (p[j][1] > q[1]) && q[0] < (p[j][0] - p[i][0]) * (q[1] - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) dedans = !dedans;
      return dedans;
    }
    function finLasso() {  // au moins la moitié du trait entourée ; une image : son centre
      var l = doc.images.filter(function (i) { return dansLasso([i.x + i.l / 2, i.y + i.h / 2]); })
        .concat(doc.traits.filter(function (t) { return t.p.filter(dansLasso).length >= t.p.length / 2; }));
      lasso = null;
      choisir(l); bientot();
    }
    function prendre(e, q) {  // appui sur la sélection : la poignée (agrandir) ou l'intérieur (déplacer)
      var b = sel.b, g = (e.pointerType === 'touch' ? 26 : 14) / zoom, f = 6 / zoom, coin = Math.hypot(q[0] - b[2], q[1] - b[3]) < g;
      if (!coin && (q[0] < b[0] - f || q[0] > b[2] + f || q[1] < b[1] - f || q[1] > b[3] + f)) return false;
      prise = { id: e.pointerId, coin: coin, q: q, x: e.clientX, y: e.clientY };
      if (sel.bloc) prise.quoi = coin ? 'coin' : (prise.trait = traitSous(q, e.pointerType)) && 'trait';
      return true;
    }
    // Trait du tableau choisi sous le pointeur : { c: rang } (bord droit d'une colonne) ou { l: rang } (bas d'une ligne).
    function traitSous(q, type) {
      var x = sel.bloc, r = (type === 'mouse' ? 5 : 11) / zoom, k;
      if (!x || !x.tab || q[0] < x.x - r || q[0] > x.x + x.l + r || q[1] < x.y - r || q[1] > x.y + x.h + r) return null;
      for (k = x.tab.c.length; k > 0; k--) if (Math.abs(q[0] - x.x - cumul(x.tab.c, k)) < r) return { c: k - 1 };
      for (k = x.tab.l.length; k > 0; k--) if (Math.abs(q[1] - x.y - cumul(x.tab.l, k)) < r) return { l: k - 1 };
      return null;
    }
    // Le bloc choisi remplacé par un neuf ; f : ce que devient chaque trait écrit dedans (null : enlevé). av : l'état de départ.
    function remplacer(av, neuf, f) {
      doc.images = av.images.map(function (x) { return x === av.bloc ? neuf : x; });
      doc.traits = av.traits.map(function (t) { return av.objets.has(t) ? f(t) : t; }).filter(Boolean);
      choisir([neuf]);
      agrandir([neuf.x + neuf.l, neuf.y + neuf.h]);
      bientot();
    }
    function depart() { return { images: doc.images, traits: doc.traits, bloc: sel.bloc, objets: sel.objets }; }
    function refaireTableau(av, c, l, titre, mc, ml) {
      var neuf = leTableau(av.bloc.x, av.bloc.y, c, l, titre);
      remplacer(av, neuf, function (t) { return encreTableau(av.bloc, neuf, t, boite(t), mc, ml); });
    }
    function etirerBloc(q) {  // coin : tout le bloc, en largeur et en hauteur ; trait : une colonne ou une ligne
      if (!prise.av) { instantane(); prise.av = depart(); }
      var av = prise.av, x = av.bloc, dx = q[0] - prise.q[0], dy = q[1] - prise.q[1], T = x.tab, t = prise.trait;
      if (x.plan) {
        var l = Math.max(120, x.l + dx), h = Math.max(90, x.h + dy);
        if (x.plan.o) h = hauteurPlan(x.plan, l = Math.max(120, x.l + Math.max(dx, dy * x.l / x.h)));
        return remplacer(av, { plan: x.plan, x: x.x, y: x.y, l: r1(l), h: r1(h) }, function (s) {
          return Object.assign({}, s, { p: s.p.map(function (p) { return [r1(x.x + (p[0] - x.x) * l / x.l), r1(x.y + (p[1] - x.y) * h / x.h), p[2]]; }) });
        });
      }
      function tire(liste, k, d) { return liste.map(function (v, i) { return i === k ? r1(Math.max(CASE_MIN, v + d)) : v; }); }
      function tout(liste, total, d) { return liste.map(function (v) { return r1(Math.max(CASE_MIN, v * Math.max(0, total + d) / total)); }); }
      refaireTableau(av, t ? ('c' in t ? tire(T.c, t.c, dx) : T.c) : tout(T.c, x.l, dx), t ? ('l' in t ? tire(T.l, t.l, dy) : T.l) : tout(T.l, x.h, dy), T.t);
    }
    // Ligne (quoi « l ») ou colonne (« c ») ajoutée au rang k (sens 1) ou enlevée (sens -1), avec ce qui y est écrit.
    function changerCases(quoi, k, sens) {
      var av = depart(), T = av.bloc.tab, liste = T[quoi].slice();
      if (sens > 0 ? liste.length >= (quoi === 'c' ? 30 : 100) : liste.length < 2) return;
      if (sens > 0) liste.splice(k, 0, liste[Math.min(k, liste.length - 1)]); else liste.splice(k, 1);
      function rangs(i) { return sens > 0 ? (i >= k ? i + 1 : i) : i === k ? -1 : i > k ? i - 1 : i; }
      instantane();
      refaireTableau(av, quoi === 'c' ? liste : T.c, quoi === 'l' ? liste : T.l, T.t, quoi === 'c' ? rangs : null, quoi === 'l' ? rangs : null);
      modifie();
    }
    // Boutons + et − autour du tableau choisi, « Modifier » sous le graphique choisi.
    function placerBords() {
      var x = sel && !sel.d && sel.bloc, gx = -defile.scrollLeft, gy = -defile.scrollTop, lz = defile.clientWidth, hz = defile.clientHeight;
      function mettre(cls, oui, px, py, l, h) {
        var d = vue.querySelector('.note-bords.' + cls);
        d.hidden = !oui;
        if (oui) { d.style.left = Math.max(4, Math.min(px, lz - l - 4)) + 'px'; d.style.top = Math.max(4, Math.min(py, hz - h - 4)) + 'px'; }
      }
      if (x && (x.x * zoom + gx > lz || (x.x + x.l) * zoom + gx < 0 || x.y * zoom + gy > hz || (x.y + x.h) * zoom + gy < 0)) x = null;  // défilé hors de l'écran
      mettre('droite', x && x.tab, x && (x.x + x.l) * zoom + gx + 16, x && (x.y + x.h / 2) * zoom + gy - 40, 38, 80);
      mettre('bas', x && x.tab, x && (x.x + x.l / 2) * zoom + gx - 40, x && (x.y + x.h) * zoom + gy + 16, 80, 38);
      mettre('plan', x && x.plan, x && x.x * zoom + gx, x && (x.y + x.h) * zoom + gy + 14, 190, 40);
    }
    vue.querySelectorAll('.note-bords').forEach(function (d) {
      d.onclick = function (e) {
        var b = e.target.closest('button'), q = b && b.dataset.bord, s = b && +b.dataset.sens;
        if (!q || !sel || !sel.bloc || prise) return;
        fermerMenu();
        if (q === 'plan') modifierPlan(); else changerCases(q, sel.bloc.tab[q].length - (s > 0 ? 0 : 1), s);
      };
    });
    function poserBloc(x) {  // au milieu de ce qu'on voit, ou plus bas si la place est prise
      var vl = defile.clientWidth / zoom, vh = defile.clientHeight / zoom, gx = defile.scrollLeft / zoom, gy = defile.scrollTop / zoom;
      var px = Math.max(8, gx + (vl - x.l) / 2), py = gy + Math.max(20, (vh - x.h) / 3), p = placeLibre(doc, [px, py, px, py - 16], x.l, x.h);
      x.x = r1(p[0]); x.y = r1(p[1]);
      instantane();
      doc.images = doc.images.concat(x);
      agrandir([x.x + x.l, x.y + x.h + 60]);
      if (x.y + x.h + 60 > gy + vh) defile.scrollTop = (x.y - 40) * zoom;
      if (x.x > gx + vl - 60) defile.scrollLeft = (x.x - 40) * zoom;
      choisir([x]); modifie();
    }
    function modifierPlan() {
      var av = depart(), x = av.bloc;
      dialogueGraphique(x.plan, doc.fond.couleur, function (p) {
        if (doc.images.indexOf(x) < 0) return;
        av.images = doc.images; av.traits = doc.traits;
        instantane();
        remplacer(av, { plan: p, x: x.x, y: x.y, l: x.l, h: p.o ? hauteurPlan(p, x.l) : x.h }, function (t) { return t; });
        modifie();
      });
    }
    document.getElementById('n-graphique').onclick = function () {
      dialogueGraphique(null, doc.fond.couleur, function (p) {
        var l = Math.max(200, Math.min(460, defile.clientWidth / zoom - 40));
        poserBloc({ plan: p, l: l, h: p.o ? hauteurPlan(p, l) : Math.round(l * .75) });
      });
    };
    // Nouveau tableau : on montre sa taille dans une petite grille (comme dans Word).
    var grille = document.getElementById('n-tableau'), GC = 8, GL = 8;
    menuDeroulant(grille, function () {
      var h = '';
      for (var k = 0; k < GL * GC; k++) h += '<button data-k="' + k + '" aria-label="' + pluriel(k % GC + 1, 'colonne') + ', ' + pluriel(Math.floor(k / GC) + 1, 'ligne') + '"></button>';
      grille.innerHTML = '<div class="etiquette" aria-live="polite">Colonnes × lignes</div><div class="cases">' + h + '</div>';
    });
    function survolGrille(e) {
      var b = e.target.closest('[data-k]');
      if (!b) return;
      grille.querySelectorAll('[data-k]').forEach(function (x) { x.classList.toggle('actif', x.dataset.k % GC <= b.dataset.k % GC && Math.floor(x.dataset.k / GC) <= Math.floor(b.dataset.k / GC)); });
      grille.firstChild.textContent = pluriel(b.dataset.k % GC + 1, 'colonne') + ' × ' + pluriel(Math.floor(b.dataset.k / GC) + 1, 'ligne');
    }
    grille.addEventListener('pointerover', survolGrille); grille.addEventListener('focusin', survolGrille);
    grille.addEventListener('click', function (e) {
      var b = e.target.closest('[data-k]');
      if (!b) return;
      grille.parentElement.open = false;
      var nc = b.dataset.k % GC + 1, nl = Math.floor(b.dataset.k / GC) + 1, l = r1(Math.max(40, Math.min(120, defile.clientWidth / zoom * .85 / nc)));
      poserBloc(leTableau(0, 0, new Array(nc).fill(l), new Array(nl).fill(45), false));
    });
    function menuTableau(x, y, q) {
      var B = sel.bloc, i = rang(B.tab.c, q[0] - B.x), j = rang(B.tab.l, q[1] - B.y);
      var A = [['Ligne au-dessus', 'l', j, 1], ['Ligne en dessous', 'l', j + 1, 1], ['Colonne à gauche', 'c', i, 1], ['Colonne à droite', 'c', i + 1, 1], ['Supprimer cette ligne', 'l', j, -1], ['Supprimer cette colonne', 'c', i, -1]];
      menu.innerHTML = '<div class="note-ctx-titre">Tableau</div>' + A.map(function (a, k) { return '<button role="menuitem" data-t="' + k + '">' + a[0] + '</button>'; }).join('') +
        '<button role="menuitem" data-t="egal">Colonnes de même largeur</button><button role="menuitem" data-t="titre">' + (B.tab.t ? 'Enlever la couleur de la 1re ligne' : 'Colorer la 1re ligne (titres)') + '</button>';
      placerMenu(x, y);
      menu.onclick = function (ev) {
        var k = (ev.target.dataset || {}).t, a = A[k];
        if (!k || !sel || sel.bloc !== B) return;
        fermerMenu();
        if (a) return changerCases(a[1], a[2], a[3]);
        var av = depart(), l = r1(B.l / B.tab.c.length);
        instantane();
        refaireTableau(av, k === 'egal' ? B.tab.c.map(function () { return l; }) : B.tab.c, B.tab.l, k === 'titre' ? !B.tab.t : B.tab.t);
        modifie();
      };
    }
    function tirer(e) {
      if (!sel.d && !prise.av && Math.hypot(e.clientX - prise.x, e.clientY - prise.y) < 4 * ech) return;  // simple appui
      var q = versFeuille(e.clientX, e.clientY), b = sel.b, l = b[2] - b[0], h = b[3] - b[1];
      if (prise.quoi) return etirerBloc(q);
      sel.d = prise.coin ? { x: 0, y: 0, k: Math.max(0.05, Math.min(20, ((q[0] - b[0]) * l + (q[1] - b[1]) * h) / (l * l + h * h))) }
        : { x: Math.max(-b[0], q[0] - prise.q[0]), y: Math.max(-b[1], q[1] - prise.q[1]), k: 1 };
      bientot();
    }
    // Le même objet ailleurs : X et Y donnent la nouvelle place de chaque point, k la taille.
    function refait(x, X, Y, k) {
      if (x.tab) return leTableau(X(x.x), Y(x.y), x.tab.c.map(function (v) { return r1(v * k); }), x.tab.l.map(function (v) { return r1(v * k); }), x.tab.t);
      return !x.p ? Object.assign({}, x, { x: X(x.x), y: Y(x.y), l: x.l * k, h: x.h * k })
        : Object.assign({}, x, { e: x.e * k, p: x.p.map(function (q) { return [X(q[0]), Y(q[1]), q[2]]; }) });
    }
    function lacher() {  // de nouveaux objets : ceux d'avant restent dans « Annuler »
      var d = sel.d, b = sel.b, neufs = [];
      function X(x) { return r1(b[0] + d.x + (x - b[0]) * d.k); }
      function Y(y) { return r1(b[1] + d.y + (y - b[1]) * d.k); }
      function refaire(x) {
        if (!sel.objets.has(x)) return x;
        var n = refait(x, X, Y, d.k);
        neufs.push(n);
        return n;
      }
      instantane();
      doc.images = doc.images.map(refaire); doc.traits = doc.traits.map(refaire);
      choisir(neufs);
      agrandir([sel.b[2], sel.b[3]]);
      modifie();
    }
    function supprimerSelection() {
      function garde(x) { return !sel.objets.has(x); }
      instantane();
      doc.images = doc.images.filter(garde); doc.traits = doc.traits.filter(garde);
      choisir([]); modifie();
    }
    function copier() {  // dans l'ordre de la feuille : les objets gardent leur superposition
      var c = noteCopie = { objets: doc.images.concat(doc.traits).filter(function (x) { return sel.objets.has(x); }), x: sel.b[0], y: sel.b[1], m: m.chemin, seq: null };
      c.pret = posterJson('/api/note-coller?' + params, { copier: true }).then(function (j) { c.seq = j.seq; }).catch(function () {});
    }
    function collerSelection(c, q) {
      function X(x) { return r1(x - c.x + q[0]); }
      function Y(y) { return r1(y - c.y + q[1]); }
      var neufs = c.objets.map(function (x) { return refait(x, X, Y, 1); });
      instantane();
      doc.images = doc.images.concat(neufs.filter(function (x) { return !x.p; }));
      doc.traits = doc.traits.concat(neufs.filter(function (x) { return x.p; }));
      choisir(neufs);
      agrandir([sel.b[2], sel.b[3]]);
      modifie();
    }
    // Coller : la sélection copiée, sauf si une capture a été faite depuis (le serveur compare). Le serveur lit le presse-papiers de Windows (la fenêtre de l'appli n'y a pas droit sans demander) et garde l'image dans Mes cours/_images-notes.
    function coller(q) {
      var c = noteCopie;
      (c ? c.pret : Promise.resolve()).then(function () {
        return posterJson('/api/note-coller?' + params, c ? { seq: c.seq, de: c.m, images: c.objets.filter(function (x) { return x.img; }).map(function (x) { return x.img; }) } : {});
      }).then(function (j) {
        if (!vue.contains(zone)) return;
        if (j.selection) return collerSelection(c, q);
        // à sa taille d'écran, sans dépasser 70 % de ce qu'on voit
        var px = (window.devicePixelRatio || 1) * ech * zoom, k = Math.min(1 / px, 0.7 * defile.clientWidth / zoom / j.l, 0.7 * defile.clientHeight / zoom / j.h);
        var im = { img: j.img, x: q[0], y: q[1], l: j.l * k, h: j.h * k };
        instantane();
        doc.images = doc.images.concat(im);
        agrandir([im.x + im.l, im.y + im.h]);
        choisir([im]); modifie();
      }).catch(function (err) { bandeauClaude('<strong>Rien de collé</strong><br>' + esc(err.message), 6000); });
    }
    // --- l'IA : menu, zone choisie en image, réponse posée sur la feuille ---
    function zoneEnImage() {
      var choisis = sel.objets, b = [sel.b[0] - 12, sel.b[1] - 12, sel.b[2] + 12, sel.b[3] + 12], l = b[2] - b[0], h = b[3] - b[1], k = Math.min(2, 1500 / Math.max(l, h));
      function garde(x) { return choisis.has(x); }
      var part = { fond: { type: 'blanc', couleur: doc.fond.couleur }, images: doc.images.filter(garde), traits: doc.traits.filter(garde) }, cv = document.createElement('canvas');
      return Promise.all(part.images.map(function (x) { return x.img && image(x.img).decode().catch(function () {}); })).then(function () {
        cv.width = Math.ceil(l * k); cv.height = Math.ceil(h * k);
        var c = cv.getContext('2d');
        c.setTransform(k, 0, 0, k, -b[0] * k, -b[1] * k);
        dessinerZone(c, part, b[0], b[1], b[2], b[3], image);
        return { img: cv.toDataURL('image/jpeg', 0.9), cadre: { x: b[0], y: b[1], l: l, h: h } };
      });
    }
    function lancerIA(action, titre, question) {
      var b = sel.b, mj = matiere(m.id) || m, lien = (mj.liens || {})['Mes cours/' + nom + '.pdf'] || {}, chap = chapitresDe(mj).filter(function (c) { return lien.chapitre && (c.id === lien.chapitre || c.parties.some(function (p) { return p.id === lien.chapitre; })); })[0];
      zoneEnImage().then(function (z) {
        attentes.push(b); bientot();
        return demanderIA(m, base, titre, { action: action, question: question || '', image: z.img, chapitres: chap ? chap.cles : [] }, b, z.cadre, doc.fond.couleur);
      }).catch(function (err) { bandeauClaude('<strong>Pas de réponse de l’IA</strong><br>' + esc(err.message), 8000); })
        .then(function () { attentes = attentes.filter(function (x) { return x !== b; }); if (vue.contains(zone)) bientot(); });
    }
    // --- texte au clavier : une zone d'écriture, puis posé en image (déplacé, gommé, copié comme une capture) ; son texte est gardé pour le modifier ---
    // shortcut: chaque modification ajoute une image dans _images-notes (l'ancienne reste), à nettoyer si le dossier grossit trop
    function ecrireTexte(obj, q) {
      var en = zone.querySelector('.note-texte');
      if (en) return en.finir();  // un clic ailleurs termine le texte en cours
      var t = obj ? obj.texte : { t: '', c: o.texte.c, s: o.texte.e }, md = obj && typeof t.md === 'string', avant = md ? t.md : t.t, s0 = t.s || 15;
      var x = obj ? obj.x : q[0], y = obj ? obj.y : r1(q[1] - s0 * .7);
      var z = zoneTexte(zone, avant, function (dx, dy) { x = r1(x + dx / zoom); y = r1(y + dy / zoom); placer(); }), ta = z.ta;
      if (obj) { textesCaches.add(obj); bientot(); }  // on modifie le texte lui-même, pas une copie par-dessus
      function placer() {
        z.b.style.left = (x * zoom - defile.scrollLeft) + 'px'; z.b.style.top = (y * zoom - defile.scrollTop) + 'px';
        ta.style.fontSize = s0 * zoom + 'px'; ta.style.width = ta.style.width || (obj ? Math.max(obj.l + 8, 200) : 360) * zoom + 'px';
      }
      ta.style.color = encreSur(t.c, doc.fond.couleur);
      placer();
      defile.addEventListener('scroll', placer);
      z.hauteur(); ta.focus();
      ta.onkeydown = function (e) { if (e.key === 'Escape') ta.finir(); };
      ta.onblur = ta.finir = function () {
        if (z.fini) return;
        z.fini = true;  // retirer la zone la fait perdre le curseur : pas deux fois
        var v = ta.value.replace(/\s+$/, ''), larg = ta.clientWidth / zoom;
        defile.removeEventListener('scroll', placer); z.b.remove();
        function remettre() { if (obj) { textesCaches.delete(obj); bientot(); } }
        if (obj && v === avant) {  // seulement déplacé (ou rien)
          if (x !== obj.x || y !== obj.y) { instantane(); obj.x = x; obj.y = y; agrandir([x + obj.l, y + obj.h]); modifie(); }
          return remettre();
        }
        if (!v) { if (obj) { instantane(); doc.images = doc.images.filter(function (i) { return i !== obj; }); modifie(); bientot(); } return; }
        (md ? carteIA('', v, Math.round(obj.l), encreSur(t.c, doc.fond.couleur)) : document.fonts.load('500 ' + t.s + 'px "Fredoka"').catch(function () {}).then(function () { return texteEnImage(v, encreSur(t.c, doc.fond.couleur), t.s, larg); })).then(function (r) {
          return posterJson('/api/note-image?' + params, { image: r.png }).then(function (j) { return [r, j]; });
        }).then(function (rj) {
          var r = rj[0], j = rj[1];
          instantane();
          doc.images = doc.images.filter(function (i) { return i !== obj; }).concat({ img: j.img, x: x, y: y, l: r.l, h: r.h, texte: md ? { md: v, c: t.c } : { t: v, c: t.c, s: t.s } });
          agrandir([x + r.l, y + r.h]); modifie(); bientot();
        }).catch(function (err) { remettre(); bandeauClaude('<strong>Texte pas posé</strong><br>' + esc(err.message), 6000); });
      };
    }
    function poserReponse(objs, b) {
      if (trait || prise || gommage || lasso) return new Promise(function (ok) { setTimeout(ok, 300); }).then(function () {  // pas pendant un trait
        if (vue.contains(zone)) return poserReponse(objs, b);
      });
      instantane();  // un seul « Annuler » retire tout ce que l'IA a ajouté (et remonte ce qu'elle a décalé)
      placerIA(doc, b, objs);
      doc.images = doc.images.concat(objs.images); doc.traits = recolorerIA(doc.traits, objs.couleurs).concat(objs.traits);
      objs.images.concat(objs.traits).forEach(function (x) { var c = boiteDe(x); agrandir([c[2], c[3]]); });
      modifie(); bientot();
      var p0 = objs.images[0] || { x: b[0], y: b[1], l: b[2] - b[0], h: b[3] - b[1] }, p = [p0.x, p0.y], l = p0.l, h = p0.h;
      var haut = defile.scrollTop / zoom, gauche = defile.scrollLeft / zoom;
      if (p[1] > haut + defile.clientHeight / zoom - 60 || p[1] + h < haut || p[0] > gauche + defile.clientWidth / zoom - 60 || p[0] + l < gauche) {
        bandeauClaude('<strong>Réponse de l’IA ajoutée</strong><br><a href="#" id="voir-ia">La voir</a>', 10000);
        document.getElementById('voir-ia').onclick = function (e) { e.preventDefault(); defile.scrollTop = (p[1] - 60) * zoom; defile.scrollLeft = (p[0] - 60) * zoom; };
      }
    }
    noteOuverte = { base: base, poser: poserReponse };
    function menuDemande(x, y) {
      menu.innerHTML = '<div class="note-ctx-titre">Demander à l’IA</div>' +
        ACTIONS_IA.map(function (a) { return '<button role="menuitem" data-ia="' + a[0] + '">' + a[1] + '</button>'; }).join('') +
        '<form class="note-question"><input maxlength="500" placeholder="Ou pose ta question…" aria-label="Ta question sur ce passage"><button class="envoyer" aria-label="Envoyer la question">➜</button></form>';
      placerMenu(x, y);
      menu.querySelector('form').onsubmit = function (e) {
        e.preventDefault();
        var t = menu.querySelector('input').value.trim();
        if (!t || !sel) return;
        fermerMenu(); lancerIA('question', t.length > 70 ? t.slice(0, 70) + '…' : t, t);
      };
    }
    function placerMenu(x, y) {
      menu.hidden = false;
      menu.style.left = Math.max(4, Math.min(x, zone.clientWidth - menu.offsetWidth - 4)) + 'px';
      menu.style.top = Math.max(4, Math.min(y, zone.clientHeight - menu.offsetHeight - 4)) + 'px';
    }
    function fermerMenu() { var ouvert = !menu.hidden; menu.hidden = true; return ouvert; }
    function ouvrirMenu(e, q) {
      menu.innerHTML = (sel ? '<button role="menuitem" data-a="ia" class="ia">✦ Demander à l’IA…</button>' : '') +
        (sel && sel.bloc ? '<button role="menuitem" data-a="' + (sel.bloc.tab ? 'tableau">Lignes et colonnes…' : 'plan">Modifier le graphique…') + '</button>' : '') + '<button role="menuitem" data-a="coller">Coller</button>' + (sel ? '<button role="menuitem" data-a="copier">Copier</button><button role="menuitem" data-a="supprimer">Supprimer</button>' : '');
      var r = zone.getBoundingClientRect(), x = (e.clientX - r.left) / ech, y = (e.clientY - r.top) / ech;
      placerMenu(x, y);
      menu.onclick = function (ev) {
        var a = (ev.target.dataset || {}).a, ia = (ev.target.dataset || {}).ia;
        if (ia && sel) { fermerMenu(); return lancerIA(ia, ACTIONS_IA.filter(function (z) { return z[0] === ia; })[0][2]); }
        if (a === 'tableau' && sel && sel.bloc) return menuTableau(x, y, q);
        if (a === 'plan' && sel && sel.bloc) { fermerMenu(); return modifierPlan(); }
        if (!a) return;
        if (a === 'ia') return menuDemande(x, y);
        fermerMenu();
        if (a === 'coller') coller(q); else if (sel) (a === 'copier' ? copier : supprimerSelection)();
      };
    }
    function appuyer(e) {
      if (e.target.closest('button, .note-ctx, .note-texte-boite')) return;
      if (e.pointerType === 'pen' && !(e.buttons & 33) && !(e.pressure > 0)) return;  // bouton du stylet pressé en l'air : pas un appui sur la feuille
      var r = defile.getBoundingClientRect();
      if ((e.clientX - r.left) / ech > defile.clientWidth || (e.clientY - r.top) / ech > defile.clientHeight) return;  // barres de défilement
      var q = versFeuille(e.clientX, e.clientY), doigt = e.pointerType === 'touch', outilSel = o.outil === 'selection';
      var ferme = fermerMenu();
      if (e.pointerType === 'pen') { stylet = true; glisse = null; vuStylet = Date.now(); }
      if (e.target.closest('.regle') && e.pointerType !== 'pen') return;
      if (prise) return;
      if (e.pointerType === 'mouse' && e.button === 2) {  // clic droit : menu (le bouton du stylet, lui, sert à sélectionner)
        if (trait || gommage || lasso) return;
        var b = sel && sel.b;
        if (!b || q[0] < b[0] || q[0] > b[2] || q[1] < b[1] || q[1] > b[3]) { var sous = objetSous(q, outilSel); choisir(sous ? [sous] : []); }
        return ouvrirMenu(e, q);
      }
      // Appui simple (sans bouger) : regardé au lever. Pas la paume : rien si le stylet est là ou vient de partir.
      appui = trait || gommage || lasso || glisse || (doigt && Date.now() - vuStylet < 700) ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(), ferme: ferme || !!sel };
      // Le stylet écrit toujours, même sur une image choisie (sauf avec l'outil Sélection). Doigt et souris la déplacent.
      if (sel && !trait && !gommage && !lasso && !glisse && (e.pointerType !== 'pen' || outilSel)) {
        if ((e.pointerType !== 'mouse' || e.button === 0) && prendre(e, q)) { e.preventDefault(); capturer(e); return; }
      }
      choisir([]);
      var deuxDoigts = doigt && ((trait && trait.type === 'touch') || (lasso && lasso.type === 'touch'));
      if (deuxDoigts) { if (trait) annulerTrait(); lasso = null; bientot(); }  // 2e doigt posé : pas un trait, on fait défiler
      if (e.pointerType === 'touch' && (stylet || deuxDoigts)) {
        if (!trait && !gommage && !lasso) { glisse = { id: e.pointerId, x: e.clientX, y: e.clientY, haut: defile.scrollTop, gauche: defile.scrollLeft }; capturer(e); }
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 5) return;
      var enCours = zone.querySelector('.note-texte');
      if (enCours && o.outil !== 'texte') enCours.finir();  // le clic de la page ne retire pas le curseur du texte : on le termine ici
      if (o.outil === 'texte' && !trait && !gommage && !lasso) { e.preventDefault(); var t0 = objetSous(q, false); return ecrireTexte(t0 && t0.texte ? t0 : null, q); }
      if (trait || gommage || lasso) {
        if (e.pointerType === 'pen' && trait && trait.type === 'touch') annulerTrait(); else return;
      }
      e.preventDefault();
      capturer(e);
      if (outilSel && !(e.buttons & 32) && e.button !== 5) { lasso = { id: e.pointerId, type: e.pointerType, p: [q] }; return; }
      instantane();
      if (o.outil === 'gomme' || (e.buttons & 32) || e.button === 5) { gommage = { id: e.pointerId, touche: false }; gommer(e); return; }
      var ou = o[o.outil];
      trait = { id: e.pointerId, type: e.pointerType, t: { o: o.outil, c: ou.c, e: ou.e, p: [] }, regle: bordRegle(e.clientX, e.clientY), fait: 0 };
      ajouterPoints(e);
    }
    zone.addEventListener('pointerdown', appuyer);
    function ajouterPoints(e) {
      if (trait.forme) return etirer(versFeuille(e.clientX, e.clientY));
      var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [], p = trait.t.p;
      if (!evs.length) evs = [e];
      evs.forEach(function (ev) {
        var x = ev.clientX, y = ev.clientY;
        if (trait.regle) { var q = trait.regle(x, y); x = q[0]; y = q[1]; }
        var pt = versFeuille(x, y), d = p[p.length - 1];
        if (d && Math.abs(d[0] - pt[0]) + Math.abs(d[1] - pt[1]) < .6) return;  // trop proche du précédent : inutile
        p.push([pt[0], pt[1], ev.pointerType === 'pen' && ev.pressure > 0 ? Math.round(ev.pressure * 100) / 100 : .5]);
        agrandir(pt);
      });
      surveiller(e.clientX, e.clientY);
      if (dessinDemande) return;
      dessinDemande = true;
      requestAnimationFrame(function () {
        dessinDemande = false;
        if (!trait || trait.forme) return;
        if (trait.t.o === 'surligneur') dessiner();
        else {
          ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, -defile.scrollLeft * dpr, -defile.scrollTop * dpr);
          tracerTrait(ctx, trait.t, doc.fond.couleur, Math.max(1, trait.fait - 1));
        }
        trait.fait = trait.t.p.length;
      });
    }
    function gommer(e) {
      var pt = versFeuille(e.clientX, e.clientY), r = o.gomme.e;
      var reste = doc.traits.filter(function (t) {
        var b = boite(t);
        if (pt[0] < b[0] - r || pt[0] > b[2] + r || pt[1] < b[1] - r || pt[1] > b[3] + r) return true;
        var lim = r + largeurTrait(t, 1) / 2, p = t.p;
        for (var k = 0; k < p.length; k++) if (distSegment(pt, p[k], p[k + 1] || p[k]) <= lim) return false;
        return true;
      });
      if (reste.length === doc.traits.length) return;
      doc.traits = reste; gommage.touche = true;
      dessiner(); modifie();
    }
    zone.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'pen') vuStylet = Date.now();
      if (appui && e.pointerId === appui.id && Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > 8 * ech) appui = null;
      if (prise && e.pointerId === prise.id) return tirer(e);
      if (lasso && e.pointerId === lasso.id) { lasso.p.push(versFeuille(e.clientX, e.clientY)); return bientot(); }
      if (glisse && e.pointerId === glisse.id) { defile.scrollTop = glisse.haut - (e.clientY - glisse.y) / ech; defile.scrollLeft = glisse.gauche - (e.clientX - glisse.x) / ech; return; }
      if (gommage && e.pointerId === gommage.id) return gommer(e);
      if (trait && e.pointerId === trait.id) ajouterPoints(e);
      else if (e.pointerType === 'mouse') {  // curseur : ce qu'on peut tirer sur le tableau choisi
        var t = sel && sel.bloc && traitSous(versFeuille(e.clientX, e.clientY), 'mouse');
        defile.style.cursor = t ? ('c' in t ? 'col-resize' : 'row-resize') : '';
      }
    });
    function finPointeur(e) {
      var a = appui && e.pointerId === appui.id && e.type === 'pointerup' && Date.now() - appui.t < 500 ? appui : null, q = versFeuille(e.clientX, e.clientY);
      if (appui && e.pointerId === appui.id) appui = null;
      if (prise && e.pointerId === prise.id) {
        var av = prise.av;
        prise = null;
        if (av) {
          if (e.type !== 'pointercancel') return modifie();
          passe.pop(); doc.images = av.images; doc.traits = av.traits; choisir([av.bloc]);
        } else if (e.type === 'pointercancel') { sel.d = null; bientot(); }
        else if (sel.d) lacher();
        else if (a && e.pointerType !== 'mouse') ouvrirMenu(e, q);  // 2e appui sur ce qui est choisi : Coller, Copier, Supprimer
        return;
      }
      if (a && !(gommage && gommage.touche)) {
        var sous = objetSous(q, o.outil === 'selection'), doigt = e.pointerType === 'touch';
        if (doigt || lasso || (trait && (a.ferme || (sous && e.pointerType === 'mouse')))) {  // pas un point d'écriture
          if (trait) annulerTrait();
          if (gommage) { passe.pop(); gommage = null; }
          glisse = lasso = null;
          choisir(sous ? [sous] : []); bientot();
          if (doigt && !sous && !a.ferme) ouvrirMenu(e, q);  // (un appui qui ferme un menu ou une sélection ne rouvre rien)
          return;
        }
      }
      if (lasso && e.pointerId === lasso.id) { if (e.type === 'pointercancel') { lasso = null; bientot(); } else finLasso(); return; }
      if (glisse && e.pointerId === glisse.id) { glisse = null; return; }
      if (gommage && e.pointerId === gommage.id) { if (!gommage.touche) passe.pop(); gommage = null; return; }
      if (!trait || e.pointerId !== trait.id) return;
      if (e.type === 'pointercancel' && trait.type === 'touch') return annulerTrait();  // geste du système ou paume
      clearTimeout(trait.attente);
      var t = trait.t;
      trait = null;
      if (!t.p.length) { passe.pop(); return dessiner(); }
      doc.traits.push(t);
      modifie();
      dessiner();
    }
    zone.addEventListener('pointerup', finPointeur);
    zone.addEventListener('pointercancel', finPointeur);
    // 2e bouton du stylet gardé appuyé : outil Sélection le temps de l'appui, puis retour à l'outil d'avant.
    var avantBouton = null, boutonsStylet = 0;
    function boutonStylet(e) {
      if (e.pointerType !== 'pen') return;
      // Windows Ink : pointe posée avec le bouton tenu = « clic droit » (buttons 2, sans le bit de la pointe) : la pression dit si la pointe touche
      var avant = boutonsStylet, bouton = !!(e.buttons & 2) && e.type !== 'pointerleave', pose = (e.buttons & 1) || (e.pressure > 0 && e.type !== 'pointerup') ? 1 : 0;
      boutonsStylet = pose;
      if (bouton && !avantBouton && o.outil !== 'selection') { avantBouton = o.outil; o.outil = 'selection'; choisir([]); majOutils(); }
      if (avantBouton && e.type === 'pointermove') {  // pointe posée ou levée pendant que le bouton est tenu : arrive en « pointermove »
        if (pose && !avant && !lasso && !prise) appuyer(e);
        else if (!pose && avant && (lasso || prise)) finPointeur(e);
      }
      if (!bouton && avantBouton && !lasso && !prise) { o.outil = avantBouton; avantBouton = null; majOutils(); }
    }
    zone.addEventListener('pointerdown', boutonStylet, true);
    zone.addEventListener('pointermove', boutonStylet, true);
    zone.addEventListener('pointerup', boutonStylet);  // après finPointeur : la sélection est finie
    zone.addEventListener('pointerleave', boutonStylet);

    // --- documents à droite : rien au départ ; le bouton « cours » en ouvre un, puis un 2e en dessous ---
    function voletN(n) { return droite.querySelector('.note-doc[data-n="' + n + '"]'); }
    function ouvrirDoc(n, cle, page) {
      var v = voletN(n), corps = v.lastElementChild, g = (cle || '').split(':');
      var d = cle ? (m[g[0]] || [])[+g[1]] : null, f = d && (d.fichier || d.original);
      if (cle && docs[n] === cle && page && corps.allerPage) { corps.allerPage(page); return; }
      if (cle && !d) cle = '';  // document disparu depuis
      docs[n] = cle || '';
      v.querySelector('select').value = docs[n];
      corps.className = f ? 'pdf' : d ? 'contenu' : '';
      if (f) afficherPdf(corps, f, f, page || 0);
      else if (d) { corps.innerHTML = lierRefs(rendre(d.md), m); diagrammes(corps); }
      else corps.innerHTML = '<p class="info">Choisis un cours, un exercice ou une correction à garder sous les yeux.</p>';
      majVolets();
    }
    function fermerVolet(n) { docs[n] = null; voletN(n).lastElementChild.innerHTML = ''; }
    function majVolets() {
      ecran.classList.toggle('sans-docs', docs[0] === null);
      droite.classList.toggle('un-seul', docs[1] === null);
      document.getElementById('n-cours').hidden = docs[1] !== null;  // déjà 2 documents
    }
    document.getElementById('n-cours').onclick = function () { ouvrirDoc(docs[0] === null ? 0 : 1, ''); };
    droite.addEventListener('change', function (e) { if (e.target.tagName === 'SELECT') ouvrirDoc(+e.target.closest('.note-doc').dataset.n, e.target.value); });
    droite.addEventListener('click', function (e) {
      var b = e.target.closest('[data-fermer]'), v = b && b.closest('.note-doc');
      if (!v) return;
      if (+v.dataset.n === 1) fermerVolet(1);
      else if (docs[1] !== null) { var c = docs[1]; fermerVolet(1); ouvrirDoc(0, c); }
      else fermerVolet(0);
      majVolets();
    });
    refNote = function (a) {  // une référence ouvre le cours dans l'autre volet
      var v = a.closest('.note-doc'), n = v && +v.dataset.n === 0 ? 1 : 0;
      ouvrirDoc(n, (a.dataset.g || 'cours') + ':' + a.dataset.c, +a.dataset.p || 1);
    };

    // --- export PDF (pagesNote), assemblé par le serveur dans Mes cours/<nom>.pdf ---
    document.getElementById('n-pdf').onclick = function () {
      var b = this, n, images;
      b.disabled = true; b.textContent = 'PDF…';
      sale = true;
      pagesNote(doc, image).then(function (l) { images = l; n = l.length; return enregistrer(); }).then(function () { return posterJson('/api/note-pdf?' + base.split('?')[1], { pages: images }); })
        .then(function () {
          bandeauClaude('<strong>PDF enregistré</strong><br>Dans Mes cours : ' + esc(nom) + '.pdf (' + pluriel(n, 'page') + ')', 6000);
          return rechargerDonnees(true);
        })
        .catch(function (err) { alert('PDF pas enregistré : ' + err.message); })
        .then(function () { b.disabled = false; b.textContent = 'PDF'; });
    };

    // --- clavier, et enregistrement en quittant la page ---
    function clavier(e) {
      if (!vue.contains(zone) || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && (fermerMenu() || sel)) return choisir([]);
      if (e.key === 'Escape' && document.body.classList.contains('note-plein') && !document.fullscreenElement) return plein(false);
      if (e.altKey || /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) return;
      if (e.key === 'Delete' && sel && !prise) return supprimerSelection();
      if (sensZoom(e) !== null) return droite.querySelector('.pdf-defile:hover') ? null : changerZoom(sensZoom(e));  // souris sur un PDF : c'est lui qui zoome
      if (!(e.ctrlKey || e.metaKey)) return;
      var k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); annuler(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); retablir(); }
      else if (k === 'c' && sel && !String(window.getSelection())) { e.preventDefault(); copier(); }
      else if (k === 'v') { e.preventDefault(); coller([(defile.scrollLeft + defile.clientWidth * .15) / zoom, (defile.scrollTop + defile.clientHeight * .15) / zoom]); }
    }
    function cache() { if (document.hidden) enregistrer(); }
    function quitter() {
      var p = morceaux();
      if (p[2] === 'note' && p[3] === nom && vue.contains(zone)) return;
      fermer();
    }
    function fermer() {
      finNote = null; noteOuverte = null;
      if (document.body.classList.contains('note-plein')) plein(false);
      window.removeEventListener('hashchange', quitter); window.removeEventListener('beforeunload', enregistrer);
      document.removeEventListener('keydown', clavier); document.removeEventListener('visibilitychange', cache);
      document.removeEventListener('fullscreenchange', sortiePleinEcran);
      if (trait) clearTimeout(trait.attente);
      ro.disconnect(); refNote = null;
      return (derniereFermeture = enregistrer());
    }
    finNote = fermer;
    window.addEventListener('hashchange', quitter); window.addEventListener('beforeunload', enregistrer);
    document.addEventListener('keydown', clavier); document.addEventListener('visibilitychange', cache);
    document.addEventListener('fullscreenchange', sortiePleinEcran);

    majOutils();
    majVolets();
    taille();
  }
  function route() {
    popupPreparation();
    var p = morceaux();
    vue.classList.remove('mc-page');
    cadre(p);
    if (p[0] === 'ajouter') {  // lien du raccourci iPhone : ouvre le formulaire d'ajout sur l'accueil
      if (peutAjouterEvt()) { history.replaceState(null, '', '#/'); accueil(); formEvenement(null, isoJour()); return; }
      return accueil();
    }
    if (p[0] === 'chercher') return pageRecherche();
    if (p[0] === 'reglages') return pageReglages();
    if (p[0] === 'cours') return pageMatieres();
    if (p[0] === 'archives') return pageArchives();
    if (p[0] !== 'm') return accueil();
    var m = matiere(p[1]);
    if (!m) return accueil();
    if (p[2] === 'doc') return pageDoc(m, p[3], +p[4]);
    if (p[2] === 'lire') return pageCours(m, +p[3], +p[4] || 0);
    if (p[2] === 'chap') return pageChapitre(m, +p[3], p[4] || 'tout');
    if (p[2] === 'moi') return pageMoi(m, +p[3]);
    if (p[2] === 'note') return pageNote(m, p[3] || '');
    if (p[2] === 'revoir') return revoir(m, p[3] || '*');
    if (p[2] === 'mafiche') return voirMaFiche(m, p[3]);
    if (p[2] === 'qcm' && p[3] !== undefined && p[3] !== '') return jouerQcm(m, +p[3]);
    return pageMatiere(m, p[2] || 'tout');
  }
  // Retour = page précédente ; le lien « MyStudies » ramène au menu.
  retour.onclick = function () { if (history.length > 1) history.back(); else aller('#/'); };
  window.addEventListener('hashchange', function () {
    if (prendreJeton()) { if (SITE_PRIVE) demarrerPrive(); else { chargerEvenementsBoite(); route(); } return; }
    if (SITE_PRIVE && !coursCharges) return;  // cours pas encore chargés : demarrerPrive() affiche la suite
    // fondu d'arrivée seulement en changeant de page (pas quand la page se remet à jour toute seule)
    vue.classList.add('entree'); clearTimeout(vue.tEntree); vue.tEntree = setTimeout(function () { vue.classList.remove('entree'); }, 400);
    route();
  });
  if (APPLI_PC) {
    vue.innerHTML = '<p class="info centre">Lecture de tes dossiers de cours…</p>';
    fetch('/api/dossier').then(function (r) { return r.json(); }).then(function (c) { MODE_INT = !!c.anglais; }).catch(function () {})
    .then(function () { return fetch('/api/donnees'); }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.ok === false) throw new Error(j.erreur);
      D = j;
      preparerArchives();
      route();
      suivreLesFichiers();
      fetch('/api/claude/etat').then(function (r) { return r.json(); }).then(function (k) { pc.estimations = k.estimations || {}; }).catch(function () {});
      fetch('/api/gemini').then(function (r) { return r.json(); }).then(function (g) { etatIA = g; if (morceaux()[2] === 'moi') route(); }).catch(function () {});
      majTranscriptions();
    }).catch(function (e) {
      vue.innerHTML = '<div class="bandeau urgent"><strong>Impossible de lire tes dossiers de cours.</strong><br>' + esc(e.message) +
        '<br>Vérifie le dossier de tes cours dans Réglages, puis recharge la page (F5).</div>';
    });
  } else if (SITE_PRIVE) restaurerJeton().then(demarrerPrive);
  else { route(); chargerEvenementsBoite(); }

  // ---------- installer l'appli (ordinateur : Chrome / Edge ; Android : Chrome) ----------
  var invite = null, bInstaller = document.getElementById('installer');
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); invite = e; bInstaller.hidden = false; });
  window.addEventListener('appinstalled', function () { bInstaller.hidden = true; invite = null; });
  bInstaller.onclick = function () {
    if (!invite) return;
    invite.prompt();
    invite.userChoice.then(function () { invite = null; bInstaller.hidden = true; });
  };

  // ---------- hors connexion ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () { /* pas grave : le site marche en ligne */ });
  }
})();
