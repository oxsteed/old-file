'use strict';

// Narrow 004010 trading-partner profile. One test interchange, one group,
// one transaction. Reject unsupported segments rather than losing qualifiers.
const {fail, code, units} = require('../warehouseCustodyInput');
const {day} = require('../warehouseClientInput');
const groups = Object.freeze({'850':'PO', '856':'SH', '940':'OW', '945':'SW'});
const check = ok => { if (!ok) fail('interchange'); };
function date(value) {
  check(/^\d{8}$/.test(value));
  return day(value.slice(0,4)+'-'+value.slice(4,6)+'-'+value.slice(6));
}
function time(value) {
  check(/^(?:[01]\d|2[0-3])[0-5]\d$/.test(value));
}
function identifier(text) {
  check(code(text) === text);
  return text;
}
function item(product, quantity, uom) {
  check(units(quantity) !== '0' && /^[A-Z0-9]{2}$/.test(uom));
  return {item:identifier(product), units:quantity, uom};
}

function parse(text) {
  check(typeof text === 'string' && text.length <= 65536 && text[105] === '~' && text.endsWith('~')
    && !/[^ -~]/.test(text));
  const data = text.slice(0,-1).split('~').map(row => row.split('*'));
  let cursor = 0;
  const take = (name, size) => {
    const row = data[cursor++];
    check(row && row[0] === name && row.length === size+1);
    return row;
  };
  const isa = take('ISA',16);
  const sender = identifier(isa[6].trimEnd()), receiver = identifier(isa[8].trimEnd());
  check(isa[1] === '00' && isa[2] === ' '.repeat(10) && isa[3] === '00' && isa[4] === isa[2]
    && isa[5] === 'ZZ' && isa[7] === 'ZZ' && isa[6].length === 15 && isa[8].length === 15
    && /^\d{6}$/.test(isa[9]) && isa[11] === 'U' && isa[12] === '00401'
    && /^\d{9}$/.test(isa[13]) && isa[14] === '0' && isa[15] === 'T' && isa[16] === ':');
  time(isa[10]);
  const gs = take('GS',8), st = take('ST',2), kind = st[1];
  check(Object.hasOwn(groups,kind) && groups[kind] === gs[1] && gs[2] === sender && gs[3] === receiver
    && gs[4].slice(2) === isa[9] && /^\d{1,9}$/.test(gs[6]) && gs[7] === 'X' && gs[8] === '004010'
    && /^\d{4,9}$/.test(st[2]));
  date(gs[4]);
  time(gs[5]);
  let reference, related = null;
  const lines = [];
  const next = name => data[cursor]?.[0] === name;
  const line = () => String(lines.length+1);
  if (kind === '850') {
    const beg = take('BEG',5);
    check(beg[1] === '00' && beg[2] === 'SA' && beg[4] === '');
    reference = identifier(beg[3]);
    date(beg[5]);
    while (next('PO1')) {
      const p = take('PO1',7);
      check(p[1] === line() && p[4] === '' && p[5] === '' && p[6] === 'VN');
      lines.push(item(p[7],p[2],p[3]));
    }
    check(take('CTT',1)[1] === String(lines.length));
  } else if (kind === '856') {
    const b = take('BSN',4);
    check(b[1] === '00');
    reference = identifier(b[2]);
    date(b[3]);
    time(b[4]);
    check(take('HL',3).join('*') === 'HL*1**S' && take('HL',3).join('*') === 'HL*2*1*O');
    related = identifier(take('PRF',1)[1]);
    while (next('HL')) {
      const h = take('HL',3), l = take('LIN',3), s = take('SN1',3);
      check(h[1] === String(lines.length+3) && h[2] === '2' && h[3] === 'I'
        && l[1] === '' && l[2] === 'VN' && s[1] === '');
      lines.push(item(l[3],s[2],s[3]));
    }
    check(take('CTT',1)[1] === String(lines.length+2));
  } else if (kind === '940') {
    const w = take('W05',2);
    check(w[1] === 'N');
    reference = identifier(w[2]);
    while (next('LX')) {
      check(take('LX',1)[1] === line());
      const p = take('W01',5);
      check(p[3] === '' && p[4] === 'VN');
      lines.push(item(p[5],p[1],p[2]));
    }
  } else {
    const w = take('W06',4);
    check(w[1] === 'F');
    related = identifier(w[2]);
    date(w[3]);
    reference = identifier(w[4]);
    while (next('LX')) {
      check(take('LX',1)[1] === line());
      const p = take('W12',8);
      check(p[1] === 'CC' && p[2] === p[3] && p[4] === '' && p[6] === '' && p[7] === 'VN');
      lines.push(item(p[8],p[3],p[5]));
    }
  }
  check(lines.length > 0 && lines.length <= 50 && new Set(lines.map(l => l.item)).size === lines.length);
  const se = take('SE',2), ge = take('GE',2), iea = take('IEA',2);
  check(cursor === data.length && se[1] === String(data.length-4) && se[2] === st[2]
    && ge[1] === '1' && ge[2] === gs[6] && iea[1] === '1' && iea[2] === isa[13]);
  return {kind, reference, related, lines, sender, receiver, interchange:isa[13], group:gs[6], transaction:st[2]};
}

module.exports = {parse, groups};
