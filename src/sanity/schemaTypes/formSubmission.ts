import { defineField, defineType } from 'sanity';

// Egységes jelentkezés-napló: a havi klub és az országos bajnokság jelentkezései
// ide is bekerülnek (az emailen felül), időbélyeggel — így időrendben átláthatók és
// egy gombbal CSV/Excel formátumban exportálhatók (Studio → „Jelentkezések export”).
export const formSubmission = defineType({
  name: 'formSubmission',
  title: 'Jelentkezés',
  type: 'document',
  readOnly: true,
  fields: [
    defineField({
      name: 'kind', title: 'Típus', type: 'string',
      options: { list: [
        { title: 'Havi klub', value: 'havi-klub' },
        { title: 'Országos bajnokság', value: 'bajnoksag' },
      ] },
    }),
    defineField({ name: 'submittedAt', title: 'Beküldve', type: 'datetime' }),
    defineField({ name: 'name', title: 'Név', type: 'string' }),
    defineField({ name: 'email', title: 'Email', type: 'string' }),
    defineField({ name: 'stageName', title: 'Művésznév', type: 'string' }),
    defineField({ name: 'entryType', title: 'Jelentkezés típusa (verseny/open mic)', type: 'string' }),
    defineField({ name: 'contextLabel', title: 'Mire jelentkezett (hónap / esemény)', type: 'string' }),
    defineField({ name: 'achievements', title: 'Eddigi eredmények', type: 'text', rows: 3 }),
    defineField({
      name: 'availableDays',
      title: 'Megfelelő napok',
      description: 'Amelyik előválogató napokat a jelentkező megjelölte.',
      type: 'array',
      of: [{ type: 'string' }],
      options: { layout: 'tags' },
    }),
    defineField({ name: 'note', title: 'Megjegyzés a jelentkezőtől', type: 'text', rows: 3 }),
    defineField({ name: 'unavailableDay', title: 'Nem megfelelő nap', type: 'text', rows: 2 }),
    // A „Beléptetés” eszköz tölti ki a havi klub estéjén.
    defineField({
      name: 'attendance', title: 'Részvétel (beléptetés)', type: 'string',
      options: { list: [
        { title: 'Megérkezett', value: 'arrived' },
        { title: 'Lemondta', value: 'cancelled' },
        { title: 'Nem jött el (nem mondta le)', value: 'noShow' },
      ] },
    }),
    defineField({ name: 'attendanceAt', title: 'Részvétel rögzítve', type: 'datetime' }),
    defineField({ name: 'attendanceBy', title: 'Ki rögzítette', type: 'string' }),
    // Havi klub: helyek, várólista, lemondás (a jelentkezés és a lemondó link tölti ki).
    defineField({
      name: 'initialStatus', title: 'Státusz a jelentkezéskor', type: 'string',
      options: { list: [
        { title: 'Versenyző', value: 'contestant' },
        { title: 'Open mic', value: 'openmic' },
        { title: 'Várólista', value: 'waitlist' },
        { title: 'Felfüggesztve (előző klub miatt)', value: 'suspended' },
      ] },
    }),
    defineField({ name: 'promotedAt', title: 'Várólistáról bekerült', type: 'datetime' }),
    defineField({ name: 'cancelledAt', title: 'Lemondás időpontja', type: 'datetime' }),
    defineField({
      name: 'cancelChannel', title: 'Lemondás módja', type: 'string',
      options: { list: [
        { title: 'Lemondó link', value: 'link' },
        { title: 'Email a contest@ címre', value: 'email' },
        { title: 'Kézzel (beléptető)', value: 'manual' },
      ] },
    }),
    defineField({ name: 'lateCancel', title: 'Határidő után mondta le', type: 'boolean' }),
    defineField({
      name: 'penaltyReason', title: 'Felfüggesztés oka', type: 'string',
      options: { list: [
        { title: 'Az előző klubon határidő után mondta le', value: 'lateCancel' },
        { title: 'Az előző klubon nem jött el', value: 'noShow' },
      ] },
    }),
    defineField({ name: 'penaltyClub', title: 'Melyik klub miatt', type: 'string' }),
    defineField({ name: 'penaltyWaivedAt', title: 'Felfüggesztés feloldva', type: 'datetime' }),
    defineField({ name: 'clubStartsAt', title: 'Klubest kezdete', type: 'datetime' }),
    defineField({ name: 'contestantLimit', title: 'Versenyzői helyek', type: 'number' }),
    defineField({ name: 'openMicLimit', title: 'Open mic helyek', type: 'number' }),
  ],
  orderings: [{ title: 'Legújabb', name: 'newest', by: [{ field: 'submittedAt', direction: 'desc' }] }],
  preview: {
    select: { name: 'name', stageName: 'stageName', kind: 'kind', submittedAt: 'submittedAt', context: 'contextLabel', attendance: 'attendance' },
    prepare: ({ name, stageName, kind, submittedAt, context, attendance }: any) => ({
      title: (attendance === 'arrived' ? '✅ ' : attendance === 'noShow' ? '❌ ' : attendance === 'cancelled' ? '↩️ ' : '') + (name || stageName || 'Jelentkezés'),
      subtitle:
        (kind === 'bajnoksag' ? '🏆 Bajnokság' : '🎤 Havi klub') +
        (context ? ` · ${context}` : '') +
        (submittedAt ? ` · ${new Date(submittedAt).toLocaleString('hu-HU')}` : ''),
    }),
  },
});
