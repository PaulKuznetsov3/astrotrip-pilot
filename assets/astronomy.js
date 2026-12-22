import '../vendor/astronomy-engine.js';
import { brightStars } from './sky-catalog.js';
const astronomy = globalThis.Astronomy;
const minute = 60_000;
const day = 24 * 60 * minute;
const kilometresPerAu = 149_597_870.7;
const observers = new WeakMap();
function observer(place) {
    const saved = observers.get(place);
    if (saved)
        return saved;
    const result = new astronomy.Observer(place.latitude, place.longitude, place.elevation ?? 0);
    observers.set(place, result);
    return result;
}
export const planetNames = {
    Mercury: 'Меркурий', Venus: 'Венера', Mars: 'Марс', Jupiter: 'Юпитер',
    Saturn: 'Сатурн', Uranus: 'Уран', Neptune: 'Нептун',
};
const planets = Object.keys(planetNames);
export const visibilityCriteria = {
    planetMinAltitude: 10,
    planetMinElongation: 12,
    astronomicalTwilight: -18,
    meteorMinRadiantAltitude: 20,
    milkyWayCoreMinAltitude: 10,
};
function dateParts(time, timeZone) {
    const format = dateFormats.get(timeZone) ?? new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    dateFormats.set(timeZone, format);
    return Object.fromEntries(format.formatToParts(time)
        .filter(part => part.type !== 'literal')
        .map(part => [part.type, Number(part.value)]));
}
const dateFormats = new Map();
export function localDate(time, timeZone) {
    const { year, month, day: date } = dateParts(time, timeZone);
    return [year, String(month).padStart(2, '0'), String(date).padStart(2, '0')].join('-');
}
export function shiftDate(date, delta) {
    const instant = new Date(date + 'T00:00:00Z');
    instant.setUTCDate(instant.getUTCDate() + delta);
    return instant.toISOString().slice(0, 10);
}
function zonedHour(date, hour, timeZone) {
    const [year, month, dateOfMonth] = date.split('-').map(Number);
    const target = Date.UTC(year, month - 1, dateOfMonth, hour);
    let millis = target;
    for (let attempt = 0; attempt < 4; attempt++) {
        const local = dateParts(new Date(millis), timeZone);
        const shifted = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
        const adjustment = target - shifted;
        if (adjustment === 0)
            break;
        millis += adjustment;
    }
    return new Date(millis);
}
export function eveningBounds(date, timeZone) {
    return { start: zonedHour(date, 12, timeZone), end: zonedHour(shiftDate(date, 1), 12, timeZone) };
}
export function direction(azimuth) {
    const names = ['север', 'северо-восток', 'восток', 'юго-восток', 'юг', 'юго-запад', 'запад', 'северо-запад'];
    return names[Math.round((((azimuth % 360) + 360) % 360) / 45) % names.length];
}
function bodyPosition(body, time, place, refraction) {
    const site = observer(place);
    const equator = astronomy.Equator(body, time, site, true, true);
    const position = astronomy.Horizon(time, site, equator.ra, equator.dec, refraction);
    return { altitude: position.altitude, azimuth: position.azimuth, distanceKm: equator.dist * kilometresPerAu };
}
export function sunPosition(time, place) {
    return bodyPosition('Sun', time, place);
}
export function sunEquatorial(time) {
    return astronomy.GeoVector('Sun', time, true);
}
function starPosition(time, place, rightAscension, declination) {
    const vector = astronomy.VectorFromSphere(new astronomy.Spherical(declination, 15 * rightAscension, 1), new astronomy.AstroTime(time));
    const { ra, dec } = astronomy.EquatorFromVector(astronomy.RotateVector(astronomy.Rotation_EQJ_EQD(time), vector));
    return astronomy.Horizon(time, observer(place), ra, dec, 'normal');
}
export function planetPosition(planet, time, place) {
    const position = bodyPosition(planet, time, place, 'normal');
    const magnitude = astronomy.Illumination(planet, time).mag;
    const elongation = astronomy.AngleFromSun(planet, time);
    const sunAltitude = sunPosition(time, place).altitude;
    const optical = planet === 'Uranus' || planet === 'Neptune' || magnitude > 5;
    const twilightLimit = optical ? -18 : magnitude < 0 ? -4 : magnitude < 2 ? -6 : -12;
    const visible = position.altitude >= visibilityCriteria.planetMinAltitude
        && elongation >= visibilityCriteria.planetMinElongation && sunAltitude <= twilightLimit;
    return { ...position, magnitude, elongation, visible, optical, sunAltitude };
}
function refinedBoundary(a, b, included) {
    const atStart = included(new Date(a));
    while (b - a > 30_000) {
        const middle = Math.floor((a + b) / 2);
        if (included(new Date(middle)) === atStart)
            a = middle;
        else
            b = middle;
    }
    return new Date(Math.floor((a + b) / 2));
}
function findWindows(range, score, stepMinutes = 10) {
    const result = [];
    const included = (time) => score(time) !== null;
    let active = null;
    let previous = +range.start;
    let bestScore = -Infinity;
    for (let epoch = +range.start;; epoch = Math.min(epoch + stepMinutes * minute, +range.end)) {
        const time = new Date(epoch);
        const value = score(time);
        if (value !== null) {
            if (!active) {
                const start = epoch === +range.start ? time : refinedBoundary(previous, epoch, included);
                active = { start, end: time, best: time };
                bestScore = value;
            }
            if (value > bestScore) {
                active.best = time;
                bestScore = value;
            }
            active.end = time;
        }
        else if (active) {
            active.end = refinedBoundary(previous, epoch, included);
            result.push(active);
            active = null;
        }
        if (epoch === +range.end)
            break;
        previous = epoch;
    }
    if (active)
        result.push(active);
    return result;
}
export function planetWindows(planet, evening, place) {
    return findWindows(eveningBounds(evening, place.timeZone), time => {
        const result = planetPosition(planet, time, place);
        return result.visible ? result.altitude : null;
    });
}
export function planetGroupWindows(group, evening, place) {
    if (group.length < 2)
        return [];
    return findWindows(eveningBounds(evening, place.timeZone), time => {
        const positions = group.map(planet => planetPosition(planet, time, place));
        return positions.every(position => position.visible) ? Math.min(...positions.map(position => position.altitude)) : null;
    });
}
export function darknessWindows(evening, place, withoutMoon = false) {
    return findWindows(eveningBounds(evening, place.timeZone), time => {
        const altitude = sunPosition(time, place).altitude;
        return altitude <= -18 && (!withoutMoon || bodyPosition('Moon', time, place).altitude < -0.3) ? -altitude : null;
    });
}
export function milkyWay(time, place) {
    const core = starPosition(time, place, 17.7611, -29.0078);
    const moon = moonDetails(time, place);
    const moonInterference = moon.altitude > 0 && moon.illumination >= 0.25;
    return { ...core, moonInterference, visible: core.altitude >= 10 && sunPosition(time, place).altitude <= -18 && !moonInterference };
}
export function milkyWayWindows(evening, place) {
    return findWindows(eveningBounds(evening, place.timeZone), time => {
        const core = milkyWay(time, place);
        return core.visible ? core.altitude : null;
    });
}
export function moonDetails(time, place) {
    const phase = astronomy.MoonPhase(time);
    const phaseNames = ['Новолуние', 'Первая четверть', 'Полнолуние', 'Последняя четверть'];
    const inBetween = ['Растущий серп', 'Растущая Луна', 'Убывающая Луна', 'Убывающий серп'];
    const quarter = Math.round(phase / 90);
    const name = Math.abs(phase - quarter * 90) <= 4 ? phaseNames[quarter % 4] : inBetween[Math.floor(phase / 90)];
    return {
        ...bodyPosition('Moon', time, place, 'normal'), phase,
        illumination: astronomy.Illumination('Moon', time).phase_fraction,
        name,
    };
}
export function moonRiseSet(date, place) {
    const start = zonedHour(date, 0, place.timeZone);
    const end = zonedHour(shiftDate(date, 1), 0, place.timeZone);
    const crossing = (sign) => astronomy.SearchRiseSet('Moon', observer(place), sign, start, (+end - +start) / day)?.date ?? null;
    return { rise: crossing(1), set: crossing(-1) };
}
export function nextMoonPhase(quarter, from) {
    const result = astronomy.SearchMoonPhase(quarter * 90, from, 34);
    if (!result)
        throw new Error('Лунная фаза не найдена в пределах 34 дней');
    return result.date;
}
export function moonWindows(evening, place) {
    return findWindows(eveningBounds(evening, place.timeZone), time => {
        const altitude = bodyPosition('Moon', time, place).altitude;
        return altitude >= 10 && sunPosition(time, place).altitude <= -4 ? altitude : null;
    });
}
// Selected annual streams for northern latitudes. Dates are approximate
// activity bounds, with fixed radiant coordinates evaluated near maximum.
// https://www.imo.net/files/data/calendar/cal2027.pdf (working list).
export const meteorShowers = [
    { id: 'quadrantids', name: 'Квадрантиды', radiantRa: 230 / 15, radiantDec: 49, peakSolarLongitude: 283.15, start: [12, 28], end: [1, 12] },
    { id: 'lyrids', name: 'Лириды', radiantRa: 271 / 15, radiantDec: 34, peakSolarLongitude: 32.32, start: [4, 14], end: [4, 30] },
    { id: 'eta-aquariids', name: 'Эта-Аквариды', radiantRa: 338 / 15, radiantDec: -1, peakSolarLongitude: 45.5, start: [4, 19], end: [5, 28] },
    { id: 'perseids', name: 'Персеиды', radiantRa: 48 / 15, radiantDec: 58, peakSolarLongitude: 140.05, start: [7, 17], end: [8, 24] },
    { id: 'orionids', name: 'Ориониды', radiantRa: 95 / 15, radiantDec: 16, peakSolarLongitude: 208, start: [10, 2], end: [11, 7] },
    { id: 'leonids', name: 'Леониды', radiantRa: 152 / 15, radiantDec: 22, peakSolarLongitude: 235.27, start: [11, 6], end: [11, 30] },
    { id: 'geminids', name: 'Геминиды', radiantRa: 112 / 15, radiantDec: 33, peakSolarLongitude: 262.2, start: [12, 4], end: [12, 20] },
    { id: 'ursids', name: 'Урсиды', radiantRa: 217 / 15, radiantDec: 76, peakSolarLongitude: 270.7, start: [12, 17], end: [12, 26] },
];
export function meteorActive(shower, time) {
    const date = (time.getUTCMonth() + 1) * 100 + time.getUTCDate();
    const start = shower.start[0] * 100 + shower.start[1];
    const end = shower.end[0] * 100 + shower.end[1];
    return start > end ? date >= start || date <= end : date >= start && date <= end;
}
export function meteorPeak(shower, year) {
    // Stream longitude is referred to J2000. Convert to the ecliptic of date
    // approximately. Variability of the stream dominates this precision.
    const target = (shower.peakSolarLongitude + 0.01397 * (year - 2000) + 360) % 360;
    const start = shower.start[0] > shower.end[0]
        ? new Date(Date.UTC(year - 1, shower.start[0] - 1, shower.start[1]))
        : new Date(Date.UTC(year, shower.start[0] - 1, shower.start[1]));
    const peak = astronomy.SearchSunLongitude(target, start, 50);
    if (!peak)
        throw new Error('Максимум потока не найден в пределах 50 дней');
    return peak.date;
}
export function meteorRadiant(shower, time, place) {
    return starPosition(time, place, shower.radiantRa, shower.radiantDec);
}
export function meteorWindows(shower, evening, place) {
    return findWindows(eveningBounds(evening, place.timeZone), time => {
        if (!meteorActive(shower, time) || sunPosition(time, place).altitude > -18)
            return null;
        const radiant = meteorRadiant(shower, time, place);
        if (radiant.altitude < 20)
            return null;
        const moon = moonDetails(time, place);
        const moonPenalty = Math.max(0, Math.sin(moon.altitude * Math.PI / 180)) * moon.illumination * 50;
        return radiant.altitude - moonPenalty;
    });
}
// The engine classifies the phase at global maximum. NASA lists events
// whose central track contains both kinds separately as hybrid.
export const solarCatalogSource = 'https://eclipse.gsfc.nasa.gov/SEcat5/SE2001-2100.html';
const hybridEclipseDates = new Set([
    '2005-04-08', '2013-11-03', '2023-04-20', '2031-11-14',
    '2049-11-25', '2050-05-20', '2067-12-06',
]);
export function solarEclipses(from, count = 8) {
    let cursor = from;
    return Array.from({ length: count }, () => {
        const event = astronomy.SearchGlobalSolarEclipse(cursor);
        const peak = event.peak.date;
        cursor = new Date(+peak + 10 * day);
        return {
            kind: event.kind, hybrid: hybridEclipseDates.has(peak.toISOString().slice(0, 10)), peak, latitude: Number.isFinite(event.latitude) ? event.latitude : null,
            longitude: Number.isFinite(event.longitude) ? event.longitude : null,
            obscuration: Number.isFinite(event.obscuration) ? event.obscuration : null,
        };
    });
}
export function localSolarEclipse(from, place) {
    const event = astronomy.SearchLocalSolarEclipse(from, observer(place));
    const start = event.partial_begin.time.date;
    const end = event.partial_end.time.date;
    const centralStart = event.total_begin?.time.date ?? null;
    const centralEnd = event.total_end?.time.date ?? null;
    const solarScore = (time) => {
        const altitude = bodyPosition('Sun', time, place, 'normal').altitude;
        return altitude >= -0.27 ? altitude : null;
    };
    return {
        kind: event.kind, peak: event.peak.time.date, start, end, centralStart, centralEnd,
        altitude: event.peak.altitude, obscuration: event.obscuration,
        visible: findWindows({ start, end }, solarScore, 1),
        centralVisible: centralStart && centralEnd ? findWindows({ start: centralStart, end: centralEnd }, solarScore, 1) : [],
    };
}
// Bound the next-event search so an eclipse years later is not confused with
// the selected worldwide eclipse when the latter misses the chosen point.
export function solarEclipseAt(peak, place) {
    const result = localSolarEclipse(new Date(+peak - day), place);
    return Math.abs(+result.peak - +peak) < day / 2 && result.visible.length ? result : null;
}
export function lunarEclipses(from, count = 8, place) {
    let cursor = from;
    return Array.from({ length: count }, () => {
        const event = astronomy.SearchLunarEclipse(cursor);
        const peak = event.peak.date;
        cursor = new Date(+peak + 10 * day);
        const contact = (offset) => new Date(+peak + offset * minute);
        const start = contact(-event.sd_penum);
        const end = contact(event.sd_penum);
        return {
            kind: event.kind, peak, start, end,
            partialStart: event.sd_partial > 0 ? contact(-event.sd_partial) : null,
            partialEnd: event.sd_partial > 0 ? contact(event.sd_partial) : null,
            totalStart: event.sd_total > 0 ? contact(-event.sd_total) : null,
            totalEnd: event.sd_total > 0 ? contact(event.sd_total) : null,
            visible: place ? findWindows({ start, end }, time => {
                const altitude = bodyPosition('Moon', time, place, 'normal').altitude;
                return altitude >= -0.25 ? altitude : null;
            }, 1) : [],
        };
    });
}
export function skyObjects(time, place) {
    const bodyNames = { ...planetNames, Moon: 'Луна', Sun: 'Солнце' };
    const bodies = [...planets, 'Moon', 'Sun'];
    return [
        ...bodies.map((body) => ({
            id: body, name: bodyNames[body], kind: body === 'Sun' ? 'sun' : body === 'Moon' ? 'moon' : 'planet',
            magnitude: astronomy.Illumination(body, time).mag,
            ...bodyPosition(body, time, place, 'normal'),
        })),
        ...brightStars.map((star) => ({
            id: star.name, name: star.name, kind: 'star', magnitude: star.magnitude, distanceKm: null,
            ...starPosition(time, place, star.rightAscension, star.declination),
        })),
    ];
}
export const solarPathSources = {
    '2027-02-06': 'https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Feb06Apath.html',
    '2027-08-02': 'https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Aug02Tpath.html',
};
// NASA/GSFC eclipse predictions by Fred Espenak, converted from degrees and
// minutes to decimal degrees. North edge, south edge, centerline per row.
const annularPath2027 = [
    [-37.64667, -130.35, -40.53167, -132.38333, -39.085, -131.34],
    [-41.83167, -112.97167, -43.46667, -120.71333, -42.77667, -116.24333],
    [-42.47833, -109.18667, -44.61167, -114.93833, -43.59667, -111.74167],
    [-42.94167, -105.98, -45.31667, -110.65167, -44.155, -108.09333],
    [-43.28333, -103.15167, -45.80167, -107.085, -44.55667, -104.94667],
    [-43.535, -100.59833, -46.14833, -103.96667, -44.84833, -102.14167],
    [-43.715, -98.255, -46.395, -101.165, -45.05667, -99.59167],
    [-43.84, -96.08167, -46.565, -98.60333, -45.20167, -97.24167],
    [-43.91833, -94.05, -46.675, -96.235, -45.29167, -95.055],
    [-43.955, -92.14, -46.73167, -94.02667, -45.33833, -93.00667],
    [-43.95667, -90.33167, -46.74667, -91.95167, -45.345, -91.075],
    [-43.92833, -88.61667, -46.72333, -89.99333, -45.31833, -89.245],
    [-43.87167, -86.98333, -46.66667, -88.13667, -45.26167, -87.50833],
    [-43.79, -85.425, -46.58333, -86.37333, -45.17833, -85.85167],
    [-43.68667, -83.93167, -46.47167, -84.69167, -45.07, -84.27167],
    [-43.56333, -82.50167, -46.33833, -83.085, -44.94167, -82.75667],
    [-43.42, -81.12667, -46.18167, -81.54667, -44.79167, -81.305],
    [-43.26167, -79.805, -46.00667, -80.07, -44.625, -79.91],
    [-43.085, -78.53167, -45.815, -78.65333, -44.44, -78.56833],
    [-42.895, -77.30333, -45.60667, -77.29167, -44.24167, -77.27667],
    [-42.69167, -76.11833, -45.38333, -75.98, -44.02833, -76.03],
    [-42.475, -74.97167, -45.145, -74.715, -43.8, -74.82833],
    [-42.24667, -73.865, -44.895, -73.495, -43.56167, -73.66667],
    [-42.00667, -72.79167, -44.63167, -72.31833, -43.31, -72.545],
    [-41.75667, -71.75333, -44.35833, -71.18, -43.04833, -71.45833],
    [-41.49667, -70.74667, -44.07333, -70.07833, -42.77667, -70.40667],
    [-41.22667, -69.77, -43.78, -69.01333, -42.495, -69.38667],
    [-40.94833, -68.82167, -43.47667, -67.98167, -42.20333, -68.39833],
    [-40.66167, -67.90167, -43.16333, -66.98167, -41.905, -67.44],
    [-40.36667, -67.00667, -42.84333, -66.01333, -41.59667, -66.50833],
    [-40.06333, -66.13667, -42.515, -65.07333, -41.28167, -65.605],
    [-39.755, -65.29, -42.18, -64.16, -40.96, -64.72667],
    [-39.43833, -64.465, -41.83833, -63.27333, -40.63, -63.87167],
    [-39.115, -63.66333, -41.48833, -62.41, -40.295, -63.04],
    [-38.785, -62.88167, -41.13333, -61.57167, -39.95333, -62.23],
    [-38.45, -62.11833, -40.77167, -60.75667, -39.605, -61.44167],
    [-38.10833, -61.375, -40.405, -59.96167, -39.25, -60.67333],
    [-37.76167, -60.65, -40.03167, -59.18833, -38.89, -59.925],
    [-37.40833, -59.94167, -39.655, -58.435, -38.52667, -59.195],
    [-37.05167, -59.24833, -39.27167, -57.7, -38.15667, -58.48167],
    [-36.68833, -58.57167, -38.885, -56.98167, -37.78167, -57.785],
    [-36.32167, -57.91, -38.49167, -56.28167, -37.40167, -57.10333],
    [-35.94833, -57.26333, -38.095, -55.59667, -37.01667, -56.43833],
    [-35.57167, -56.63, -37.695, -54.92833, -36.62833, -55.78667],
    [-35.19, -56.00833, -37.29, -54.275, -36.235, -55.15],
    [-34.805, -55.4, -36.88, -53.635, -35.83833, -54.52667],
    [-34.415, -54.80333, -36.46667, -53.00833, -35.43667, -53.915],
    [-34.02, -54.21833, -36.05, -52.39333, -35.03, -53.315],
    [-33.62167, -53.64333, -35.63, -51.79167, -34.62167, -52.72667],
    [-33.22, -53.08, -35.205, -51.20167, -34.20833, -52.15],
    [-32.81333, -52.525, -34.77833, -50.62167, -33.79167, -51.58333],
    [-32.40333, -51.97833, -34.34667, -50.05167, -33.37, -51.025],
    [-31.98833, -51.44167, -33.91167, -49.49167, -32.94667, -50.47667],
    [-31.57167, -50.91333, -33.475, -48.94167, -32.51833, -49.93667],
    [-31.15, -50.39167, -33.03333, -48.4, -32.08667, -49.405],
    [-30.725, -49.87833, -32.58833, -47.865, -31.65167, -48.88167],
    [-30.295, -49.37167, -32.14, -47.33833, -31.21333, -48.365],
    [-29.86333, -48.87, -31.69, -46.81833, -30.77167, -47.855],
    [-29.42667, -48.375, -31.235, -46.305, -30.32667, -47.35],
    [-28.98667, -47.885, -30.77833, -45.79833, -29.87833, -46.85167],
    [-28.54333, -47.40167, -30.31833, -45.29667, -29.42667, -46.36],
    [-28.09667, -46.92167, -29.85333, -44.8, -28.97167, -45.87167],
    [-27.64667, -46.445, -29.38667, -44.30833, -28.51333, -45.38667],
    [-27.19167, -45.97333, -28.91667, -43.82, -28.05, -44.90667],
    [-26.735, -45.50333, -28.44333, -43.335, -27.585, -44.43],
    [-26.27333, -45.03833, -27.96667, -42.85333, -27.11667, -43.95667],
    [-25.80833, -44.57333, -27.48833, -42.37333, -26.64333, -43.485],
    [-25.33833, -44.11167, -27.005, -41.89667, -26.16667, -43.015],
    [-24.86667, -43.65167, -26.51833, -41.42, -25.68833, -42.54667],
    [-24.39, -43.19167, -26.02833, -40.94667, -25.205, -42.08],
    [-23.90833, -42.73333, -25.535, -40.47167, -24.71667, -41.61333],
    [-23.42333, -42.275, -25.03833, -39.99833, -24.22667, -41.14667],
    [-22.935, -41.815, -24.53667, -39.52333, -23.73167, -40.68],
    [-22.44333, -41.355, -24.03333, -39.04667, -23.23333, -40.21333],
    [-21.94667, -40.89333, -23.525, -38.57, -22.73167, -39.74333],
    [-21.445, -40.43, -23.01167, -38.09, -22.22333, -39.27167],
    [-20.93833, -39.96333, -22.49667, -37.60833, -21.71333, -38.79667],
    [-20.42833, -39.49333, -21.97667, -37.12167, -21.19833, -38.32],
    [-19.91333, -39.02167, -21.45167, -36.63167, -20.67833, -37.83833],
    [-19.39333, -38.54333, -20.92167, -36.13667, -20.15333, -37.35167],
    [-18.87, -38.06167, -20.38833, -35.635, -19.625, -36.86167],
    [-18.34, -37.57333, -19.85, -35.12833, -19.09, -36.36333],
    [-17.80333, -37.07833, -19.30667, -34.615, -18.55, -35.86],
    [-17.26333, -36.57667, -18.75833, -34.09167, -18.00667, -35.34833],
    [-16.71667, -36.06667, -18.20333, -33.56, -17.455, -34.82667],
    [-16.16333, -35.54667, -17.64333, -33.02, -16.9, -34.29833],
    [-15.605, -35.01833, -17.07833, -32.46667, -16.33667, -33.75667],
    [-15.04, -34.47833, -16.505, -31.90333, -15.76833, -33.205],
    [-14.46667, -33.92667, -15.92667, -31.325, -15.19167, -32.64],
    [-13.88833, -33.36167, -15.34, -30.73167, -14.61, -32.06167],
    [-13.3, -32.78, -14.74667, -30.12167, -14.01833, -31.46667],
    [-12.705, -32.18333, -14.145, -29.49333, -13.42, -30.855],
    [-12.1, -31.57, -13.535, -28.845, -12.81333, -30.225],
    [-11.48667, -30.935, -12.91667, -28.175, -12.19667, -29.57333],
    [-10.865, -30.27833, -12.28667, -27.48, -11.57167, -28.89833],
    [-10.23167, -29.59833, -11.64833, -26.75833, -10.935, -28.19833],
    [-9.58667, -28.89167, -10.99667, -26.005, -10.28667, -27.46833],
    [-8.92833, -28.155, -10.33167, -25.21667, -9.62667, -26.70833],
    [-8.25833, -27.38333, -9.655, -24.39, -8.95333, -25.91167],
    [-7.57333, -26.575, -8.96167, -23.52, -8.26333, -25.07333],
    [-6.87167, -25.725, -8.25167, -22.6, -7.55833, -24.19],
    [-6.15167, -24.825, -7.52167, -21.62167, -6.83333, -23.25333],
    [-5.41333, -23.87, -6.77, -20.57667, -6.08833, -22.25667],
    [-4.65167, -22.85, -5.99167, -19.45333, -5.32, -21.18833],
    [-3.86167, -21.75667, -5.185, -18.235, -4.52333, -20.03667],
    [-3.04333, -20.57, -4.34167, -16.9, -3.69333, -18.78333],
    [-2.18833, -19.27667, -3.455, -15.42, -2.825, -17.405],
    [-1.28833, -17.845, -2.51167, -13.75167, -1.905, -15.86833],
    [-0.33333, -16.24, -1.49167, -11.82333, -0.92167, -14.12167],
    [0.69667, -14.39667, -0.36, -9.50667, 0.15, -12.08167],
    [1.83333, -12.21333, 0.96167, -6.52333, 1.35667, -9.58333],
    [3.13667, -9.46833, 2.745, -1.88, 2.81, -6.23333],
    [7.65833, 2.98167, 4.71833, 4.45833, 6.195, 3.71167],
];
const totalPath2027 = [
    [28.8, -44.94333, 27.12167, -44.02333, 27.96167, -44.47667],
    [30.72167, -38.89333, 30.035, -34.225, 30.48833, -36.23333],
    [32.77, -31.58333, 31.40833, -28.79, 32.11833, -30.09],
    [33.86167, -27.06667, 32.27333, -24.87167, 33.085, -25.90333],
    [34.62, -23.49167, 32.89667, -21.64833, 33.77, -22.51833],
    [35.18833, -20.44, 33.37, -18.85167, 34.28833, -19.60167],
    [35.62833, -17.735, 33.73667, -16.35, 34.68833, -17.00333],
    [35.97167, -15.28167, 34.02167, -14.07, 35.00167, -14.64],
    [36.24, -13.02333, 34.24167, -11.96333, 35.24333, -12.46],
    [36.445, -10.92167, 34.40667, -9.99833, 35.42833, -10.43],
    [36.6, -8.95, 34.52833, -8.15167, 35.565, -8.52167],
    [36.70833, -7.08667, 34.60833, -6.40667, 35.66, -6.72167],
    [36.78, -5.32, 34.655, -4.75, 35.71833, -5.01],
    [36.815, -3.63667, 34.67, -3.17, 35.74333, -3.38167],
    [36.82, -2.02833, 34.65833, -1.66, 35.73833, -1.82333],
    [36.79667, -0.48667, 34.62, -0.21167, 35.70833, -0.33],
    [36.74667, 0.99333, 34.56, 1.18, 35.65167, 1.105],
    [36.67333, 2.42, 34.47833, 2.51833, 35.575, 2.48667],
    [36.58, 3.795, 34.37667, 3.81167, 35.47667, 3.81833],
    [36.465, 5.12333, 34.25667, 5.06, 35.36, 5.105],
    [36.33167, 6.40667, 34.12, 6.26667, 35.225, 6.35],
    [36.18167, 7.65, 33.96833, 7.43667, 35.07333, 7.555],
    [36.01333, 8.85667, 33.80167, 8.57167, 34.905, 8.725],
    [35.83167, 10.025, 33.62, 9.67333, 34.72333, 9.85833],
    [35.63333, 11.16167, 33.425, 10.74333, 34.52667, 10.96],
    [35.42333, 12.265, 33.21833, 11.78333, 34.31833, 12.03167],
    [35.19833, 13.34, 32.99833, 12.79667, 34.09667, 13.075],
    [34.96167, 14.385, 32.76833, 13.78333, 33.86333, 14.09],
    [34.71333, 15.405, 32.52667, 14.74667, 33.61833, 15.08],
    [34.455, 16.39833, 32.275, 15.685, 33.36167, 16.045],
    [34.18333, 17.36667, 32.01167, 16.6, 33.09667, 16.98667],
    [33.90333, 18.31167, 31.74, 17.495, 32.82, 17.90667],
    [33.61333, 19.23667, 31.46, 18.37, 32.535, 18.805],
    [33.31167, 20.13833, 31.17, 19.22667, 32.24, 19.68333],
    [33.00333, 21.02167, 30.87167, 20.06333, 31.93667, 20.54333],
    [32.685, 21.885, 30.56667, 20.88333, 31.62333, 21.385],
    [32.35833, 22.73, 30.25167, 21.68833, 31.30333, 22.20833],
    [32.02333, 23.55833, 29.93, 22.475, 30.975, 23.01667],
    [31.68, 24.37, 29.6, 23.24833, 30.63833, 23.80833],
    [31.33, 25.165, 29.26167, 24.00667, 30.295, 24.585],
    [30.97167, 25.94667, 28.91833, 24.75167, 29.94333, 25.34667],
    [30.605, 26.71167, 28.56667, 25.485, 29.585, 26.09667],
    [30.23333, 27.465, 28.20833, 26.205, 29.22, 26.83167],
    [29.85333, 28.205, 27.84333, 26.91333, 28.84833, 27.55667],
    [29.46667, 28.93333, 27.47167, 27.61167, 28.46833, 28.26833],
    [29.07333, 29.64833, 27.09333, 28.29833, 28.08333, 28.97],
    [28.675, 30.35333, 26.71, 28.975, 27.69167, 29.66],
    [28.26833, 31.04833, 26.31833, 29.64333, 27.29333, 30.34167],
    [27.85667, 31.73333, 25.92167, 30.30333, 26.88833, 31.01333],
    [27.43667, 32.40833, 25.52, 30.955, 26.47833, 31.67667],
    [27.01333, 33.07667, 25.11, 31.6, 26.06167, 32.33333],
    [26.58167, 33.735, 24.695, 32.23667, 25.63833, 32.98],
    [26.145, 34.38667, 24.275, 32.86667, 25.21, 33.62167],
    [25.70333, 35.03167, 23.84667, 33.49167, 24.775, 34.25667],
    [25.25333, 35.67, 23.415, 34.11, 24.335, 34.885],
    [24.8, 36.30333, 22.975, 34.725, 23.88833, 35.50833],
    [24.33833, 36.93, 22.53167, 35.335, 23.43667, 36.12667],
    [23.87333, 37.55333, 22.08, 35.94, 22.97833, 36.74167],
    [23.4, 38.17167, 21.62333, 36.54333, 22.51333, 37.35167],
    [22.92333, 38.78833, 21.16167, 37.14333, 22.04333, 37.95833],
    [22.43833, 39.4, 20.69333, 37.74, 21.56667, 38.56333],
    [21.94833, 40.01, 20.21833, 38.33667, 21.085, 39.16667],
    [21.45167, 40.61833, 19.73667, 38.93167, 20.59667, 39.76833],
    [20.95, 41.22667, 19.25, 39.525, 20.10167, 40.37],
    [20.44167, 41.83333, 18.75667, 40.12, 19.60167, 40.97],
    [19.92667, 42.44, 18.25667, 40.715, 19.095, 41.57167],
    [19.40667, 43.04833, 17.75167, 41.31167, 18.58167, 42.17333],
    [18.87833, 43.65833, 17.23833, 41.91, 18.06167, 42.77667],
    [18.345, 44.27, 16.71833, 42.51167, 17.53333, 43.38333],
    [17.80333, 44.885, 16.19167, 43.115, 17, 43.99333],
    [17.255, 45.50333, 15.65833, 43.725, 16.46, 44.60667],
    [16.7, 46.12667, 15.11833, 44.33833, 15.91167, 45.225],
    [16.13667, 46.75667, 14.57, 44.95667, 15.35667, 45.85],
    [15.56667, 47.39167, 14.01333, 45.58333, 14.79333, 46.48],
    [14.98833, 48.035, 13.45, 46.21667, 14.22167, 47.11833],
    [14.40167, 48.685, 12.87667, 46.86, 13.64333, 47.765],
    [13.80667, 49.34667, 12.295, 47.51167, 13.055, 48.42167],
    [13.20333, 50.01833, 11.705, 48.175, 12.45833, 49.09],
    [12.59, 50.70333, 11.10667, 48.85, 11.85167, 49.76833],
    [11.96667, 51.40167, 10.49667, 49.54, 11.235, 50.46167],
    [11.33333, 52.115, 9.87667, 50.24333, 10.61, 51.17167],
    [10.68833, 52.845, 9.24667, 50.965, 9.97167, 51.89667],
    [10.03333, 53.595, 8.605, 51.705, 9.32333, 52.64167],
    [9.36333, 54.365, 7.95, 52.46667, 8.66167, 53.40667],
    [8.68167, 55.16, 7.28333, 53.25167, 7.98833, 54.19667],
    [7.98667, 55.98167, 6.60167, 54.06167, 7.3, 55.01333],
    [7.275, 56.83333, 5.90667, 54.9, 6.595, 55.85833],
    [6.54833, 57.71833, 5.19333, 55.77333, 5.87667, 56.73667],
    [5.80167, 58.64167, 4.46333, 56.68167, 5.13833, 57.65167],
    [5.03667, 59.60667, 3.71333, 57.63167, 4.38167, 58.61],
    [4.24833, 60.62167, 2.94333, 58.63, 3.60167, 59.615],
    [3.435, 61.695, 2.15, 59.68167, 2.79833, 60.67667],
    [2.595, 62.83333, 1.32833, 60.79667, 1.96833, 61.80333],
    [1.72333, 64.04833, 0.47833, 61.985, 1.10833, 63.005],
    [0.81333, 65.35833, -0.40833, 63.26, 0.21, 64.295],
    [-0.14, 66.77833, -1.33333, 64.64, -0.72833, 65.695],
    [-1.145, 68.34, -2.30833, 66.14833, -1.71833, 67.22667],
    [-2.21833, 70.08167, -3.345, 67.81833, -2.77167, 68.93167],
    [-3.38, 72.06333, -4.45667, 69.70333, -3.90667, 70.86],
    [-4.66333, 74.39167, -5.675, 71.88333, -5.155, 73.10833],
    [-6.13833, 77.27333, -7.04667, 74.51333, -6.575, 75.85167],
    [-7.99167, 81.26667, -8.68667, 77.93833, -8.30667, 79.52],
    [-11.63333, 90.83833, -13.33167, 90.05, -12.48333, 90.44167],
];
export function solarPath(peak) {
    const date = peak.toISOString().slice(0, 10);
    const table = date === '2027-02-06' ? annularPath2027 : date === '2027-08-02' ? totalPath2027 : null;
    if (!table)
        return modelSolarPath(peak);
    return table.map(([northLatitude, northLongitude, southLatitude, southLongitude, centerLatitude, centerLongitude]) => ({
        north: [northLatitude, northLongitude], center: [centerLatitude, centerLongitude], south: [southLatitude, southLongitude],
    }));
}
export const solarVisibilityCellSize = 4;
const degrees = Math.PI / 180;
const earthEquatorialRadiusKm = 6378.137;
const earthEccentricitySquared = 0.00669437999014;
const sunRadiusAu = 695700 / kilometresPerAu;
const moonRadiusAu = 1737.4 / kilometresPerAu;
const solarVisibilityCache = new Map();
function subtract(a, b) {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
function dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}
function vectorLength(vector) {
    return Math.sqrt(dot(vector, vector));
}
function eclipseVisibleAtSample(solar, lunar, observerVector, zenith) {
    const sun = subtract(solar, observerVector);
    const moon = subtract(lunar, observerVector);
    const sunDistance = vectorLength(sun);
    const moonDistance = vectorLength(moon);
    if (dot(zenith, sun) / sunDistance < Math.sin(-0.83 * degrees))
        return false;
    const sumRadius = sunRadiusAu / sunDistance + moonRadiusAu / moonDistance;
    return dot(sun, moon) / (sunDistance * moonDistance) >= Math.cos(sumRadius);
}
/**
 * Coarse maximum extent of at least partial visibility. Cells are sampled
 * at their centers every 12 min over the worldwide event. Use the separate
 * topocentric contact-time calculation to classify any specific point.
 */
