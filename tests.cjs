// Rule tests for the engine embedded in index.html.
// Run: node tests.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const m = html.match(/\/\*ENGINE-START\*\/([\s\S]*?)\/\*ENGINE-END\*\//);
if (!m) throw new Error('engine block not found');
const mod = { exports: {} };
new Function('module', m[1])(mod);
const VE = mod.exports;

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n    ' + e.message); }
}

console.log('Predicted body weight');
t('male 170 cm = 66.0 kg', () => assert.equal(VE.pbw('m', 170), 66));
t('female 160 cm = 52.4 kg', () => assert.equal(VE.pbw('f', 160), 52.4));
t('height out of range → null', () => assert.equal(VE.pbw('m', 300), null));
t('missing sex → null', () => assert.equal(VE.pbw('', 170), null));

console.log('Initial settings');
t('ARDS: 6 mL/kg, rounded to 10 mL (66 kg → 400)', () => assert.equal(VE.initial({ pheno: 'ards', sex: 'm', height: 170 }).vt, 400));
t('no height → VT null + missing message', () => {
  const r = VE.initial({ pheno: 'general', sex: 'm', height: '' });
  assert.equal(r.vt, null); assert.ok(r.missing.length);
});
t('metabolic acidosis: Winter formula 1.5×10+8 = 23', () => assert.equal(VE.initial({ pheno: 'metabolic', sex: 'm', height: 170, hco3: 10 }).expPaco2, 23));
t('metabolic acidosis HCO3 5 → expected PaCO2 < 20 warning', () => {
  const r = VE.initial({ pheno: 'metabolic', sex: 'm', height: 170, hco3: 5 });
  assert.ok(r.cautions.some(c => c[0] === 'stop'));
});
t('shock adds hemodynamic caution', () => assert.ok(VE.initial({ pheno: 'general', sex: 'f', height: 160, shock: true }).cautions.length >= 1));
t('COPD baseline PaCO2 replaces target', () => assert.ok(VE.initial({ pheno: 'copd', sex: 'm', height: 170, base: 58 }).targets[1].includes('58')));
t('every phenotype VT within 4–8 mL/kg', () => Object.entries(VE.PHENO).forEach(([k, d]) => assert.ok(d.vtKg >= 4 && d.vtKg <= 8, k)));

console.log('ARDS definition (2024 global)');
const base = { setting: 'inv', c1: true, c2: true, c3: true, peep: 8 };
t('P/F 250 intubated → mild', () => assert.equal(VE.ardsDef({ ...base, pao2: 100, fio2: 0.4 }).severity, 'mild'));
t('P/F 150 → moderate', () => assert.equal(VE.ardsDef({ ...base, pao2: 75, fio2: 0.5 }).severity, 'moderate'));
t('P/F 100 → severe (≤100)', () => assert.equal(VE.ardsDef({ ...base, pao2: 60, fio2: 0.6 }).severity, 'severe'));
t('P/F 300 → mild (≤300)', () => assert.equal(VE.ardsDef({ ...base, pao2: 90, fio2: 0.3 }).severity, 'mild'));
t('P/F 310 → not ARDS', () => assert.equal(VE.ardsDef({ ...base, pao2: 93, fio2: 0.3 }).met, false));
t('S/F used when no PaO2: 92/0.6 = 153 → moderate', () => {
  const r = VE.ardsDef({ ...base, spo2: 92, fio2: 0.6 });
  assert.equal(r.basis, 'S/F'); assert.equal(r.severity, 'moderate');
});
t('S/F 148 → severe', () => assert.equal(VE.ardsDef({ ...base, spo2: 74, fio2: 0.5 }).severity, 'severe'));
t('SpO2 98% → S/F invalid', () => assert.equal(VE.ardsDef({ ...base, spo2: 98, fio2: 0.5 }).sf, null));
t('missing imaging criterion → not met', () => assert.equal(VE.ardsDef({ ...base, c2: false, pao2: 60, fio2: 0.6 }).met, false));
t('non-intubated on HFNC, S/F 300 → ARDS, ungraded', () => {
  const r = VE.ardsDef({ setting: 'non', support: 'hfnc', c1: true, c2: true, c3: true, spo2: 90, fio2: 0.3 });
  assert.equal(r.met, true); assert.equal(r.severity, 'nonintubated');
});
t('non-intubated on plain O2 → not met', () => assert.equal(VE.ardsDef({ setting: 'non', support: 'none', c1: true, c2: true, c3: true, spo2: 90, fio2: 0.4 }).met, false));
t('Berlin needs PEEP ≥ 5', () => assert.equal(VE.ardsDef({ ...base, peep: 3, pao2: 60, fio2: 0.6 }).berlin, 'nopeep'));

