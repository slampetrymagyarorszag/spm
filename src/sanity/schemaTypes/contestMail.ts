import { defineField, defineType } from 'sanity';

// A contest@ címre érkezett, lemondásnak vagy jelentkezésnek tűnő levelek. A levél szövegét
// nem tároljuk (az adatkészlet nyilvános), csak a feladót, az időpontot és a Gmail-linket.
export const contestMail = defineType({
  name: 'contestMail',
  title: 'Contest-levél',
  type: 'document',
  readOnly: true,
  fields: [
    defineField({ name: 'receivedAt', title: 'Érkezett', type: 'datetime' }),
    defineField({ name: 'fromEmail', title: 'Feladó', type: 'string' }),
    defineField({ name: 'fromName', title: 'Feladó neve', type: 'string' }),
    defineField({
      name: 'intent', title: 'Mire utal', type: 'string',
      options: { list: [{ title: 'Lemondás', value: 'cancel' }, { title: 'Jelentkezés', value: 'register' }] },
    }),
    defineField({
      name: 'action', title: 'Mi történt', type: 'string',
      options: { list: [{ title: 'Automatikusan lemondva', value: 'auto-cancelled' }, { title: 'Ellenőrizendő', value: 'review' }] },
    }),
    defineField({ name: 'club', title: 'Klub', type: 'string' }),
    defineField({ name: 'threadUrl', title: 'Levél a Gmailben', type: 'url' }),
    defineField({ name: 'handled', title: 'Elintézve', type: 'boolean', readOnly: false }),
    defineField({ name: 'handledBy', title: 'Ki intézte', type: 'string' }),
  ],
  orderings: [{ title: 'Legújabb', name: 'newest', by: [{ field: 'receivedAt', direction: 'desc' }] }],
  preview: {
    select: { fromEmail: 'fromEmail', fromName: 'fromName', intent: 'intent', action: 'action', handled: 'handled', receivedAt: 'receivedAt' },
    prepare: ({ fromEmail, fromName, intent, action, handled, receivedAt }: any) => ({
      title: `${handled ? '✅' : '📩'} ${fromName || fromEmail || 'Ismeretlen feladó'}`,
      subtitle: [
        intent === 'cancel' ? 'Lemondás' : 'Jelentkezés',
        action === 'auto-cancelled' ? 'automatikusan rögzítve' : 'ellenőrizendő',
        receivedAt ? new Date(receivedAt).toLocaleString('hu-HU') : '',
      ].filter(Boolean).join(' · '),
    }),
  },
});
