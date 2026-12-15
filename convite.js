import { supabase } from './supabase.js';

/**
 * Convite online. Cada convidado recebe um link convite.html?c=<código>.
 * A página só fala com o banco por duas funções: get_invitation (lê o
 * convite daquele código) e submit_rsvp (grava a resposta). Ela não tem
 * acesso às tabelas.
 *
 * ?teste=1 abre em modo de visualização: mostra tudo, mas não grava nada.
 * ?exemplo=1 abre o convite com um convidado de exemplo (só para quem está
 * logado no painel), também sem gravar nada.
 */

const $ = (id) => document.getElementById(id);

const params = new URLSearchParams(window.location.search);
const token = (params.get('c') || '').trim();
const sampleMode = params.has('exemplo');
const previewMode = params.has('teste') || sampleMode;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const state = {
    guest: null,
    wedding: null,
    attending: null,
    people: []
};

// ==========================================================
// Formatação
// ==========================================================

function formatTime(value) {
    if (!value) return '';
    const [h, m] = String(value).split(':');
    return `${Number(h)}h${m}`;
}

function shortDate(isoDate) {
    if (!isoDate) return '';
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
}

function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
}

/** Data e hora da cerimônia no fuso do casamento (Sinop é UTC−4). */
function ceremonyInstant(wedding) {
    if (!wedding.date) return null;
    const time = (wedding.ceremony_time || '00:00:00').slice(0, 8).padEnd(8, ':00');
    const asUtc = new Date(`${wedding.date}T${time}Z`);

    try {
        const part = new Intl.DateTimeFormat('en-US', {
            timeZone: wedding.timezone || 'America/Cuiaba', timeZoneName: 'longOffset'
        }).formatToParts(asUtc).find((p) => p.type === 'timeZoneName')?.value ?? '';
        const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(part);
        if (match) {
            const minutes = (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] || 0));
            return new Date(asUtc.getTime() - minutes * 60000);
        }
    } catch {
        // Navegador sem suporte ao fuso: cai no horário local abaixo.
    }
    return new Date(`${wedding.date}T${time}`);
}

function safeUrl(url) {
    return /^https?:\/\//i.test(url || '') ? url : null;
}

// ==========================================================
// Início
// ==========================================================

async function boot() {
    if (!sampleMode && !UUID.test(token)) return showError();

    let data = null;
    try {
        const result = sampleMode
            ? await supabase.rpc('get_invitation_preview')
            : await supabase.rpc('get_invitation', { p_token: token });
        if (result.error) throw result.error;
        data = result.data;
    } catch (error) {
        console.error(error);
        return showError('Não conseguimos abrir o convite agora. Verifique a internet e tente de novo.');
    }

    if (!data) {
        return showError(sampleMode
            ? 'Para ver o convite de exemplo, abra pelo painel, com a sua conta conectada.'
            : undefined);
    }

    state.guest = data.guest;
    state.wedding = data.wedding;

    // Aberto pelo painel: avisa o que está aparecendo e que nada é gravado.
    if (previewMode) {
        $('preview-banner').hidden = false;
        $('preview-banner').textContent = sampleMode
            ? 'Exemplo de visualização: cada convidado vê aqui o próprio nome. Nada é gravado.'
            : `Visualização do convite de ${data.guest.name}. Nada é gravado.`;
        document.body.classList.add('has-banner');
    }

    render();
    $('invite-loading').hidden = true;
    $('invite').hidden = false;
    observeReveals();
    showEnvelope();
}

/**
 * Abertura em envelope. O convite já está montado por baixo; o envelope
 * cobre a tela até o convidado tocar no lacre. Quem pede menos movimento,
 * ou chega direto num trecho da página (#rsvp), pula a abertura.
 */