console.log('ARDSNet PEEP/FiO2 tables');
t('lower 0.5 → 8–10', () => assert.deepEqual([VE.peepFor(0.5, 'lower').lo, VE.peepFor(0.5, 'lower').hi], [8, 10]));
t('lower 0.7 → 10–14', () => assert.deepEqual([VE.peepFor(0.7, 'lower').lo, VE.peepFor(0.7, 'lower').hi], [10, 14]));
t('lower 1.0 → 18–24', () => assert.deepEqual([VE.peepFor(1, 'lower').lo, VE.peepFor(1, 'lower').hi], [18, 24]));
t('lower 0.45 rounds up to 0.5 row', () => assert.equal(VE.peepFor(0.45, 'lower').fio2, 0.5));
t('lower 0.25 uses 0.3 row → 5', () => assert.equal(VE.peepFor(0.25, 'lower').lo, 5));
t('higher 0.3 → 5–14', () => assert.deepEqual([VE.peepFor(0.3, 'higher').lo, VE.peepFor(0.3, 'higher').hi], [5, 14]));
t('higher 0.6 → 20', () => assert.deepEqual([VE.peepFor(0.6, 'higher').lo, VE.peepFor(0.6, 'higher').hi], [20, 20]));
t('higher 0.8 → 20–22', () => assert.deepEqual([VE.peepFor(0.8, 'higher').lo, VE.peepFor(0.8, 'higher').hi], [20, 22]));
t('FiO2 entered as 60 (percent) → null', () => assert.equal(VE.peepFor(60, 'lower'), null));

console.log('ARDSNet VT / Pplat / pH');
const w = 66;
t('Pplat 32 at 7.6 mL/kg → reduce 1 mL/kg (→ 440 mL)', () => assert.equal(VE.ardsnet({ pbw: w, vt: 500, pplat: 32, peep: 10 }).newVt, 440));
t('Pplat 32 at 4 mL/kg → no further reduction', () => {
  const r = VE.ardsnet({ pbw: w, vt: 264, pplat: 32, peep: 10 });
  assert.equal(r.newVt, null); assert.ok(r.acts.some(a => a[0] === 'stop'));
});
t('VT 8 mL/kg, Pplat ok → step down toward 6', () => assert.equal(VE.ardsnet({ pbw: w, vt: 528, pplat: 26, peep: 10 }).newVt, 460));
t('Pplat 22 at 5 mL/kg → may increase to 6', () => assert.equal(VE.ardsnet({ pbw: w, vt: 330, pplat: 22, peep: 8 }).newVt, 400));
t('pH 7.10 → RR 35', () => assert.equal(VE.ardsnet({ pbw: w, vt: 400, pplat: 25, peep: 10, ph: 7.10, rr: 24 }).newRr, 35));
t('pH 7.25 with PaCO2 55 RR 20 → RR rises but ≤ 35', () => {
  const r = VE.ardsnet({ pbw: w, vt: 400, pplat: 25, peep: 10, ph: 7.25, rr: 20, paco2: 55 });
  assert.ok(r.newRr > 20 && r.newRr <= 35);
});
t('driving pressure 18 flagged', () => assert.ok(VE.ardsnet({ pbw: w, vt: 400, pplat: 28, peep: 10 }).acts.some(a => a[1].includes('驅動壓'))));

