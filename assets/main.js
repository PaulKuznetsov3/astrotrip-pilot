import { darknessWindows, direction, eveningBounds, localDate, lunarEclipses, meteorWindows, milkyWayWindows, moonDetails, moonRiseSet, nextMoonPhase, planetGroupWindows, planetNames, planetPosition, solarEclipseAt, solarEclipses, solarPath, solarPathSources, solarVisibilityCells, solarVisibilityCellSize, sunPosition, } from './astronomy.js';
import { CITIES, createCustomPlace, distanceKm, getNearbyPlaces } from './places.js';
import { auroraAt, fetchAurora, fetchIssOrbit, fetchWeather, issPosition, issTrack, nextIssPass, weatherAt, } from './providers.js';
import { clock, conditions, dateLabel, escape, firstPlanetWindows, groups, localNight, meteorSchedule, nightlyEvents, priority, shiftDate, skyGuidance, timeRange, timeZoneName, validDate, weatherLabel, } from './model.js';
import { mountEarthMap } from './earth-map.js';
import { mountSky } from './sky-view.js';
const screen = document.querySelector('#screen');
const citySelect = document.querySelector('#home-city');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const query = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has('plan'))
    query.set('plan', fragment.get('plan'));
const basePath = document.documentElement.dataset.basePath || '';
const page = (location.pathname.startsWith(basePath) ? location.pathname.slice(basePath.length) : location.pathname)
    .replaceAll('/', '') || 'events';
const sitePath = (path) => path.startsWith('/') && basePath && !path.startsWith(basePath + '/') ? basePath + path : path;
const now = new Date();
const hourMs = 3_600_000;
const integer = (x) => Math.round(x).toLocaleString('ru-RU');
let cleanup;
let cleanupDialog;
let toastTimer = 0;
let feedRenderTimer = 0;
let activeInput = 0;
let interactionAt = -Infinity;
function read(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem('astrotrip:' + key) || 'null') ?? fallback;
    }
    catch {
        return fallback;
    }
}
function write(key, value) {
    try {
        localStorage.setItem('astrotrip:' + key, JSON.stringify(value));
        return true;
    }
    catch {
        return false;
    }
}
function decodeEvent(plan) {
    const event = plan.event;
    return { ...event, start: new Date(event.start), end: new Date(event.end), best: new Date(event.best) };
}
let plans = read('plans', []);
let custom = read('places', []);
const allPlaces = () => [...CITIES, ...custom];
const byId = (id) => allPlaces().find((item) => item.id === id) ??
    plans.find((plan) => plan.place.id === id)?.place;
let city = byId(query.get('city')) ?? byId(read('home', '')) ?? CITIES[0];
let place = byId(query.get('place')) ?? city;
const today = () => localNight(city.timeZone, now);
let visibleDatesFrom;
let evening = validDate(query.get('date')) ? query.get('date') : today();
let chosen = query.get('goal') ?? '';
let filter = groups.some((group) => group.id === query.get('group')) ? query.get('group') : '';
let rangeStart = '', rangeEnd = '';
let offsetTime = 0;
let showAll = false;
let phase = query.get('mode') === 'here' ? 'here' : 'before';
let hourOffset = 0;
let nightRed = false;
let plan = plans.find((item) => item.id === query.get('plan'));
let checklist = new Set(plan?.checklist ?? []);
if (plan && page === 'night') {
    place = plan.place;
    chosen = plan.event.id;
    evening = localNight(place.timeZone, new Date(plan.event.start));
}
let layers = { light: true, cloud: true, rain: true };
const comparisonKey = 'astrotrip:comparison';
const comparisonBack = page === 'night' && query.get('from') === 'places';
function saveComparison() {
    try {
        sessionStorage.setItem(comparisonKey, JSON.stringify({ city: city.id, date: evening, chosen,
            place: place.id, center: mapCenter, layers, offsetTime }));
    }
    catch { }
}
let mapCenter = { latitude: city.latitude, longitude: city.longitude, zoom: 7 };
if (page === 'places' && query.get('restore') === '1') {
    try {
        const state = JSON.parse(sessionStorage.getItem(comparisonKey) || 'null');
        if (state?.city === city.id && state.date === evening && state.chosen === chosen) {
            place = byId(state.place) ?? getNearbyPlaces(city).find((item) => item.id === state.place) ?? city;
            mapCenter = state.center;
            layers = state.layers;
            offsetTime = state.offsetTime;
        }
    }
    catch { }
}
function availablePlaces() {
    const entries = [city, ...getNearbyPlaces(city), ...custom.filter((item) => distanceKm(city, item) <= 150)];
    return entries.filter((item, index) => entries.findIndex((other) => other.id === item.id) === index);
}
if (query.has('place') && place.id === city.id)
    place = availablePlaces().find((item) => item.id === query.get('place')) ?? city;