function showEnvelope() {
    const { wedding, guest } = state;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || window.location.hash) return;

    $('env-couple').textContent = `${wedding.partner1} & ${wedding.partner2}`;
    $('env-card-names').textContent = `${wedding.partner1} & ${wedding.partner2}`;
    $('env-guest').textContent = guest.name;
    $('env-seal-text').textContent = `${wedding.partner1.charAt(0)}&${wedding.partner2.charAt(0)}`;

    const screen = $('envelope-screen');
    const envelope = $('envelope');
    const flap = envelope.querySelector('.env-flap');
    screen.hidden = false;
    document.body.classList.add('sealed');

    envelope.addEventListener('click', () => {
        if (envelope.classList.contains('is-open')) return;
        envelope.classList.add('is-open');

        // No meio do giro a aba está de lado: troca o desenho por papel liso,
        // que é o "lado de dentro" do envelope.
        setTimeout(() => flap.classList.add('is-inside'), 370);
        // aba abre (0,75s) → cartão sobe (até ~1,7s) → a tela se desfaz
        setTimeout(() => {
            document.body.classList.remove('sealed');
            screen.classList.add('is-leaving');
        }, 2000);
        setTimeout(() => { screen.hidden = true; }, 3000);
    });
}

function showError(message) {
    $('invite-loading').hidden = true;
    $('invite-error').hidden = false;
    if (message) $('invite-error-text').textContent = message;
}

// ==========================================================
// Convite
// ==========================================================

function render() {
    const { wedding, guest } = state;

    document.title = `${wedding.partner1} & ${wedding.partner2} · Convite de casamento`;
    $('footer-names').textContent = `${wedding.partner1} & ${wedding.partner2}`;
    $('guest-name').textContent = guest.name;

    renderCard();
    startCountdown();
    renderRsvpLead();

    if (guest.responded) showDone();
    else prepareForm();
}

/** O cartão, no estilo de convite impresso. Cada parte só aparece se estiver preenchida. */
function renderCard() {
    const { wedding } = state;

    if (wedding.invite_verse) {
        $('card-verse').hidden = false;
        $('card-verse-text').textContent = `“${wedding.invite_verse.replace(/^["“]|["”]$/g, '')}”`;
        $('card-verse-ref').textContent = wedding.invite_verse_ref ? `(${wedding.invite_verse_ref})` : '';
    }

    if (wedding.parents_partner1 || wedding.parents_partner2) {
        $('card-parents').hidden = false;
        $('parents-1').textContent = wedding.parents_partner1 || '';
        $('parents-2').textContent = wedding.parents_partner2 || '';
    }

    $('name-1').textContent = wedding.partner1;
    $('name-2').textContent = wedding.partner2;
    if (wedding.invite_message) $('card-invite-line').textContent = wedding.invite_message;

    // Data: SÁBADO / ABRIL — 24 — 17H00 / 2027
    if (wedding.date) {
        const date = new Date(`${wedding.date}T12:00:00Z`);
        const part = (options) => date.toLocaleDateString('pt-BR', { ...options, timeZone: 'UTC' });
        $('card-weekday').textContent = part({ weekday: 'long' });
        $('card-month').textContent = part({ month: 'long' });
        $('card-day').textContent = part({ day: '2-digit' });
        $('card-year').textContent = part({ year: 'numeric' });
        $('card-time').textContent = formatTime(wedding.ceremony_time) || '—';
    } else {
        $('card-date').hidden = true;
    }

    $('ceremony-place').textContent = wedding.ceremony_place || 'local a confirmar';
    if (wedding.arrival_time) {
        $('card-arrival').hidden = false;
        $('card-arrival').textContent = `Chegada dos convidados às ${formatTime(wedding.arrival_time)}`;
    }

    if (wedding.party_place) $('party-place').textContent = wedding.party_place;
    else $('card-party').hidden = true;

    // Botões: só os que têm para onde ir
    const ceremonyMap = safeUrl(wedding.ceremony_map_url);
    if (ceremonyMap) $('ceremony-map').href = ceremonyMap;
    else $('ceremony-map').hidden = true;

    const partyMap = safeUrl(wedding.party_map_url);
    if (partyMap) $('party-map').href = partyMap;
    else $('party-map').hidden = true;

    const start = ceremonyInstant(wedding);
    if (start) {
        const end = new Date(start.getTime() + 6 * 3600000);
        const stamp = (value) => value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        const details = [
            wedding.arrival_time ? `Chegada às ${formatTime(wedding.arrival_time)}.` : '',
            wedding.party_place ? `Recepção: ${wedding.party_place}.` : ''
        ].filter(Boolean).join(' ');
        const calendar = new URL('https://calendar.google.com/calendar/render');
        calendar.searchParams.set('action', 'TEMPLATE');
        calendar.searchParams.set('text', `Casamento ${wedding.partner1} & ${wedding.partner2}`);
        calendar.searchParams.set('dates', `${stamp(start)}/${stamp(end)}`);
        calendar.searchParams.set('location', [wedding.ceremony_place, wedding.ceremony_address].filter(Boolean).join(' · '));
        calendar.searchParams.set('details', details);
        $('calendar-link').href = calendar.toString();
    } else {
        $('calendar-link').hidden = true;
    }
}

