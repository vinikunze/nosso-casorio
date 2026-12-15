import { supabase } from './supabase.js';

/**
 * Convite online. Cada convidado recebe um link convite.html?c=<código>.
 * A página só fala com o banco por duas funções: get_invitation (lê o
 * convite daquele código) e submit_rsvp (grava a resposta). Ela não tem
 * acesso às tabelas.
 *
 * ?teste=1 abre em modo de visualização: mostra tudo, mas não grava nada.
 */

const $ = (id) => document.getElementById(id);

const params = new URLSearchParams(window.location.search);
const token = (params.get('c') || '').trim();
const previewMode = params.has('teste');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const state = {
    guest: null,
    wedding: null,
    attending: null,
    adults: 0,
    children: 0,
    names: []
};

// ==========================================================
// Formatação
// ==========================================================

function formatTime(value) {
    if (!value) return '';
    const [h, m] = String(value).split(':');
    return `${Number(h)}h${m}`;
}

function longDate(isoDate) {
    if (!isoDate) return '';
    // Meio-dia UTC: o dia não muda em nenhum fuso do Brasil.
    const date = new Date(`${isoDate}T12:00:00Z`);
    return date.toLocaleDateString('pt-BR', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
    });
}

function shortDate(isoDate) {
    if (!isoDate) return '';
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
}

function capitalize(text) {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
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
    if (!UUID.test(token)) return showError();

    let data = null;
    try {
        const result = await supabase.rpc('get_invitation', { p_token: token });
        if (result.error) throw result.error;
        data = result.data;
    } catch (error) {
        console.error(error);
        return showError('Não conseguimos abrir o convite agora. Verifique a internet e tente de novo.');
    }

    if (!data) return showError();

    state.guest = data.guest;
    state.wedding = data.wedding;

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

    $('env-guest').textContent = guest.name;
    $('env-card-names').textContent = `${wedding.partner1} & ${wedding.partner2}`;
    $('env-card-date').textContent = $('hero-date').textContent;
    $('env-seal-text').textContent = `${wedding.partner1.charAt(0)}&${wedding.partner2.charAt(0)}`;

    const screen = $('envelope-screen');
    const envelope = $('envelope');
    screen.hidden = false;
    document.body.classList.add('sealed');

    envelope.addEventListener('click', () => {
        if (envelope.classList.contains('is-open')) return;
        envelope.classList.add('is-open');
        screen.classList.add('is-opening');

        // aba abre (0,7s) → cartão sobe (até ~1,65s) → a tela se desfaz
        setTimeout(() => {
            document.body.classList.remove('sealed');
            screen.classList.add('is-leaving');
        }, 1900);
        setTimeout(() => { screen.hidden = true; }, 2900);
    }, { once: false });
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
    $('name-1').textContent = wedding.partner1;
    $('name-2').textContent = wedding.partner2;
    $('footer-names').textContent = `${wedding.partner1} & ${wedding.partner2}`;

    if (wedding.date) {
        const [y, m, d] = wedding.date.split('-');
        $('hero-date').textContent = `${d} · ${m} · ${y}`;
    }
    $('hero-city').textContent = wedding.party_address?.split(',').pop()?.trim()
        || wedding.ceremony_address?.split(',').pop()?.trim() || '';

    const cover = safeUrl(wedding.cover_image_url);
    if (cover) {
        const hero = $('hero');
        hero.classList.add('has-cover');
        hero.style.backgroundImage =
            `linear-gradient(rgba(30,24,18,0.55), rgba(30,24,18,0.65)), url("${cover.replace(/"/g, '%22')}")`;
    }

    $('guest-name').textContent = guest.name;
    $('invite-message').textContent = wedding.invite_message
        || 'Com a bênção de Deus e de nossas famílias, temos a alegria de convidar você para celebrar conosco o dia em que diremos sim um ao outro.';

    renderPlaces();
    startCountdown();
    renderRsvpLead();

    if (guest.responded) showDone();
    else prepareForm();
}

