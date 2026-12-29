import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'de-extinction',
  name: 'De-Extinction',
  short: 'De-Extinction',
  tagline: {
    en: 'Lost animals, and the science that could bring them back',
    es: 'Animales extintos y la ciencia que busca su regreso',
  },
  description: {
    en:
      'Some animals are gone for good. Or are they? De-Extinction looks at species the world has lost, the reasons they disappeared, and the new science that asks whether a few of them could one day walk the earth again.' +
      '\n\n' +
      'It is a story of ice ages and faraway islands, of patient lab work and hard choices. You leave knowing more about the past, and with fresh questions about what we owe the animals that are still with us.',
    es:
      'Hay animales que desaparecieron para siempre. ¿O tal vez no? De-Extinction habla de las especies que el mundo perdió, de las razones de su desaparición y de la nueva ciencia que se pregunta si algunas podrían volver a caminar sobre la Tierra.' +
      '\n\n' +
      'Es una historia de eras de hielo e islas lejanas, de trabajo paciente en el laboratorio y de decisiones difíciles. Sales sabiendo más sobre el pasado, y con preguntas nuevas sobre lo que les debemos a los animales que todavía nos acompañan.',
  },
  highlights: [
    {
      en: 'Meet animals the world has lost, and learn why they vanished',
      es: 'Conoce animales que el mundo perdió y por qué desaparecieron',
    },
    {
      en: 'See how scientists study what extinct species left behind',
      es: 'Mira cómo la ciencia estudia lo que dejaron las especies extintas',
    },
    {
      en: 'Weigh the big question: should we bring a species back?',
      es: 'Piensa en la gran pregunta: ¿debemos revivir una especie?',
    },
    {
      en: 'Stand beside a mammoth herd in the green-screen photo booth',
      es: 'Párate junto a una manada de mamuts en la cabina de fotos',
    },
  ],
  duration_minutes: 60,
  ages: { en: 'Best for ages 6 and up', es: 'Ideal a partir de los 6 años' },
  good_to_know: [
    {
      en: 'Please arrive 10 minutes before your entry time. Bring your ticket on your phone or printed.',
      es: 'Llega 10 minutos antes de tu hora de entrada. Trae tu boleto en el celular o impreso.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan boleto.',
    },
    {
      en: 'Coats and backpacks go in the cloakroom by the entrance. It is free.',
      es: 'Los abrigos y las mochilas se dejan en el guardarropa junto a la entrada. Es gratis.',
    },
    {
      en: 'The hall is on one level, with step-free access and seats along the route.',
      es: 'La sala está en un solo nivel, con acceso sin escalones y asientos a lo largo del recorrido.',
    },
  ],
  faq: [
    {
      q: { en: 'Is it suitable for young children?', es: '¿Es adecuada para niños pequeños?' },
      a: {
        en: 'Yes, with an adult. The ideas are big, so it works best from about age 6. Younger children are welcome, and those under 4 come in free.',
        es: 'Sí, acompañados de un adulto. Las ideas son grandes, así que se disfruta más a partir de los 6 años. Los más pequeños son bienvenidos, y los menores de 4 entran gratis.',
      },
    },
    {
      q: { en: 'How long does a visit take?', es: '¿Cuánto dura la visita?' },
      a: {
        en: 'About an hour. There is no rush once you are inside.',
        es: 'Cerca de una hora. Una vez adentro, no hay prisa.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 24 hours before your entry time. After that, ask our box office team.',
        es: 'Sí. Puedes cambiarla por tu cuenta hasta 24 horas antes de tu hora de entrada. Después, consulta con el equipo de taquilla.',
      },
    },
  ],
  art: {
    hero: 'mammoth-steppe.jpg',
    card: 'dodo-shore.jpg',
    tall: 'mammoth-steppe.jpg',
    voucher: 'mammoth-steppe.jpg',
  },
  tint: '#2e3031',
  venue: {
    name: 'Canalside Exhibition Hall',
    city: 'Berlin',
    country: 'DE',
    address: 'Kreuzberg, Berlin',
    timezone: 'Europe/Berlin',
    currency: 'EUR',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 700, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: 16,
    length_days: 140,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '20:00']],
      sat: [['10:00', '20:00']],
      sun: [['10:00', '18:00']],
    },
    slot_minutes: 30,
    slot_capacity: 50,
    last_entry_minutes: 60,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 1700,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1200,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 1500,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 1400,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: {
        en: 'Four people: at least one child and no more than two adults',
        es: 'Cuatro personas: al menos un niño y no más de dos adultos',
      },
      access: 'timed',
      price: 5400,
      admits: 4,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Go straight to the front of the line at your entry time.',
        es: 'Pasa directo al frente de la fila a tu hora de entrada.',
      },
      access: 'timed',
      price: 2600,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Mammoth steppe portrait', es: 'Retrato en la estepa de los mamuts' },
      description: {
        en: 'One green-screen photo at our booth, on the open steppe with a herd of mammoths behind you. You get one print and a digital copy by email. You can choose the dodo shore instead.',
        es: 'Una foto con pantalla verde en nuestra cabina, en la estepa abierta y con una manada de mamuts detrás de ti. Recibes una impresión y una copia digital por correo electrónico. Si prefieres, elige la costa de los dodos.',
      },
      price: 800,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Lost worlds photo set', es: 'Set de fotos Mundos perdidos' },
      description: {
        en: 'Three prints for the whole family, on the mammoth steppe, the dodo shore or both, plus the digital copies by email.',
        es: 'Tres impresiones para toda la familia, en la estepa de los mamuts, en la costa de los dodos o en ambas, y las copias digitales por correo electrónico.',
      },
      price: 1800,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Field notes audio guide', es: 'Audioguía Notas de campo' },
      description: {
        en: 'Short stories for each part of the route, told the way a naturalist reads from a field notebook. It plays on your own phone, so bring headphones.',
        es: 'Relatos breves para cada parte del recorrido, contados como los leería un naturalista en su cuaderno de campo. Se escucha en tu propio celular. Trae audífonos.',
      },
      price: 400,
    },
    {
      code: 'workshop',
      kind: 'experience',
      name: { en: 'Cast your own fossil', es: 'Haz tu propio fósil' },
      description: {
        en: 'A 20-minute workshop at the craft table. Press a shape into plaster, let it set while you visit, and take your fossil cast home.',
        es: 'Un taller de 20 minutos en la mesa de manualidades. Marca una forma en yeso, déjala secar mientras recorres la exposición y llévate tu fósil a casa.',
      },
      price: 600,
    },
  ],
  promos: [
    {
      code: 'REVIVE15',
      label: { en: 'Revival offer', es: 'Oferta del regreso' },
      kind: 'percent',
      value: 15,
    },
    {
      code: 'MAMMOTH3',
      label: { en: 'Mammoth saver', es: 'Descuento mamut' },
      kind: 'amount',
      value: 300,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Trace a lost species', es: 'Sigue el rastro de una especie perdida' },
      description: {
        en: 'Each team follows one lost animal through the exhibition, from its habitat to the reasons it vanished, and reports back to the class. It fits well with biology, geography and ethics. Teachers get notes before the visit.',
        es: 'Cada equipo sigue a un animal perdido por la exposición, desde su hábitat hasta las razones de su desaparición, y luego lo presenta al grupo. Encaja con biología, geografía y ética. Los docentes reciben una guía antes de la visita.',
      },
      price_per_head: 1000,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Ice age outing', es: 'Salida a la era de hielo' },
      description: {
        en: 'A shared entry time for your club, company or birthday party, with a welcome from our team before you step back in time.',
        es: 'Una hora de entrada compartida para tu club, empresa o fiesta de cumpleaños, con una bienvenida de nuestro equipo antes de viajar al pasado.',
      },
      price_per_head: 1400,
      min_size: 12,
    },
  ],
  voucher: {
    title: { en: 'A walk with mammoths', es: 'Un paseo entre mamuts' },
    blurb: {
      en: 'Give someone a morning among lost animals, and let them pick the day.',
      es: 'Regala una mañana entre animales perdidos. Quien lo recibe elige el día.',
    },
    amounts: [2000, 4000, 6000, 10000],
  },
}

export default exhibition