function startCountdown() {
    const target = ceremonyInstant(state.wedding);
    const cells = ['cd-days', 'cd-hours', 'cd-minutes', 'cd-seconds'].map($);

    if (!target) {
        $('countdown-label').textContent = 'Data a definir';
        return;
    }

    const tick = () => {
        const diff = target.getTime() - Date.now();
        if (diff <= 0) {
            $('countdown-label').textContent = 'É hoje!';
            cells.forEach((cell) => { cell.textContent = '00'; });
            clearInterval(timer);
            return;
        }
        const values = [
            Math.floor(diff / 86400000),
            Math.floor(diff / 3600000) % 24,
            Math.floor(diff / 60000) % 60,
            Math.floor(diff / 1000) % 60
        ];
        values.forEach((value, i) => { cells[i].textContent = String(value).padStart(2, '0'); });
    };

    const timer = setInterval(tick, 1000);
    tick();
}

function renderRsvpLead() {
    const { guest, wedding } = state;
    const parts = [];
    if (guest.max_adults > 0) parts.push(plural(guest.max_adults, 'adulto', 'adultos'));
    if (guest.max_children > 0) parts.push(plural(guest.max_children, 'criança', 'crianças'));

    let text = parts.length ? `Este convite é para ${parts.join(' e ')}.` : '';
    if (wedding.rsvp_deadline) text += ` Por favor, responda até ${shortDate(wedding.rsvp_deadline)}.`;
    $('rsvp-lead').textContent = text.trim();
}

// ==========================================================
// Resposta
// ==========================================================

/**
 * Uma linha por pessoa do convite (adultos primeiro, depois crianças), com
 * o nome e uma caixinha "vai". Quem já respondeu volta com o que mandou.
 */
function buildPeople() {
    const { guest } = state;
    const confirmedBefore = guest.responded && guest.status === 'confirmed';
    const goingAdults = confirmedBefore ? guest.adults : guest.max_adults;
    const goingChildren = confirmedBefore ? guest.children : guest.max_children;
    const saved = confirmedBefore ? [...(guest.party_names ?? [])] : [];
    const savedAdults = saved.slice(0, goingAdults);
    const savedChildren = saved.slice(goingAdults);

    const people = [];
    for (let i = 0; i < guest.max_adults; i += 1) {
        people.push({ kind: 'adult', going: i < goingAdults, name: savedAdults[i] ?? '' });
    }
    for (let i = 0; i < guest.max_children; i += 1) {
        people.push({ kind: 'child', going: i < goingChildren, name: savedChildren[i] ?? '' });
    }
    return people;
}

