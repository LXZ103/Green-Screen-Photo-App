import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
const exhibition: SeedExhibition = {
  slug: 'earth-matters',
  name: 'Earth Matters',
  short: 'Earth Matters',
  tagline: {
    en: 'One planet, and what we do with it',
    es: 'Un solo planeta y lo que hacemos con él',
  },
  description: {
    en: 'Earth Matters starts with a simple idea: the planet is one connected system, and we are part of it. Follow the threads from forest floor to open sky, see how water, weather and living things depend on each other, and notice what changes when one piece shifts.\n\nThere is no lecture here. Instead you test ideas with your own hands, weigh up everyday choices and see their effects add up. It is a hopeful visit, made for families and classes, and you leave with a few small things to try at home.',
    es: 'Earth Matters parte de una idea sencilla: el planeta es un solo sistema conectado, y nosotros somos parte de él. Sigue el hilo del suelo del bosque al cielo abierto, mira cómo el agua, el clima y los seres vivos dependen unos de otros, y observa qué cambia cuando una pieza se mueve.\n\nAquí nadie da sermones. Pones a prueba las ideas con tus propias manos, comparas decisiones de todos los días y ves cómo se suman sus efectos. Es una visita esperanzadora, pensada para familias y grupos escolares, y sales con algunas cosas pequeñas para probar en casa.',
  },
  highlights: [
    { en: 'See how water, weather and living things connect', es: 'Mira cómo se conectan el agua, el clima y los seres vivos' },
    { en: 'See how everyday choices add up across a whole planet', es: 'Mira cómo se suman las decisiones de cada día en todo un planeta' },
    { en: 'Pick up small, practical ideas to try at home', es: 'Llévate ideas pequeñas y prácticas para probar en casa' },
    { en: 'Step into a rainforest at the green-screen photo booth', es: 'Entra a una selva en la cabina de fotos con pantalla verde' },
  ],
  duration_minutes: 60,
  ages: { en: 'Best for ages 6 and up', es: 'Ideal desde los 6 años' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los niños menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'Please arrive during your 30-minute entry time. Once inside, stay as long as you like until closing.',
      es: 'Llega dentro de tu horario de entrada de 30 minutos. Una vez adentro, quédate todo lo que quieras hasta el cierre.',
    },
    {
      en: 'Show your ticket on your phone; there is no need to print it. Bring a refillable bottle for the water stations.',
      es: 'Muestra tu entrada en el teléfono; no hace falta imprimirla. Trae una botella reutilizable para las estaciones de agua.',
    },
    {
      en: 'The route is step-free and wide enough for wheelchairs and strollers, with a quiet seating area halfway round.',
      es: 'El recorrido no tiene escalones y es amplio para sillas de ruedas y cochecitos, con una zona tranquila para sentarse a mitad de camino.',
    },
  ],
  faq: [
    {
      q: { en: 'What does my entry time mean?', es: '¿Qué significa mi horario de entrada?' },
      a: {
        en: 'It is the half-hour window in which you come in. After that there is no time limit, so take the visit at your own pace.',
        es: 'Es la franja de media hora en la que ingresas. Después no hay límite de tiempo, así que recorre la exposición a tu ritmo.',
      },
    },
    {
      q: { en: 'Can I change my date or time?', es: '¿Puedo cambiar la fecha o la hora?' },
      a: {
        en: 'Yes. You can move your booking yourself up to 24 hours before your entry time, from the link in your confirmation email. For refunds, please speak to the box office team.',
        es: 'Sí. Puedes mover tu reserva por tu cuenta hasta 24 horas antes de tu horario de entrada, desde el enlace de tu correo de confirmación. Para reembolsos, habla con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'How long should we allow?', es: '¿Cuánto tiempo debemos calcular?' },
      a: {
        en: 'Plan for about an hour, and a little longer if you want to stop at the photo booth.',
        es: 'Calcula alrededor de una hora, y un poco más si quieres pasar por la cabina de fotos.',
      },
    },
  ],
  art: { hero: 'rainforest.jpg', card: 'wind-and-wildflowers.jpg', tall: 'rainforest.jpg', voucher: 'rainforest.jpg' },
  tint: '#181910',
  venue: {
    name: 'Tideline Exhibition Centre',
    city: 'Vancouver',
    region: 'British Columbia',
    country: 'CA',
    address: 'Mount Pleasant, Vancouver',
    timezone: 'America/Vancouver',
    currency: 'CAD',
    locale: 'en',
    tax: { mode: 'added', rate_bps: 500, label: { en: 'GST', es: 'GST' } },
  },
  run: {
    starts_in_days: 12,
    length_days: 140,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '21:00']],
      sat: [['10:00', '21:00']],
      sun: [['10:00', '18:00']],
    },
    slot_minutes: 30,
    slot_capacity: 60,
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
      price: 2200,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1500,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'Desde los 65 años' },
      access: 'timed',
      price: 1900,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 1800,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'timed',
      price: 7000,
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
      price: 3700,
      admits: 1,
      includes: ['photo-rainforest'],
    },
  ],
  addons: [
    {
      code: 'photo-rainforest',
      kind: 'photo_package',
      name: { en: 'Rainforest portrait', es: 'Retrato en la selva' },
      description: {
        en: 'One green-screen photo in front of a rainforest waterfall. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde frente a una cascada en plena selva. Una impresión para llevar y una copia digital por correo.',
      },
      price: 1400,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-wild-places',
      kind: 'photo_package',
      name: { en: 'Wild places photo set', es: 'Set de fotos de lugares silvestres' },
      description: {
        en: 'Three prints for the family album: in the rainforest, in the wildflower meadow, or one of each. Every photo is also sent to your email.',
        es: 'Tres impresiones para el álbum familiar: en la selva, en el prado de flores silvestres o una de cada una. Todas las fotos llegan también a tu correo.',
      },
      price: 2900,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio-planet-sounds',
      kind: 'audio_guide',
      name: { en: 'Sounds of the planet audio guide', es: 'Audioguía de los sonidos del planeta' },
      description: {
        en: 'Rain, wind, birdsong and a short story for each stop, played on your own phone. Bring headphones.',
        es: 'Lluvia, viento, cantos de aves y un relato breve para cada parada, que escuchas en tu propio teléfono. Trae audífonos.',
      },
      price: 600,
    },
    {
      code: 'seed-paper',
      kind: 'souvenir',
      name: { en: 'Wildflower seed paper', es: 'Papel de semillas de flores silvestres' },
      description: {
        en: 'A card of recycled paper with wildflower seeds pressed into it. Write a promise to the planet on it, then plant it.',
        es: 'Una tarjeta de papel reciclado con semillas de flores silvestres. Escribe en ella una promesa para el planeta y luego siémbrala.',
      },
      price: 500,
    },
  ],
  promos: [
    { code: 'MATTERS10', label: { en: 'It matters offer', es: 'Oferta porque importa' }, kind: 'percent', value: 10 },
    { code: 'MEADOW400', label: { en: 'Wildflower meadow saver', es: 'Descuento prado en flor' }, kind: 'amount', value: 400 },
  ],
  programmes: [
    {
      code: 'planet-lab',
      kind: 'school',
      name: { en: 'Measure, test, decide: a planet lab for classes', es: 'Medir, probar, decidir: laboratorio del planeta para clases' },
      description: {
        en: 'Your class works as a research team. Students collect readings, compare results and argue for the changes they would make first. Links to science, geography and social studies.',
        es: 'La clase trabaja como un equipo de investigación. Los estudiantes toman mediciones, comparan resultados y defienden los cambios que harían primero. Se relaciona con ciencias, geografía y estudios sociales.',
      },
      price_per_head: 1200,
      min_size: 15,
    },
    {
      code: 'green-team',
      kind: 'group',
      name: { en: 'Green team outing', es: 'Salida del equipo verde' },
      description: {
        en: 'For clubs, workplaces and birthday groups. Take on the challenges together, agree a shared pledge for the months ahead and see who in your group treads most lightly.',
        es: 'Para clubes, equipos de trabajo y cumpleaños. Enfrenten los desafíos juntos, acuerden un compromiso común para los próximos meses y descubran quién del grupo deja la huella más liviana.',
      },
      price_per_head: 1700,
      min_size: 12,
    },
  ],
  voucher: {
    title: { en: 'A day for the planet', es: 'Un día para el planeta' },
    blurb: {
      en: 'Give an afternoon of big ideas and small, hopeful changes. No wrapping paper needed, and they choose the day.',
      es: 'Regala una tarde de grandes ideas y cambios pequeños y esperanzadores. No necesita papel de regalo, y quien lo recibe elige el día.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
