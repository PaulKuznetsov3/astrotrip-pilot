import * as satellite from '../vendor/iss/satellite.js';
import { sunPosition } from './astronomy.js';
const hourMs = 60 * 60 * 1000;
const weatherEndpoint = 'https://api.open-meteo.com/v1/forecast';
const auroraEndpoint = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const issEndpoint = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
const issBackup = 'https://api.wheretheiss.at/v1/satellites/25544/tles';
const hourlyFields = [
    'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
    'precipitation', 'precipitation_probability', 'weather_code', 'temperature_2m',
];
function numeric(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function withTimeout(signal, timeoutMs = 8000) {
    const timeout = AbortSignal.timeout(timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
async function request(url, signal, timeoutMs) {
    const response = await fetch(url, { signal: withTimeout(signal, timeoutMs), credentials: 'omit' });
    if (!response.ok)
        throw new Error(`Источник данных вернул код ${response.status}.`);
    return response;
}
function mapWeather(data, fetchedAt) {
    const hourly = data?.hourly;
    if (!Array.isArray(hourly?.time))
        return undefined;
    const hours = hourly.time.flatMap((stamp, index) => {
        const epoch = numeric(stamp);
        if (epoch === null)
            return [];
        const value = (field) => numeric(hourly[field]?.[index]);
        const code = value('weather_code');
        return [{
                time: new Date(epoch * 1000),
                cloudCover: value('cloud_cover'),
                lowCloudCover: value('cloud_cover_low'),
                midCloudCover: value('cloud_cover_mid'),
                highCloudCover: value('cloud_cover_high'),
                precipitation: value('precipitation'),
                precipitationProbability: value('precipitation_probability'),
                weatherCode: code,
                thunderstorm: code === null ? null : [95, 96, 99].includes(code),
                temperature: value('temperature_2m'),
            }];
    });
    return hours.length ? { hours, fetchedAt, issuedAt: null, source: 'Open-Meteo' } : undefined;
}
export async function fetchWeather(places, signal) {
    const forecasts = new Map();
    const unique = [...new Map(places.map(place => [place.id, place])).values()];
    for (let offset = 0; offset < unique.length; offset += 20) {
        const batch = unique.slice(offset, offset + 20);
        const url = new URL(weatherEndpoint);
        url.search = new URLSearchParams({
            latitude: batch.map(place => place.latitude.toFixed(4)).join(','),
            longitude: batch.map(place => place.longitude.toFixed(4)).join(','),
            hourly: hourlyFields.join(','),
            timeformat: 'unixtime',
            timezone: 'GMT',
            forecast_days: '7',
        }).toString();
        const response = await request(url, signal);
        const data = await response.json();
        const rows = Array.isArray(data) ? data : [data];
        if (rows.length !== batch.length)
            throw new Error('Получен неполный прогноз погоды.');
        const fetchedAt = new Date();
        batch.forEach((place, index) => {
            const forecast = mapWeather(rows[index], fetchedAt);
            if (forecast)
                forecasts.set(place.id, forecast);
        });
    }
    return forecasts;
}
export function weatherAt(forecast, time) {
    const target = Math.floor(time.getTime() / hourMs) * hourMs;
    return forecast?.hours.find(hour => hour.time.getTime() === target);
}
export function isAuroraFresh(forecast, now = new Date()) {
    return +now - +forecast.observationTime <= 110 * 60_000
        && +forecast.observationTime - +now <= 10 * 60_000
        && +now - +forecast.forecastTime <= 30 * 60_000;
}
export async function fetchAurora(signal) {
    const response = await request(auroraEndpoint, signal);
    const data = await response.json();
    const observationTime = new Date(data['Observation Time']);
    const forecastTime = new Date(data['Forecast Time']);
    if (!data['Observation Time'] || !data['Forecast Time'] || !Number.isFinite(+observationTime)
        || !Number.isFinite(+forecastTime) || !Array.isArray(data.coordinates)) {
        throw new Error('Источник не вернул прогноз сияния.');
    }
    const grid = new Map();
    for (const coordinate of data.coordinates) {
        if (!Array.isArray(coordinate) || coordinate.length < 3)
            continue;
        const [longitude, latitude, intensity] = coordinate;
        if (Number.isFinite(longitude) && Number.isFinite(latitude)
            && Number.isFinite(intensity) && intensity >= 0 && intensity <= 100) {
            grid.set(`${((longitude % 360) + 360) % 360}:${latitude}`, intensity);
        }
    }
    if (!grid.size)
        throw new Error('Источник не вернул сетку прогноза сияния.');
    return { observationTime, forecastTime, fetchedAt: new Date(), source: 'NOAA SWPC · OVATION', grid };
}
export function auroraAt(forecast, place, now = new Date()) {
    if (!isAuroraFresh(forecast, now))
        return null;
    const longitude = ((Math.round(place.longitude) % 360) + 360) % 360;
    return forecast.grid.get(`${longitude}:${Math.round(place.latitude)}`) ?? null;
}
function parseIssOrbit(text, source) {
    const rows = text.trim().split(/\r?\n/);
    const line1 = rows.find(row => row.startsWith('1 25544'));
    const line2 = rows.find(row => row.startsWith('2 25544'));
    if (!line1 || !line2 || line1.length < 69 || line2.length < 69) {
        throw new Error('Не получены орбитальные данные МКС.');
    }
    const yearCode = Number(line1.slice(18, 20));
    const ordinal = Number(line1.slice(20, 32));
    const year = yearCode < 57 ? yearCode + 2000 : yearCode + 1900;
    if (!Number.isFinite(ordinal) || ordinal < 1 || ordinal >= 367) {
        throw new Error('В орбитальных данных МКС отсутствует эпоха.');
    }
    const epoch = new Date(Date.UTC(year, 0, 1) + (ordinal - 1) * 24 * hourMs);
    return { name: 'МКС (ZARYA)', line1, line2, epoch, fetchedAt: new Date(), source };
}
export function isIssFresh(orbit, at = new Date()) {
    return +at - +orbit.epoch <= 72 * hourMs && +orbit.epoch - +at <= hourMs;
}
export async function fetchIssOrbit(signal) {
    try {
        const response = await request(issEndpoint, signal, 4000);
        const orbit = parseIssOrbit(await response.text(), 'CelesTrak');
        if (isIssFresh(orbit))
            return orbit;
    }
    catch {
        signal?.throwIfAborted();
    }
    const alternate = await request(issBackup, signal, 4000);
    const backup = await alternate.json();
    if (typeof backup?.line1 !== 'string' || typeof backup?.line2 !== 'string') {
        throw new Error('Резервный источник орбиты МКС не вернул элементы.');
    }
    const orbit = parseIssOrbit(backup.line1 + '\n' + backup.line2, 'Where the ISS at?');
    if (!isIssFresh(orbit))
        throw new Error('Орбитальные данные МКС устарели.');
    return orbit;
}
const radians = Math.PI / 180;
const astronomicalUnitKm = 149_597_870.7;
const earthRadiusKm = 6378.137;
const sunRadiusRadians = 0.00465;
const orbitRecords = new WeakMap();
function orbitRecord(orbit) {
    let record = orbitRecords.get(orbit);
    if (!record) {
        record = satellite.twoline2satrec(orbit.line1, orbit.line2);
        orbitRecords.set(orbit, record);
    }
    return record;
}
export function issPosition(orbit, time) {
    if (!isIssFresh(orbit, time))
        return null;
    const state = satellite.propagate(orbitRecord(orbit), time);
    if (!state?.position)
        return null;
    const point = satellite.eciToGeodetic(state.position, satellite.gstime(time));
    if (![point.latitude, point.longitude, point.height].every(Number.isFinite))
        return null;
    return { latitude: point.latitude / radians, longitude: point.longitude / radians, altitude: point.height, time };
}
export function issTrack(orbit, time) {
    return Array.from({ length: 61 }, (_, index) => new Date(+time + (index - 30) * 60_000))
        .map(stamp => issPosition(orbit, stamp))
        .filter((point) => point !== null);
}
function issSunlit(position, time) {
    const sun = satellite.sunPos(satellite.jday(time)).rsun.map(component => component * astronomicalUnitKm);
    const [x, y, z] = sun;
    const length = Math.hypot(x, y, z);
    const axial = (position.x * x + position.y * y + position.z * z) / length;
    if (axial >= 0)
        return true;
    const axisDistance = Math.sqrt(Math.max(0, position.x ** 2 + position.y ** 2 + position.z ** 2 - axial ** 2));
    return axisDistance > earthRadiusKm + (-axial * sunRadiusRadians);
}
export function nextIssPass(orbit, observer, from = new Date(), until = new Date(+from + 48 * hourMs)) {
    if (!isIssFresh(orbit, from))
        return null;
    const location = { latitude: observer.latitude * radians, longitude: observer.longitude * radians, height: 0 };
    const record = orbitRecord(orbit);
    const finish = Math.min(+until, +from + 48 * hourMs, +orbit.epoch + 72 * hourMs);
    let pass = null;
    for (let stamp = +from; stamp <= finish; stamp += 10_000) {
        const time = new Date(stamp);
        const state = satellite.propagate(record, time);
        if (!state?.position)
            break;
        const ecef = satellite.eciToEcf(state.position, satellite.gstime(time));
        const look = satellite.ecfToLookAngles(location, ecef);
        const altitude = look.elevation / radians;
        const azimuth = look.azimuth / radians;
        const visible = altitude >= 10 && sunPosition(time, observer).altitude <= -6 && issSunlit(state.position, time);
        if (visible) {
            if (!pass)
                pass = { start: time, end: time, peak: time, maxAltitude: altitude, startAzimuth: azimuth, endAzimuth: azimuth };
            pass.end = time;
            pass.endAzimuth = azimuth;
            if (altitude > pass.maxAltitude) {
                pass.peak = time;
                pass.maxAltitude = altitude;
            }
        }
        else if (pass) {
            if (+pass.end - +pass.start >= 20_000)
                return pass;
            pass = null;
        }
    }
    return pass && +pass.end - +pass.start >= 20_000 ? pass : null;
}