const feeds = { weather: 'idle', aurora: 'idle', iss: 'idle' };
let forecasts = new Map();
let aurora;
let orbit;
const feedControllers = new Map();
let eventCache = new Map();
let catalogCache = new Map();
const solarList = () => solarEclipses(new Date(now.getTime() - 8 * hourMs), 12);
let solarCache;
let lunarCache;
let eclipseKind = query.get('kind') === 'lunar' ? 'lunar' : 'solar';
let eclipseFilter = query.get('filter') ?? 'next';
let eclipseIndex = 0;
const eclipsePlaces = [
    { ...createCustomPlace('Луксор, Египет', 25.6872, 32.6396, 'Africa/Cairo'), id: 'luxor' },
    { ...createCustomPlace('Александрия, Египет', 31.2001, 29.9187, 'Africa/Cairo'), id: 'alexandria' },
    { ...createCustomPlace('Тарифа, Испания', 36.0144, -5.6044, 'Europe/Madrid'), id: 'tarifa' },
];
const eclipseWorld = [...eclipsePlaces, ...custom];
let eclipsePoint = eclipseWorld.find((item) => item.id === query.get('point')) ?? city;
const localEclipses = new Map();
let eclipseMap = { latitude: 27, longitude: 17, zoom: 3 };
let eclipseMapEvent = '';
let issMap = { latitude: 25, longitude: 0, zoom: 2 };
let wishQuery = '';
let groupCache = '';
let groupResults = '';
const navigation = (path, values = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(values))
        if (key !== 'plan' && value != null && value !== '')
            params.set(key, String(value));
    const hash = values.plan ? '#' + new URLSearchParams({ plan: String(values.plan) }) : '';
    return sitePath(path) + (params.size ? '?' + params : '') + hash;
};
const dateValues = () => ({ city: city.id, date: evening, goal: chosen });
const link = (label, path, primary = false) => `<a class="button ${primary ? 'primary' : 'secondary'}" href="${escape(sitePath(path))}">${escape(label)}</a>`;
const action = (label, name, value = '', primary = false, pressed) => `<button class="button ${primary ? 'primary' : 'secondary'}" data-action="${name}" data-value="${escape(value)}"${pressed == null ? '' : ` aria-pressed="${pressed}"`}>${escape(label)}</button>`;
const pill = (text, extra = '') => `<span class="pill ${extra}">${escape(text)}</span>`;
const advice = (title, copy, actions = '') => `<div class="notice"><h2>${escape(title)}</h2><p>${escape(copy)}</p>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
function message(text) {
    toast.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.textContent = '', 4200);
}
function modal(title, content) {
    if (dialog.open)
        dialog.close();
    dialog.innerHTML = `<div class="modal-top"><h2 id="dialog-heading">${escape(title)}</h2><button type="button" class="button secondary close" data-action="close" aria-label="Закрыть">×</button></div>${content}`;
    dialog.showModal();
}
dialog.addEventListener('close', () => { cleanupDialog?.(); cleanupDialog = undefined; scheduleFeedRender(); });
dialog.addEventListener('click', (event) => {
    if (event.target !== dialog)
        return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
        dialog.close();
});
function heading(title, description = '', extra = '') {
    return `<div class="heading"><div><h1>${escape(title)}</h1>${description ? `<p>${escape(description)}</p>` : ''}</div>${extra}</div>`;
}
function skyPath(event, point = place, from = page) {
    return navigation('/sky/', { city: city.id, place: point.id, date: evening, from,
        mode: from === 'night' ? phase : undefined, origin: from === 'night' ? (query.get('from') ?? undefined) : undefined,
        moment: event?.best.toISOString(), object: event?.group === 'planet' ? event.id : undefined, plan: plan?.id,
        goal: event?.id || chosen });
}
function nightPath(event, point, from) {
    return navigation('/night/', { city: city.id, place: point.id, date: evening, goal: event.id,
        moment: event.best.toISOString(), from, origin: query.get('from') ?? undefined });
}
function weatherFor(point, time) {
    return conditions(forecasts.get(point.id), time);
}
function weatherStatus(point, time) {
    const found = weatherFor(point, time);
    const previous = forecasts.get(point.id);
    if (found)
        return weatherLabel(found);
    if (previous && Date.now() - +previous.fetchedAt > 6 * hourMs) {
        const cached = weatherAt(previous, time);
        if (cached)
            return 'Устаревший прогноз: ' + weatherLabel(cached) + ' · получен ' + dateLabel(previous.fetchedAt, point.timeZone) + ' в ' + clock(previous.fetchedAt, point.timeZone);
    }
    if (feeds.weather === 'loading')
        return 'Загружаем прогноз…';
    if (feeds.weather === 'error')
        return 'Прогноз не загрузился';
    return 'Погоды на эту дату пока нет';
}
function weatherMeta(point, time) {
    const data = forecasts.get(point.id);
    if (!weatherFor(point, time) || !data)
        return '';
    return `<small class="hint"><a href="https://open-meteo.com/" target="_blank" rel="noopener">${escape(data.source)}</a> · получен ${escape(dateLabel(data.fetchedAt, point.timeZone))}, ${escape(clock(data.fetchedAt, point.timeZone))} ${escape(timeZoneName(data.fetchedAt, point.timeZone))}${data.issuedAt ? ' · выпуск ' + escape(clock(data.issuedAt, point.timeZone)) : ''}</small>`;
}
function retryWeather() { return feeds.weather === 'error' ? action('Повторить загрузку прогноза', 'retry', 'weather') : ''; }
function readForecasts() {
    const cached = read('weather', []);
    for (const [id, item] of cached) {
        if (!Array.isArray(item.hours))
            continue;
        forecasts.set(id, { ...item, fetchedAt: new Date(item.fetchedAt), issuedAt: item.issuedAt ? new Date(item.issuedAt) : null,
            hours: item.hours.map((entry) => ({ ...entry, time: new Date(entry.time) })) });
    }
}
function scheduleFeedRender() {
    clearTimeout(feedRenderTimer);
    feedRenderTimer = window.setTimeout(() => {
        if (activeInput || performance.now() - interactionAt < 250) {
            scheduleFeedRender();
            return;
        }
        if (!dialog.open)
            render();
    }, 260);
}
function setFeed(key, state) {
    feeds[key] = state;
    groupCache = '';
    scheduleFeedRender();
}
document.addEventListener('pointerdown', () => { activeInput++; interactionAt = performance.now(); }, true);
const releaseInput = () => { activeInput = Math.max(0, activeInput - 1); interactionAt = performance.now(); };
document.addEventListener('pointerup', releaseInput, true);
document.addEventListener('pointercancel', releaseInput, true);
window.addEventListener('blur', () => { activeInput = 0; });
function loadFeeds(only) {
    const begin = (key) => {
        feedControllers.get(key)?.abort();
        const controller = new AbortController();
        feedControllers.set(key, controller);
        return controller.signal;
    };
    const weatherPages = ['events', 'places', 'night', 'wish', 'eclipses'];
    if ((!only || only === 'weather') && weatherPages.includes(page)) {
        const signal = begin('weather');
        feeds.weather = 'loading';
        const points = page === 'places' ? availablePlaces() : [city, place];
        const unique = [...new Map(points.map((point) => [point.id, point])).values()];
        void fetchWeather(unique, signal).then((data) => {
            if (signal.aborted)
                return;
            for (const [id, forecast] of data)
                forecasts.set(id, forecast);
            const entries = [...forecasts.entries()].sort((a, b) => +b[1].fetchedAt - +a[1].fetchedAt).slice(0, 16);
            write('weather', entries);
            setFeed('weather', 'ok');
        }).catch(() => { if (!signal.aborted)
            setFeed('weather', 'error'); });
    }
    if ((!only || only === 'aurora') && ['events', 'wish'].includes(page)) {
        const signal = begin('aurora');
        feeds.aurora = 'loading';
        void fetchAurora(signal).then((value) => {
            if (!signal.aborted) {
                aurora = value;
                setFeed('aurora', 'ok');
            }
        }).catch(() => { if (!signal.aborted)
            setFeed('aurora', 'error'); });
    }
    if ((!only || only === 'iss') && (['events', 'wish', 'iss'].includes(page) || page === 'night' && plan?.event.id === 'iss')) {
        const signal = begin('iss');
        feeds.iss = 'loading';
        void fetchIssOrbit(signal).then((value) => {
            if (!signal.aborted) {
                orbit = value;
                setFeed('iss', 'ok');
            }
        }).catch(() => { if (!signal.aborted)
            setFeed('iss', 'error'); });
    }
}
function issEvent(point, from, until) {
    if (!orbit)
        return;
    const pass = nextIssPass(orbit, point, from, until);
    if (!pass)
        return;
    return { id: 'iss', group: 'iss', title: 'Видимый пролёт МКС', best: pass.peak, start: pass.start, end: pass.end,
        altitude: pass.maxAltitude, azimuth: pass.startAzimuth,
        detail: `Появление — ${direction(pass.startAzimuth)}. Исчезновение — ${direction(pass.endAzimuth)}. Окно учитывает сумерки и тень Земли.` };
}
function auroraEvent(point, date) {
    if (!aurora || date !== today())
        return;
    const time = aurora.forecastTime;
    const level = auroraAt(aurora, point);
    if (level == null || level < 15 || sunPosition(time, point).altitude >= -9)
        return;
    return { id: 'aurora', group: 'aurora', title: 'Возможное северное сияние', start: time,
        end: new Date(+time + 30 * 60000), best: time, azimuth: 0,
        detail: `Краткосрочная модель NOAA OVATION показывает ${level}/100 для ближайшей ячейки. Проверь облака и северный горизонт.` };
}
function events(point, date) {
    const key = point.id + date;
    let items = eventCache.get(key);
    if (!items) {
        items = nightlyEvents(date, point, now);
        eventCache.set(key, items);
    }
    const bounds = eveningBounds(date, point.timeZone);
    const from = new Date(Math.max(+now, +bounds.start));
    const iss = from < bounds.end ? issEvent(point, from, bounds.end) : undefined;
    const north = auroraEvent(point, date);
    return [...items, ...(iss ? [iss] : []), ...(north ? [north] : [])];
}
function currentEvent(point = city) {
    if (plan && page === 'night')
        return decodeEvent(plan);
    const candidates = events(point, evening);
    if (chosen)
        return candidates.find((item) => item.id === chosen) ?? events(city, evening).find((item) => item.id === chosen);
    return candidates.sort((a, b) => priority(b, weatherFor(point, b.best)) - priority(a, weatherFor(point, a.best)))[0];
}
function configureCitySelect() {
    const label = [...allPlaces(), ...(!allPlaces().some((p) => p.id === city.id) ? [city] : [])];
    citySelect.innerHTML = label.map((point) => `<option value="${escape(point.id)}"${point.id === city.id ? ' selected' : ''}>${escape(point.name)}</option>`).join('') +
        '<option value="@coordinate">Свои координаты…</option><option value="@location">Моя геопозиция</option>';
}
function useCity(point) {
    const previousToday = today();
    city = point;
    write('home', point.id);
    if (!plan && evening === previousToday)
        evening = today();
    place = plan?.place ?? city;
    if (!plan)
        chosen = '';
    const url = new URL(location.href);
    url.searchParams.set('city', point.id);
    if (url.searchParams.has('date'))
        url.searchParams.set('date', evening);
    if (!plan)
        url.searchParams.delete('goal');
    history.replaceState(history.state, '', url);
    if (page === 'eclipses')
        eclipsePoint = city;
    mapCenter = { latitude: city.latitude, longitude: city.longitude, zoom: 7 };
    eventCache.clear();
    catalogCache.clear();
    groupCache = '';
    configureCitySelect();
    loadFeeds();
    render();
}
citySelect.addEventListener('change', () => {
    const selected = citySelect.value;
    if (selected === '@coordinate')
        customDialog('home');
    else if (selected === '@location')
        locate();
    else {
        const point = byId(selected);
        if (point)
            useCity(point);
    }
    citySelect.value = city.id;
});
function locate() {
    if (!navigator.geolocation) {
        message('Геолокация недоступна. Можно выбрать город или ввести координаты.');
        return;
    }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || city.timeZone;
        const point = newLocalPoint('Моё местоположение', coords.latitude, coords.longitude, zone);
        custom = [point, ...custom.filter((entry) => entry.name !== point.name)];
        write('places', custom);
        useCity(point);
    }, () => message('Местоположение не получено. Выбери город или введи координаты.'), { timeout: 10000 });
}
function newLocalPoint(name, latitude, longitude, zone) {
    const point = createCustomPlace(name, latitude, longitude, zone);
    const existing = custom.find((item) => item.latitude === latitude && item.longitude === longitude && item.timeZone === point.timeZone);
    return { ...point, id: existing?.id ?? 'point-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('') };
}
function customDialog(destination, coordinates) {
    const timeZones = Array.from(new Set([city.timeZone, 'UTC', ...Intl.supportedValuesOf('timeZone')]));
    modal('Своя точка наблюдения', `<form id="point-form" data-mode="${escape(destination)}">
    <label>Название<input name="name" required maxlength="70" placeholder="Например, мой участок"></label>
    <div class="field-grid"><label>Широта<input name="latitude" type="number" required min="-90" max="90" step="any" value="${coordinates?.latitude.toFixed(5) ?? ''}"></label>
    <label>Долгота<input name="longitude" type="number" required min="-180" max="180" step="any" value="${coordinates?.longitude.toFixed(5) ?? ''}"></label></div>
    <label>Часовой пояс<select name="zone" required>${timeZones.map((zone) => `<option value="${escape(zone)}">${escape(zone)}</option>`).join('')}</select></label>
    <p class="hint">Координаты нужны для расчётов и запроса погоды. Подъезд и обзор в этой точке проверь самостоятельно.</p>
    <p data-form-error role="alert"></p><button class="button primary">Сохранить точку</button>
  </form>`);
}
function settingsDates() {
    modal('Дата наблюдения', `<form id="dates-form"><div class="field-grid"><label>С<input name="start" type="date" min="2000-01-01" max="2100-12-31" value="${escape(rangeStart || evening)}" required></label>
    <label>По<input name="end" type="date" min="2000-01-01" max="2100-12-31" value="${escape(rangeEnd)}"></label></div>
    <p data-form-error role="alert"></p><div class="actions"><button class="button primary">Применить</button>
    ${action('Сегодняшний вечер', 'date-reset')}${action('Все даты', 'date-clear')}</div></form>`);
}
function dateStrip() {
    const first = visibleDatesFrom || rangeStart || shiftDate(evening, evening === today() ? 0 : -2);
    const days = [];
    for (let at = first; days.length < 35 && (!rangeEnd || at <= rangeEnd); at = shiftDate(at, 1))
        days.push(at);
    const selectedText = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(first + 'T12:00:00Z'));
    const dayWord = (day) => new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'));
    return `<section class="date-picker" aria-label="Вечера наблюдений"><div class="date-top">${action(selectedText, 'dates')}
    ${action('Сегодня', 'date-reset')}${rangeStart ? action('Все даты', 'date-clear') : ''}</div>
    <div class="date-navigation"><button class="button secondary" data-action="dates-step" data-value="-1" aria-label="Предыдущие даты">‹</button><div class="date-strip">${days.map((day) => `<button data-action="pick-date" data-value="${day}" aria-pressed="${day === evening}"><small>${day === today() ? 'Сегодня' : escape(dayWord(day))}</small><strong>${Number(day.slice(8))}</strong></button>`).join('')}</div><button class="button secondary" data-action="dates-step" data-value="1" aria-label="Следующие даты">›</button></div></section>`;
}
function travelAdvice(event, home, hour) {
    if (hour?.thunderstorm)
        return 'В это время возможна гроза. Для открытой площадки выбери другой вечер.';
    if (hour?.cloudCover == null)
        return 'Видимость рассчитана. Для решения о поездке нужен прогноз для выбранного времени.';
    if (hour.cloudCover >= 75)
        return 'Ожидается сплошная облачность. Попробуй другой вечер или сравни облачность в окрестностях.';
    if (event.group === 'planet' || event.group === 'moon' || event.group === 'iss')
        return `Можно наблюдать из города ${home.name === 'Москва' ? 'при открытом горизонте' : 'с открытой площадки'}.`;
    if (event.group === 'eclipse')
        return 'Проверь местные фазы перед выбором точки.';
    return 'Сравни прогноз и обзор площадок. Засветка особенно важна для слабых объектов.';
}
function eventAction(event) {
    if (event.group === 'eclipse')
        return link('Открыть затмение', navigation('/eclipses/', { kind: event.id === 'lunar' ? 'lunar' : 'solar', city: city.id }), true);
    if (event.group === 'iss')
        return link('Как увидеть МКС', navigation('/iss/', { city: city.id }), true);
    if (['planet', 'moon'].includes(event.group))
        return action('Как найти', 'find', event.id, true);
    return link('Сравнить места', navigation('/places/', { ...dateValues(), goal: event.id }), true);
}
function renderEvents() {
    const items = events(city, evening);
    const sorted = [...items].sort((a, b) => priority(b, weatherFor(city, b.best)) - priority(a, weatherFor(city, a.best)));
    const main = sorted.find((item) => item.id === chosen) ?? sorted[0];
    const calendar = dateStrip();
    if (!main) {
        const possible = !darknessWindows(evening, city).length
            ? 'Полной астрономической темноты этой ночью нет. Посмотри другие даты или выбери объект в каталоге.'
            : 'На эту дату подходящих окон не найдено. Попробуй соседнюю дату или выбери объект в каталоге.';
        screen.innerHTML = heading('События') + calendar + advice('Подходящих наблюдений пока нет', possible, link('Хочу увидеть', '/wish/'));
        return;
    }
    const localDay = localDate(main.best, city.timeZone);
    const afterMidnight = localDay > evening;
    const other = items.filter((item) => item.id !== main.id).sort((a, b) => +a.start - +b.start);
    const hour = weatherFor(city, main.best);
    screen.innerHTML = `<h1 class="sr-only">События</h1>${calendar}<section class="feature">
    <div class="feature-art art-${main.group}" aria-hidden="true"><canvas data-scene="${main.group === 'dark' ? 'night' : main.group}" data-cloud="${hour?.cloudCover ?? 0}"></canvas></div>
    <div class="feature-copy">${pill(afterMidnight ? 'В ночь на ' + Number(localDay.slice(8)) + '-е' : dateLabel(main.best, city.timeZone))}
    <h2>${escape(main.title)}</h2><p class="mint">${escape(timeRange(main, city.timeZone))}</p>
    <p>${escape(travelAdvice(main, city, hour))}</p><p class="weather ${hour?.thunderstorm ? 'warning' : ''}">${escape(weatherStatus(city, main.best))}</p>
    ${weatherMeta(city, main.best)}<div class="actions">${eventAction(main)}${retryWeather()}</div></div></section>
    ${other.length ? `<section class="other-events"><h2>Ещё этой ночью</h2><div class="event-list">${(showAll ? other : other.slice(0, 3)).map((item) => `<button data-action="event" data-value="${escape(item.id)}"><span>${escape(item.title)}</span><small>${escape(timeRange(item, city.timeZone))}</small></button>`).join('')}</div>
      ${other.length > 3 ? action(showAll ? 'Свернуть' : 'Показать все события', 'more') : ''}</section>` : ''}`;
    const canvas = screen.querySelector('.feature-art canvas');
    if (canvas) {
        const paint = () => window.dispatchEvent(new CustomEvent('astrotrip-panorama', { detail: canvas }));
        const observer = new ResizeObserver(paint);
        observer.observe(canvas);
        cleanup = () => observer.disconnect();
    }
    const strip = screen.querySelector('.date-strip');
    const active = strip?.querySelector('[aria-pressed="true"]');
    if (strip && active && active.offsetLeft + active.offsetWidth > strip.clientWidth)
        strip.scrollLeft = active.offsetLeft - 16;
}
function planetChoices() {
    return Object.keys(planetNames).map((id) => action(planetNames[id], 'planet-wish', id)).join('');
}
function planLink(event, label = 'Выбрать вечер') {
    return link(label, navigation('/', { city: city.id, date: localNight(city.timeZone, event.start), goal: event.id }), true);
}
function eveningOptions() {
    return `<div class="actions">${link('Открыть события', navigation('/', dateValues()))}${action('Выбрать даты', 'dates')}</div>`;
}
function planetList(planet) {
    const key = city.id + planet + today();
    let candidates = catalogCache.get(key);
    if (!candidates) {
        candidates = firstPlanetWindows(planet, city, today(), now);
        catalogCache.set(key, candidates);
    }
    if (!candidates.length)
        return advice(planetNames[planet], 'В ближайшие 45 вечеров подходящего окна нет. Можно проверить другую планету.');
    return `<div class="list">${candidates.map((event) => `<article class="result"><h3>${escape(dateLabel(event.best, city.timeZone))}</h3>
    <p>${escape(timeRange(event, city.timeZone))} · ${escape(skyGuidance(event))}</p><p class="hint">${escape(event.detail)}</p>
    <p>${escape(weatherStatus(city, event.best))}</p><div class="actions">${planLink(event)}${link('Сравнить места', navigation('/places/', { city: city.id, date: localNight(city.timeZone, event.start), goal: event.id, from: 'wish' }))}</div></article>`).join('')}</div>`;
}
let wishPlanet = Object.hasOwn(planetNames, query.get('planet') ?? '') ? query.get('planet') : 'Mars';
const paradePlanets = new Set(['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn']);
let moonQuarter = 2;
let selectedMeteor = query.get('meteor') ?? '';
function renderCollection(group) {
    if (group === 'planet') {
        const possible = [...paradePlanets];
        const overlap = possible.length > 1 ? planetGroupWindows(possible, evening, city).filter((slot) => slot.end > now) : [];
        return `<div class="choices">${planetChoices()}</div><h2>${escape(planetNames[wishPlanet])} · ближайшие окна</h2>${planetList(wishPlanet)}
      <article class="result"><h3>Парады планет · ${escape(evening.split('-').reverse().join('.'))}</h3>
      <p>${overlap.length ? escape(timeRange(overlap[0], city.timeZone)) : possible.length > 1
            ? 'Общего окна для выбранных планет в этот вечер нет.' : 'Выбери хотя бы две планеты.'}</p>
      <div class="choices">${Object.keys(planetNames).map((key) => action(planetNames[key], 'parade-planet', key, false, paradePlanets.has(key))).join('')}</div>
      <div class="event-list">${Object.keys(planetNames).map((key) => {
            const event = events(city, evening).find((item) => item.id === key);
            return `<div><strong>${escape(planetNames[key])}</strong><small>${event ? escape(timeRange(event, city.timeZone) + ' · ' + skyGuidance(event)) : 'Не видно'}${key === 'Neptune' || key === 'Uranus' ? ' · нужна оптика' : ''}</small></div>`;
        }).join('')}</div>${eveningOptions()}</article>`;
    }
    if (group === 'dark') {
        const dark = darknessWindows(evening, city).filter((slot) => slot.end > now);
        let firstDark = '';
        if (!dark.length) {
            for (let i = 1; i <= 60; i++) {
                const candidate = shiftDate(evening, i);
                if (darknessWindows(candidate, city).some((window) => window.end > now)) {
                    firstDark = candidate;
                    break;
                }
            }
        }
        const moonless = darknessWindows(evening, city, true).filter((slot) => slot.end > now);
        const core = milkyWayWindows(evening, city).filter((slot) => slot.end > now);
        return `<article class="result"><h2>Темнота и Млечный Путь</h2>
      <p>${dark.length ? 'Астрономическая темнота · ' + escape(timeRange(dark[0], city.timeZone)) : 'Полной астрономической темноты в выбранный вечер нет.'}</p>
      <p>${moonless.length ? 'Темнота без яркой Луны · ' + escape(timeRange(moonless[0], city.timeZone)) : 'Подходящего окна с малым влиянием Луны нет.'}</p>
      <p>${core.length ? 'Яркая часть Млечного Пути · ' + escape(timeRange(core[0], city.timeZone)) : 'Яркая центральная часть Млечного Пути не поднимается достаточно высоко в темноте.'}</p>
      ${dark.length ? link('Сравнить места', navigation('/places/', { ...dateValues(), goal: 'dark', from: 'wish' }), true) : firstDark
            ? link('Ближайший тёмный вечер · ' + firstDark.split('-').reverse().join('.'), navigation('/', { city: city.id, date: firstDark, goal: 'dark' }), true)
            : '<p class="hint">Проверены следующие 60 вечеров.</p>'}${eveningOptions()}</article>`;
    }
    if (group === 'meteor') {
        const entries = meteorSchedule(city, today(), now).filter((entry) => !selectedMeteor || entry.shower.id === selectedMeteor);
        return `<div class="list">${entries.map(({ shower, peak, date }) => {
            const windows = [shiftDate(date, -1), date, shiftDate(date, 1)].flatMap((day) => meteorWindows(shower, day, city)
                .filter((slot) => slot.end > now).map((slot) => ({ day, slot, weather: weatherFor(city, slot.best) })));
            windows.sort((a, b) => ((a.weather?.thunderstorm ? 130 : a.weather?.cloudCover ?? 65) - (b.weather?.thunderstorm ? 130 : b.weather?.cloudCover ?? 65)) ||
                Math.abs(+a.slot.best - +peak) - Math.abs(+b.slot.best - +peak));
            const best = windows[0];
            return `<article class="result"><h3>${escape(shower.name)}</h3><p>Оценка максимума · ${escape(dateLabel(peak, city.timeZone, true))}</p>
        <p>Активность: ${shower.start[1]}.${String(shower.start[0]).padStart(2, '0')} – ${shower.end[1]}.${String(shower.end[0]).padStart(2, '0')}</p>
        ${best ? `<p>Подходящее окно · ${escape(dateLabel(best.slot.best, city.timeZone))}, ${escape(timeRange(best.slot, city.timeZone))}</p>
          <p class="hint">${escape(weatherStatus(city, best.slot.best))}</p>
          <div class="actions">${link('Открыть вечер', navigation('/', { city: city.id, date: best.day, goal: shower.id }))}
          ${link('Сравнить места', navigation('/places/', { city: city.id, date: best.day, goal: shower.id, from: 'wish' }), true)}</div>`
                : '<p class="hint">В три вечера вокруг максимума подходящих тёмных часов нет.</p>'}</article>`;
        }).join('')}</div>`;
    }
    if (group === 'moon') {
        const bounds = eveningBounds(evening, city.timeZone);
        const moon = moonDetails(bounds.start, city), times = moonRiseSet(evening, city);
        const next = nextMoonPhase(moonQuarter, now);
        return `<article class="result"><h2>${escape(moon.name)}</h2><p>Освещено ${integer(moon.illumination * 100)}% диска.</p>
      <p>Восход · ${times.rise ? escape(clock(times.rise, city.timeZone)) : 'нет в выбранную дату'} · Заход · ${times.set ? escape(clock(times.set, city.timeZone)) : 'нет в выбранную дату'} ${escape(timeZoneName(bounds.start, city.timeZone))}</p>
      <div class="choices">${['Новолуние', 'Первая четверть', 'Полнолуние', 'Последняя четверть'].map((name, index) => action(name, 'moon-phase', String(index), false, moonQuarter === index)).join('')}</div>
      <p class="mint">${escape(dateLabel(next, city.timeZone, true))} · ${escape(clock(next, city.timeZone))} ${escape(timeZoneName(next, city.timeZone))}</p>
      <div class="actions">${link('События этой ночью', navigation('/', { ...dateValues(), goal: 'moon' }), true)}${link('Луна на карте неба', skyPath(undefined, city))}</div>${eveningOptions()}</article>`;
    }
    if (group === 'aurora') {
        const level = aurora ? auroraAt(aurora, city) : null;
        const forecastTime = aurora?.forecastTime;
        const twilight = forecastTime ? sunPosition(forecastTime, city).altitude : null;
        return `<article class="result"><h2>Северное сияние · ${escape(city.name)}</h2>
      <p>${level == null ? (feeds.aurora === 'loading' ? 'Загружаем оценку NOAA…' : 'Свежей оценки для этой точки нет.') : `Модельная оценка NOAA OVATION · ${level}/100 для ближайшей ячейки.`}</p>
      ${level != null && forecastTime ? `<p>Срок ${escape(dateLabel(forecastTime, city.timeZone))}, ${escape(clock(forecastTime, city.timeZone))} ${escape(timeZoneName(forecastTime, city.timeZone))} · ${twilight != null && twilight < -9 ? 'сумерки позволяют искать сияние' : 'для наблюдения слишком светло'}.</p>
      <p>${escape(weatherStatus(city, forecastTime))}</p><p class="hint">Наблюдения для модели · ${escape(clock(aurora.observationTime, city.timeZone))}.</p>` : ''}
      <p>Ищи открытый северный горизонт вдали от фонарей. Для далёких дат ориентируйся на тёмный сезон и более северные районы.</p>
      ${level == null && feeds.aurora !== 'loading' ? action('Обновить оценку', 'retry', 'aurora') : ''}${eveningOptions()}</article>`;
    }
    if (group === 'eclipse')
        return `<article class="result"><h2>Затмения</h2><p>Глобальный календарь и видимость для выбранных координат.</p>
    <div class="actions">${link('Полное солнечное затмение', navigation('/eclipses/', { filter: 'total', city: city.id }), true)}
    ${link('Ближайшее солнечное', navigation('/eclipses/', { city: city.id }))}
    ${link('Лунные затмения', navigation('/eclipses/', { kind: 'lunar', city: city.id }))}</div></article>`;
    return `<article class="result"><h2>МКС</h2><p>Расчётная позиция станции и ближайший видимый пролёт.</p>
    <div class="actions">${link('Где сейчас и когда увижу', navigation('/iss/', { city: city.id }), true)}</div></article>`;
}
function renderWish() {
    screen.innerHTML = heading('Что хочешь увидеть?', 'Выбери явление, чтобы найти время и место.') +
        `<label class="wish-search"><span class="sr-only">Поиск явления</span><input id="wish-search" type="search" placeholder="Марс, Персеиды, полное затмение…" value="${escape(wishQuery)}"></label>
      <div id="wish-results"></div><div id="wish-detail"></div>`;
    wishMatches();
    if (filter) {
        const key = JSON.stringify([filter, wishPlanet, [...paradePlanets], selectedMeteor, moonQuarter, city.id, evening, feeds.weather, feeds.aurora]);
        if (key !== groupCache) {
            groupCache = key;
            groupResults = renderCollection(filter);
        }
        screen.querySelector('#wish-detail').innerHTML = groupResults;
    }
}
function wishMatches() {
    const raw = wishQuery.toLowerCase().trim().replaceAll('ё', 'е');
    const target = screen.querySelector('#wish-results');
    if (!target)
        return;
    if (raw) {
        const terms = raw.split(/\s+/);
        const common = groups.filter((group) => terms.every((term) => (group.title.toLowerCase() + ' ' + group.words).replaceAll('ё', 'е').includes(term)));
        const matches = [
            ...(raw.includes('полн') && raw.includes('затм') ? [link('Полное солнечное затмение', navigation('/eclipses/', { filter: 'total', city: city.id }), true)] : []),
            ...(raw.includes('лун') && raw.includes('затм') ? [link('Лунные затмения', navigation('/eclipses/', { kind: 'lunar', city: city.id }), true)] : []),
            ...Object.keys(planetNames).filter((planet) => terms.every((term) => planetNames[planet].toLowerCase().includes(term)))
                .map((planet) => action(planetNames[planet], 'planet-wish', planet, true)),
            ...meteorSchedule(city, today(), now).filter(({ shower }) => terms.every((term) => shower.name.toLowerCase().includes(term)))
                .map(({ shower }) => action(shower.name, 'meteor-wish', shower.id, true)),
            ...common.map((group) => action(group.title, 'wish-group', group.id)),
        ];
        target.innerHTML = matches.length ? `<div class="choices search-results">${matches.join('')}</div>` : '<p class="hint">Ничего не найдено. Попробуй название планеты или явления.</p>';
        return;
    }
    target.innerHTML = `<div class="wish-grid">${groups.map((group) => `<button class="wish-card art-${group.id}" data-action="wish-group" data-value="${group.id}" aria-pressed="${filter === group.id}">
    <span aria-hidden="true">${group.icon}</span><strong>${escape(group.title)}</strong></button>`).join('')}</div>`;
}
function positionAt(event, point, moment) {
    if (event.group === 'planet' && Object.hasOwn(planetNames, event.id)) {
        const position = planetPosition(event.id, moment, point);
        return { visible: position.visible, azimuth: position.azimuth, altitude: position.altitude };
    }
    if (event.group === 'moon') {
        const moon = moonDetails(moment, point);
        return { visible: moon.altitude > 0, azimuth: moon.azimuth, altitude: moon.altitude };
    }
    return undefined;
}
function recommendation(event, points, time) {
    const hasSuitableGeometry = (point) => positionAt(event, point, time)?.visible !== false;
    const reliable = points.filter((point) => {
        const weather = weatherFor(point, time);
        return weather?.cloudCover != null && weather.thunderstorm === false && weather.precipitation != null && weather.precipitation < 0.2 && hasSuitableGeometry(point);
    });
    const home = weatherFor(city, time);
    if (!reliable.length)
        return { point: undefined, text: 'Условия для рекомендации не подтверждены. Сравни прогноз и проверь обзор.' };
    const byCloud = reliable.sort((a, b) => weatherFor(a, time).cloudCover - weatherFor(b, time).cloudCover);
    const homeUsable = reliable.includes(city) && home.cloudCover < 72;
    const best = byCloud[0];
    if (homeUsable && (best === city || home.cloudCover - weatherFor(best, time).cloudCover < 20) && ['planet', 'moon', 'iss'].includes(event.group)) {
        return { point: city, text: 'Можно наблюдать из города. По прогнозу разница недостаточна для поездки.' };
    }
    if (['dark', 'meteor'].includes(event.group)) {
        const comparable = reliable.filter((point) => weatherFor(point, time).cloudCover - weatherFor(best, time).cloudCover <= 15 &&
            weatherFor(point, time).cloudCover < 70 && point.skyBrightnessRatio != null);
        comparable.sort((a, b) => a.skyBrightnessRatio - b.skyBrightnessRatio);
        const darker = comparable[0];
        if (darker && darker.id !== city.id && city.skyBrightnessRatio != null && darker.skyBrightnessRatio < city.skyBrightnessRatio * 0.6 &&
            (home?.cloudCover != null && !home.thunderstorm)) {
            return { point: darker, text: 'По модели GFZ этот район заметно темнее при сопоставимой облачности. Подъезд и обзор нужно проверить.' };
        }
    }
    if (best.id !== city.id && (home?.cloudCover == null || home.cloudCover - weatherFor(best, time).cloudCover >= 20 || home.thunderstorm)) {
        const delta = home?.cloudCover == null ? 'дома нет сопоставимого прогноза' : `в городе ${integer(home.cloudCover)}%, в районе ${integer(weatherFor(best, time).cloudCover)}%`;
        return { point: best, text: 'Более ясный район по прогнозу: ' + delta + '. Подъезд и обзор нужно подтвердить самостоятельно.' };
    }
    return { point: homeUsable ? city : undefined, text: homeUsable
            ? 'Город подходит по прогнозу. Для слабых объектов дополнительно оцени засветку.'
            : 'Достоверного выигрыша от поездки на выбранное время пока не видно.' };
}
let comparisonEvent;
function renderPlaces() {
    const event = currentEvent(city);
    if (!event) {
        screen.innerHTML = heading('Сравнение мест') + advice('Сначала выбери наблюдение', 'Сравнение использует один и тот же момент для всех точек.', link('К событиям', navigation('/', { city: city.id }), true));
        return;
    }
    comparisonEvent = event;
    const points = availablePlaces();
    if (!points.some((item) => item.id === place.id))
        place = city;
    const time = new Date(+event.best + offsetTime * hourMs);
    const recommended = recommendation(event, points, time);
    const weather = weatherFor(place, time);
    const position = positionAt(event, place, time);
    const fromWish = query.get('from') === 'wish';
    const back = fromWish ? link('К выбору цели', navigation('/wish/', { city: city.id, date: evening, group: event.group,
        planet: event.group === 'planet' ? event.id : undefined, meteor: event.group === 'meteor' ? event.id : undefined })) : link('К событиям', navigation('/', dateValues()));
    screen.innerHTML = heading('Где смотреть · ' + event.title, dateLabel(time, place.timeZone) + ' · ' + clock(time, place.timeZone) + ' ' + timeZoneName(time, place.timeZone), back) +
        `<div class="choices time-choices">${action(clock(new Date(+event.best - hourMs), place.timeZone), 'compare-time', '-1', false, offsetTime === -1)}
    ${action(clock(event.best, place.timeZone), 'compare-time', '0', false, offsetTime === 0)}
    ${action(clock(new Date(+event.best + hourMs), place.timeZone), 'compare-time', '1', false, offsetTime === 1)}
    ${action('Добавить свою точку', 'custom', 'compare')}</div>
    <p class="hint">Сравнение для одного момента. Расстояния по прямой. Цветные области показывают оценки рядом с отмеченными точками. Между точками покрытие не рассчитано.</p>
    <div class="choices layer-choices" aria-label="Слои карты">
      ${action('Карта', 'layer', 'none', false, !Object.values(layers).some(Boolean))}
      ${action('Засветка', 'layer', 'light', false, layers.light)}
      ${action('Облачность', 'layer', 'cloud', false, layers.cloud)}
      ${action('Осадки и грозы', 'layer', 'rain', false, layers.rain)}
    </div>
    ${points.some((point) => weatherFor(point, time)?.thunderstorm) ? '<p class="warning" role="status">В отдельных районах прогнозируется гроза. Проверь карточку выбранного места.</p>' : ''}
    <div class="map-layout"><div id="earth-map"></div><article class="result place-details">
      ${recommended.point?.id === place.id ? pill('Лучшие условия по имеющимся данным') : ''}<h2>${escape(place.name)}</h2>
      <p>${place.id === city.id ? 'Домашняя точка' : `${integer(distanceKm(city, place))} км по прямой`}</p>
      <p class="${weather?.thunderstorm ? 'warning' : ''}">${escape(weatherStatus(place, time))}</p>${weatherMeta(place, time)}
      <p class="hint">${place.skyBrightnessRatio == null ? 'Засветка: нет данных' : `Искусственная яркость неба в зените: ${place.skyBrightnessRatio.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}× естественного фона.`}
        <a href="https://doi.org/10.5880/GFZ.1.4.2016.001" target="_blank" rel="noopener">Модель Falchi и др., GFZ, 2016 · CC BY-NC 4.0</a></p>
      ${position ? `<p>${position.visible ? `${escape(direction(position.azimuth))} · высота ${integer(position.altitude)}°` : 'По расчёту объект сейчас недоступен для наблюдения.'}</p>` : ''}
      <p>${escape(recommended.text)}</p>
      ${place.note ? `<p class="hint">${escape(place.note)}</p>` : ''}
      <div class="actions">${action('Выбрать это место', 'choose-place', '', true)}${retryWeather()}</div>
    </article></div>
    <section class="result"><h2>Места рядом</h2><div class="event-list">${points.map((point) => `<button data-action="map-pin" data-value="${escape(point.id)}" aria-pressed="${point.id === place.id}"><span>${escape(point.name)}</span>
       <small>${point.id === city.id ? 'Дома' : integer(distanceKm(city, point)) + ' км'} · ${escape(weatherStatus(point, time))}</small></button>`).join('')}</div></section>`;
    const markers = points.map((point) => {
        const local = weatherFor(point, time);
        return { place: point, cloud: local?.cloudCover, rain: local?.precipitation, storm: local?.thunderstorm, light: point.skyBrightnessRatio };
    });
    cleanup = mountEarthMap(screen.querySelector('#earth-map'), { center: mapCenter, markers, selected: place.id, layers,
        onSelect: (id) => { const found = points.find((item) => item.id === id); if (found) {
            place = found;
            render();
        } } });
}
function savePlan(event, point, note) {
    const id = point.id + '|' + event.id + '|' + event.start.toISOString();
    const item = { id, place: point, event: { ...event, start: event.start.toISOString(), end: event.end.toISOString(), best: event.best.toISOString() },
        weather: weatherStatus(point, event.best), recordedAt: new Date().toISOString(), checklist: [...checklist], note };
    const next = [item, ...plans.filter((entry) => entry.id !== id)];
    if (!write('plans', next)) {
        message('План не сохранён. Проверь, разрешено ли браузеру хранить данные.');
        return;
    }
    plans = next;
    location.assign(sitePath('/plans/'));
}
function renderPlans() {
    screen.innerHTML = heading('Мои планы', 'Планы хранятся в этом браузере.') +
        (plans.length ? `<div class="list">${plans.map((item) => {
            const event = decodeEvent(item);
            return `<article class="result"><div class="tag">${escape(dateLabel(event.start, item.place.timeZone, true))} · ${escape(timeRange(event, item.place.timeZone))}</div>
        <h2>${escape(event.title)} · ${escape(item.place.name)}</h2><p>${escape(skyGuidance(event))}</p>
        <p class="hint">При сохранении: ${escape(item.weather)}</p><div class="actions">
          ${link('Открыть план', navigation('/night/', { plan: item.id, city: city.id }), true)}
          ${action('Убрать из планов', 'remove-plan', item.id)}</div></article>`;
        }).join('')}</div>` : advice('Пока нет планов', 'Выбери событие, время и место наблюдения.', link('К событиям', '/', true) + link('Хочу увидеть', '/wish/')));
}
const kit = ['Тёплая одежда', 'Коврик или складное кресло', 'Фонарик с красным светом'];
function nightForecast(event) {
    const time = new Date(+event.best + hourOffset * hourMs);
    const weather = weatherFor(place, time);
    const temperature = weather?.temperature == null ? '' : ` · ${weather.temperature.toLocaleString('ru-RU')} °C`;
    return `<h3>Почасовой прогноз</h3><div class="choices night-hours">${[-2, -1, 0, 1, 2].map((offset) => {
        const stamp = new Date(+event.best + offset * hourMs);
        return action(clock(stamp, place.timeZone), 'night-hour', String(offset), false, hourOffset === offset);
    }).join('')}</div><p class="${weather?.thunderstorm ? 'warning' : ''}">${escape(weatherStatus(place, time) + temperature)}</p>`;
}
function redStrength() {
    try {
        const saved = localStorage.getItem('astrotrip-red');
        return saved == null ? 100 : Math.min(100, Math.max(0, Number(saved) || 0));
    }
    catch {
        return 100;
    }
}
function renderNight() {
    const event = currentEvent(place);
    const back = comparisonBack ? link('К сравнению мест', navigation('/places/', { ...dateValues(), restore: 1, from: query.get('origin') ?? undefined }))
        : query.get('from') === 'iss' ? link('К МКС', navigation('/iss/', { city: city.id }))
            : link(plan ? 'К моим планам' : 'К событиям', plan ? '/plans/' : navigation('/', dateValues()));
    if (!event) {
        screen.innerHTML = heading('Моя ночь') + advice('План наблюдения недоступен', 'Выбери новое событие или вернись к своим планам.', back);
        return;
    }
    const hour = weatherFor(place, event.best);
    const currentWeather = weatherStatus(place, event.best);
    const nearNow = new Date();
    const guidance = phase === 'here' ? positionAt(event, place, nearNow) : positionAt(event, place, event.best);
    const guidanceText = guidance ? (guidance.visible ? `${direction(guidance.azimuth)} · ${integer(guidance.altitude)}° над горизонтом` : 'В этот момент объект не подходит для наблюдения.') : skyGuidance(event);
    const eclipse = event.group === 'eclipse';
    let orbitalUpdate = '';
    if (plan && event.id === 'iss' && +event.end > Date.now()) {
        const from = new Date(Math.max(Date.now(), +event.start - 30 * 60000));
        const until = new Date(+event.end + 30 * 60000);
        const refreshed = orbit ? issEvent(place, from, until) : undefined;
        if (refreshed) {
            const difference = Math.abs(+refreshed.start - +event.start);
            orbitalUpdate = difference > 60_000
                ? 'Новый расчёт пролёта: ' + timeRange(refreshed, place.timeZone) + '. В плане остаётся выбранное ранее время.'
                : 'По свежей орбите расчёт пролёта совпадает с планом с точностью до минуты.';
        }
        else
            orbitalUpdate = feeds.iss === 'loading' ? 'Уточняем время пролёта по орбитальным данным.' :
                orbit ? 'В новом расчёте около сохранённого времени подходящего пролёта нет.' : 'Свежая орбита недоступна. Время сохранено из предыдущего расчёта.';
    }
    const advance = new Date(+event.start - 20 * 60000);
    const map = phase === 'here' ? skyPath(undefined, place, 'night') : skyPath(event, place, 'night');
    const others = events(place, evening).filter((item) => item.id !== event.id).sort((a, b) => +a.start - +b.start).slice(0, 5);
    const navigationURL = 'https://www.openstreetmap.org/?mlat=' + place.latitude + '&mlon=' + place.longitude + '#map=14/' + place.latitude + '/' + place.longitude;
    screen.innerHTML = heading(eclipse ? 'План наблюдения' : 'Моя ночь', place.name + ' · ' + dateLabel(event.start, place.timeZone, true), back) +
        `<div class="choices">${action('До поездки', 'night-mode', 'before', false, phase === 'before')}${action('На месте', 'night-mode', 'here', false, phase === 'here')}</div>
    <div class="night-layout"><section class="result"><div class="tag">${escape(timeRange(event, place.timeZone))}</div><h2>${escape(event.title)}</h2>
    <p class="mint">${escape(guidanceText)}</p><p>${escape(event.detail)}</p>
    ${hour?.thunderstorm ? '<p class="warning" role="status">В это время прогнозируется гроза. Отложи наблюдения под открытым небом.</p>' : ''}
    ${!eclipse && phase === 'before' && !hour?.thunderstorm ? `<p>Чтобы спокойно подготовиться, ориентируйся на ${escape(clock(advance, place.timeZone))}.</p>` : ''}
    ${plan ? `<p class="hint">При сохранении ${escape(dateLabel(new Date(plan.recordedAt), place.timeZone))}: ${escape(plan.weather)}.</p>` : ''}
    ${orbitalUpdate ? `<p class="hint">${escape(orbitalUpdate)}</p>` : ''}
    <p class="${hour?.thunderstorm ? 'warning' : ''}">${escape(currentWeather)}</p>${weatherMeta(place, event.best)}
    ${place.kind !== 'city' ? `<p class="hint">${escape(place.note || 'Подъезд и обзор проверь самостоятельно.')}</p>` : ''}
    ${place.id !== city.id ? `<p class="hint">От домашней точки ${integer(distanceKm(city, place))} км по прямой.</p>` : ''}
    ${eclipse && event.id !== 'lunar' ? solarSafety() : ''}
    <div class="actions">${link('Карта неба', map, phase === 'here')}
    ${!plan ? action('Сохранить план', 'save-night', '', phase === 'before') : ''}
    <a class="button secondary" href="${escape(navigationURL)}" target="_blank" rel="noopener">Точка на внешней карте</a>${retryWeather()}</div></section>
    <aside class="result"><h2>Что взять с собой</h2><div class="checklist">${kit.map((item) => `<label><input type="checkbox" data-kit="${escape(item)}"${checklist.has(item) ? ' checked' : ''}> ${escape(item)}</label>`).join('')}</div>
      ${nightForecast(event)}
      ${others.length ? `<h3>Другие события</h3><div class="event-list">${others.map((item) => `<div><span>${escape(item.title)}</span><small>${escape(timeRange(item, place.timeZone))}</small></div>`).join('')}</div>` : ''}
    </aside></div>
    <svg class="sky-filter-definition" width="0" height="0" aria-hidden="true"><filter id="night-red-filter" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${redMatrix(redStrength())}"/></filter></svg>`;
}
function redMatrix(strength) {
    const s = strength / 100, keep = 1 - s;
    return `${keep + 0.25 * s} ${0.65 * s} ${0.10 * s} 0 0 0 ${keep} 0 0 0 0 0 ${keep} 0 0 0 0 0 1 0`;
}
function nightFilter() {
    const strength = redStrength();
    modal('Сила фильтра', `<label><output>${strength}%</output><input type="range" min="0" max="100" value="${strength}" id="night-red-strength"></label>`);
}
function solarSafety() {
    return `<section class="safety"><h3>Безопасное наблюдение Солнца</h3>
    <p>Для частных и кольцеобразных фаз нужны специальные очки для наблюдения Солнца или безопасная проекция. Обычные солнцезащитные очки не подходят. Для бинокля, камеры и телескопа нужен соответствующий солнечный фильтр перед объективом.</p>
    <a href="https://science.nasa.gov/eclipses/safety/" target="_blank" rel="noopener">Правила NASA</a></section>`;
}
const solarKinds = { total: 'Полное', annular: 'Кольцеобразное', partial: 'Частное', hybrid: 'Гибридное' };
const lunarKinds = { total: 'Полное', partial: 'Частное', penumbral: 'Полутеневое' };
let eclipseToSave;
function solarAt(peak, point) {
    const id = peak.toISOString() + ':' + point.id;
    if (!localEclipses.has(id))
        localEclipses.set(id, solarEclipseAt(peak, point));
    return localEclipses.get(id) ?? null;
}
function localSolarKind(result) {
    return result.centralVisible.length ? result.kind : 'partial';
}
function formatCoverage(amount, complete) {
    if (complete)
        return '100%';
    if (amount > 0.9999)
        return '<100%';
    return (Math.floor(amount * 10000) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%';
}
function renderEclipses() {
    const typeTabs = `<div class="choices">${action('Солнечные', 'eclipse-type', 'solar', false, eclipseKind === 'solar')}${action('Лунные', 'eclipse-type', 'lunar', false, eclipseKind === 'lunar')}</div>`;
    if (eclipseKind === 'lunar') {
        const list = lunarCache ??= lunarEclipses(new Date(+now - 8 * hourMs), 10);
        const eclipse = list[eclipseIndex] ?? list[0];
        const local = lunarEclipses(new Date(+eclipse.peak - 24 * hourMs), 1, eclipsePoint)[0];
        const visible = local.visible[0];
        eclipseToSave = visible ? { ...visible, id: 'lunar', group: 'eclipse', title: 'Лунное затмение', detail: 'Смотри на Луну. Показано окно, где она над горизонтом.' } : undefined;
        screen.innerHTML = heading('Затмения', 'Мировой календарь и обстоятельства в выбранной точке.') + typeTabs +
            `<div class="choices eclipse-select">${list.slice(0, 5).map((entry, index) => action(dateLabel(entry.peak, eclipsePoint.timeZone, true), 'eclipse-date', String(index), false, eclipseIndex === index)).join('')}</div>
      <article class="result"><h2>${escape(lunarKinds[eclipse.kind] || eclipse.kind)} лунное затмение</h2><p>${escape(dateLabel(eclipse.peak, eclipsePoint.timeZone, true))}</p>
      <p>${visible ? `Видимо из точки «${escape(eclipsePoint.name)}» · ${escape(timeRange(visible, eclipsePoint.timeZone))}.`
                : `Из точки «${escape(eclipsePoint.name)}» Луна во время затмения под горизонтом.`}</p>
      ${local.partialStart ? `<p>Частная фаза · ${escape(clock(local.partialStart, eclipsePoint.timeZone))} – ${escape(clock(local.partialEnd, eclipsePoint.timeZone))}</p>` : ''}
      ${local.totalStart ? `<p>Полная фаза · ${escape(clock(local.totalStart, eclipsePoint.timeZone))} – ${escape(clock(local.totalEnd, eclipsePoint.timeZone))}</p>` : ''}
      <p class="hint">Время места наблюдения · ${escape(timeZoneName(eclipse.peak, eclipsePoint.timeZone))}. Фазы, в которые Луна под горизонтом, недоступны.</p>
      <div class="actions">${action('Своя точка', 'custom', 'eclipse')}${visible ? action('В планы', 'save-eclipse', '', true) : ''}</div></article>`;
        return;
    }
    const list = solarCache ??= solarList();
    const next = list[0];
    const total = list.find((item) => item.kind === 'total' || item.hybrid);
    const local = list.find((item) => solarAt(item.peak, city));
    const pick = eclipseFilter === 'total' ? total : eclipseFilter === 'local' ? local : next;
    const tabs = `<div class="choices">${action('Ближайшее в мире', 'eclipse-filter', 'next', false, eclipseFilter === 'next')}
    ${action('Ближайшее полное в мире', 'eclipse-filter', 'total', false, eclipseFilter === 'total')}
    ${action('Видимое из моего города', 'eclipse-filter', 'local', false, eclipseFilter === 'local')}</div>`;
    if (!pick) {
        eclipseToSave = undefined;
        screen.innerHTML = heading('Затмения') + typeTabs + tabs + advice('Из выбранного города затмение не найдено', `Проверены ${list.length} событий, до ${dateLabel(list.at(-1).peak, city.timeZone, true)}.`, action('К мировому календарю', 'eclipse-filter', 'next', true));
        return;
    }
    const selected = eclipseIndex > 0 ? list[eclipseIndex - 1] ?? pick : pick;
    if (eclipseMapEvent !== selected.peak.toISOString()) {
        eclipseMapEvent = selected.peak.toISOString();
        eclipseMap = { latitude: selected.latitude ?? city.latitude, longitude: selected.longitude ?? city.longitude, zoom: 3 };
    }
    const localResult = solarAt(selected.peak, eclipsePoint);
    const observed = localResult?.visible[0];
    const localKind = localResult ? localSolarKind(localResult) : '';
    const central = localResult?.centralVisible[0];
    eclipseToSave = observed && localResult ? { ...observed, id: 'solar', group: 'eclipse', title: 'Солнечное затмение',
        altitude: localResult.altitude, detail: `${solarKinds[localKind] ?? localKind}. Закрыто ${formatCoverage(localResult.obscuration, localKind === 'total')} площади солнечного диска.` } : undefined;
    const path = solarPath(selected.peak);
    const dateKey = selected.peak.toISOString().slice(0, 10);
    const atlasSource = solarPathSources[dateKey];
    const matched = [next === selected ? 'ближайшее в мире' : '', total === selected ? 'ближайшее полное' : '', local === selected ? 'видимое из дома' : ''].filter(Boolean);
    const options = [city, ...eclipseWorld.filter((point) => point.id !== city.id)];
    const choices = options.map((point) => ({ point, value: solarAt(selected.peak, point) }));
    screen.innerHTML = heading('Затмения', 'Мировой календарь и видимость в выбранной точке.') + typeTabs + tabs +
        `<details class="calendar-details"><summary>Другие даты</summary><div class="choices">${list.slice(0, 8).map((event, index) => action(dateLabel(event.peak, 'UTC', true), 'eclipse-date', String(index + 1))).join('')}</div></details>
    <section class="result"><div class="tag">${escape(dateLabel(selected.peak, 'UTC', true))} · ${escape(matched.join(' · ') || 'мировой календарь')}</div>
      <h2>${escape(selected.hybrid ? 'Гибридное' : solarKinds[selected.kind] ?? selected.kind)} солнечное затмение</h2>
      ${selected.hybrid ? '<p>Центральная фаза зависит от точки вдоль полосы.</p>' : ''}
      <p class="hint">Оранжевая полоса — центральная фаза, фиолетовая область — приближённая область частной видимости. Нажми на карту для выбора точки.</p>
      <div id="eclipse-map"></div>
      <p class="hint">${atlasSource ? `<a href="${escape(atlasSource)}" target="_blank" rel="noopener">Границы центральной полосы · NASA GSFC</a>` : 'Границы центральной полосы рассчитываются приближённо.'} Вблизи границы полоса и рассчитанная фаза могут немного различаться.</p>
    </section>
    <div class="map-layout eclipse-layout"><article class="result"><h2>${escape(eclipsePoint.name)}</h2>
      ${localResult && observed ? `<p class="mint">${escape(solarKinds[localKind] ?? localKind)} · закрыто ${escape(formatCoverage(localResult.obscuration, localKind === 'total'))} площади диска</p>
        <p>Видимая фаза · ${escape(timeRange(observed, eclipsePoint.timeZone))}</p>
        <p>Начало ${escape(clock(localResult.start, eclipsePoint.timeZone))} · максимум ${escape(clock(localResult.peak, eclipsePoint.timeZone))} · конец ${escape(clock(localResult.end, eclipsePoint.timeZone))} ${escape(timeZoneName(localResult.peak, eclipsePoint.timeZone))}</p>
        <p>Высота Солнца в максимуме ${integer(localResult.altitude)}°.</p>
        ${central ? `<p>${localKind === 'total' ? 'Полная' : 'Кольцеобразная'} фаза над горизонтом · ${Math.floor((+central.end - +central.start) / 60000)} мин ${Math.round((+central.end - +central.start) / 1000) % 60} с.</p>` : ''}
        ${localResult.altitude < 0 ? '<p class="hint">Максимум ниже горизонта. Доступен только указанный отрезок.</p>' : ''}
        <p>${escape(weatherStatus(eclipsePoint, observed.best))}</p>` : '<p>В выбранной точке затмение не видно.</p>'}
      ${solarSafety()}<div class="actions">${observed ? action('В планы', 'save-eclipse', '', true) : ''}${action('Своя точка', 'custom', 'eclipse')}</div>
      </article><article class="result"><h2>Сравнение точек</h2><div class="event-list">
      ${choices.filter((entry) => eclipseFilter !== 'total' || entry.point.id === city.id || entry.value?.kind === 'total' && entry.value.centralVisible.length > 0)
            .map(({ point, value }) => `<button data-action="eclipse-pin" data-value="${escape(point.id)}" aria-pressed="${point.id === eclipsePoint.id}"><span>${escape(point.name)}</span>
        <small>${value ? escape(solarKinds[localSolarKind(value)] ?? value.kind) : 'Не видно'} · ${integer(distanceKm(city, point))} км по прямой</small></button>`).join('')}
      </div></article></div>`;
    const half = solarVisibilityCellSize / 2;
    const footprint = solarVisibilityCells(selected.peak).map(({ latitude, longitude }) => ({ className: 'partial', closed: true, points: [
            { latitude: latitude - half, longitude: longitude - half }, { latitude: latitude - half, longitude: longitude + half },
            { latitude: latitude + half, longitude: longitude + half }, { latitude: latitude + half, longitude: longitude - half },
        ] }));
    if (path.length > 1) {
        footprint.push({ className: 'central', closed: true, points: [
                ...path.map(({ north: [latitude, longitude] }) => ({ latitude, longitude })),
                ...[...path].reverse().map(({ south: [latitude, longitude] }) => ({ latitude, longitude })),
            ] });
    }
    cleanup = mountEarthMap(screen.querySelector('#eclipse-map'), { center: eclipseMap, markers: options.map((point) => ({ place: point })),
        paths: footprint, selected: eclipsePoint.id, onSelect: (id) => selectEclipsePoint(id),
        onPin: (point) => customDialog('eclipse', point) });
}
function selectEclipsePoint(id) {
    const point = [city, ...eclipseWorld, ...custom].find((item) => item.id === id);
    if (point) {
        eclipsePoint = point;
        eclipseMap.latitude = point.latitude;
        eclipseMap.longitude = point.longitude;
        render();
    }
}
function renderIss() {
    const moment = new Date();
    const position = orbit ? issPosition(orbit, moment) : null;
    const pass = issEvent(city, moment, new Date(+moment + 48 * hourMs));
    screen.innerHTML = heading('МКС', 'Положение станции и ближайший видимый пролёт.') +
        `<div class="map-layout"><div id="iss-map"></div><section class="result"><h2>Где сейчас</h2>
    ${position ? `<p>Расчёт на ${escape(clock(moment, city.timeZone))} ${escape(timeZoneName(moment, city.timeZone))}. Высота около ${integer(position.altitude)} км.</p>
      <p class="hint">${escape(orbit.source)} · эпоха орбиты ${escape(dateLabel(orbit.epoch, 'UTC'))}, ${escape(clock(orbit.epoch, 'UTC'))} UTC.</p>`
            : `<p>${feeds.iss === 'loading' ? 'Загружаем орбитальные данные…' : 'Свежие орбитальные данные недоступны.'}</p>`}
    ${feeds.iss !== 'loading' ? action('Обновить орбиту', 'retry', 'iss') : ''}
    <h2>Когда увижу · ${escape(city.name)}</h2>${pass ? `<p class="mint">${escape(dateLabel(pass.start, city.timeZone))} · ${escape(timeRange(pass, city.timeZone))}</p>
      <p>${escape(pass.detail)} Максимальная высота ${integer(pass.altitude)}°.</p>
      ${action('В планы', 'save-iss', '', true)}` : position ? '<p>В пределах доступного расчёта (до 48 часов) видимого пролёта нет.</p>' : '<p>Локальный расчёт появится после получения актуальной орбиты.</p>'}</section></div>`;
    const track = orbit && position ? issTrack(orbit, moment) : [];
    cleanup = mountEarthMap(screen.querySelector('#iss-map'), { center: issMap,
        markers: position ? [{ place: { id: 'iss', name: 'МКС', latitude: position.latitude, longitude: position.longitude } }] : [],
        paths: track.length ? [{ points: track, className: 'track' }] : [] });
}
function renderSky() {
    const storedMoment = query.get('moment');
    const source = (query.get('from') ?? '');
    const from = source === 'night' ? navigation('/night/', { ...dateValues(), place: place.id, plan: query.get('plan') ?? undefined, mode: query.get('mode') ?? undefined, from: query.get('origin') ?? undefined })
        : navigation('/', dateValues());
    const time = storedMoment && Number.isFinite(Date.parse(storedMoment)) ? new Date(storedMoment) : undefined;
    screen.innerHTML = heading('Карта неба', '', source ? link(source === 'night' ? 'К моей ночи' : 'К событиям', from) : '') + '<div id="sky-mount"></div>';
    cleanup = mountSky(screen.querySelector('#sky-mount'), place, time, query.get('object') ?? undefined);
}
function showFind(id) {
    const event = events(city, evening).find((item) => item.id === id);
    if (!event)
        return;
    modal(event.title, `<p class="mint">${escape(dateLabel(event.best, city.timeZone))} · ${escape(timeRange(event, city.timeZone))}</p>
    <h3>${escape(skyGuidance(event))}</h3><p>Направление рассчитано на ${escape(clock(event.best, city.timeZone))} ${escape(timeZoneName(event.best, city.timeZone))}.</p>
    <p>${escape(event.detail)}</p><p>${escape(weatherStatus(city, event.best))}</p>
    <div class="actions">${action('Сохранить из города', 'save-home', id, true)}${link('Карта неба', skyPath(event, city, 'events'))}
    ${link('Сравнить места', navigation('/places/', { ...dateValues(), goal: id }))}</div>`);
}
function selectDate(date) {
    evening = date;
    chosen = '';
    showAll = false;
    groupCache = '';
    if (dialog.open)
        dialog.close();
    render();
}
function removePlan(id) {
    const updated = plans.filter((item) => item.id !== id);
    if (!write('plans', updated)) {
        message('Не получилось удалить план из хранилища.');
        return;
    }
    plans = updated;
    render();
    message('План убран');
}
const renderers = {
    events: renderEvents, wish: renderWish, places: renderPlaces, night: renderNight, plans: renderPlans,
    sky: renderSky, eclipses: renderEclipses, iss: renderIss,
};
function render() {
    cleanup?.();
    cleanup = undefined;
    const active = document.activeElement;
    const actionName = active instanceof HTMLElement ? active.dataset.action : undefined;
    const actionValue = active instanceof HTMLElement ? active.dataset.value : undefined;
    const wishFocused = active?.id === 'wish-search';
    const wishPosition = wishFocused ? active.selectionStart : null;
    try {
        (renderers[page] ?? renderEvents)();
    }
    catch (error) {
        console.error(error);
        screen.innerHTML = advice('Не удалось открыть экран', 'Обнови страницу или вернись к событиям.', link('К событиям', '/') + action('Повторить', 'render'));
    }
    if (wishFocused) {
        const input = screen.querySelector('#wish-search');
        input?.focus({ preventScroll: true });
        if (input && wishPosition != null)
            input.setSelectionRange(wishPosition, wishPosition);
    }
    else if (actionName) {
        const replacement = [...screen.querySelectorAll('[data-action]')].find((item) => item.dataset.action === actionName && item.dataset.value === actionValue);
        replacement?.focus({ preventScroll: true });
    }
}
function onAction(name, value) {
    switch (name) {
        case 'close':
            dialog.close();
            break;
        case 'render':
            render();
            break;
        case 'dates':
            settingsDates();
            break;
        case 'date-reset':
            rangeStart = '';
            rangeEnd = '';
            visibleDatesFrom = undefined;
            selectDate(today());
            break;
        case 'date-clear':
            rangeStart = '';
            rangeEnd = '';
            visibleDatesFrom = undefined;
            selectDate(evening);
            break;
        case 'dates-step': {
            const first = visibleDatesFrom || rangeStart || shiftDate(evening, evening === today() ? 0 : -2);
            const next = shiftDate(first, 7 * Number(value));
            visibleDatesFrom = rangeStart && next < rangeStart ? rangeStart : rangeEnd && next > rangeEnd ? first : next;
            render();
            break;
        }
        case 'pick-date':
            if (validDate(value))
                selectDate(value);
            break;
        case 'event':
            chosen = value;
            render();
            screen.querySelector('.feature .actions a,.feature .actions button')?.focus();
            break;
        case 'more':
            showAll = !showAll;
            render();
            break;
        case 'retry':
            if (value === 'weather' || value === 'aurora' || value === 'iss') {
                loadFeeds(value);
                render();
            }
            break;
        case 'find':
            showFind(value);
            break;
        case 'save-home': {
            const event = events(city, evening).find((item) => item.id === value);
            if (event)
                savePlan(event, city);
            break;
        }
        case 'wish-group':
            if (groups.some((group) => group.id === value)) {
                filter = value;
                selectedMeteor = '';
                render();
                screen.querySelector('#wish-detail')?.scrollIntoView({ block: 'nearest' });
            }
            break;
        case 'planet-wish':
            if (Object.hasOwn(planetNames, value)) {
                wishPlanet = value;
                filter = 'planet';
                render();
            }
            break;
        case 'meteor-wish':
            filter = 'meteor';
            selectedMeteor = value;
            render();
            break;
        case 'moon-phase':
            moonQuarter = Number(value);
            render();
            break;
        case 'parade-planet':
            if (Object.hasOwn(planetNames, value)) {
                const key = value;
                if (paradePlanets.has(key))
                    paradePlanets.delete(key);
                else
                    paradePlanets.add(key);
                render();
            }
            break;
        case 'compare-time':
            offsetTime = Number(value);
            render();
            break;
        case 'layer':
            if (value === 'none')
                layers = { light: false, cloud: false, rain: false };
            else if (value === 'light' || value === 'cloud' || value === 'rain')
                layers[value] = !layers[value];
            render();
            break;
        case 'map-pin':
            place = availablePlaces().find((item) => item.id === value) ?? city;
            render();
            break;
        case 'custom':
            customDialog(value);
            break;
        case 'choose-place':
            if (comparisonEvent) {
                saveComparison();
                location.assign(nightPath(comparisonEvent, place, 'places'));
            }
            break;
        case 'night-mode':
            phase = value === 'here' ? 'here' : 'before';
            render();
            break;
        case 'night-hour':
            hourOffset = Number(value);
            render();
            break;
        case 'night-red':
            nightRed = !nightRed;
            render();
            if (nightRed)
                nightFilter();
            break;
        case 'night-filter':
            nightFilter();
            break;
        case 'save-night': {
            const event = currentEvent(place);
            if (event)
                savePlan(event, place);
            break;
        }
        case 'remove-plan':
            removePlan(value);
            break;
        case 'eclipse-type':
            eclipseKind = value === 'lunar' ? 'lunar' : 'solar';
            eclipseIndex = 0;
            render();
            break;
        case 'eclipse-filter':
            eclipseKind = 'solar';
            eclipseFilter = value;
            eclipseIndex = 0;
            render();
            break;
        case 'eclipse-date':
            eclipseIndex = Number(value);
            render();
            break;
        case 'eclipse-pin':
            selectEclipsePoint(value);
            break;
        case 'save-eclipse':
            if (eclipseToSave)
                savePlan(eclipseToSave, eclipsePoint);
            break;
        case 'save-iss': {
            const current = new Date();
            const event = issEvent(city, current, new Date(+current + 48 * hourMs));
            if (event)
                savePlan(event, city);
            break;
        }
    }
}
document.addEventListener('click', (event) => {
    const element = event.target?.closest('button[data-action]');
    if (!element)
        return;
    event.preventDefault();
    onAction(element.dataset.action, element.dataset.value ?? '');
});
document.addEventListener('input', (event) => {
    const input = event.target;
    if (input.id === 'wish-search') {
        wishQuery = input.value;
        wishMatches();
    }
    if (input.id === 'night-red-strength') {
        try {
            localStorage.setItem('astrotrip-red', input.value);
        }
        catch { }
        dialog.querySelector('output').textContent = input.value + '%';
        screen.querySelector('#night-red-filter feColorMatrix')?.setAttribute('values', redMatrix(Number(input.value)));
    }
});
document.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.id === 'wish-search') {
        event.preventDefault();
        screen.querySelector('#wish-results a,#wish-results button')?.click();
    }
});
document.addEventListener('change', (event) => {
    const input = event.target;
    if (!input.dataset.kit)
        return;
    if (input.checked)
        checklist.add(input.dataset.kit);
    else
        checklist.delete(input.dataset.kit);
    if (plan) {
        const updated = { ...plan, checklist: [...checklist] };
        const next = plans.map((item) => item.id === plan.id ? updated : item);
        if (write('plans', next)) {
            plan = updated;
            plans = next;
        }
        else
            message('Отметки не сохранились в браузере.');
    }
});
document.addEventListener('submit', (event) => {
    const form = event.target;
    if (form.id === 'dates-form') {
        event.preventDefault();
        const data = new FormData(form);
        const start = String(data.get('start') || ''), end = String(data.get('end') || '');
        if (!validDate(start) || (end && (!validDate(end) || end < start))) {
            form.querySelector('[data-form-error]').textContent = 'Конец диапазона должен быть не раньше его начала.';
            return;
        }
        rangeStart = end ? start : '';
        rangeEnd = end;
        visibleDatesFrom = undefined;
        selectDate(start);
    }
    if (form.id === 'point-form') {
        event.preventDefault();
        const data = new FormData(form);
        try {
            const point = newLocalPoint(String(data.get('name') || ''), Number(data.get('latitude')), Number(data.get('longitude')), String(data.get('zone') || ''));
            const next = [point, ...custom.filter((item) => item.id !== point.id)];
            if (!write('places', next))
                message('Точка доступна до закрытия страницы.');
            custom = next;
            if (form.dataset.mode === 'home')
                useCity(point);
            else if (form.dataset.mode === 'eclipse') {
                eclipsePoint = point;
                eclipseWorld.push(point);
                eclipseMap.latitude = point.latitude;
                eclipseMap.longitude = point.longitude;
            }
            else {
                place = point;
                mapCenter.latitude = point.latitude;
                mapCenter.longitude = point.longitude;
                loadFeeds('weather');
            }
            dialog.close();
            render();
        }
        catch (error) {
            form.querySelector('[data-form-error]').textContent = error instanceof Error ? error.message : 'Проверь координаты и название.';
        }
    }
});
const savedView = page === 'night' && plan != null;
if (page === 'night' && !savedView && query.get('moment')) {
    const moment = new Date(query.get('moment'));
    if (Number.isFinite(+moment) && !query.has('date'))
        evening = localNight(place.timeZone, moment);
}
readForecasts();
configureCitySelect();
loadFeeds();
render();
if (page === 'iss') {
    window.setInterval(() => { if (orbit && !document.hidden)
        scheduleFeedRender(); }, 15000);
}
window.addEventListener('storage', event => {
    if (event.key === 'astrotrip:plans' && page === 'plans') {
        plans = read('plans', []);
        render();
    }
});
if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register(sitePath('/sw.js')).catch(() => undefined);
}
