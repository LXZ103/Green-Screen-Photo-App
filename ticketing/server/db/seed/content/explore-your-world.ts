import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
const exhibition: SeedExhibition = {
  slug: 'explore-your-world',
  name: 'Explore Your World',
  short: 'Explore',
  tagline: {
    en: 'Chart a course for the unknown',
    es: 'Traza tu rumbo hacia lo desconocido',
  },
  description: {
    en: 'Every map began as a blank page. Explore Your World is about the urge to fill it in. Find out how explorers read the stars, plot a course and follow a hunch all the way to a discovery, on land, at sea and far below the surface.\n\nThis is a visit for curious people of every age. Try things with your own hands, ask the questions explorers ask, and see how much planning, patience and teamwork sit behind every great journey. You may leave with a few plans of your own.',
    es: 'Todo mapa empezó siendo una hoja en blanco. Explore Your World trata de las ganas de llenarla. Descubre cómo los exploradores leen las estrellas, trazan un rumbo y siguen una corazonada hasta convertirla en descubrimiento, en tierra, en el mar y muy por debajo de la superficie.\n\nEs una visita para curiosos de todas las edades. Prueba las cosas con tus propias manos, hazte las preguntas que se hacen los exploradores y descubre cuánta planificación, paciencia y trabajo en equipo hay detrás de cada gran viaje. Quizá salgas con algunos planes propios.',
  },
  highlights: [
    { en: 'See how explorers find their way with stars and maps', es: 'Mira cómo se orientan los exploradores con estrellas y mapas' },
    { en: 'Follow the clues from a first hunch to a discovery', es: 'Sigue las pistas desde la corazonada hasta el hallazgo' },
    { en: 'Learn how an expedition is planned, packed and led', es: 'Aprende cómo se planea, se equipa y se dirige una expedición' },
    { en: 'Dive to a shipwreck at the green-screen photo booth', es: 'Baja a un naufragio en la cabina de fotos con pantalla verde' },
  ],
  duration_minutes: 75,
  ages: { en: 'All ages', es: 'Para todas las edades' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los niños menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'Your ticket covers one full day. Come in whenever you like during opening hours; last entry is one hour before closing.',
      es: 'Tu entrada vale para un día completo. Entra cuando quieras dentro del horario; el último ingreso es una hora antes del cierre.',
    },
    {
      en: 'Small bags are fine. Large backpacks and luggage go in the coat check by the entrance.',
      es: 'Puedes entrar con bolsos pequeños. Las mochilas grandes y el equipaje se dejan en el guardarropa de la entrada.',
    },
    {
      en: 'The hall is on one level, with step-free access, seating along the route and accessible restrooms.',
      es: 'El recinto está en un solo nivel, con acceso sin escalones, asientos a lo largo del recorrido y baños accesibles.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I need to pick an entry time?', es: '¿Tengo que elegir una hora de entrada?' },
      a: {
        en: 'No. Explore Your World is sold by the day. Pick your date, then arrive at any point during opening hours.',
        es: 'No. Explore Your World se vende por día. Elige tu fecha y llega en cualquier momento dentro del horario.',
      },
    },
    {
      q: { en: 'Can I move my visit to another day?', es: '¿Puedo pasar mi visita a otro día?' },
      a: {
        en: 'Yes. Use the link in your confirmation email to pick a new date, up to 24 hours before your visit. Refunds are handled by the box office team.',
        es: 'Sí. Usa el enlace de tu correo de confirmación para elegir otra fecha, hasta 24 horas antes de la visita. Los reembolsos los gestiona el equipo de taquilla.',
      },
    },
    {
      q: { en: 'How do the photo packages work?', es: '¿Cómo funcionan los paquetes de fotos?' },
      a: {
        en: 'Add one when you book, or buy it at the box office. Show your ticket at the photo booth and collect your prints on the spot. The digital copies arrive by email.',
        es: 'Agrégalo al reservar o cómpralo en la taquilla. Muestra tu entrada en la cabina de fotos y recibe tus impresiones al momento. Las copias digitales llegan por correo.',
      },
    },
  ],
  art: { hero: 'shipwreck.jpg', card: 'under-the-stars.jpg', tall: 'shipwreck.jpg', voucher: 'shipwreck.jpg' },
  tint: '#233439',
  venue: {
    name: 'Timberline Exhibition Hall',
    city: 'Denver',
    region: 'Colorado',
    country: 'US',
    address: 'River North, Denver',
    timezone: 'America/Denver',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'none', rate_bps: 0, label: { en: 'tax', es: 'impuesto' } },
  },
  run: {
    starts_in_days: -33,
    length_days: 170,
    weekly: {
      mon: [['10:00', '18:00']],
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
    day_capacity: 500,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'day',
      price: 1800,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'day',
      price: 1300,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'Desde los 65 años' },
      access: 'day',
      price: 1600,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'day',
      price: 5800,
      admits: 4,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come at any time on the day you choose and go straight to the front of the line.',
        es: 'Ven a cualquier hora del día que elijas y pasa directo al frente de la fila.',
      },
      access: 'day',
      price: 3100,
      admits: 1,
      includes: ['photo-under-the-stars'],
    },
  ],
  addons: [
    {
      code: 'photo-under-the-stars',
      kind: 'photo_package',
      name: { en: 'Under the stars portrait', es: 'Retrato bajo las estrellas' },
      description: {
        en: 'One green-screen photo on the deck of a tall ship, beneath a sky full of stars. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde en la cubierta de un velero, bajo un cielo lleno de estrellas. Una impresión para llevar y una copia digital por correo.',
      },
      price: 1200,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-expedition-set',
      kind: 'photo_package',
      name: { en: 'Expedition photo set', es: 'Set de fotos de la expedición' },
      description: {
        en: 'Three prints from your expedition: stand on deck, dive to the shipwreck, or do both. Every photo is also sent to your email.',
        es: 'Tres impresiones de tu expedición: posa en cubierta, baja al naufragio o haz las dos cosas. Todas las fotos llegan también a tu correo.',
      },
      price: 2600,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'field-journal',
      kind: 'souvenir',
      name: { en: "Explorer's field journal", es: 'Diario de campo del explorador' },
      description: {
        en: 'A pocket notebook with a pencil, a fold-out star chart and pages for maps, sketches and notes from the route.',
        es: 'Una libreta de bolsillo con lápiz, una carta estelar desplegable y páginas para mapas, dibujos y notas del recorrido.',
      },
      price: 900,
    },
    {
      code: 'star-navigation',
      kind: 'experience',
      name: { en: 'Steer by the stars workshop', es: 'Taller para navegar con las estrellas' },
      description: {
        en: 'A 20-minute session with one of our guides. Find north, read a simple star chart and plot a course across a darkened sea.',
        es: 'Una sesión de 20 minutos con uno de nuestros guías. Encuentra el norte, lee una carta estelar sencilla y traza un rumbo en un mar a oscuras.',
      },
      price: 700,
    },
  ],
  promos: [
    { code: 'TRUENORTH15', label: { en: 'True north offer', es: 'Oferta rumbo norte' }, kind: 'percent', value: 15 },
    { code: 'SEXTANT300', label: { en: 'Sextant saver', es: 'Descuento del sextante' }, kind: 'amount', value: 300 },
  ],
  programmes: [
    {
      code: 'class-expedition',
      kind: 'school',
      name: { en: 'Map the unknown: a class expedition', es: 'Trazar el mapa de lo desconocido: una expedición para la clase' },
      description: {
        en: 'Your class plans and leads its own expedition. Students take bearings, measure distances and record what they find, then draw the map together. Links to geography, math and science.',
        es: 'La clase planea y dirige su propia expedición. Los estudiantes toman rumbos, miden distancias y registran lo que encuentran, y luego dibujan el mapa entre todos. Se relaciona con geografía, matemáticas y ciencias.',
      },
      price_per_head: 1000,
      min_size: 15,
    },
    {
      code: 'expedition-party',
      kind: 'group',
      name: { en: 'Expedition party', es: 'Expedición en grupo' },
      description: {
        en: 'An outing for scout troops, clubs, work teams and birthday crews. Split into rival expeditions, chase the same discovery and compare logbooks at the end.',
        es: 'Una salida para grupos scout, clubes, equipos de trabajo y cumpleaños. Divídanse en expediciones rivales, persigan el mismo hallazgo y comparen bitácoras al final.',
      },
      price_per_head: 1400,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A ticket to the unknown', es: 'Una entrada a lo desconocido' },
    blurb: {
      en: 'For the person who always wants to know what is over the next hill. They pick the day; the adventure is on you.',
      es: 'Para quien siempre quiere saber qué hay detrás de la próxima colina. Esa persona elige el día; la aventura corre por tu cuenta.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
