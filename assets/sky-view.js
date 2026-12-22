import { constellationLines, direction, milkyWayPlane, skyObjects } from './astronomy.js';
import { clock, dateLabel, escape, timeZoneName } from './model.js';
const rad = Math.PI / 180;
const cap = (x, a, b) => Math.min(b, Math.max(a, x));
const wrap = (x) => ((x % 360) + 360) % 360;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function vector(azimuth, altitude) {
    return [Math.sin(azimuth * rad) * Math.cos(altitude * rad), Math.cos(azimuth * rad) * Math.cos(altitude * rad), Math.sin(altitude * rad)];
}
export function mountSky(host, place, initialTime, initialObject) {
    let live = initialTime == null;
    let time = initialTime ?? new Date();
    let objects = skyObjects(time, place);
    let galaxy = milkyWayPlane(time, place);
    let yaw = 180, pitch = 25, roll = 0, fov = 104;
    let chosen = objects.find((object) => object.id.toLowerCase() === initialObject?.toLowerCase());
    let tracking = false;
    let disposed = false;
    let details = false;
    let red = false;
    let strength = 100;
    let orientationTimer = 0;
    let readyAfterRequest = false;
    const pointers = new Map();
    let moved = 0;
    try {
        const saved = localStorage.getItem('astrotrip-red');
        if (saved != null)
            strength = cap(Number(saved) || 0, 0, 100);
    }
    catch { }
    host.innerHTML = `<section class="sky-view">
    <div class="sky-viewport">
      <canvas tabindex="0" aria-label="Небесная сфера. Стрелки поворачивают небо, плюс и минус меняют масштаб"></canvas>
      <div class="sky-toolbar"><div><strong>${escape(place.name)}</strong><button data-sky="time"></button></div>
        <button data-sky="motion" aria-pressed="false">Навести телефон</button></div>
      <div class="sky-tools"><button aria-label="Приблизить" data-sky="plus">+</button><button aria-label="Отдалить" data-sky="minus">−</button>
        <button data-sky="red" aria-pressed="false" aria-label="Красный режим" title="Красный режим">◉</button>
        <button data-sky="filter" aria-label="Сила красного фильтра">☷</button></div>
      <div class="sky-reading"><span data-sky="direction"></span><strong data-sky="object"></strong><span data-sky="position"></span>
        <button data-sky="inspect" hidden>Рассмотреть</button></div>
      <div class="sky-notice" role="status"></div>
      <dialog class="sky-filter" aria-label="Сила фильтра"><form method="dialog"><button aria-label="Закрыть">×</button></form>
        <label>Сила фильтра <output>${strength}%</output><input type="range" min="0" max="100" value="${strength}"></label></dialog>
    </div>
    <div class="sky-objects" aria-label="Объекты на карте"></div>
    <p class="hint sky-note">Объекты ниже горизонта показаны пунктиром. Положение планет и Луны рассчитано для выбранной точки. Фоновые звёзды и изображения дисков иллюстративны.</p>
    <svg width="0" height="0" class="sky-filter-definition" aria-hidden="true"><filter id="astrotrip-red-filter" color-interpolation-filters="sRGB"><feColorMatrix type="matrix"/></filter></svg>
  </section>`;
    const view = host.querySelector('.sky-view');
    const viewport = view.querySelector('.sky-viewport');
    const canvas = view.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const slider = view.querySelector('input');
    const filter = view.querySelector('dialog');
    const by = (name) => view.querySelector(`[data-sky="${name}"]`);
    const notice = view.querySelector('.sky-notice');
    const shortcuts = view.querySelector('.sky-objects');
    const selectable = (object) => object.kind !== 'star' && object.kind !== 'sun';
    if (chosen)
        center(chosen);
    let seed = 93012;
    function random() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    }
    const backdrop = Array.from({ length: 560 }, () => ({
        azimuth: random() * 360, altitude: Math.asin(2 * random() - 1) / rad, light: random(),
    }));
    function basis() {
        const forward = vector(yaw, pitch);
        const right = vector(yaw + 90, 0);
        const up = vector(yaw + 180, 90 - pitch);
        const c = Math.cos(roll * rad), s = Math.sin(roll * rad);
        const rolledRight = right.map((x, i) => x * c + up[i] * s);
        const rolledUp = up.map((x, i) => x * c - right[i] * s);
        return { forward, right: rolledRight, up: rolledUp };
    }
    const onCanvas = [];
    function draw() {
        const width = canvas.clientWidth, height = canvas.clientHeight;
        if (!width || !height)
            return;
        const scale = Math.min(2, devicePixelRatio);
        canvas.width = Math.ceil(width * scale);
        canvas.height = Math.ceil(height * scale);
        ctx.scale(scale, scale);
        const axes = basis();
        const focal = Math.min(width, height) / (2 * Math.tan(fov * rad / 2));
        const project = (azimuth, altitude) => {
            const point = vector(azimuth, altitude);
            const depth = dot(point, axes.forward);
            if (depth <= 0.025)
                return null;
            const x = width / 2 + focal * dot(point, axes.right) / depth;
            const y = height / 2 - focal * dot(point, axes.up) / depth;
            return { x, y };
        };
        const tone = ctx.createLinearGradient(0, 0, 0, height);
        tone.addColorStop(0, '#080f24');
        tone.addColorStop(1, '#15283d');
        ctx.fillStyle = tone;
        ctx.fillRect(0, 0, width, height);
        const frame = [[0, 0], [width, 0], [width, height], [0, height]];
        const altitudeSign = ([x, y]) => axes.forward[2] + (x - width / 2) / focal * axes.right[2] - (y - height / 2) / focal * axes.up[2];
        const below = [];
        for (let index = 0; index < frame.length; index++) {
            const a = frame[index], b = frame[(index + 1) % frame.length];
            const first = altitudeSign(a), second = altitudeSign(b);
            if (first <= 0)
                below.push(a);
            if ((first < 0) !== (second < 0)) {
                const t = first / (first - second);
                below.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        ctx.beginPath();
        below.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        ctx.closePath();
        ctx.fillStyle = '#673d8b55';
        ctx.fill();
        ctx.lineWidth = 14;
        ctx.strokeStyle = '#b0a6ef18';
        ctx.beginPath();
        let inView = false;
        for (const point of galaxy) {
            const projected = project(point.azimuth, point.altitude);
            if (!projected) {
                inView = false;
                continue;
            }
            if (inView)
                ctx.lineTo(projected.x, projected.y);
            else
                ctx.moveTo(projected.x, projected.y);
            inView = true;
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#b8c9fc70';
        ctx.beginPath();
        for (const [first, second] of constellationLines) {
            const a = objects.find((object) => object.id === first), b = objects.find((object) => object.id === second);
            if (!a || !b)
                continue;
            const pa = project(a.azimuth, a.altitude), pb = project(b.azimuth, b.altitude);
            if (pa && pb) {
                ctx.moveTo(pa.x, pa.y);
                ctx.lineTo(pb.x, pb.y);
            }
        }
        ctx.stroke();
        for (const star of backdrop) {
            const point = project(star.azimuth, star.altitude);
            if (!point || point.x < 0 || point.x > width || point.y < 0 || point.y > height)
                continue;
            ctx.fillStyle = star.altitude < 0 ? `rgba(212,176,243,${star.light * 0.52})` : `rgba(222,240,255,${star.light * 0.75})`;
            const size = 0.45 + star.light * 1.1;
            ctx.fillRect(point.x, point.y, size, size);
        }
        ctx.font = '12px system-ui';
        ctx.strokeStyle = '#91efd2aa';
        ctx.fillStyle = '#a5e9d7';
        ctx.beginPath();
        let continuous = false;
        for (let az = 0; az <= 360; az += 2) {
            const point = project(az, 0);
            if (!point) {
                continuous = false;
                continue;
            }
            if (continuous)
                ctx.lineTo(point.x, point.y);
            else
                ctx.moveTo(point.x, point.y);
            continuous = true;
        }
        ctx.stroke();
        for (const [az, label] of [[0, 'С'], [90, 'В'], [180, 'Ю'], [270, 'З']]) {
            const point = project(az, 0);
            if (point)
                ctx.fillText(label, point.x + 3, point.y - 6);
        }
        onCanvas.length = 0;
        for (const object of objects) {
            const point = project(object.azimuth, object.altitude);
            if (!point || point.x < -24 || point.x > width + 24 || point.y < -24 || point.y > height + 24)
                continue;
            const prominent = object.kind !== 'star';
            const focused = object.id === chosen?.id;
            const radius = prominent ? (focused && details ? Math.min(width, height) * 0.25 : focused ? 8 : 5) : 2;
            ctx.beginPath();
            ctx.arc(point.x, point.y, radius, 0, 2 * Math.PI);
            const tint = object.id.toLowerCase() === 'mars' ? '#ff986d' : object.kind === 'sun' ? '#ffcc70' : '#c7e3ff';
            ctx.strokeStyle = tint;
            ctx.fillStyle = prominent ? tint : '#f1f4ff';
            if (object.altitude < 0) {
                ctx.setLineDash([2, 2]);
                ctx.stroke();
                ctx.setLineDash([]);
            }
            else
                ctx.fill();
            if (prominent || focused || (object.magnitude ?? 9) < 1.1)
                ctx.fillText(object.name, point.x + radius + 5, point.y + 3);
            onCanvas.push({ ...point, object });
        }
        ctx.strokeStyle = '#bfe2de80';
        ctx.beginPath();
        ctx.moveTo(width / 2 - 8, height / 2);
        ctx.lineTo(width / 2 + 8, height / 2);
        ctx.moveTo(width / 2, height / 2 - 8);
        ctx.lineTo(width / 2, height / 2 + 8);
        ctx.stroke();
        const near = onCanvas.find((point) => Math.hypot(point.x - width / 2, point.y - height / 2) < 24)?.object;
        const active = chosen ?? near;
        by('direction').textContent = `${direction(yaw)} · ${Math.round(yaw)}° · высота ${Math.round(pitch)}°`;
        by('object').textContent = active?.name ?? '';
        by('position').textContent = active
            ? `Азимут ${Math.round(active.azimuth)}° · высота ${Math.round(active.altitude)}°${active.altitude < 0 ? ' · Под горизонтом' : ''}`
                + (active.distanceKm == null ? '' : ' · ' + Math.round(active.distanceKm).toLocaleString('ru-RU') + ' км')
            : '';
        by('inspect').hidden = !active || !selectable(active);
        by('inspect').textContent = details ? 'К небу' : 'Рассмотреть';
        by('inspect').onclick = () => {
            stopTracking();
            details = !details;
            if (active)
                center(active);
            fov = details ? 34 : 104;
            draw();
        };
        by('time').textContent = (live ? 'Сейчас · ' : '') + dateLabel(time, place.timeZone) + ' · ' +
            clock(time, place.timeZone) + ' ' + timeZoneName(time, place.timeZone);
        for (const button of shortcuts.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button.dataset.object === chosen?.id));
        }
    }
    function refresh() {
        if (live)
            time = new Date();
        objects = skyObjects(time, place);
        galaxy = milkyWayPlane(time, place);
        if (chosen)
            chosen = objects.find((object) => object.id === chosen?.id);
        draw();
    }
    function center(object) {
        chosen = object;
        yaw = object.azimuth;
        pitch = object.altitude;
    }
    function move(x, y) {
        stopTracking();
        chosen = undefined;
        details = false;
        yaw = wrap(yaw + x);
        pitch = cap(pitch + y, -90, 90);
        draw();
    }
    function zoom(delta) {
        stopTracking();
        details = false;
        fov = cap(fov * delta, 22, 135);
        draw();
    }
    function syncFilter() {
        viewport.classList.toggle('red', red);
        by('red').setAttribute('aria-pressed', String(red));
        const s = strength / 100, original = 1 - s;
        view.querySelector('feColorMatrix')?.setAttribute('values', `${original + 0.25 * s} ${0.65 * s} ${0.10 * s} 0 0 0 ${original} 0 0 0 0 0 ${original} 0 0 0 0 0 1 0`);
        view.querySelector('output').textContent = strength + '%';
    }
    function stopTracking() {
        if (!tracking)
            return;
        tracking = false;
        window.removeEventListener('deviceorientationabsolute', orient, true);
        window.removeEventListener('deviceorientation', orient, true);
        clearTimeout(orientationTimer);
        roll = 0;
        by('motion').setAttribute('aria-pressed', 'false');
    }
    function orient(raw) {
        if (!tracking || disposed)
            return;
        const event = raw;
        if (!event.absolute && event.webkitCompassHeading == null)
            return;
        if (event.alpha == null || event.beta == null || event.gamma == null)
            return;
        const alpha = (event.webkitCompassHeading == null ? event.alpha : -event.webkitCompassHeading) * rad;
        const beta = event.beta * rad, gamma = event.gamma * rad;
        const east = -Math.cos(alpha) * Math.sin(gamma) - Math.sin(alpha) * Math.sin(beta) * Math.cos(gamma);
        const north = -Math.sin(alpha) * Math.sin(gamma) + Math.cos(alpha) * Math.sin(beta) * Math.cos(gamma);
        const up = -Math.cos(beta) * Math.cos(gamma);
        if (Math.hypot(east, north) > 0.01)
            yaw = wrap(Math.atan2(east, north) / rad);
        pitch = Math.asin(cap(up, -1, 1)) / rad;
        roll = (screen.orientation?.angle ?? 0) * -1;
        if (!readyAfterRequest) {
            readyAfterRequest = true;
            notice.textContent = '';
            clearTimeout(orientationTimer);
        }
        draw();
    }
    by('motion').onclick = async () => {
        if (tracking) {
            stopTracking();
            draw();
            return;
        }
        const Orientation = window.DeviceOrientationEvent;
        if (!Orientation || !window.isSecureContext) {
            notice.textContent = 'Компас недоступен. Карту можно поворачивать вручную.';
            return;
        }
        try {
            if (Orientation.requestPermission && await Orientation.requestPermission() !== 'granted')
                throw Error('permission');
            if (disposed)
                return;
            live = true;
            refresh();
            tracking = true;
            chosen = undefined;
            readyAfterRequest = false;
            by('motion').setAttribute('aria-pressed', 'true');
            notice.textContent = 'Подключаем компас…';
            window.addEventListener('deviceorientationabsolute', orient, true);
            window.addEventListener('deviceorientation', orient, true);
            orientationTimer = window.setTimeout(() => {
                if (!readyAfterRequest) {
                    stopTracking();
                    notice.textContent = 'Нет данных компаса. Поворачивай карту вручную.';
                }
            }, 3500);
        }
        catch {
            notice.textContent = 'Нет доступа к компасу. Поворачивай карту вручную.';
        }
    };
    by('time').onclick = () => {
        if (initialTime == null)
            return;
        stopTracking();
        live = !live;
        if (!live)
            time = initialTime;
        refresh();
    };
    by('plus').onclick = () => zoom(0.72);
    by('minus').onclick = () => zoom(1.4);
    by('red').onclick = () => { red = !red; syncFilter(); if (red && !filter.open)
        filter.showModal(); };
    by('filter').onclick = () => { if (!filter.open)
        filter.showModal(); };
    filter.addEventListener('click', (event) => {
        if (event.target !== filter)
            return;
        const box = filter.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
            filter.close();
    });
    slider.oninput = () => {
        strength = Number(slider.value);
        try {
            localStorage.setItem('astrotrip-red', String(strength));
        }
        catch { }
        syncFilter();
    };
    for (const object of objects.filter(selectable)) {
        const button = document.createElement('button');
        button.dataset.object = object.id;
        button.textContent = object.name;
        button.onclick = () => {
            const current = objects.find((entry) => entry.id === object.id);
            if (current) {
                stopTracking();
                details = false;
                center(current);
                draw();
            }
        };
        shortcuts.append(button);
    }
    canvas.addEventListener('wheel', (event) => { event.preventDefault(); zoom(event.deltaY > 0 ? 1.18 : 0.83); }, { passive: false });
    canvas.addEventListener('keydown', (event) => {
        if (event.key === '+')
            zoom(0.8);
        else if (event.key === '-')
            zoom(1.25);
        else if (event.key === 'ArrowLeft')
            move(-8, 0);
        else if (event.key === 'ArrowRight')
            move(8, 0);
        else if (event.key === 'ArrowUp')
            move(0, 8);
        else if (event.key === 'ArrowDown')
            move(0, -8);
        else
            return;
        event.preventDefault();
    });
    canvas.addEventListener('pointerdown', (event) => {
        if (!pointers.size)
            moved = 0;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
        const prior = pointers.get(event.pointerId);
        if (!prior)
            return;
        const dx = event.clientX - prior.x, dy = event.clientY - prior.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (other) {
            const old = Math.hypot(prior.x - other.x, prior.y - other.y);
            const updated = Math.hypot(event.clientX - other.x, event.clientY - other.y);
            if (updated > 5)
                zoom(old / updated);
        }
        else
            move(-dx * fov / canvas.clientWidth, dy * fov / canvas.clientHeight);
    });
    canvas.addEventListener('pointerup', (event) => {
        if (!pointers.delete(event.pointerId) || moved > 5)
            return;
        const rect = canvas.getBoundingClientRect();
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        const match = onCanvas.map((point) => ({ ...point, distance: Math.hypot(x - point.x, y - point.y) }))
            .sort((a, b) => a.distance - b.distance)[0];
        if (match && match.distance < 20) {
            stopTracking();
            center(match.object);
            draw();
        }
    });
    canvas.addEventListener('pointercancel', (event) => pointers.delete(event.pointerId));
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    const onVisibility = () => { if (document.hidden)
        stopTracking(); };
    document.addEventListener('visibilitychange', onVisibility);
    const tick = window.setInterval(() => { if (live)
        refresh(); }, 15000);
    syncFilter();
    draw();
    return () => {
        disposed = true;
        clearInterval(tick);
        observer.disconnect();
        stopTracking();
        document.removeEventListener('visibilitychange', onVisibility);
    };
}
