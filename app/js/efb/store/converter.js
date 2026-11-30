/* App Store · Converter. Two fields per pair, both editable. */

const PAIRS = [
  { group: 'Weight', a: 'kg', b: 'lb', f: 2.20462 },
  { group: 'Pressure', a: 'hPa', b: 'inHg', f: 0.0295300, digits: [0, 2] },
  { group: 'Temperature', a: '°C', b: '°F', to: c => c * 9 / 5 + 32, from: f => (f - 32) * 5 / 9, digits: [1, 1] },
  { group: 'Altitude', a: 'ft', b: 'm', f: 0.3048 },
  { group: 'Distance', a: 'NM', b: 'km', f: 1.852, digits: [1, 1] },
  { group: 'Distance', a: 'NM', b: 'mi', f: 1.15078, digits: [1, 1] },
  { group: 'Speed', a: 'kt', b: 'km/h', f: 1.852 },
  { group: 'Speed', a: 'kt', b: 'm/s', f: 0.514444, digits: [0, 1] },
  { group: 'Vertical speed', a: 'fpm', b: 'm/s', f: 0.00508, digits: [0, 2] },
  { group: 'Fuel volume', a: 'L', b: 'US gal', f: 0.264172, digits: [0, 1] },
  { group: 'Fuel weight', a: 'kg', b: 'lb', f: 2.20462 },
];

export function convert(pair, value, forward = true) {
  if (!Number.isFinite(value)) return NaN;
  if (pair.to) return forward ? pair.to(value) : pair.from(value);
  return forward ? value * pair.f : value / pair.f;
}

export async function mount(root) {
  const fmt = (v, d = 0) => (Number.isFinite(v) ? (Math.round(v * 10 ** d) / 10 ** d).toString() : '');
  root.innerHTML = `<div class="sa sa-conv">
    <div class="sa-conv-grid">${PAIRS.map((p, i) => `<div class="e-card sa-pair" data-i="${i}">
      <span class="e-label">${p.group}</span>
      <label><input class="e-input" data-side="a" inputmode="decimal"><i>${p.a}</i></label>
      <span class="sa-eq">=</span>
      <label><input class="e-input" data-side="b" inputmode="decimal"><i>${p.b}</i></label>
    </div>`).join('')}
      <div class="e-card sa-pair sa-density">
        <span class="e-label">Fuel litres → kg</span>
        <label><input class="e-input" id="lit" inputmode="decimal"><i>L</i></label>
        <span class="sa-eq">×</span>
        <label><input class="e-input" id="dens" value="0.80" inputmode="decimal"><i>kg/L</i></label>
        <b id="kg" class="sa-res">—</b>
      </div>
    </div>
  </div>`;
  root.addEventListener('input', event => {
    const box = event.target.closest('[data-i]');
    if (box) {
      const p = PAIRS[Number(box.dataset.i)], side = event.target.dataset.side;
      const v = parseFloat(event.target.value.replace(',', '.'));
      const other = box.querySelector(`[data-side="${side === 'a' ? 'b' : 'a'}"]`);
      other.value = event.target.value === '' ? '' : fmt(convert(p, v, side === 'a'), (p.digits || [0, 0])[side === 'a' ? 1 : 0]);
      return;
    }
    const lit = parseFloat(root.querySelector('#lit').value), dens = parseFloat(root.querySelector('#dens').value);
    root.querySelector('#kg').textContent = Number.isFinite(lit) && Number.isFinite(dens) ? `${Math.round(lit * dens).toLocaleString()} kg` : '—';
  });
}