function renderPlaces() {
    const { wedding } = state;
    const dayText = capitalize(longDate(wedding.date));

    $('ceremony-place').textContent = wedding.ceremony_place || 'Local a confirmar';
    $('ceremony-when').textContent = [dayText, formatTime(wedding.ceremony_time)].filter(Boolean).join(' · ');
    $('ceremony-address').textContent = wedding.ceremony_address || '';

    if (wedding.arrival_time) {
        $('ceremony-arrival').hidden = false;
        $('ceremony-arrival').textContent = wedding.ceremony_time
            ? `Chegue às ${formatTime(wedding.arrival_time)} · a cerimônia começa às ${formatTime(wedding.ceremony_time)}`
            : `Chegue às ${formatTime(wedding.arrival_time)}`;
    }

    const ceremonyMap = safeUrl(wedding.ceremony_map_url);
    if (ceremonyMap) $('ceremony-map').href = ceremonyMap;
    else $('ceremony-map').hidden = true;

    const start = ceremonyInstant(wedding);
    if (start) {
        const end = new Date(start.getTime() + 6 * 3600000);
        const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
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

    if (wedding.party_place || wedding.party_address) {
        $('party-place').textContent = wedding.party_place || 'Local a confirmar';
        $('party-address').textContent = wedding.party_address || '';
        const partyMap = safeUrl(wedding.party_map_url);
        if (partyMap) $('party-map').href = partyMap;
        else $('party-map').hidden = true;
    } else {
        $('party-card').hidden = true;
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

function totalMax() {
    return state.guest.max_adults + state.guest.max_children;
}

function prepareForm() {
    const { guest } = state;
    $('rsvp-done').hidden = true;
    $('rsvp-form').hidden = false;

    // Se já respondeu "vou", começa do que ele disse; senão, todos vão.
    const confirmedBefore = guest.responded && guest.status === 'confirmed';
    state.adults = confirmedBefore ? guest.adults : guest.max_adults;
    state.children = confirmedBefore ? guest.children : guest.max_children;
    state.names = [...(guest.party_names ?? [])];
    $('rsvp-message').value = guest.message ?? '';

    $('adults-row').hidden = guest.max_adults === 0;
    $('children-row').hidden = guest.max_children === 0;
    $('adults-max').textContent = `até ${guest.max_adults}`;
    $('children-max').textContent = `até ${guest.max_children}`;

    // Convite para uma pessoa só: não precisa de contador.
    if (totalMax() === 1) {
        $('adults-row').hidden = true;
        $('children-row').hidden = true;
    }

    setAttending(guest.responded ? guest.status === 'confirmed' : null);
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

    if (value === true) renderCounts();
}

function readNames() {
    return [...document.querySelectorAll('#names-list input')].map((input) => input.value);
}

function renderCounts() {
    const { guest } = state;
    $('adults-count').textContent = String(state.adults);
    $('children-count').textContent = String(state.children);

    document.querySelectorAll('[data-step]').forEach((button) => {
        const key = button.dataset.step;
        const delta = Number(button.dataset.delta);
        const max = key === 'adults' ? guest.max_adults : guest.max_children;
        const next = state[key] + delta;
        button.disabled = next < 0 || next > max;
    });

    // Um campo de nome por pessoa; o que já foi digitado não se perde.
    const list = $('names-list');
    const labels = [];
    for (let i = 1; i <= state.adults; i += 1) labels.push(state.adults === 1 ? 'Adulto' : `Adulto ${i}`);
    for (let i = 1; i <= state.children; i += 1) labels.push(state.children === 1 ? 'Criança' : `Criança ${i}`);

    list.replaceChildren(...labels.map((label, index) => {
        const wrapper = document.createElement('label');
        wrapper.className = 'name-input';
        const caption = document.createElement('span');
        caption.textContent = label;
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 80;
        input.autocomplete = index === 0 ? 'name' : 'off';
        input.placeholder = 'Nome e sobrenome';
        input.value = state.names[index] ?? '';
        input.addEventListener('input', () => {
            state.names[index] = input.value;
            input.classList.remove('invalid');
        });
        wrapper.append(caption, input);
        return wrapper;
    }));

    $('names-fieldset').hidden = labels.length === 0;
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
    if (state.attending) {
        if (state.adults + state.children < 1) {
            feedback.textContent = 'Informe pelo menos uma pessoa.';
            return;
        }
        const inputs = [...document.querySelectorAll('#names-list input')];
        names = inputs.map((input) => input.value.trim());
        const missing = inputs.filter((input) => !input.value.trim());
        missing.forEach((input) => input.classList.add('invalid'));
        if (missing.length) {
            feedback.textContent = 'Preencha o nome de cada pessoa que vai.';
            missing[0].focus();
            return;
        }
    }

    const message = $('rsvp-message').value.trim();
    const button = $('btn-submit');

    if (previewMode) {
        Object.assign(state.guest, {
            status: state.attending ? 'confirmed' : 'declined',
            adults: state.attending ? state.adults : state.guest.max_adults,
            children: state.attending ? state.children : state.guest.max_children,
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
        p_adults: state.attending ? state.adults : 0,
        p_children: state.attending ? state.children : 0,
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
        adults: state.attending ? state.adults : state.guest.max_adults,
        children: state.attending ? state.children : state.guest.max_children,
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

document.querySelectorAll('[data-step]').forEach((button) => {
    button.addEventListener('click', () => {
        state.names = readNames();
        const key = button.dataset.step;
        state[key] += Number(button.dataset.delta);
        renderCounts();
    });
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
