// When to bring something up again. The app and the server follow the same rules.

const HOUR = 3600e3;

// To-dos keep coming back until they're done. Questions are asked again twice
// at most, and not once the thing they were about has been and gone.
export const canChase = (r, now) => r.status === 'delivered'
  && (r.kind === 'remind' || (r.kind === 'ask' && r.chases < 2 && !(r.action?.start && r.action.start <= now)));

export function chaseGap(r) {
  if (r.kind === 'ask') return (r.action ? 4 : 20) * HOUR;
  // Three hours at first, then only once a day so it never becomes nagging.
  return (r.chases < 3 ? 3 : 20) * HOUR;
}

// "Yes, but..." isn't a plain yes, so that's left for the two of them to sort out.
export const isYes = (reply) => /^(yes|yeah|yep|yup|sure|ok|okay|of course|no problem|no worries|will do|happy to|can do|fine)\b/i.test((reply || '').trim())
  && !/\b(but|unless|if|not|can['’]?t|cannot|won['’]?t|except|instead|late|later)\b/i.test(reply);
