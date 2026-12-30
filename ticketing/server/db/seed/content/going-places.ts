import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
// Colombian pesos are stored with two decimals: 4200000 is $42.000.
const exhibition: SeedExhibition = {
  slug: 'going-places',
  name: 'Going Places',
  short: 'Going Places',
  tagline: {
    en: 'How we learned to get from here to there',
    es: 'Cómo aprendimos a ir de aquí hasta allá',
  },
  description: {
    en: 'Wheels, wings, sails and rails: people have always found new ways to get moving. Going Places looks at the ideas behind every journey, from the first push of a pedal to a take-off roll. See what makes things float, fly, grip and glide, and try it for yourself.\n\nIt is a visit for anyone who has pressed their nose to a train window or watched a plane until it disappeared. Try things out, test an idea, race a friend, and think about where the next generation of travellers might be heading.',
    es: 'Ruedas, alas, velas y rieles: la gente siempre ha encontrado nuevas maneras de ponerse en marcha. Going Places explora las ideas detrás de cada viaje, desde el primer pedalazo hasta la carrera de despegue. Descubre qué hace que las cosas floten, vuelen, se agarren y se deslicen, y pruébalo tú mismo.\n\nEs una visita para quien alguna vez pegó la nariz a la ventana de un tren o siguió un avión hasta perderlo de vista. Experimenta, pon a prueba una idea, échale una carrera a un amigo y piensa hacia dónde irán los viajeros del futuro.',
  },
  highlights: [
    { en: 'Find out what makes things float, fly, grip and glide', es: 'Descubre qué hace que las cosas floten, vuelen y rueden' },
    { en: 'Test your own ideas and see how far they go', es: 'Pon a prueba tus ideas y mira hasta dónde llegan' },
    { en: 'Trace the journey from steam and propellers to today', es: 'Recorre el viaje desde el vapor y las hélices hasta hoy' },
    { en: 'Wait for your train at the green-screen photo booth', es: 'Espera tu tren en la cabina de fotos con pantalla verde' },
  ],
  duration_minutes: 60,
  ages: { en: 'Best for ages 5 and up', es: 'Ideal desde los 5 años' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los niños menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'Your ticket is for one day. Come in at any time during opening hours; last entry is one hour before closing.',
      es: 'Tu entrada sirve para un día. Llega a cualquier hora dentro del horario; el último ingreso es una hora antes del cierre.',
    },
    {
      en: 'Show the ticket on your phone at the door. Small bags are fine; backpacks go in the lockers by the entrance.',
      es: 'Muestra tu entrada en el teléfono al llegar. Puedes entrar con bolsos pequeños; los morrales se dejan en los casilleros del ingreso.',
    },
    {
      en: 'The hall has ramps and step-free routes throughout. Strollers and wheelchairs are welcome.',
      es: 'El recinto tiene rampas y recorridos sin escalones. Los coches de bebé y las sillas de ruedas son bienvenidos.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I have to choose an entry time?', es: '¿Tengo que escoger una hora de ingreso?' },
      a: {
        en: 'No. Going Places is sold by the day. Choose your date and arrive whenever you like during opening hours.',
        es: 'No. Going Places se vende por día. Escoge tu fecha y llega cuando quieras dentro del horario.',
      },
    },
    {
      q: { en: 'Can I change my date?', es: '¿Puedo cambiar la fecha?' },
      a: {
        en: 'Yes, with help from our team. Bookings for this exhibition cannot be moved online, so please contact the box office with your booking number and we will find you a new date.',
        es: 'Sí, con ayuda de nuestro equipo. En esta exposición los cambios no se hacen en línea: comunícate con la taquilla con tu número de reserva y te buscamos una nueva fecha.',
      },
    },
    {
      q: { en: 'How do the photo packages work?', es: '¿Cómo funcionan los paquetes de fotos?' },
      a: {
        en: 'Add one when you buy your tickets, or buy it at the box office. Show your ticket at the photo booth and your prints are ready in moments. The digital copies go to the email on your booking.',
        es: 'Agrégalo cuando compres tus entradas o cómpralo en la taquilla. Muestra tu entrada en la cabina de fotos y tus impresiones salen en un momento. Las copias digitales llegan al correo de tu reserva.',
      },
    },
  ],
  art: { hero: 'airfield.jpg', card: 'railway-station.jpg', tall: 'airfield.jpg', voucher: 'airfield.jpg' },
  tint: '#36322a',
  venue: {
    name: 'Pabellón Frailejón',
    city: 'Bogotá',
    country: 'CO',
    address: 'Chapinero, Bogotá',
    timezone: 'America/Bogota',
    currency: 'COP',
    locale: 'es',
    tax: { mode: 'included', rate_bps: 1900, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -9,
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
    day_capacity: 600,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: null,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 59', es: 'De 13 a 59 años' },
      access: 'day',
      price: 4200000,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'day',
      price: 2900000,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 60 and over', es: 'Desde los 60 años' },
      access: 'day',
      price: 3400000,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'day',
      price: 13400000,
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
      price: 6200000,
      admits: 1,
      includes: ['photo-railway-station'],
    },
  ],
  addons: [
    {
      code: 'photo-railway-station',
      kind: 'photo_package',
      name: { en: 'Railway station portrait', es: 'Retrato en la estación del tren' },
      description: {
        en: 'One green-screen photo on the platform of a grand old station, beside a steam locomotive. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde en el andén de una gran estación antigua, junto a una locomotora de vapor. Una impresión para llevar y una copia digital por correo.',
      },
      price: 1800000,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-grand-tour',
      kind: 'photo_package',
      name: { en: 'Grand tour photo set', es: 'Combo de fotos del gran viaje' },
      description: {
        en: 'Three prints from your journey: on the station platform, on the 1930s airfield, or both. Every photo also arrives by email.',
        es: 'Tres impresiones de tu viaje: en el andén de la estación, en el aeródromo de los años treinta o en los dos. Todas las fotos llegan también por correo.',
      },
      price: 3900000,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio-all-aboard',
      kind: 'audio_guide',
      name: { en: 'All aboard audio guide', es: 'Audioguía todos a bordo' },
      description: {
        en: 'Whistles, engines and a short story for each stop, told like a journey with departures and arrivals. Plays on your own phone.',
        es: 'Silbatos, motores y un relato corto para cada parada, contados como un viaje con salidas y llegadas. Se escucha en tu propio teléfono.',
      },
      price: 900000,
    },
    {
      code: 'travel-passport',
      kind: 'souvenir',
      name: { en: "Traveller's passport", es: 'Pasaporte del viajero' },
      description: {
        en: 'A pocket booklet to stamp at each stop along the route, with pages for your own tickets and travel plans.',
        es: 'Una libreta de bolsillo para sellar en cada parada del recorrido, con páginas para tus propios tiquetes y planes de viaje.',
      },
      price: 1200000,
    },
  ],
  promos: [
    { code: 'VIAJERO15', label: { en: 'Frequent traveller offer', es: 'Oferta viajero frecuente' }, kind: 'percent', value: 15 },
    { code: 'ANDEN5000', label: { en: 'Platform saver', es: 'Descuento del andén' }, kind: 'amount', value: 500000 },
  ],
  programmes: [
    {
      code: 'journey-engineers',
      kind: 'school',
      name: { en: 'Build, test, race: journey engineers', es: 'Construir, probar y competir: ingenieros del viaje' },
      description: {
        en: 'Your class designs a vehicle, tests it and makes it better. Students measure speed and distance, compare results and explain what worked. Links to physics, maths, technology and history.',
        es: 'El curso diseña un vehículo, lo prueba y lo mejora. Los estudiantes miden velocidad y distancia, comparan resultados y explican qué funcionó. Se relaciona con física, matemáticas, tecnología e historia.',
      },
      price_per_head: 2400000,
      min_size: 20,
    },
    {
      code: 'all-aboard-outing',
      kind: 'group',
      name: { en: 'All aboard group outing', es: 'Salida en grupo todos a bordo' },
      description: {
        en: 'For clubs, companies and birthday parties. Travel the route together, pick your crews for the design races and find out who really should be driving.',
        es: 'Para clubes, empresas y cumpleaños. Recorran la exposición juntos, armen sus equipos para las carreras de diseño y descubran quién debería ir de verdad al volante.',
      },
      price_per_head: 3400000,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A journey to give', es: 'Un viaje para regalar' },
    blurb: {
      en: 'For the one who knows every train timetable, or the child who waves at every plane. They choose the departure date.',
      es: 'Para quien se sabe todos los horarios del tren, o para el niño que saluda a cada avión. La fecha de salida la escoge quien lo recibe.',
    },
    amounts: [5000000, 10000000, 15000000, 20000000],
  },
}

export default exhibition