export function solarVisibilityCells(peak) {
    const key = peak.toISOString().slice(0, 10);
    const cached = solarVisibilityCache.get(key);
    if (cached)
        return cached;
    const samples = Array.from({ length: 41 }, (_, index) => {
        const time = new Date(+peak + (index - 20) * 12 * minute);
        const rotation = astronomy.Rotation_EQJ_EQD(time);
        return {
            sidereal: astronomy.SiderealTime(time) * 15 * degrees,
            sun: astronomy.RotateVector(rotation, astronomy.GeoVector('Sun', time, true)),
            moon: astronomy.RotateVector(rotation, astronomy.GeoVector('Moon', time, true)),
        };
    });
    const size = solarVisibilityCellSize;
    const cells = [];
    for (let latitude = -90 + size / 2; latitude < 90; latitude += size) {
        const projectedLatitude = latitude * degrees;
        const sinLat = Math.sin(projectedLatitude);
        const cosLat = Math.cos(projectedLatitude);
        const radius = earthEquatorialRadiusKm / Math.sqrt(1 - earthEccentricitySquared * sinLat ** 2) / kilometresPerAu;
        for (let longitude = -180 + size / 2; longitude < 180; longitude += size) {
            if (samples.some(sample => {
                const longitudeAtTime = longitude * degrees + sample.sidereal;
                const zenith = { x: cosLat * Math.cos(longitudeAtTime), y: cosLat * Math.sin(longitudeAtTime), z: sinLat };
                const topocentric = {
                    x: radius * zenith.x, y: radius * zenith.y, z: radius * (1 - earthEccentricitySquared) * zenith.z,
                };
                return eclipseVisibleAtSample(sample.sun, sample.moon, topocentric, zenith);
            }))
                cells.push({ latitude, longitude });
        }
    }
    solarVisibilityCache.set(key, cells);
    return cells;
}
/** Great-circle reference for the Galactic plane, including below the horizon. */
export function milkyWayPlane(time, place) {
    // IAU Galactic-to-ICRS basis (the first two columns). Galactic latitude is zero.
    const points = [];
    for (let longitude = 0; longitude <= 360; longitude += 5) {
        const a = Math.cos(longitude * degrees);
        const b = Math.sin(longitude * degrees);
        const x = -0.0548755604 * a + 0.4941094279 * b;
        const y = -0.8734370902 * a - 0.4448296300 * b;
        const z = -0.4838350155 * a + 0.7469822445 * b;
        const ra = (Math.atan2(y, x) / degrees + 360) % 360 / 15;
        const dec = Math.asin(z) / degrees;
        points.push(starPosition(time, place, ra, dec));
    }
    return points;
}
export { constellationLines } from './sky-catalog.js';
function scaleVector(vector, factor) {
    return { x: vector.x * factor, y: vector.y * factor, z: vector.z * factor };
}
function normalize(vector) {
    return scaleVector(vector, 1 / vectorLength(vector));
}
function cross(a, b) {
    return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function rotateZ(vector, angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return { x: vector.x * c - vector.y * s, y: vector.x * s + vector.y * c, z: vector.z };
}
const equatorialRadiusAu = earthEquatorialRadiusKm / kilometresPerAu;
const polarRadiusAu = equatorialRadiusAu * Math.sqrt(1 - earthEccentricitySquared);
function axisContact(moon, axis) {
    const projected = { x: moon.x / equatorialRadiusAu, y: moon.y / equatorialRadiusAu, z: moon.z / polarRadiusAu };
    const projectedAxis = { x: axis.x / equatorialRadiusAu, y: axis.y / equatorialRadiusAu, z: axis.z / polarRadiusAu };
    const a = dot(projectedAxis, projectedAxis);
    const b = dot(projected, projectedAxis);
    const c = dot(projected, projected) - 1;
    const discriminant = b * b - a * c;
    if (discriminant <= 0)
        return null;
    const distance = (-b - Math.sqrt(discriminant)) / a;
    return distance > 0 ? { distance, point: subtract(moon, scaleVector(axis, -distance)) } : null;
}
function coordinatesOfEarthFixed(point) {
    return [
        Math.atan2(point.z / (1 - earthEccentricitySquared), Math.hypot(point.x, point.y)) / degrees,
        Math.atan2(point.y, point.x) / degrees,
    ];
}
/** Approximate center and edges from a smooth Moon and WGS84 Earth ellipsoid. */
function modelSolarPath(peak) {
    const event = astronomy.SearchGlobalSolarEclipse(new Date(+peak - day));
    if (event.kind === 'partial' || Math.abs(+event.peak.date - +peak) >= day / 2)
        return [];
    const samples = Array.from({ length: 181 }, (_, index) => {
        const time = new Date(+peak + (index - 90) * 2 * minute);
        const rotation = astronomy.Rotation_EQJ_EQD(time);
        const solar = astronomy.RotateVector(rotation, astronomy.GeoVector('Sun', time, true));
        const lunar = astronomy.RotateVector(rotation, astronomy.GeoVector('Moon', time, true));
        const displacement = subtract(lunar, solar);
        const axis = normalize(displacement);
        const contact = axisContact(lunar, axis);
        if (!contact)
            return null;
        const sidereal = astronomy.SiderealTime(time) * 15 * degrees;
        const radius = Math.abs(moonRadiusAu - contact.distance * (sunRadiusAu - moonRadiusAu) / vectorLength(displacement));
        return { lunar, axis, sidereal, radius, earthFixed: rotateZ(contact.point, -sidereal) };
    }).filter(sample => sample !== null);
    if (samples.length < 2)
        return [];
    const path = [];
    for (const [index, sample] of samples.entries()) {
        const previous = samples[Math.max(0, index - 1)];
        const next = samples[Math.min(samples.length - 1, index + 1)];
        const velocity = rotateZ(subtract(next.earthFixed, previous.earthFixed), sample.sidereal);
        const across = scaleVector(normalize(cross(sample.axis, velocity)), sample.radius);
        const a = axisContact(subtract(sample.lunar, across), sample.axis);
        const b = axisContact(subtract(sample.lunar, scaleVector(across, -1)), sample.axis);
        if (!a || !b)
            continue;
        const first = coordinatesOfEarthFixed(rotateZ(a.point, -sample.sidereal));
        const second = coordinatesOfEarthFixed(rotateZ(b.point, -sample.sidereal));
        path.push({
            center: coordinatesOfEarthFixed(sample.earthFixed),
            north: first[0] >= second[0] ? first : second,
            south: first[0] >= second[0] ? second : first,
        });
    }
    return path;
}