function prepareForm() {
    const { guest } = state;
    $('rsvp-done').hidden = true;
    $('rsvp-form').hidden = false;

    state.people = buildPeople();
    $('rsvp-message').value = guest.message ?? '';

    // O tamanho do convite já aparece logo acima ("Este convite é para...").
    $('people-title').textContent = 'Quem vai?';
    $('people-hint').textContent = state.people.length === 1
        ? 'Escreva o seu nome completo.'
        : 'Escreva o nome de cada um. Se alguém não puder ir, é só desmarcar.';

    // Quem ainda não respondeu já começa em "Sim, vou!", com a lista de nomes
    // à vista; quem já respondeu volta com o que escolheu.
    setAttending(guest.responded ? guest.status === 'confirmed' : true);
}

function setAttending(value) {
    state.attending = value;
    document.querySelectorAll('.choice-btn').forEach((button) => {
        const yes = button.dataset.attending === 'yes';
        button.setAttribute('aria-checked', String(value === yes && value !== null));
    });

    $('attending-fields').hidden = value !== true;
    $('message-field').hidden = value === null;
    $('btn-submit').hidden = value === null;
    $('btn-submit').textContent = value === false ? 'Enviar resposta' : 'Confirmar presença';
    $('form-feedback').textContent = '';

    if (value === true) renderPeople();
}

function goingCounts() {
    const going = state.people.filter((p) => p.going);
    return {
        adults: going.filter((p) => p.kind === 'adult').length,
        children: going.filter((p) => p.kind === 'child').length
    };
}

function renderSummary() {
    const { adults, children } = goingCounts();
    const parts = [];
    if (adults > 0) parts.push(plural(adults, 'adulto', 'adultos'));
    if (children > 0) parts.push(plural(children, 'criança', 'crianças'));
    $('people-summary').textContent = parts.length
        ? `Vão ${parts.join(' e ')}`
        : 'Marque quem vai, ou escolha "Não poderei ir".';
}

function renderPeople() {
    const single = state.people.length === 1;
    const adultsTotal = state.people.filter((p) => p.kind === 'adult').length;
    const childrenTotal = state.people.length - adultsTotal;
    let adultIndex = 0;
    let childIndex = 0;

    $('people-list').replaceChildren(...state.people.map((person, index) => {
        const isAdult = person.kind === 'adult';
        const number = isAdult ? (adultIndex += 1) : (childIndex += 1);
        const total = isAdult ? adultsTotal : childrenTotal;
        const label = `${isAdult ? 'Adulto' : 'Criança'}${total > 1 ? ` ${number}` : ''}`;

        const row = document.createElement('div');
        row.className = `person${person.going ? '' : ' is-off'}`;

        const toggle = document.createElement('label');
        toggle.className = 'person-toggle';
        toggle.hidden = single;
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = person.going;
        check.setAttribute('aria-label', `${label} vai`);
        const box = document.createElement('span');
        box.setAttribute('aria-hidden', 'true');
        toggle.append(check, box);

        const field = document.createElement('label');
        field.className = 'person-field';
        const caption = document.createElement('span');
        caption.textContent = person.going ? label : `${label} · não vai`;
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 80;
        input.autocomplete = index === 0 ? 'name' : 'off';
        input.placeholder = 'Nome e sobrenome';
        input.value = person.name;
        input.disabled = !person.going;
        field.append(caption, input);

        check.addEventListener('change', () => {
            person.going = check.checked;
            row.classList.toggle('is-off', !person.going);
            caption.textContent = person.going ? label : `${label} · não vai`;
            input.disabled = !person.going;
            input.classList.remove('invalid');
            if (person.going) input.focus();
            renderSummary();
        });
        input.addEventListener('input', () => {
            person.name = input.value;
            input.classList.remove('invalid');
        });

        row.append(toggle, field);
        return row;
    }));

    $('people-summary').hidden = single;
    renderSummary();
}

