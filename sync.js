// Extension invisible : recopie des filtres d'une feuille « source » vers des feuilles
// d'autres sources de données, pour éviter les filtres inter-sources (lents) de Tableau.
//
// Réglage (clé « config » des paramètres de l'extension, écrit dans le classeur) :
// {
//   "source": "OPP K1 - Opportunités",              feuille qui porte les filtres de l'entête
//   "filtres": [
//     { "champ": "Agence",                           nom du filtre sur la feuille source
//       "cibles": [ { "feuille": "OPP C3 - Rythme d’appels", "champ": "Agence" }, … ] }
//   ]
// }
const CLE = 'config';
const AUCUNE = '\u0000aucune valeur';
let cfg = null;
let dash = null;
let enCours = false;
let aRefaire = false;
const dernier = {}; // dernière signature recopiée, par champ source

function journal(...a) { if (cfg && cfg.debug) console.log('[sync]', ...a); }
function etat(texte) { const e = document.getElementById('etat'); if (e) e.textContent = texte; }

function signature(f) {
  if (!f) return 'absent';
  if (f.isAllSelected) return 'tout';
  const v = (f.appliedValues || []).map(x => x.formattedValue ?? String(x.value)).sort();
  return (f.isExcludeMode ? 'sauf:' : 'dans:') + JSON.stringify(v);
}

function feuille(nom) {
  const ws = dash.worksheets.find(w => w.name === nom);
  if (!ws) throw new Error('feuille introuvable : ' + nom);
  return ws;
}

async function appliquer(f, cible) {
  const ws = feuille(cible.feuille);
  if (!f || f.isAllSelected) return ws.clearFilterAsync(cible.champ);
  let valeurs = (f.appliedValues || []).map(x => x.formattedValue ?? String(x.value));
  let exclure = !!f.isExcludeMode;
  if (!valeurs.length) { valeurs = [AUCUNE]; exclure = false; }
  return ws.applyFilterAsync(cible.champ, valeurs, tableau.FilterUpdateType.Replace, { isExcludeMode: exclure });
}

// Lit les filtres de la source et les recopie sur les cibles quand ils ont changé.
// « reference » : signatures déjà en place sur les cibles (au chargement), pour ne rien toucher si tout concorde.
async function synchroniser(reference) {
  if (enCours) { aRefaire = true; return; }
  enCours = true;
  try {
    const filtres = await feuille(cfg.source).getFiltersAsync();
    const taches = [];
    for (const regle of cfg.filtres) {
      const f = filtres.find(x => x.fieldName === regle.champ);
      const sig = signature(f);
      const connu = reference ? reference[regle.champ] : dernier[regle.champ];
      if (sig === connu) { dernier[regle.champ] = sig; continue; }
      journal('recopie', regle.champ, sig);
      for (const cible of regle.cibles) taches.push(appliquer(f, cible));
      dernier[regle.champ] = sig;
    }
    await Promise.all(taches);
    etat('ok');
  } catch (e) {
    console.error('[sync] échec de la recopie des filtres', e);
    etat('erreur');
    for (const k of Object.keys(dernier)) delete dernier[k];
  } finally {
    enCours = false;
    if (aRefaire) { aRefaire = false; synchroniser(); }
  }
}

// État des filtres déjà en place sur les cibles : la recopie initiale n'a lieu que s'ils diffèrent de la source.
async function etatDesCibles() {
  const parFeuille = {};
  for (const regle of cfg.filtres) for (const c of regle.cibles) parFeuille[c.feuille] = null;
  await Promise.all(Object.keys(parFeuille).map(async nom => { parFeuille[nom] = await feuille(nom).getFiltersAsync(); }));
  const ref = {};
  for (const regle of cfg.filtres) {
    const sigs = regle.cibles.map(c => signature(parFeuille[c.feuille].find(x => x.fieldName === c.champ)));
    ref[regle.champ] = sigs.every(s => s === sigs[0]) ? sigs[0] : 'divergent';
  }
  return ref;
}

async function demarrer() {
  await tableau.extensions.initializeAsync();
  dash = tableau.extensions.dashboardContent.dashboard;
  const brut = tableau.extensions.settings.get(CLE);
  if (!brut) { etat('non configuré'); return; }
  cfg = JSON.parse(brut);
  const champs = cfg.filtres.map(r => r.champ);
  feuille(cfg.source).addEventListener(tableau.TableauEventType.FilterChanged, ev => {
    if (champs.includes(ev.fieldName)) synchroniser();
  });
  await synchroniser(await etatDesCibles());
}

demarrer().catch(e => { console.error('[sync] démarrage impossible', e); etat('erreur'); });
