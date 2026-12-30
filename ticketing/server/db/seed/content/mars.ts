import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'mars',
  name: 'Destination Mars',
  short: 'Mars',
  tagline: {
    en: 'Your trip to the red planet starts here',
    es: 'Tu viaje al planeta rojo empieza aquí',
  },
  description: {
    en:
      'Mars is the next great journey, and this exhibition puts you on the crew. Find out what it takes to cross millions of miles of space, land on red dust and build a home where no one has lived before.' +
      '\n\n' +
      'Along the way you think like an engineer: what to pack, how to grow food and how to keep a crew safe and well. Allow a little over an hour, then report to the green screen for your photo at the surface base.',
    es:
      'Marte es el próximo gran viaje, y esta exposición te suma a la tripulación. Descubre qué se necesita para cruzar millones de kilómetros de espacio, aterrizar sobre polvo rojo y construir un hogar donde nadie ha vivido antes.' +
      '\n\n' +
      'En el camino piensas como ingeniero: qué empacar, cómo cultivar alimentos y cómo mantener a una tripulación sana y a salvo. Reserva algo más de una hora y, al final, preséntate en la pantalla verde para tu foto en la base de superficie.',
  },
  highlights: [
    {
      en: 'Plan a mission to Mars, from launch to landing',
      es: 'Planea una misión a Marte, del despegue al aterrizaje',
    },
    {
      en: 'Find out how a crew could live, eat and breathe on Mars',
      es: 'Descubre cómo una tripulación podría vivir y respirar en Marte',
    },
    {
      en: 'Solve the problems a real mission would face',
      es: 'Resuelve los problemas que enfrentaría una misión real',
    },
    {
      en: 'Take a crew photo at the surface base green screen',
      es: 'Tómate una foto de tripulación en la base de superficie',
    },
  ],
  duration_minutes: 75,
  ages: { en: 'Best for ages 6 and up', es: 'Ideal a partir de los 6 años' },
  good_to_know: [
    {
      en: 'Please arrive 10 minutes before your entry time.',
      es: 'Llega 10 minutos antes de tu hora de entrada.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'Strollers and wheelchairs are welcome. The whole route is step-free.',
      es: 'Los cochecitos de bebé y las sillas de ruedas son bienvenidos. Todo el recorrido es accesible, sin escalones.',
    },
    {
      en: 'Photos and videos are welcome. Please bring small bags only.',
      es: 'Puedes tomar fotos y videos. Por favor, trae solo bolsos pequeños.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I need to book a time?', es: '¿Tengo que reservar una hora?' },
      a: {
        en: 'Yes. Every ticket is for an entry time, and entry times run every 30 minutes. Once you are inside, you can stay until closing.',
        es: 'Sí. Cada entrada es para una hora concreta, con turnos cada 30 minutos. Una vez adentro, puedes quedarte hasta el cierre.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 24 hours before your entry time. After that, ask our box office team.',
        es: 'Sí. Puedes cambiarla tú mismo hasta 24 horas antes de tu hora de entrada. Después, consulta con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'Is tax included in the price?', es: '¿El precio incluye impuestos?' },
      a: {
        en: 'No. Sales tax is added at checkout, and you see the full total before you pay. There is no booking fee.',
        es: 'No. El impuesto sobre las ventas se suma al pagar, y ves el total completo antes de confirmar. No hay gastos de gestión.',
      },
    },
  ],
  art: {
    hero: 'surface-base.jpg',
    card: 'habitat.jpg',
    tall: 'surface-base.jpg',
    voucher: 'surface-base.jpg',
  },
  tint: '#3b2f27',
  venue: {
    name: 'Spoonbill Exhibition Hall',
    city: 'Houston',
    region: 'Texas',
    country: 'US',
    address: 'East Downtown, Houston',
    timezone: 'America/Chicago',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'added', rate_bps: 825, label: { en: 'sales tax', es: 'impuesto sobre las ventas' } },
  },
  run: {
    starts_in_days: 12,
    length_days: 130,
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
      price: 2400,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1700,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 2100,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 2000,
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
      price: 7700,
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
      price: 3900,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Surface base portrait', es: 'Retrato en la base de superficie' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the surface base or the habitat.',
        es: 'Una foto con pantalla verde en nuestra cabina. Recibes una impresión y una copia digital por correo electrónico. Elige la base de superficie o el hábitat.',
      },
      price: 1400,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Mission crew photo set', es: 'Set de fotos de la tripulación' },
      description: {
        en: 'Three prints for the whole crew, on the surface of Mars or inside the habitat, plus the digital copies by email.',
        es: 'Tres impresiones para toda la tripulación, en la superficie de Marte o dentro del hábitat, y las copias digitales por correo electrónico.',
      },
      price: 3200,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Mission patch', es: 'Parche de la misión' },
      description: {
        en: 'An embroidered crew patch for a jacket or a backpack. Pick it up at the shop on your way out.',
        es: 'Un parche bordado de tripulante para tu chaqueta o tu mochila. Recógelo en la tienda a la salida.',
      },
      price: 800,
    },
  ],
  promos: [
    {
      code: 'REDPLANET15',
      label: { en: 'Red planet offer', es: 'Oferta planeta rojo' },
      kind: 'percent',
      value: 15,
    },
    {
      code: 'MARSROVER5',
      label: { en: 'Rover saver', es: 'Descuento rover' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Plan a mission to Mars', es: 'Planea una misión a Marte' },
      description: {
        en: 'Your class plans a mission in teams. Students work out what to pack, how far they must travel and how to grow food on another planet. It fits well with science, math and engineering.',
        es: 'Tu grupo planea una misión por equipos. Los estudiantes calculan qué empacar, qué distancia deben recorrer y cómo cultivar alimentos en otro planeta. Encaja con ciencias, matemáticas e ingeniería.',
      },
      price_per_head: 1100,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Crew launch party', es: 'Fiesta de despegue para tu tripulación' },
      description: {
        en: 'A shared entry time for youth groups, companies and birthday crews, with a mission briefing from our team before you set off.',
        es: 'Una hora de entrada compartida para grupos juveniles, empresas y cumpleaños, con una charla de misión de nuestro equipo antes de partir.',
      },
      price_per_head: 1900,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A ticket to the red planet', es: 'Una entrada al planeta rojo' },
    blurb: {
      en: 'For anyone who has looked up and wondered. They choose the launch day.',
      es: 'Para quien alguna vez miró al cielo y se hizo preguntas. Quien lo recibe elige el día del despegue.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