console.log('Obstructive');
t('RR 18, VT 480, flow 50 → Ti 0.58, Te 2.75, I:E ~1:4.7', () => {
  const r = VE.obstructive({ kind: 'copd', rr: 18, vt: 480, flow: 50 });
  assert.equal(r.ti, 0.58); assert.equal(r.te, 2.75); assert.equal(r.ie, 4.7);
});
t('RR 30, VT 500, flow 40 → I:E < 1:2 stop', () => assert.ok(VE.obstructive({ kind: 'copd', rr: 30, vt: 500, flow: 40 }).alerts.some(a => a[0] === 'stop')));
t('auto-PEEP = total − set', () => assert.equal(VE.obstructive({ kind: 'copd', peep: 5, tpeep: 12 }).autoPeep, 7));
t('COPD triggering with auto-PEEP 10 → external PEEP 8', () => assert.ok(VE.obstructive({ kind: 'copd', peep: 5, tpeep: 15, trig: true }).actions.some(a => a[1].includes('8 cmH₂O'))));
t('asthma triggering → no external PEEP recommendation', () => assert.ok(!VE.obstructive({ kind: 'asthma', peep: 0, tpeep: 10, trig: true }).actions.some(a => a[1].startsWith('外加 PEEP'))));
t('hypotension → disconnect first', () => assert.equal(VE.obstructive({ kind: 'asthma', hypo: true }).actions[0][1], '先斷開呼吸器 30–60 秒'));

console.log('Mechanics');
const mk = VE.mechanics({ pbw: 66, rr: 16, vt: 450, ph: 7.28, paco2: 55, pao2: 68, fio2: 0.5, spo2: 93, ppeak: 30, pplat: 24, peep: 8, flow: 60, mpaw: 14 });
t('ΔP = 16', () => assert.equal(mk.dp, 16));
t('Cstat = 450/16 ≈ 28', () => assert.equal(mk.cstat, 28));
t('Raw = 6 / 1 L/s = 6', () => assert.equal(mk.raw, 6));
t('MP = 0.098×16×0.45×(30−8) = 15.5', () => assert.equal(mk.mp, 15.5));
t('VR = 7.2 L × 55 / (66×100×37.5) = 1.6', () => assert.equal(mk.vr, 1.6));
t('OI = 0.5×100×14/68 = 10.3', () => assert.equal(mk.oi, 10.3));
t('P/F = 136', () => assert.equal(mk.pf, 136));

console.log('ABG adjustment');
t('PaCO2 55 → 40 at RR 16 → RR 22', () => assert.equal(VE.abgAdjust({ pbw: 66, rr: 16, vt: 450, paco2: 55, target: 40 }).newRr, 22));
t('RR > 35 needed → capped at 35 with warning', () => {
  const r = VE.abgAdjust({ pbw: 66, rr: 30, vt: 400, paco2: 70, target: 40 });
  assert.equal(r.newRr, 35); assert.ok(r.vent[0][1].includes('超過 35'));
});
t('low PaCO2 with acidemia → do not reduce MV', () => assert.ok(VE.abgAdjust({ pbw: 66, rr: 28, vt: 500, paco2: 20, target: 40, ph: 7.15 }).vent.some(a => a[0] === 'stop')));
t('SpO2 below target with FiO2 0.7 → PEEP first', () => assert.ok(VE.abgAdjust({ spo2: 86, fio2: 0.7, otgt: 'ards' }).oxy[0][2].includes('PEEP')));
t('SpO2 above target → wean FiO2', () => assert.ok(VE.abgAdjust({ spo2: 99, fio2: 0.6, otgt: 'std' }).oxy[0][2].includes('先降 FiO₂')));
t('HCO3 from pH 7.40 / PaCO2 40 ≈ 24', () => assert.ok(Math.abs(VE.hco3Of(7.4, 40) - 24.4) < 0.3));

console.log('Pressure pattern');
t('Ppeak 45, Pplat 23, PEEP 8 → resistive', () => assert.equal(VE.pressure({ ppeak: 45, pplat: 23, peep: 8 }).pattern, 'resistive'));
t('Ppeak 38, Pplat 34 → elastic', () => assert.equal(VE.pressure({ ppeak: 38, pplat: 34, peep: 10 }).pattern, 'elastic'));
t('Ppeak 50, Pplat 35 → both', () => assert.equal(VE.pressure({ ppeak: 50, pplat: 35, peep: 10 }).pattern, 'both'));
t('no Pplat → noplat', () => assert.equal(VE.pressure({ ppeak: 40 }).pattern, 'noplat'));
t('Pplat > Ppeak → invalid', () => assert.equal(VE.pressure({ ppeak: 20, pplat: 25 }).pattern, 'invalid'));
t('driving pressure uses total PEEP when given', () => assert.equal(VE.pressure({ ppeak: 30, pplat: 25, peep: 5, tpeep: 12 }).dp, 13));

