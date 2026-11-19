// Run with node tests/gantt-today.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../dist', name), 'utf8');
const source = read('china-calendar.js') + '\n' + read('workflow.js');

for (const [instant, date, kind, weekday, marker, label] of [
  ['2026-11-19T16:00:00Z', '2026-11-20', 'workday', '五', '五', '工作日'],
  ['2026-11-20T16:00:00Z', '2026-11-21', 'weekend', '六', '六', '周末'],
  ['2026-09-30T16:00:00Z', '2026-10-01', 'holiday', '四', '休', '国庆节 · 放假'],
  ['2026-10-09T16:00:00Z', '2026-10-10', 'makeup', '六', '班', '国庆节 · 调休上班']
]) {
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
  }
  const html = vm.runInNewContext(source + '\nganttView([])', {Date:Clock, esc:String, icon:()=>''});
  const tick = html.match(/<span class="gday [^"]*gtoday"[^>]*>[\s\S]*?<\/span>/g);
  assert.equal(tick?.length, 1);
  assert.ok(tick[0].includes('class="gday ' + kind + ' gtoday" aria-current="date"'));
  assert.ok(tick[0].includes('今天 · ' + date + ' 星期' + weekday + ' · ' + label));
  assert.ok(tick[0].includes('<small>' + marker + '</small>'));
  assert.ok(html.includes('今天 ' + date.slice(5).replace('-', '/') + ' 周' + weekday + ' · ' + label));
  if (date === '2026-11-20') assert.ok(html.includes('本月 21 个工作日'));
}
const todayRules = [...read('style.css').matchAll(/[^{}]*\.gtoday[^{}]*\{([^{}]*)\}/g)];
assert.ok(todayRules.length);
for (const rule of todayRules) assert.doesNotMatch(rule[1], /background/);
console.log('PASS Shanghai dates, November workdays, distinct today marker and retained holiday types');
