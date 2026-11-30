// Places in an answer key where scoring could credit the wrong item. verify.js matches a report to an item when the
// reported location equals one of the item's locations (its own and its related ones) or lies inside it (after "." or
// "["), so within one key no decoy location may equal or contain an error location, or lie inside one, and no two
// errors of one kind may sit at equal or nested locations. Returns one line per problem, naming kinds and paths only.
const locs = (x) => [x.fieldRef, x.lineRef, x.relatedFieldRef, x.relatedLineRef].filter((r) => typeof r === 'string' && r);
const within = (a, b) => a === b || b.startsWith(`${a}.`) || b.startsWith(`${a}[`);
const related = (a, b) => within(a, b) || within(b, a);
const meet = (x, y) => { for (const a of locs(x)) for (const b of locs(y)) if (related(a, b)) return [a, b]; return null; };

export function collisionProblems(key) {
  const errors = key.errors || []; const decoys = key.decoys || []; const out = [];
  for (const d of decoys) for (const e of errors) {
    const m = meet(d, e); if (m) out.push(`decoy ${d.id} (${d.kind}) at ${m[0]} meets error ${e.kind} at ${m[1]}`);
  }
  errors.forEach((e, i) => errors.slice(i + 1).forEach((f) => {
    const m = e.kind === f.kind && meet(e, f); if (m) out.push(`two errors ${e.kind} at ${m[0]} and ${m[1]}`);
  }));
  return out;
}