console.log('Teaching content');
const tm = html.match(/\/\*CASES-START\*\/([\s\S]*?)\/\*CASES-END\*\/[\s\S]*?\/\*QUIZ-START\*\/([\s\S]*?)\/\*QUIZ-END\*\/[\s\S]*?\/\*MAP-START\*\/([\s\S]*?)\/\*MAP-END\*\//);
if (!tm) throw new Error('teaching blocks not found');
const { VCASES, VQUIZ, VMAP } = new Function(tm[1] + tm[2] + tm[3] + 'return { VCASES, VQUIZ, VMAP };')();
const caseText = id => { const c = VCASES.find(x => x.id === id); return [c.who, ...c.steps.flat(), ...c.tiles.map(x => x.join(' '))].join(' '); };
const has = (id, ...parts) => parts.forEach(p => assert.ok(caseText(id).includes(String(p)), id + ' missing ' + p));
const phOf = (h, c) => 6.1 + Math.log10(h / (0.0307 * c));
t('6 cases with unique ids, steps, traps and tool load', () => {
  assert.equal(VCASES.length, 6);
  assert.equal(new Set(VCASES.map(c => c.id)).size, 6);
  VCASES.forEach(c => { assert.ok(c.steps.length >= 5, c.id); assert.ok(c.trap.length >= 2, c.id); assert.ok(c.load.length >= 1, c.id); });
});
t('load targets exist as panes and inputs are in range', () => VCASES.forEach(c => c.load.forEach(l => {
  assert.ok(html.includes(`id="${l.tab}" role="tabpanel"`), l.tab);
  assert.ok(VE.pbw(l.sex, l.height));
})));
t('case 1 ARDS', () => {
  const w = VE.pbw('f', 155); assert.equal(w, 47.9); has('ards', w);
  const d = VE.ardsDef({ setting: 'inv', pao2: 64, fio2: 0.8, spo2: 90, peep: 10, c1: 1, c2: 1, c3: 1 });
  assert.equal(d.pf, 80); assert.equal(d.severity, 'severe'); assert.equal(d.berlin, 'severe');
  const n = VE.ardsnet({ pbw: w, vt: 480, pplat: 35, peep: 10, rr: 22, ph: 7.26, paco2: 58 });
  assert.equal(n.vtkg, 10); assert.equal(n.dp, 25); assert.equal(n.newRr, 26);
  // Pplat falls as VT comes down; at 330 mL it is ≤ 30, so the last step stops at 6 mL/kg.
  const seq = [480]; [35, 33, 31, 30].forEach(pl => seq.push(VE.ardsnet({ pbw: w, vt: seq[seq.length - 1], pplat: pl, peep: 10 }).newVt));
  assert.equal(seq.join(' → '), '480 → 430 → 380 → 330 → 290'); has('ards', seq.join(' → '));
  assert.equal(VE.peepFor(0.8, 'lower').lo, 14); assert.deepEqual([VE.peepFor(0.8, 'higher').lo, VE.peepFor(0.8, 'higher').hi], [20, 22]);
  const n2 = VE.ardsnet({ pbw: w, vt: 290, pplat: 29, peep: 14, rr: 34, ph: 7.24, paco2: 62 });
  assert.equal(n2.dp, 15); assert.equal(n2.newRr, 35); assert.equal(n2.newVt, null);
  assert.equal(VE.mechanics({ vt: 290, pplat: 29, peep: 14 }).cstat, 19); has('ards', 'Cstat 19');
});
t('case 2 COPD', () => {
  const r = VE.obstructive({ kind: 'copd', rr: 24, vt: 500, flow: 45, peep: 5, tpeep: 15, ppeak: 44, pplat: 28, hypo: true });
  assert.equal(r.ti, 0.67); assert.equal(r.te, 1.83); assert.equal(r.ie, 2.7); assert.equal(r.autoPeep, 10);
  assert.equal(r.actions[0][1], '先斷開呼吸器 30–60 秒'); assert.deepEqual([r.rrGain.rr, r.rrGain.te, r.flowGain.te], [20, 2.33, 2.12]);
  has('copd', '1.83', '1:2.7', 'Te 2.33', 'Te 2.12');
  const r2 = VE.obstructive({ kind: 'copd', rr: 14, vt: 420, flow: 70, peep: 5, tpeep: 8 });
  assert.equal(r2.te, 3.93); assert.equal(r2.autoPeep, 3); has('copd', 'Te 3.93');
  assert.equal(Math.round(420 / VE.pbw('m', 168) * 10) / 10, 6.5);
  const a = VE.abgAdjust({ pbw: 64.2, rr: 24, vt: 500, paco2: 78, target: 58, obstructive: true });
  assert.equal(a.newRr, 32); assert.ok(a.vent.some(x => x[1] === '阻塞性病人'));
  assert.ok(VE.obstructive({ kind: 'copd', rr: 14, vt: 420, flow: 70, peep: 5, tpeep: 12, trig: true }).actions.some(x => x[1] === '外加 PEEP 約 6 cmH₂O'));
});
t('case 3 asthma', () => {
  const r = VE.obstructive({ kind: 'asthma', rr: 20, vt: 400, flow: 60, peep: 5, tpeep: 20, ppeak: 68, pplat: 33, hypo: true });
  assert.deepEqual([r.ti, r.te, r.ie, r.autoPeep], [0.4, 2.6, 6.5, 15]); assert.ok(r.alerts.some(a => a[1] === 'Pplat 33'));
  assert.equal(VE.pbw('f', 162), 54.2); has('asthma', '54.2', '1:6.5');
  const r2 = VE.obstructive({ kind: 'asthma', rr: 10, vt: 330, flow: 90, peep: 5, tpeep: 9 });
  assert.deepEqual([r2.ti, r2.te, r2.autoPeep], [0.22, 5.78, 4]); has('asthma', 'Te 5.78', 'auto-PEEP 4');
  assert.equal(Math.round(330 / 54.2 * 10) / 10, 6.1);
});
t('case 4 DKA', () => {
  const r = VE.initial({ pheno: 'metabolic', sex: 'm', height: 175, hco3: 5 });
  assert.equal(r.expPaco2, 16); assert.equal(r.vt, 560); assert.ok(r.cautions.some(c => c[0] === 'stop'));
  const c1 = 20 * 24.7 / 8; assert.equal(Math.round(c1), 62); assert.equal(Math.round(phOf(5, c1) * 100) / 100, 6.52); has('dka', '≈ 62', '6.52');
  const mv = 0.56 * 35; assert.equal(Math.round(mv * 10) / 10, 19.6); const c2 = 20 * 24.7 / mv;
  assert.equal(Math.round(c2), 25); assert.equal(Math.round(phOf(5, c2) * 100) / 100, 6.91); has('dka', '19.6', '6.91');
  const a = VE.abgAdjust({ pbw: 70.6, rr: 32, vt: 560, paco2: 20, target: 40, ph: 6.98 });
  assert.equal(a.newRr, 16); assert.ok(a.vent.some(x => x[0] === 'stop'));
  assert.ok(Math.abs(VE.hco3Of(6.98, 20) - 5) < 0.5);
});
t('case 5 TBI', () => {
  assert.equal(VE.pbw('m', 178), 73.3); assert.equal(Math.round(500 / 73.3 * 10) / 10, 6.8);
  assert.equal(VE.abgAdjust({ rr: 22, vt: 500, paco2: 28, target: 38 }).newRr, 16);
  assert.equal(VE.abgAdjust({ rr: 16, vt: 500, paco2: 38, target: 32 }).newRr, 19);
  has('tbi', 'RR 16 → 19', '≈ 16');
});
t('case 6 acute', () => {
  assert.equal(VE.pressure({ ppeak: 46, pplat: 40, peep: 10 }).pattern, 'elastic');
  assert.equal(VE.pressure({ ppeak: 46, pplat: 22, peep: 10 }).pattern, 'resistive');
  const b = VE.mechanics({ vt: 400, pplat: 21, peep: 10 }), n = VE.mechanics({ vt: 400, pplat: 40, peep: 10 }), f = VE.mechanics({ vt: 400, pplat: 22, peep: 10 });
  assert.deepEqual([b.dp, b.cstat, n.dp, n.cstat, f.dp, f.cstat], [11, 36, 30, 13, 12, 33]); has('acute', '11 → 30', '36 → 13', 'Cstat 33');
});
t('20 questions: 10 basic + 10 advanced, A–D 5 each, 4 options, sourced', () => {
  assert.equal(VQUIZ.length, 20);
  assert.equal(VQUIZ.filter(q => q.l === 'basic').length, 10); assert.equal(VQUIZ.filter(q => q.l === 'adv').length, 10);
  [0, 1, 2, 3].forEach(k => assert.equal(VQUIZ.filter(q => q.a === k).length, 5, 'answer ' + k));
  VQUIZ.forEach(q => { assert.equal(q.o.length, 4); assert.ok(q.x && q.src); });
});
const qa = i => VQUIZ[i].o[VQUIZ[i].a];
t('quiz answers match the engine', () => {
  assert.equal(VE.initial({ pheno: 'ards', sex: 'f', height: 160 }).vt, 310); assert.ok(qa(0).includes('310'));
  assert.equal(VE.ardsDef({ setting: 'inv', pao2: 75, fio2: 0.5, peep: 8, c1: 1, c2: 1, c3: 1 }).severity, 'moderate'); assert.equal(qa(1), '中度');
  assert.equal(VE.pressure({ ppeak: 45, pplat: 23, peep: 8 }).pattern, 'resistive'); assert.ok(qa(2).includes('阻力'));
  const m = VE.mechanics({ vt: 400, pplat: 28, peep: 10 }); assert.deepEqual([m.dp, m.cstat], [18, 22]); assert.equal(qa(3), '驅動壓 18、Cstat 約 22');
  const p = VE.peepFor(0.7, 'lower'); assert.equal(qa(4), `${p.lo}–${p.hi}`);
  assert.ok(VE.ardsnet({ pbw: 66, vt: 400, pplat: 26, peep: 10, rr: 20, ph: 7.25, paco2: 55 }).newRr > 20); assert.ok(qa(5).includes('上調 RR'));
  assert.equal(VE.initial({ pheno: 'metabolic', sex: 'm', height: 170, hco3: 8 }).expPaco2, 20); assert.equal(qa(7), '20 ± 2');
  const d = VE.ardsDef({ setting: 'non', support: 'hfnc', spo2: 92, fio2: 0.5, c1: 1, c2: 1, c3: 1 }); assert.deepEqual([d.met, d.severity, d.sf], [true, 'nonintubated', 184]); assert.ok(qa(10).includes('非插管'));
  const a0 = VE.mechanics({ vt: 400, pplat: 26, peep: 10 }), a1 = VE.mechanics({ vt: 400, pplat: 34, peep: 14 }); assert.deepEqual([a0.dp, a1.dp, a0.cstat, a1.cstat], [16, 20, 25, 20]); assert.ok(qa(11).includes('16 → 20'));
  const te = o => VE.obstructive({ kind: 'asthma', rr: 20, vt: 400, flow: 60, ...o }).te; assert.deepEqual([te({ flow: 100 }), te({ vt: 330 }), te({ rr: 12 })], [2.76, 2.67, 4.6]); assert.equal(qa(17), 'RR 降到 12');
  const v = VE.mechanics({ pbw: 60, rr: 30, vt: 400, paco2: 60 }); assert.equal(v.vr, 3.2); assert.ok(qa(18).startsWith('VR 3.2，死腔'));
  assert.ok(VE.ardsnet({ pbw: 60, vt: 240, pplat: 33, peep: 12 }).acts.some(a => a[2].includes('胸壁或腹內壓'))); assert.ok(qa(19).includes('胸壁'));
});
t('mind map: 6 + 6 branches, every leaf has label and text', () => {
  assert.equal(VMAP.dx.length, 6); assert.equal(VMAP.tx.length, 6);
  [...VMAP.dx, ...VMAP.tx].forEach(b => { assert.ok(b.t && b.s && b.l.length >= 4, b.t); b.l.forEach(x => assert.ok(x[0] && x[1])); });
});
t('mind map settings match PHENO', () => {
  const leaf = (t, k) => VMAP.tx.find(b => b.t === t).l.find(x => x[0] === k)[1];
  assert.ok(leaf('COPD 急性惡化', '起始').includes(VE.PHENO.copd.rrText));
  assert.ok(leaf('重度氣喘', '起始').includes(VE.PHENO.asthma.rrText));
  assert.ok(leaf('急性腦傷', '起始').includes('RR 14–18'));
});

t('tab 6 practice: answers spread over A–D, none more than 3', () => {
  const blk = html.match(/const CASES=(\[[\s\S]*?\]);\nlet qi=0/);
  const old = new Function('return ' + blk[1])();
  assert.equal(old.length, 10);
  [0, 1, 2, 3].forEach(k => { const n = old.filter(c => c.a === k).length; assert.ok(n >= 2 && n <= 3, 'answer ' + k + ': ' + n); });
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
