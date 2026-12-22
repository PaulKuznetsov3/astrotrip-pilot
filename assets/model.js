import { darknessWindows, direction, eveningBounds, localDate, meteorActive, meteorPeak, meteorShowers, meteorWindows, milkyWay, moonDetails, planetNames, planetPosition, planetWindows, solarEclipses, solarEclipseAt, lunarEclipses, moonWindows, } from './astronomy.js';
import { weatherAt } from './providers.js';
export const groups = [
    { id: 'dark', title: 'Звёзды и Млечный Путь', icon: '✦', words: 'звезды темнота млечный путь' },
    { id: 'planet', title: 'Планеты и парады', icon: '◉', words: 'марс юпитер парад планет меркурий венера сатурн' },
    { id: 'meteor', title: 'Звездопады', icon: '☄', words: 'метеорные потоки персеиды геминиды квадрантиды' },
    { id: 'eclipse', title: 'Затмения', icon: '◐', words: 'полное солнечное лунное кольцеобразное' },
    { id: 'aurora', title: 'Северное сияние', icon: '≋', words: 'сияние аврора полярное' },
    { id: 'moon', title: 'Луна и её фазы', icon: '☾', words: 'полнолуние серп восход луны новолуние' },
    { id: 'iss', title: 'МКС', icon: '✧', words: 'международная космическая станция спутник пролёт' },
];
const HOUR = 3600000;
export const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character] ?? character);
export function clock(time, zone) {
    return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(time);
}
export function dateLabel(time, zone, year = false) {
    return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}),
        timeZone: zone }).format(time);
}
export function shiftDate(date, days) {
    const noon = new Date(date + 'T12:00:00Z');
    noon.setUTCDate(noon.getUTCDate() + days);
    return noon.toISOString().slice(0, 10);
}
export function validDate(date) {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2000-01-01' || date > '2100-12-31')
        return false;
    const value = new Date(date + 'T12:00:00Z');
    return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === date;
}
export function timeZoneName(time, zone) {
    if (zone === 'Europe/Moscow')
        return 'мск';
    return new Intl.DateTimeFormat('ru-RU', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(time)
        .find((part) => part.type === 'timeZoneName')?.value ?? zone;
}
export function timeRange(window, zone) {
    return clock(window.start, zone) + ' – ' + clock(window.end, zone) + ' ' + timeZoneName(window.best, zone);
}
export function localNight(zone, now = new Date()) {
    const today = localDate(now, zone);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(now));
    return hour < 6 ? shiftDate(today, -1) : today;
}
export function findPlanet(planet, evening, place, now) {
    const window = planetWindows(planet, evening, place).find((slot) => slot.end > now);
    if (!window)
        return;
    const best = window.best < now ? new Date(Math.min(window.end.getTime(), now.getTime())) : window.best;
    const position = planetPosition(planet, best, place);
    return { ...window, best, id: planet, group: 'planet', title: planetNames[planet], azimuth: position.azimuth,
        altitude: position.altitude, detail: position.optical
            ? 'Для наблюдения может понадобиться оптика. Убедись, что объект находится достаточно далеко от Солнца.'
            : 'Проверь, открыт ли обзор в указанном направлении. Планету можно найти невооружённым глазом.' };
}
export function nightlyEvents(evening, place, now = new Date()) {
    const bounds = eveningBounds(evening, place.timeZone);
    const result = [];
    const solarSearch = new Date(bounds.start.getTime() - 18 * HOUR);
    const worldwide = solarEclipses(solarSearch, 1)[0];
    if (worldwide && localDate(worldwide.peak, place.timeZone) === evening) {
        const eclipse = solarEclipseAt(worldwide.peak, place);
        const visible = eclipse?.visible.find((slot) => slot.end > now);
        if (visible) {
            result.push({ ...visible, id: 'solar', group: 'eclipse', title: 'Солнечное затмение',
                detail: 'Проверь местные фазы и правила наблюдения Солнца.' });
        }
    }
    const lunar = lunarEclipses(solarSearch, 1, place)[0];
    for (const slot of lunar?.visible ?? []) {
        if (slot.end > now && slot.start < bounds.end && slot.end > bounds.start) {
            result.push({ ...slot, id: 'lunar', group: 'eclipse', title: 'Лунное затмение',
                detail: 'Показана часть затмения, в которую Луна находится над горизонтом.' });
            break;
        }
    }
    for (const key of Object.keys(planetNames)) {
        const event = findPlanet(key, evening, place, now);
        if (event)
            result.push(event);
    }
    const dark = darknessWindows(evening, place).find((slot) => slot.end > now);
    if (dark) {
        const best = dark.best > now ? dark.best : now;
        const core = milkyWay(best, place);
        result.push({ ...dark, best, id: 'dark', group: 'dark',
            title: core.altitude >= 7 ? 'Звёзды и Млечный Путь' : 'Звёздное небо',
            detail: core.altitude >= 7
                ? 'В это время яркая центральная часть Млечного Пути над горизонтом. Оцени засветку и Луну.'
                : 'Наступит астрономическая темнота. Центральная область Млечного Пути в выбранное время расположена низко.',
            ...(core.altitude >= 7 ? { altitude: core.altitude, azimuth: core.azimuth } : {}) });
    }
    for (const shower of meteorShowers) {
        if (!meteorActive(shower, bounds.start) && !meteorActive(shower, bounds.end))
            continue;
        const slot = meteorWindows(shower, evening, place).find((interval) => interval.end > now);
        if (slot)
            result.push({ ...slot, id: shower.id, group: 'meteor', title: shower.name,
                detail: 'Расчётное тёмное окно с учётом положения радианта и Луны. Смотри на широкую область неба.' });
    }
    const moonWindow = moonWindows(evening, place).find((window) => window.end > now);
    if (moonWindow) {
        const best = moonWindow.best > now ? moonWindow.best : now;
        const moon = moonDetails(best, place);
        result.push({ ...moonWindow, id: 'moon', group: 'moon', title: 'Луна', best,
            altitude: moon.altitude, azimuth: moon.azimuth, detail: moon.name + ' · освещено ' + Math.round(100 * moon.illumination) + '%' });
    }
    return result;
}
export function firstPlanetWindows(planet, place, start, now, count = 4) {
    const result = [];
    for (let offset = 0; offset < 45 && result.length < count; offset++) {
        const next = findPlanet(planet, shiftDate(start, offset), place, now);
        if (next)
            result.push(next);
    }
    return result;
}
export function priority(event, hour) {
    const base = { eclipse: 110, meteor: 85, planet: 68, iss: 63, dark: 56, aurora: 75, moon: 40 };
    return base[event.group] + (event.id === 'Mars' ? 6 : 0) + (hour?.cloudCover == null ? 0 : (45 - hour.cloudCover) / 5)
        - (hour?.thunderstorm ? 100 : 0);
}
export function weatherLabel(hour) {
    if (!hour || (hour.cloudCover == null && hour.weatherCode == null))
        return 'Прогноз недоступен';
    if (hour.thunderstorm)
        return 'По прогнозу возможна гроза';
    const cloud = hour.cloudCover == null ? 'облачность неизвестна' : `облачность ${Math.round(hour.cloudCover)}%`;
    const precipitation = hour.precipitation != null && hour.precipitation > 0 ? ' · осадки ' + hour.precipitation + ' мм' : '';
    return cloud.charAt(0).toUpperCase() + cloud.slice(1) + precipitation;
}
export function conditions(forecast, time, now = new Date()) {
    if (!forecast || now.getTime() - forecast.fetchedAt.getTime() > 6 * HOUR)
        return;
    return weatherAt(forecast, time);
}
export function skyGuidance(event) {
    if (event.altitude == null || event.azimuth == null)
        return event.detail;
    return direction(event.azimuth) + ' · ' + Math.round(event.altitude) + '° над горизонтом';
}
export function meteorSchedule(place, today, now) {
    const year = Number(today.slice(0, 4));
    return meteorShowers.map((shower) => {
        const thisYear = meteorPeak(shower, year);
        const peak = thisYear.getTime() < now.getTime() - 24 * HOUR ? meteorPeak(shower, year + 1) : thisYear;
        return { shower, peak, date: localDate(peak, place.timeZone) };
    }).sort((a, b) => a.peak.getTime() - b.peak.getTime());
}
