(() => {
  const YEAR = 2026;           // décembre de quelle année
  const TZ = 'Africa/Kinshasa';
  const WEEKDAYS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'];

  // ---------- validation (mêmes règles que le site principal et que le script Google) ----------
  const NAME_RE = /^[\p{L}][\p{L} '’.-]*$/u;

  function normalizePhone(raw) {
    let s = raw.replace(/[\s.\-()]/g, '');
    if (s.startsWith('00')) s = '+' + s.slice(2);
    if (!/^\+?\d+$/.test(s)) return null;
    const digits = s.replace('+', '');
    let local = null;
    if (digits.startsWith('243') && digits.length === 12) local = digits.slice(3);
    else if (!s.startsWith('+') && digits.startsWith('0') && digits.length === 10) local = digits.slice(1);
    else if (!s.startsWith('+') && digits.length === 9) local = digits;
    if (local) return /^[89]\d{8}$/.test(local) ? '+243' + local : null;
    if (s.startsWith('+') && digits.length >= 8 && digits.length <= 15) return '+' + digits;
    return null;
  }

  function checkName(v, label) {
    v = v.trim();
    if (!v) return `Indique ton ${label}.`;
    if (v.length > 50) return `Ton ${label} est trop long (50 caractères maximum).`;
    if (!NAME_RE.test(v)) return `Ton ${label} ne peut contenir que des lettres, espaces, apostrophes et tirets.`;
    return null;
  }

  function checkPhone(v) {
    if (!v.trim()) return 'Indique ton numéro de téléphone.';
    if (!normalizePhone(v)) return 'Veuillez bien écrire votre numéro (ex. : 0812345678 ou +243812345678).';
    return null;
  }

  const phoneChars = (v) => {
    const plus = /[\d+]/.exec(v)?.[0] === '+' ? '+' : '';
    return plus + v.replace(/\D/g, '').slice(0, 15);
  };

  // ---------- jours : du 1er décembre jusqu'à aujourd'hui (heure de Kinshasa) ----------
  function lastDay() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
    const y = +p.year, m = +p.month, d = +p.day;
    if (y < YEAR || (y === YEAR && m < 12)) return 0;
    if (y === YEAR && m === 12) return d;
    return 31;
  }

  const $ = (id) => document.getElementById(id);
  const form = $('form');
  const grid = $('days');
  const count = $('days-count');
  const allBtn = $('days-all');
  const submit = $('submit');
  const formError = $('form-error');
  const today = lastDay();

  $('year').textContent = new Date().getFullYear();

  if (today === 0) {
    grid.outerHTML = '<p class="field__hint">Le formulaire ouvre le 1<sup>er</sup> décembre.</p>';
    submit.disabled = true;
  } else {
    for (let d = 1; d <= today; d++) {
      const wd = WEEKDAYS[new Date(Date.UTC(YEAR, 11, d)).getUTCDay()];
      const label = document.createElement('label');
      label.className = 'day';
      label.title = `${wd} ${d} décembre`;
      label.innerHTML = `<input type="checkbox" name="jours" value="${d}" aria-label="${d} décembre"><span>${d}<small>${wd}</small></span>`;
      grid.append(label);
    }
  }

  const boxes = () => [...grid.querySelectorAll('input[type=checkbox]')];
  const picked = () => boxes().filter((b) => b.checked).map((b) => +b.value);

  function refreshDays() {
    const n = picked().length;
    count.textContent = n ? `${n} jour${n > 1 ? 's' : ''} coché${n > 1 ? 's' : ''}` : 'Aucun jour coché';
    allBtn.textContent = n === boxes().length && n > 0 ? 'Tout décocher' : 'Tout cocher';
  }

  allBtn.addEventListener('click', () => {
    const all = picked().length !== boxes().length;
    boxes().forEach((b) => (b.checked = all));
    refreshDays();
    if (all) setError('jours', null);
  });
  grid.addEventListener('change', () => { refreshDays(); if (picked().length) setError('jours', null); });

  // ---------- affichage des erreurs ----------
  function setError(name, msg) {
    const box = $(`f-${name}`);
    const field = box.closest('.field') ?? box;
    const el = $(`f-${name}-msg`);
    const hint = $(`f-${name}-hint`);
    field.classList.toggle('has-error', !!msg);
    if (box.tagName === 'INPUT') box.setAttribute('aria-invalid', !!msg);
    el.textContent = msg ?? '';
    el.hidden = !msg;
    if (hint) hint.hidden = !!msg;
  }

  const rules = {
    nom: (v) => checkName(v, 'nom'),
    prenom: (v) => checkName(v, 'prénom'),
    telephone: checkPhone,
  };

  for (const [name, rule] of Object.entries(rules)) {
    const input = $(`f-${name}`);
    let checked = false;
    input.addEventListener('blur', () => { checked = true; setError(name, input.value.trim() ? rule(input.value) : null); });
    input.addEventListener('input', () => {
      if (name === 'telephone') {
        const clean = phoneChars(input.value);
        if (clean !== input.value) input.value = clean;
      }
      if (checked) setError(name, rule(input.value));
      formError.hidden = true;
    });
  }

  // ---------- envoi ----------
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    formError.hidden = true;

    let first = null;
    for (const [name, rule] of Object.entries(rules)) {
      const msg = rule($(`f-${name}`).value);
      setError(name, msg);
      if (msg && !first) first = $(`f-${name}`);
    }
    const jours = picked();
    const joursMsg = jours.length ? null : 'Coche au moins un jour.';
    setError('jours', joursMsg);
    if (joursMsg && !first) first = boxes()[0];
    if (first) { first.focus(); return; }

    const endpoint = window.MELA_ENDPOINT;
    if (!endpoint || !/^https:\/\/script\.google\.com\//.test(endpoint)) {
      showFormError("Le formulaire n'est pas encore relié au tableau d'inscriptions. Réessaie plus tard.");
      return;
    }

    submit.disabled = true;
    submit.textContent = 'Envoi…';
    const payload = JSON.stringify({
      nom: $('f-nom').value.trim(),
      prenom: $('f-prenom').value.trim(),
      telephone: $('f-telephone').value.trim(),
      jours,
      site: $('f-site').value,
    });
    try {
      const data = await send(endpoint, payload);
      if (!data) {
        showFormError("L'envoi n'a pas abouti malgré plusieurs essais. Vérifie ta connexion et réessaie dans une minute.");
        return;
      }
      if (!data.ok) {
        if (data.errors) {
          for (const [k, msg] of Object.entries(data.errors)) if ($(`f-${k}`)) setError(k, msg);
        }
        showFormError(data.message || 'Vérifie les champs en rouge.');
        return;
      }
      $('done-text').textContent = data.updated
        ? `Merci ${$('f-prenom').value.trim()}, tes jours ont été mis à jour (${data.total} jour${data.total > 1 ? 's' : ''} au total).`
        : `Merci ${$('f-prenom').value.trim()}, ton inscription a bien été enregistrée (${data.total} jour${data.total > 1 ? 's' : ''}).`;
      $('card').hidden = true;
      $('done').hidden = false;
    } catch {
      showFormError("L'envoi n'a pas abouti. Vérifie ta connexion et réessaie.");
    } finally {
      submit.disabled = false;
      submit.textContent = 'Valider';
    }
  });

  // Envoi avec nouveaux essais automatiques : quand beaucoup de monde valide en même temps,
  // Google peut refuser ou répondre lentement. Renvoyer est sans risque (les jours fusionnent,
  // jamais de doublon). Renvoie la réponse du serveur, ou null si tous les essais ont échoué.
  async function send(endpoint, payload) {
    const delays = [0, 2000, 5000, 10000];
    let last = null;
    for (let i = 0; i < delays.length; i++) {
      if (delays[i]) {
        submit.textContent = 'Beaucoup de monde, nouvel essai…';
        await new Promise((r) => setTimeout(r, delays[i] + Math.random() * 1500));
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 40000);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          // text/plain : pas de requête préalable CORS, accepté par Google Apps Script
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: payload,
          signal: ctrl.signal,
        });
        const data = await res.json();          // une page d'erreur Google (quota) n'est pas du JSON → nouvel essai
        if (data.ok || !data.retry) return data; // succès, ou champ refusé : inutile de réessayer
        last = data;
      } catch {
        // réseau coupé, délai dépassé ou réponse illisible : on réessaie
      } finally {
        clearTimeout(timer);
      }
    }
    return last;
  }

  function showFormError(msg) {
    formError.textContent = msg;
    formError.hidden = false;
  }

  $('again').addEventListener('click', () => {
    form.reset();
    ['nom', 'prenom', 'telephone', 'jours'].forEach((k) => setError(k, null));
    refreshDays();
    $('done').hidden = true;
    $('card').hidden = false;
    $('f-nom').focus();
  });

  refreshDays();
})();
