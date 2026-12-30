// How each table's rows in the database map to what the app uses.
// The app uses this, and so does the server when it does something for you (server/quick.js).

export const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
export const ms = (s) => (s == null ? null : Date.parse(s));

export const TABLES = {
  people: {
    toRow: (p) => ({
      id: p.id, name: p.name, role: p.role, colour: p.colour, aliases: p.aliases || [],
      good_times: p.goodTimes || [], note: p.note || null, birthday: p.birthday || null, independent: p.independent || null,
    }),
    fromRow: (r) => ({
      id: r.id, name: r.name, role: r.role, colour: r.colour, aliases: r.aliases || [], goodTimes: r.good_times || [],
      note: r.note || '', birthday: r.birthday || '', independent: !!r.independent,
    }),
  },
  events: {
    toRow: (e) => ({
      id: e.id, title: e.title, people: e.people, start_at: iso(e.start), end_at: iso(e.end), all_day: !!e.allDay,
      location: e.location || null, notes: e.notes || null, source: e.source || null, created_by: e.createdBy || null,
      repeat: e.repeat || null, repeat_until: iso(e.repeatUntil), skips: e.skips || [],
    }),
    fromRow: (r) => ({
      id: r.id, title: r.title, people: r.people, start: ms(r.start_at), end: ms(r.end_at), allDay: r.all_day,
      location: r.location || '', notes: r.notes || '', source: r.source, createdBy: r.created_by,
      repeat: r.repeat || null, repeatUntil: ms(r.repeat_until), skips: r.skips || [],
    }),
  },
  relays: {
    toRow: (x) => ({
      id: x.id, from_person: x.from, to_person: x.to, kind: x.kind, text: x.text, created_at: iso(x.created),
      not_before: iso(x.notBefore), deliver_at: iso(x.deliverAt), delivered_at: iso(x.deliveredAt), status: x.status,
      reply: x.reply || null, replied_at: iso(x.repliedAt), chases: x.chases || 0, last_nudged_at: iso(x.lastNudgedAt),
      urgent: !!x.urgent, self: !!x.self, action: x.action || null,
    }),
    fromRow: (r) => ({
      id: r.id, from: r.from_person, to: r.to_person, kind: r.kind, text: r.text, created: ms(r.created_at),
      notBefore: ms(r.not_before), deliverAt: ms(r.deliver_at), deliveredAt: ms(r.delivered_at), status: r.status,
      reply: r.reply, repliedAt: ms(r.replied_at), chases: r.chases, lastNudgedAt: ms(r.last_nudged_at), urgent: r.urgent, self: r.self, action: r.action || null,
    }),
  },
  memories: {
    toRow: (m) => ({
      id: m.id, about: m.about || 'all', text: m.text, private: !!m.private,
      owner_person: m.ownerPerson || null, source: m.source || 'user', created_at: iso(m.created),
    }),
    fromRow: (r) => ({
      id: r.id, about: r.about, text: r.text, private: r.private, ownerPerson: r.owner_person,
      source: r.source, created: ms(r.created_at),
    }),
  },
  // Shopping, meals, chores and countdowns share one flexible table.
  items: {
    toRow: (x) => {
      const { id, kind, ...data } = x;
      return { id, kind, data };
    },
    fromRow: (r) => ({ ...(r.data || {}), id: r.id, kind: r.kind }),
  },
};

export const NAMES = Object.keys(TABLES);