function showDone({ saved = true } = {}) {
    const { guest } = state;
    const going = guest.status === 'confirmed';

    $('rsvp-form').hidden = true;
    $('rsvp-done').hidden = false;
    $('rsvp-done').classList.toggle('declined', !going);
    $('rsvp-done-icon').textContent = going ? '✓' : '♡';

    if (going) {
        const parts = [];
        if (guest.adults > 0) parts.push(plural(guest.adults, 'adulto', 'adultos'));
        if (guest.children > 0) parts.push(plural(guest.children, 'criança', 'crianças'));
        $('rsvp-done-title').textContent = 'Presença confirmada!';
        $('rsvp-done-text').textContent = `Que alegria! Confirmamos ${parts.join(' e ')}. Estamos esperando por vocês.`;
    } else {
        $('rsvp-done-title').textContent = 'Que pena!';
        $('rsvp-done-text').textContent = 'Obrigado por avisar. Vamos sentir a sua falta.';
    }

    if (!saved) {
        $('rsvp-done-text').textContent += ' (Modo de visualização: nada foi salvo.)';
    }

    $('rsvp-done-names').replaceChildren(...(going ? guest.party_names : []).map((name) => {
        const item = document.createElement('li');
        item.textContent = name;
        return item;
    }));
}

async function submit(event) {
    event.preventDefault();
    const feedback = $('form-feedback');
    feedback.textContent = '';

    if (state.attending === null) {
        feedback.textContent = 'Escolha se você vai ou não.';
        return;
    }

    let names = [];
    const counts = goingCounts();
    if (state.attending) {
        if (counts.adults + counts.children < 1) {
            feedback.textContent = 'Marque pelo menos uma pessoa que vai.';
            return;
        }
        // Adultos primeiro, depois crianças: é nessa ordem que o painel lê.
        const going = state.people.filter((p) => p.going);
        names = going.map((p) => p.name.trim());
        const inputs = [...document.querySelectorAll('#people-list .person:not(.is-off) input[type="text"]')];
        const missing = inputs.filter((input) => !input.value.trim());
        missing.forEach((input) => input.classList.add('invalid'));
        if (missing.length) {
            feedback.textContent = 'Escreva o nome de cada pessoa que vai.';
            missing[0].focus();
            return;
        }
    }

    const message = $('rsvp-message').value.trim();
    const button = $('btn-submit');

    if (previewMode) {
        Object.assign(state.guest, {
            status: state.attending ? 'confirmed' : 'declined',
            adults: state.attending ? counts.adults : state.guest.max_adults,
            children: state.attending ? counts.children : state.guest.max_children,
            party_names: names,
            message,
            responded: true
        });
        showDone({ saved: false });
        return;
    }

    button.disabled = true;
    button.textContent = 'Enviando...';

    const { error } = await supabase.rpc('submit_rsvp', {
        p_token: token,
        p_attending: state.attending,
        p_adults: state.attending ? counts.adults : 0,
        p_children: state.attending ? counts.children : 0,
        p_names: names,
        p_message: message || null
    });

    button.disabled = false;
    button.textContent = state.attending ? 'Confirmar presença' : 'Enviar resposta';

    if (error) {
        console.error(error);
        feedback.textContent = /failed to fetch/i.test(error.message)
            ? 'Sem conexão. Verifique a internet e tente de novo.'
            : (error.message || 'Não foi possível enviar. Tente de novo.');
        return;
    }

    Object.assign(state.guest, {
        status: state.attending ? 'confirmed' : 'declined',
        adults: state.attending ? counts.adults : state.guest.max_adults,
        children: state.attending ? counts.children : state.guest.max_children,
        party_names: names,
        message,
        responded: true
    });
    showDone();
    $('rsvp').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ==========================================================
// Eventos
// ==========================================================

document.querySelectorAll('.choice-btn').forEach((button) => {
    button.addEventListener('click', () => setAttending(button.dataset.attending === 'yes'));
});

$('rsvp-form').addEventListener('submit', submit);
$('btn-change').addEventListener('click', prepareForm);

/** Seções aparecem suavemente ao rolar a página. */
function observeReveals() {
    const items = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window)) {
        items.forEach((item) => item.classList.add('is-visible'));
        return;
    }
    const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
            if (entry.isIntersecting) {
                entry.target.classList.add('is-visible');
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.12 });
    items.forEach((item) => observer.observe(item));
}

boot();
