const localZone = 'Europe/Moscow';
const citySource = 'OpenStreetMap, ориентир центра города';
const candidateSource = 'OpenStreetMap, ориентир района для предварительного сравнения';
/**
 * Falchi et al. (2016), GFZ Data Services, CC BY-NC 4.0.
 * Values sampled from the GeoTIFF at the listed coordinates, in mcd/m².
 * https://doi.org/10.5880/GFZ.1.4.2016.001 · https://doi.org/10.1126/sciadv.1600377
 */
const artificialSkyBrightness = {
    'furmanov-area': 0.80608,
    'istra-area': 1.97091,
    'ivanovo': 4.51597,
    'lomonosov-area': 3.11745,
    'moscow': 19.90255,
    'roshchino-area': 0.80738,
    'ruza-area': 0.95102,
    'saint-petersburg': 18.72634,
    'shuya-area': 0.80849,
    'sosnovo-area': 0.59453,
    'teykovo-area': 0.76831,
    'volokolamsk-area': 1.22912,
};
const naturalSkyBrightness = 0.174;
function skyRatio(id) {
    const brightness = artificialSkyBrightness[id];
    return brightness === undefined ? null : brightness / naturalSkyBrightness;
}
export const CITIES = [
    { id: 'moscow', name: 'Москва', latitude: 55.7558, longitude: 37.6176, timeZone: localZone, kind: 'city', access: 'not-applicable', source: citySource, skyBrightnessRatio: skyRatio('moscow') },
    { id: 'saint-petersburg', name: 'Санкт-Петербург', latitude: 59.9343, longitude: 30.3351, timeZone: localZone, kind: 'city', access: 'not-applicable', source: citySource, skyBrightnessRatio: skyRatio('saint-petersburg') },
    { id: 'ivanovo', name: 'Иваново', latitude: 56.9995, longitude: 40.9728, timeZone: localZone, kind: 'city', access: 'not-applicable', source: citySource, skyBrightnessRatio: skyRatio('ivanovo') },
];
const candidateNote = 'Точка показывает район. Подъезд, разрешение на пребывание и свободный обзор нужно проверить самостоятельно.';
function candidate(id, name, latitude, longitude, regionId) {
    return {
        id,
        name,
        latitude,
        longitude,
        timeZone: localZone,
        kind: 'candidate',
        access: 'unverified',
        source: candidateSource,
        skyBrightnessRatio: skyRatio(id),
        regionId,
        note: candidateNote,
    };
}
export const CANDIDATES = [
    candidate('istra-area', 'Район Истры', 55.9151, 36.8608, 'moscow'),
    candidate('ruza-area', 'Район Рузы', 55.7014, 36.1954, 'moscow'),
    candidate('volokolamsk-area', 'Район Волоколамска', 56.0358, 35.9585, 'moscow'),
    candidate('lomonosov-area', 'Район Ломоносова', 59.9107, 29.7747, 'saint-petersburg'),
    candidate('roshchino-area', 'Район Рощина', 60.2544, 29.6085, 'saint-petersburg'),
    candidate('sosnovo-area', 'Район Соснова', 60.5513, 30.2102, 'saint-petersburg'),
    candidate('shuya-area', 'Район Шуи', 56.8560, 41.3801, 'ivanovo'),
    candidate('furmanov-area', 'Район Фурманова', 57.2526, 41.1097, 'ivanovo'),
    candidate('teykovo-area', 'Район Тейкова', 56.8558, 40.5360, 'ivanovo'),
];
export function distanceKm(a, b) {
    const radians = Math.PI / 180;
    const deltaLatitude = (b.latitude - a.latitude) * radians;
    const deltaLongitude = (b.longitude - a.longitude) * radians;
    const h = Math.sin(deltaLatitude / 2) ** 2
        + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(deltaLongitude / 2) ** 2;
    return 2 * 6371.0088 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function getNearbyPlaces(origin, maxKm = 120) {
    return CANDIDATES.filter(place => place.id !== origin.id && distanceKm(origin, place) <= maxKm)
        .sort((a, b) => distanceKm(origin, a) - distanceKm(origin, b));
}
export function createCustomPlace(name, latitude, longitude, timeZone) {
    if (!name.trim() || !Number.isFinite(latitude) || Math.abs(latitude) > 90
        || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
        throw new RangeError('Укажи название и корректные координаты.');
    }
    if (!timeZone.trim() || /^[+-]/.test(timeZone)) {
        throw new RangeError('Укажи часовой пояс IANA.');
    }
    const zone = new Intl.DateTimeFormat('ru', { timeZone }).resolvedOptions().timeZone;
    return {
        id: `point:${latitude}:${longitude}:${zone}`,
        name: name.trim(),
        latitude,
        longitude,
        timeZone: zone,
        kind: 'custom',
        access: 'unverified',
        source: 'Координаты пользователя',
        note: candidateNote,
    };
}
