const TILE = 256;
const MAX_LAT = 85.05112878;
const clamp = (value, lower, upper) => Math.max(lower, Math.min(upper, value));
const wrap = (value, size) => ((value % size) + size) % size;
function project(point, size) {
    const sine = Math.sin(clamp(point.latitude, -MAX_LAT, MAX_LAT) * Math.PI / 180);
    return { x: (point.longitude + 180) / 360 * size, y: (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * size };
}
function unproject(x, y, size) {
    return { longitude: wrap(x, size) / size * 360 - 180,
        latitude: clamp(Math.atan(Math.sinh(Math.PI * (1 - 2 * y / size))) * 180 / Math.PI, -MAX_LAT, MAX_LAT) };
}
export function mountEarthMap(host, options) {
    const map = document.createElement('div');
    map.className = 'earth-viewport';
    map.tabIndex = 0;
    map.setAttribute('role', 'region');
    map.setAttribute('aria-label', 'Карта Земли. Стрелки перемещают карту, плюс и минус меняют масштаб.');
    map.innerHTML = `<div class="earth-tiles" aria-hidden="true"></div><canvas class="earth-paths" aria-hidden="true"></canvas>
    <div class="earth-marks"></div>
    <div class="map-controls">
      <button type="button" aria-label="Приблизить карту">+</button>
      <button type="button" aria-label="Отдалить карту">−</button>
      <button type="button" aria-label="Вернуться к исходному виду">⌖</button>
    </div>
    <a class="map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>`;
    host.replaceChildren(map);
    const tiles = map.querySelector('.earth-tiles');
    const marks = map.querySelector('.earth-marks');
    const paths = map.querySelector('canvas');
    const initial = { ...options.center };
    const pointer = new Map();
    let dragDistance = 0;
    let pinchDistance = 0;
    let request = 0;
    let keyboardFocus;
    function render() {
        const w = map.clientWidth, h = map.clientHeight;
        if (!w || !h)
            return;
        const zoom = options.center.zoom;
        const total = 2 ** zoom;
        const size = TILE * total;
        const origin = project(options.center, size);
        const left = origin.x - w / 2, top = origin.y - h / 2;
        const keep = new Set();
        for (let x = Math.floor(left / TILE); x <= Math.floor((left + w) / TILE); x++) {
            for (let y = Math.max(0, Math.floor(top / TILE)); y <= Math.min(total - 1, Math.floor((top + h) / TILE)); y++) {
                const key = zoom + '-' + x + '-' + y;
                keep.add(key);
                let tile = tiles.querySelector(`[data-tile="${key}"]`);
                if (!tile) {
                    tile = new Image(TILE, TILE);
                    tile.alt = '';
                    tile.draggable = false;
                    tile.dataset.tile = key;
                    tile.src = `https://tile.openstreetmap.org/${zoom}/${wrap(x, total)}/${y}.png`;
                    tiles.append(tile);
                }
                tile.style.transform = `translate(${x * TILE - left}px,${y * TILE - top}px)`;
            }
        }
        for (const tile of tiles.querySelectorAll('img')) {
            if (!keep.has(tile.dataset.tile ?? ''))
                tile.remove();
        }
        const onScreen = (point) => {
            const value = project(point, size);
            return { x: wrap(value.x - origin.x + size / 2, size) - size / 2 + w / 2, y: value.y - top };
        };
        paths.width = Math.ceil(w * devicePixelRatio);
        paths.height = Math.ceil(h * devicePixelRatio);
        const context = paths.getContext('2d');
        if (context) {
            context.scale(devicePixelRatio, devicePixelRatio);
            for (const marker of options.markers) {
                if (!options.layers)
                    break;
                const point = onScreen(marker.place);
                if (point.x < -90 || point.x > w + 90 || point.y < -90 || point.y > h + 90)
                    continue;
                const glow = (radius, color) => {
                    const shade = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius);
                    shade.addColorStop(0, color);
                    shade.addColorStop(1, 'transparent');
                    context.fillStyle = shade;
                    context.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2);
                };
                if (options.layers.light && marker.light != null) {
                    const intensity = Math.min(0.65, 0.13 + Math.log1p(marker.light) / 12);
                    glow(36 + Math.min(24, marker.light * 1.8), `rgba(243,163,62,${intensity})`);
                }
                if (options.layers.cloud && marker.cloud != null) {
                    glow(47, `rgba(211,226,239,${marker.cloud / 200})`);
                }
                if (options.layers.rain && (marker.rain ?? 0) > 0) {
                    glow(33, `rgba(68,155,255,${Math.min(.6, .25 + marker.rain / 10)})`);
                }
                if (options.layers.rain && marker.storm) {
                    context.beginPath();
                    context.arc(point.x, point.y, 27, 0, Math.PI * 2);
                    context.strokeStyle = '#a274fc';
                    context.lineWidth = 2;
                    context.stroke();
                }
            }
            for (const path of options.paths ?? []) {
                const points = [];
                for (const point of path.points) {
                    const next = project(point, size);
                    const prior = points.at(-1);
                    if (prior)
                        next.x += Math.round((prior.x - next.x) / size) * size;
                    points.push(next);
                }
                if (points.length < 2)
                    continue;
                const minX = Math.min(...points.map((point) => point.x));
                const maxX = Math.max(...points.map((point) => point.x));
                for (let copy = Math.ceil((left - maxX) / size); copy <= Math.floor((left + w - minX) / size); copy++) {
                    context.beginPath();
                    for (let index = 0; index < points.length; index++) {
                        const point = points[index], x = point.x + copy * size - left, y = point.y - top;
                        if (index)
                            context.lineTo(x, y);
                        else
                            context.moveTo(x, y);
                    }
                    if (path.closed) {
                        context.closePath();
                        context.fillStyle = path.className === 'partial' ? '#bba7ee25' : '#f5ac6366';
                        context.fill();
                    }
                    context.lineWidth = 2;
                    context.strokeStyle = path.className === 'track' ? '#9cf1d3' : path.className === 'partial' ? '#cab9f34a' : '#fbc382';
                    context.setLineDash(path.className === 'partial' ? [3, 5] : []);
                    if (path.className !== 'partial')
                        context.stroke();
                }
            }
        }
        keyboardFocus = document.activeElement?.dataset.pin;
        marks.replaceChildren();
        for (const marker of options.markers) {
            const point = onScreen(marker.place);
            if (point.x < 0 || point.x > w || point.y < 0 || point.y > h)
                continue;
            const pin = document.createElement('button');
            pin.type = 'button';
            pin.className = 'map-pin';
            pin.dataset.pin = marker.place.id;
            pin.style.left = point.x + 'px';
            pin.style.top = point.y + 'px';
            pin.classList.toggle('selected', marker.place.id === options.selected);
            pin.setAttribute('aria-pressed', String(marker.place.id === options.selected));
            pin.textContent = marker.place.name;
            const label = document.createElement('small');
            if (options.layers) {
                const values = [
                    options.layers.cloud ? (marker.cloud == null ? 'облака: —' : `${Math.round(marker.cloud)}% облаков`) : '',
                    options.layers.light ? (marker.light == null ? 'засветка: —' : `засветка ${marker.light.toFixed(1)}`) : '',
                    options.layers.rain ? (marker.storm ? 'гроза' : marker.rain == null ? 'осадки: —' : `${marker.rain} мм`) : '',
                ].filter(Boolean);
                label.textContent = values.join(' · ');
                pin.classList.toggle('cloudy', Boolean(options.layers.cloud && (marker.cloud ?? 0) >= 50));
                pin.classList.toggle('storm', Boolean(options.layers.rain && marker.storm));
                pin.classList.toggle('rainy', Boolean(options.layers.rain && (marker.rain ?? 0) > 0));
                if (values.length)
                    pin.append(label);
            }
            pin.addEventListener('click', () => options.onSelect?.(marker.place.id));
            marks.append(pin);
            if (keyboardFocus === marker.place.id)
                pin.focus({ preventScroll: true });
        }
    }
    function schedule() {
        if (request)
            return;
        request = requestAnimationFrame(() => { request = 0; render(); });
    }
    function shift(dx, dy) {
        const size = TILE * 2 ** options.center.zoom;
        const point = project(options.center, size);
        Object.assign(options.center, unproject(point.x - dx, point.y - dy, size));
        schedule();
    }
    function zoom(change) {
        options.center.zoom = clamp(options.center.zoom + change, 2, 16);
        schedule();
    }
    const [plus, minus, reset] = map.querySelectorAll('.map-controls button');
    plus.onclick = () => zoom(1);
    minus.onclick = () => zoom(-1);
    reset.onclick = () => { Object.assign(options.center, initial); schedule(); };
    map.addEventListener('keydown', (event) => {
        if (event.target !== map)
            return;
        const key = event.key;
        if (key === '+' || key === '=')
            zoom(1);
        else if (key === '-')
            zoom(-1);
        else if (key === 'ArrowLeft')
            shift(80, 0);
        else if (key === 'ArrowRight')
            shift(-80, 0);
        else if (key === 'ArrowUp')
            shift(0, 80);
        else if (key === 'ArrowDown')
            shift(0, -80);
        else
            return;
        event.preventDefault();
    });
    map.addEventListener('wheel', (event) => {
        event.preventDefault();
        zoom(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    map.addEventListener('pointerdown', (event) => {
        if (event.target.closest('a,button'))
            return;
        pointer.set(event.pointerId, { x: event.clientX, y: event.clientY });
        map.setPointerCapture(event.pointerId);
        if (pointer.size === 1)
            dragDistance = 0;
        if (pointer.size === 2) {
            const [a, b] = pointer.values();
            pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
            dragDistance = Infinity;
        }
    });
    map.addEventListener('pointermove', (event) => {
        const point = pointer.get(event.pointerId);
        if (!point)
            return;
        const dx = event.clientX - point.x, dy = event.clientY - point.y;
        pointer.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointer.size === 1) {
            dragDistance += Math.abs(dx) + Math.abs(dy);
            shift(dx, dy);
        }
        else if (pointer.size === 2) {
            const [a, b] = pointer.values();
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            if (distance > pinchDistance * 1.45 || distance < pinchDistance / 1.45) {
                zoom(distance > pinchDistance ? 1 : -1);
                pinchDistance = distance;
            }
        }
    });
    map.addEventListener('pointerup', (event) => {
        if (pointer.has(event.pointerId) && dragDistance < 5 && options.onPin) {
            const box = map.getBoundingClientRect();
            const size = TILE * 2 ** options.center.zoom;
            const center = project(options.center, size);
            options.onPin(unproject(center.x + event.clientX - box.left - box.width / 2, center.y + event.clientY - box.top - box.height / 2, size));
        }
        pointer.delete(event.pointerId);
    });
    map.addEventListener('pointercancel', (event) => pointer.delete(event.pointerId));
    const observer = new ResizeObserver(schedule);
    observer.observe(map);
    render();
    return () => { observer.disconnect(); cancelAnimationFrame(request); };
}
