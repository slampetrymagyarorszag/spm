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
